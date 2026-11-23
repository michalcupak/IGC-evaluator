import assert from "node:assert/strict";
import { test } from "node:test";
import {
  calibrationFromDraft, draftFromVerifiedJson, editCell, emptyCell, newDraft, parseAltitude, readCalibrationRecord,
  sealCalibrationRecord,
} from "../dist/calibration-record.js";
import { suggestTable } from "../dist/calibration-table.js";

const sha256 = "ab".repeat(32);
const source = { name: "tabulka.pdf", type: "application/pdf", sha256 };
const columns = (unit = "m") => [
  { name: "Indicated", role: "indicated", unit },
  { name: "Etalon", role: "etalon", unit },
  { name: "Correction", role: "correction", unit },
  { name: "UP", role: "up", unit },
  { name: "DOWN", role: "down", unit },
];

const draft = (overrides = {}) => ({
  ...newDraft("kalibrace", source),
  manufacturer: "LXNAV", model: "LX9050PF", deviceId: "FAP", serial: "19825",
  date: "2023-02-17", identitySource: "17.2.2023 SN#FAP(19825)",
  mappingSource: "Výsledná tabulka je uvedena vedle větví.",
  columns: columns(),
  rows: [["−10", "0", "10", "−20", ""], ["490", "500", "10", "490", "0"]].map((row) => row.map(emptyCell)),
  ...overrides,
});

test("výšková tabulka odliší jednotky, znaménko a nepřítomný údaj", () => {
  assert.equal(parseAltitude("-12,5 ft", "ft").metres, -3.81);
  for (const bad of ["", "500 hPa", "5O0", "500 m"]) {
    assert.throws(() => parseAltitude(bad, "ft"), /jednotce/);
  }
  const sourceFeet = draft({ columns: columns("ft") });
  const calibration = calibrationFromDraft(sourceFeet, sha256);
  assert.equal(calibration.rows[0].indicated, -3.048);
  assert.equal(calibration.rows[0].etalon, 0);
  assert.equal(calibration.rows[1].etalon, 152.4);
  assert.equal(calibration.calibrate(-3.049), null);
  assert.equal(sourceFeet.rows[0][4].value, "");
  assert.equal(sourceFeet.rows[1][4].value, "0");
  assert.equal(calibration.matches({ manufacturer: "LXNAV", model: "LX9050PF", deviceId: "ABC" }), false);
});

test("korekce i chyba mají ověřovaný opačný význam a datum musí být jednoznačné", () => {
  const good = draft();
  const reverse = good.rows.map(([ind, ref, , ...rest]) => [ind, ref, emptyCell("-10"), ...rest]);
  assert.throws(() => calibrationFromDraft(draft({ rows: reverse }), sha256), /Kontrolní sloupec/);
  const wrongByMetre = good.rows.map(([ind, ref, , ...rest]) => [ind, ref, emptyCell("11"), ...rest]);
  assert.throws(() => calibrationFromDraft(draft({ rows: wrongByMetre }), sha256), /Kontrolní sloupec/);
  assert.doesNotThrow(() => calibrationFromDraft(draft({
    columns: good.columns.map((column, i) => i === 2 ? { ...column, role: "error" } : column),
    rows: reverse,
  }), sha256));
  assert.throws(() => calibrationFromDraft(draft({ date: "2.3.2023" }), sha256), /datum/i);
  assert.throws(() => calibrationFromDraft(draft({ rows: [...good.rows].reverse() }), sha256), /přísně růst/);
});

test("záloha uchová původ, ruční změnu, všechny buňky a potvrzenou revizi", async () => {
  const origin = { method: "ocr", text: "49O", page: 2, rotation: 0, rect: [.1, .2, .03, .01], confidence: 46 };
  const payload = {
    ...draft(), schemaVersion: 2, status: "confirmed",
    metres: [{ indicated: -10, etalon: 0 }, { indicated: 490, etalon: 500 }],
    confirmedBy: "Hodnotitel", confirmedAt: "2026-11-23T00:00:00.000Z",
  };
  payload.rows[1][0] = editCell({ value: origin.text, origin, previous: [] }, "490");
  const record = await sealCalibrationRecord(payload);
  const restored = await readCalibrationRecord(JSON.parse(JSON.stringify(record)));
  assert.deepEqual(restored, record);
  assert.deepEqual(restored.rows[1][0].previous, ["49O"]);
  assert.equal(restored.rows[1][0].origin.page, 2);
  await assert.rejects(readCalibrationRecord({ ...record, status: "draft" }), /schématu/);
  await assert.rejects(readCalibrationRecord({ ...record, source: { ...source, sha256: "chybí" } }), /schématu/);
  await assert.rejects(readCalibrationRecord({ ...record, metres: [] }), /neshoduje/);
  await assert.rejects(readCalibrationRecord({ ...record, serial: "jiné" }), /SHA-256 potvrzeného přepisu/);
});

test("textová tabulka se rekonstruuje podle polohy, čísla z grafu se nepoužijí", () => {
  const at = (text, x, y) => ({ text, rect: [x, y, .04, .02] });
  const location = { page: 2, method: "pdf_text", rotation: 0, cropped: false };
  const table = [
    at("Correction", .64, .1), at("Etalon", .4, .1), at("Indicated", .2, .1),
    at("5m", .64, .14), at("-5m", .2, .14), at("0m", .4, .14),
    at("500m", .4, .18), at("490m", .2, .18), at("10m", .64, .18),
  ];
  const graph = [at("1500m", .1, .65), at("1200", .45, .65), at("3000m", .2, .8), at("13:00", .6, .8)];
  const suggested = suggestTable([...table, ...graph].reverse(), location);
  assert.deepEqual(suggested.columns.map(({ role, unit }) => [role, unit]),
    [["indicated", "m"], ["etalon", "m"], ["correction", "m"]]);
  assert.deepEqual(suggested.rows.map((row) => row.map(({ value }) => value)), [["-5m", "0m", "5m"], ["490m", "500m", "10m"]]);
  assert.equal(suggested.rows[0][0].origin.page, 2);
  assert.deepEqual(suggestTable(graph, location).rows, []);
});

test("starší JSON s částečnou korekcí zachová doloženou hodnotu i prázdnou buňku", () => {
  const imported = draftFromVerifiedJson({
    schema_version: 1, source_sha256: sha256, manufacturer: "LXNAV", model: "LX9050PF", serial: "19825",
    igc_device_id: "FAP", date: "2023-02-17", unit: "m",
    rows: [{ indicated: 0, etalon: 0, correction: 0 }, { indicated: 496, etalon: 500 }],
  }, "starsí-prepis");
  assert.equal(imported.rows[0][2].value, "0");
  assert.equal(imported.rows[1][2].value, "");
  assert.equal(calibrationFromDraft(imported, sha256).rows[1].etalon, 500);
});

test("záhlaví tabulky doloží stopy a zabrání použití hPa jako výšky", () => {
  const at = (text, x, y) => ({ text, rect: [x, y, .04, .02] });
  const location = { page: 2, method: "pdf_text", rotation: 0, cropped: false };
  const table = (unit) => suggestTable([
    at("Indicated", .2, .1), at("(" + unit + ")", .26, .1), at("Etalon[" + unit + "]", .4, .1),
    at("4000", .2, .14), at("4100", .4, .14), at("5000", .2, .18), at("5100", .4, .18),
  ], location);
  const feet = table("ft");
  assert.deepEqual(feet.columns.map(({ unit, sourceUnit }) => [unit, sourceUnit]), [["ft", "ft"], ["ft", "ft"]]);
  const result = calibrationFromDraft(draft(feet), sha256);
  assert.ok(Math.abs(result.rows[0].indicated - 1219.2) < 1e-9);
  assert.ok(Math.abs(result.rows[0].etalon - 1249.68) < 1e-9);
  const pressure = table("hPa");
  assert.deepEqual(pressure.columns.map(({ sourceUnit }) => sourceUnit), ["hPa", "hPa"]);
  assert.throws(() => calibrationFromDraft(draft({
    ...pressure, columns: pressure.columns.map((column) => ({ ...column, unit: "m" })),
  }), sha256), /tlak v hPa/);
});
