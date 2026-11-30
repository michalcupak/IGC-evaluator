import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { ConfirmedCalibration } from "../dist/calibration.js";
import { distanceWgs84M, routeDistancesWgs84 } from "../dist/geodesy.js";
import { hasUsablePosition, importIgc } from "../dist/igc.js";
import { pressureHeights } from "../dist/pressure.js";

const bRecord = (time, {
  location = "3412345S12345678W", quality = "A", pressure = "-0042", gnss = "00100", extensions = "",
} = {}) => "B" + time + location + quality + pressure + gnss + extensions;

test("půlnoc v UTC, obě záporné hemisféry, duplicita, mezera a vadné fixy", async () => {
  const records = [
    "ALXV123",
    "HFDTE311225",
    "I013638ENL",
    bRecord("235958", { extensions: "000" }),
    bRecord("000000", { quality: "V", extensions: "   " }),
    bRecord("000000", { pressure: "00000", extensions: "127" }),
    bRecord("000115", { pressure: "     " }),
    bRecord("000114"),
    bRecord("240000"),
    bRecord("000116", { location: "3460000S12345678W", gnss: "     " }),
  ];
  const parsed = await importIgc(Buffer.from(records.join("\n")));
  const [first, invalidGnss, duplicate, afterGap, backwards, invalidTime, invalidLocation] = parsed.fixes;
  assert.equal(first.index, 0);
  assert.equal(first.lineNumber, 4);
  assert.equal(first.raw, records[3]);
  assert.deepEqual(first.coordinates, { lat: -34.20575, lon: -123.7613 });
  assert.equal(first.time.timestampUtc, "2025-12-31T23:59:58.000Z");
  assert.equal(first.pressureM, -42);
  assert.equal(first.gnssM, 100);
  assert.equal(first.extensions.ENL, "000");
  assert.equal(invalidGnss.extensions.ENL, null);
  assert.equal(invalidGnss.time.timestampUtc, "2026-01-01T00:00:00.000Z");
  assert.equal(invalidGnss.time.elapsedSeconds, 2);
  assert.equal(invalidGnss.pressureM, -42);
  assert.equal(hasUsablePosition(invalidGnss), false);
  assert.equal(duplicate.time.intervalSeconds, 0);
  assert.equal(duplicate.pressureM, 0);
  assert.equal(duplicate.extensions.ENL, "127");
  assert.equal(afterGap.time.elapsedSeconds, 77);
  assert.equal(afterGap.pressureM, null);
  assert.equal(afterGap.gnssM, 100);
  assert.equal(hasUsablePosition(afterGap), true);
  assert.equal(backwards.time.clockUtc, "00:01:14");
  assert.equal(backwards.time.elapsedSeconds, null);
  assert.equal(hasUsablePosition(backwards), false);
  assert.equal(invalidTime.time, null);
  assert.equal(invalidLocation.coordinates, null);
  assert.equal(invalidLocation.gnssM, null);
  assert.equal(invalidLocation.time.intervalSeconds, 1);
  assert.deepEqual(parsed.diagnostics.filter(({ code }) => !code.startsWith("truncated_")), [
    { lineNumber: 5, code: "utc_day_rollover" },
    { lineNumber: 5, code: "fix_interval_gt_one_second", detail: 2 },
    { lineNumber: 5, code: "no_valid_gnss_fix" },
    { lineNumber: 6, code: "duplicate_fix_time" },
    { lineNumber: 7, code: "long_fix_interval", detail: 75 },
    { lineNumber: 7, code: "missing_or_invalid_pressure_height" },
    { lineNumber: 8, code: "out_of_order_fix_time" },
    { lineNumber: 9, code: "invalid_fix_time" },
    { lineNumber: 10, code: "invalid_fix_coordinates" },
    { lineNumber: 10, code: "missing_or_invalid_gnss_height" },
  ]);
  assert.ok(parsed.diagnostics.some(({ code }) => code === "truncated_b_extensions"));
});

test("opožděný předpůlnoční fix zachová délku posloupnosti čtyři sekundy", async () => {
  const fixes = ["235958", "000000", "235959", "000001", "000002"].map((time) => bRecord(time));
  const parsed = await importIgc(Buffer.from(["ALXV123", "HFDTE311225", ...fixes].join("\n")));
  const delayed = parsed.fixes[2];

  assert.equal(parsed.fixes.at(-1).time.timestampUtc, "2026-01-01T00:00:02.000Z");
  assert.deepEqual(parsed.fixes.map(({ time }) => time.elapsedSeconds), [0, 2, null, 3, 4]);
  assert.equal(delayed.raw, bRecord("235959"));
  assert.equal(delayed.index, 2);
  assert.equal(delayed.time.clockUtc, "23:59:59");
  assert.equal(delayed.time.timestampUtc, null);
  assert.equal(hasUsablePosition(delayed), false);
  assert.deepEqual(parsed.diagnostics.filter(({ lineNumber }) => lineNumber === 5), [
    { lineNumber: 5, code: "ambiguous_fix_day", detail: 86_399 },
    { lineNumber: 5, code: "out_of_order_fix_time" },
  ]);
  assert.equal(parsed.diagnostics.filter(({ code }) => code === "utc_day_rollover").length, 1);
});

test("opožděný fix zachová návaznost po mezeře 61 sekund", async () => {
  const fixes = ["235958", "000000", "235959", "000101", "000102"].map((time) => bRecord(time));
  const parsed = await importIgc(Buffer.from(["ALXV123", "HFDTE311225", ...fixes].join("\n")));

  assert.deepEqual(parsed.fixes.map(({ time }) => time.elapsedSeconds), [0, 2, null, 63, 64]);
  assert.equal(parsed.fixes.at(-1).time.timestampUtc, "2026-01-01T00:01:02.000Z");
  assert.deepEqual(parsed.diagnostics.filter(({ lineNumber }) => lineNumber === 5 || lineNumber === 6), [
    { lineNumber: 5, code: "ambiguous_fix_day", detail: 86_399 },
    { lineNumber: 5, code: "out_of_order_fix_time" },
    { lineNumber: 6, code: "long_fix_interval", detail: 61 },
  ]);
});

test("dva opožděné fixy před půlnocí neposunou datum dalšího fixu", async () => {
  const fixes = ["235957", "000000", "235958", "235959", "000001", "000002"].map((time) => bRecord(time));
  const parsed = await importIgc(Buffer.from(["ALXV123", "HFDTE311225", ...fixes].join("\n")));

  assert.deepEqual(parsed.fixes.map(({ time }) => time.elapsedSeconds), [0, 3, null, null, 4, 5]);
  assert.equal(parsed.fixes.at(-1).time.timestampUtc, "2026-01-01T00:00:02.000Z");
  assert.deepEqual(parsed.fixes.slice(2, 4).map(({ raw }) => raw), fixes.slice(2, 4));
  assert.deepEqual(parsed.diagnostics.filter(({ lineNumber }) => lineNumber === 5 || lineNumber === 6), [
    { lineNumber: 5, code: "ambiguous_fix_day", detail: 86_398 },
    { lineNumber: 5, code: "out_of_order_fix_time" },
    { lineNumber: 6, code: "ambiguous_fix_day", detail: 86_399 },
    { lineNumber: 6, code: "out_of_order_fix_time" },
  ]);
  assert.equal(parsed.diagnostics.filter(({ code }) => code === "utc_day_rollover").length, 1);
});

test("opožděné časy z předchozí večerní stopy zachovají návaznost po půlnoci v obou pořadích", async () => {
  for (const first of ["235930", "235940"]) {
    for (const delayed of [[first, "235950"], ["235950", first]]) {
      const fixes = ["235910", "235930", "235950", "000010", ...delayed, "000030"].map((time) => bRecord(time));
      const parsed = await importIgc(Buffer.from(["ALXV123", "HFDTE311225", ...fixes].join("\n")));
      assert.deepEqual(parsed.fixes.map(({ time }) => time.elapsedSeconds), [0, 20, 40, 60, null, null, 80]);
      assert.deepEqual(parsed.fixes.slice(4, 6).map(({ raw }) => raw), fixes.slice(4, 6));
      assert.equal(parsed.fixes.at(-1).time.timestampUtc, "2026-01-01T00:00:30.000Z");
      assert.equal(parsed.diagnostics.filter(({ code }) => code === "utc_day_rollover").length, 1);
    }
  }
});

test("opožděné fixy před i po půlnoci neposunou pokračování o den", async () => {
  for (const delayed of [
    ["235950", "000009"], ["000009", "235950"], ["235950", "000008", "235940", "000009"],
    ["235950", "000008", "000009"], ["235950", "235953"], ["235953", "235950"], ["235909", "235950"],
  ]) {
    const fixes = ["235910", "235930", "235950", "000010", ...delayed, "000030"].map((time) => bRecord(time));
    const parsed = await importIgc(Buffer.from(["ALXV123", "HFDTE311225", ...fixes].join("\n")));
    assert.deepEqual(parsed.fixes.map(({ time }) => time.elapsedSeconds), [0, 20, 40, 60, ...delayed.map(() => null), 80]);
    assert.deepEqual(parsed.fixes.slice(4, -1).map(({ raw }) => raw), fixes.slice(4, -1));
    assert.equal(parsed.fixes.at(-1).time.timestampUtc, "2026-01-01T00:00:30.000Z");
    assert.equal(parsed.diagnostics.filter(({ code }) => code === "utc_day_rollover").length, 1);
  }
});

test("souvislá druhá ranní stopa dokládá druhou půlnoc i při stejném rozsahu večerních fixů", async () => {
  for (const [morning, end] of [
    [Array.from({ length: 32 }, (_, time) => String(time).padStart(6, "0")), 86_481],
    [["000000", "000010", "000020", "000031", "000041"], 86_491],
  ]) {
    const fixes = ["235910", "235930", "235950", "000010", "000030", "235930", "235940", "235950", ...morning]
      .map((time) => bRecord(time));
    const parsed = await importIgc(Buffer.from(["ALXV123", "HFDTE311225", ...fixes].join("\n")));
    assert.equal(parsed.fixes[5].time.timestampUtc, "2026-01-01T23:59:30.000Z");
    assert.equal(parsed.fixes[8].time.timestampUtc, "2026-01-02T00:00:00.000Z");
    assert.equal(parsed.fixes.at(-1).time.elapsedSeconds, end);
    assert.equal(parsed.diagnostics.filter(({ code }) => code === "utc_day_rollover").length, 2);
  }
});

test("skutečná druhá půlnoc připouští krátký výpadek fixů", async () => {
  const fixes = ["235958", "000000", "235958", "235959", "000002", "000003"].map((time) => bRecord(time));
  const parsed = await importIgc(Buffer.from(["ALXV123", "HFDTE311225", ...fixes].join("\n")));
  assert.deepEqual(parsed.fixes[2].time.possibleEarlierElapsedSeconds, [0]);
  assert.equal(parsed.fixes.at(-1).time.elapsedSeconds, 86_405);
  assert.equal(parsed.fixes.at(-1).time.timestampUtc, "2026-01-02T00:00:03.000Z");
});

test("dlouhá mezera po půlnoci se zachová, pokud následující fix navazuje večer", async () => {
  const fixes = ["235958", "000000", "235958", "235959", "000000", "000001"].map((time) => bRecord(time));
  const parsed = await importIgc(Buffer.from(["ALXV123", "HFDTE311225", ...fixes].join("\n")));
  const afterGap = parsed.fixes[2];

  assert.equal(afterGap.time.timestampUtc, "2026-01-01T23:59:58.000Z");
  assert.equal(afterGap.time.intervalSeconds, 86_398);
  assert.equal(hasUsablePosition(afterGap), true);
  assert.equal(parsed.fixes.at(-1).time.timestampUtc, "2026-01-02T00:00:01.000Z");
  assert.equal(parsed.fixes.at(-1).time.elapsedSeconds, 86_403);
  assert.deepEqual(parsed.diagnostics.filter(({ lineNumber }) => lineNumber === 5), [
    { lineNumber: 5, code: "ambiguous_fix_day", detail: 86_398 },
    { lineNumber: 5, code: "long_fix_interval", detail: 86_398 },
  ]);
});

test("dlouhá mezera zůstane zachována i u večerních fixů na konci souboru", async () => {
  const fixes = ["235956", "000000", "235957", "235958", "235959"].map((time) => bRecord(time));
  const parsed = await importIgc(Buffer.from(["ALXV123", "HFDTE311225", ...fixes].join("\n")));

  assert.deepEqual(parsed.fixes.map(({ time }) => time.elapsedSeconds), [0, 4, 86_401, 86_402, 86_403]);
  assert.equal(parsed.fixes.at(-1).time.timestampUtc, "2026-01-01T23:59:59.000Z");
  assert.deepEqual(parsed.diagnostics.filter(({ lineNumber }) => lineNumber === 5), [
    { lineNumber: 5, code: "ambiguous_fix_day", detail: 86_397 },
    { lineNumber: 5, code: "long_fix_interval", detail: 86_397 },
  ]);
});

for (const { name, row, diagnostic } of [
  { name: "neúplný B-záznam", row: "B235959", diagnostic: "truncated_b_record" },
  { name: "B-záznam doplněný mezerami", row: "B235959".padEnd(35), diagnostic: "fix_without_position_or_pressure" },
  {
    name: "B-záznam V bez tlakové výšky",
    row: bRecord("235959", { quality: "V", pressure: "     " }),
    diagnostic: "fix_without_position_or_pressure",
  },
]) {
  test(name + " neposune časovou osu platných fixů", async () => {
    const records = ["ALXV123", "HFDTE090525", bRecord("080000"), row, bRecord("080001")];
    const parsed = await importIgc(Buffer.from(records.join("\r\n")));
    const [before, unusable, after] = parsed.fixes;

    assert.equal(before.time.elapsedSeconds, 0);
    assert.equal(after.time.timestampUtc, "2025-05-09T08:00:01.000Z");
    assert.equal(after.time.elapsedSeconds, 1);
    assert.equal(after.time.intervalSeconds, 1);
    assert.equal(unusable.raw, row);
    assert.equal(unusable.lineNumber, 4);
    assert.equal(unusable.time, null);
    assert.deepEqual(parsed.fixes.filter(hasUsablePosition).map(({ index }) => index), [0, 2]);
    assert.ok(parsed.diagnostics.some(({ lineNumber, code }) => lineNumber === 4 && code === diagnostic));
    assert.ok(parsed.diagnostics.every(({ code }) => code !== "utc_day_rollover" && code !== "long_fix_interval"));
  });
}

test("hash a soukromá kopie zachovávají původní bajty a smíšené konce řádků", async () => {
  const input = Buffer.from("ALXV123\r\nHFDTEDATE:311225,2\rLcommentaire café\nDopaque", "latin1");
  const original = Buffer.from(input);
  const pending = importIgc(input);
  input.fill(0);
  const parsed = await pending;
  parsed.originalBytes[0] = 0;
  assert.equal(parsed.sha256, createHash("sha256").update(original).digest("hex"));
  assert.deepEqual(Buffer.from(parsed.originalBytes), original);
  assert.equal(parsed.flightDate, "2025-12-31");
  assert.equal(parsed.lineCount, 4);
  assert.deepEqual(parsed.comments, [{ lineNumber: 3, raw: "Lcommentaire café" }]);
  assert.deepEqual(parsed.otherRecords, [{ lineNumber: 4, raw: "Dopaque" }]);
});

test("změny v L a pozdní C záznam nepřepíší předletový blok C", async () => {
  const header = "C311225231500010126004201";
  const declaration = [
    header,
    "C0000000N00000000E",
    "C0000000N00000000E Nulty polednik",
    "C3412345S12345678W Otocny bod",
    "C3412345S12245678W Cil",
    "C0000000N00000000E",
  ];
  const contents = ["ALXV123", "HFDTEDATE:010126,1", ...declaration, bRecord("000001"),
    "LLXV::TASK FROM SEEYOU", "LC3412345S12345678W Jina trat", header];
  const parsed = await importIgc(Buffer.from(contents.join("\r\n"), "latin1"));
  assert.equal(parsed.originalDeclaration.header.raw, header);
  assert.equal(parsed.originalDeclaration.createdAtUtc, "2025-12-31T23:15:00.000Z");
  assert.equal(parsed.originalDeclaration.plannedFlightDate, "2026-01-01");
  assert.equal(parsed.originalDeclaration.taskNumber, "0042");
  assert.deepEqual(parsed.originalDeclaration.route.map(({ role }) => role), ["start", "turnpoint", "finish"]);
  assert.deepEqual(parsed.originalDeclaration.route[0].coordinates, { lat: 0, lon: 0 });
  assert.equal(parsed.comments.length, 2);
  assert.equal(parsed.otherRecords[0].raw, header);
  assert.equal(parsed.declarationRecords.length, 6);
  assert.ok(parsed.diagnostics.some(({ code }) => code === "c_record_after_first_fix"));

  const ambiguous = await importIgc(Buffer.from([...declaration, ...declaration].join("\n"), "latin1"));
  assert.equal(ambiguous.originalDeclaration, null);
  assert.ok(ambiguous.diagnostics.some(({ code }) => code === "ambiguous_c_declaration"));
});

test("vadné datum a definice rozšíření ponechají čitelný B záznam", async () => {
  const parsed = await importIgc(Buffer.from([
    "HFDTE310226",
    "I023638ENL3739FXA",
    "J010810WDI",
    bRecord("020000", { extensions: "abcde" }),
  ].join("\r")));
  assert.equal(parsed.flightDate, null);
  assert.equal(parsed.fixes[0].time.timestampUtc, null);
  assert.equal(parsed.fixes[0].time.elapsedSeconds, 0);
  assert.equal(parsed.fixes[0].pressureM, -42);
  assert.deepEqual(parsed.fixes[0].extensions, {});
  assert.deepEqual(parsed.extensionDefinitions.map(({ recordType, fields }) => [recordType, fields]), [
    ["B", null],
    ["K", [{ start: 8, end: 10, code: "WDI" }]],
  ]);
  assert.ok(parsed.diagnostics.some(({ code }) => code === "invalid_flight_date"));
  assert.ok(parsed.diagnostics.some(({ code }) => code === "invalid_extension_definition"));
});

const numericCalibration = {
  ref: { id: "synteticka-kalibrace", revision: 1, sourceSha256: "a".repeat(64) },
  recorder: { manufacturer: "LXNAV", model: "NANO4", deviceId: "5KK" },
  serial: "7220",
  date: "2023-01-01",
  unit: "m",
  rows: [{ indicated: -100, etalon: -100 }, { indicated: 0, etalon: 0 }, { indicated: 100, etalon: 200 }],
};

test("potvrzená kalibrace interpoluje včetně uzlů a záporných výšek", () => {
  const calibration = ConfirmedCalibration.fromNumbers(numericCalibration);
  assert.equal(calibration.calibrate(-100), -100);
  assert.equal(calibration.calibrate(-50), -50);
  assert.equal(calibration.calibrate(0), 0);
  assert.equal(calibration.calibrate(50), 100);
  assert.equal(calibration.calibrate(100), 200);
  assert.equal(calibration.calibrate(-101), null);
  assert.equal(calibration.calibrate(101), null);
  const heights = pressureHeights(numericCalibration.recorder, { heightCorrectionMode: "pressure_calibrated", calibration });
  assert.deepEqual(heights.between(-50, 50, 0.5), { heightM: 25 });
  assert.deepEqual(heights.between(-50, 101, 0.5), { heightM: null, reason: "outside_calibration_range" });
  assert.deepEqual(heights.between(null, 50, 0.5), { heightM: null, reason: "pressure_unavailable" });
  assert.throws(() => heights.between(10, 20, 1.1), RangeError);
});

test("kalibrace odmítne neúplné nebo rozporné dvojice, návrh a nesoulad loggeru", () => {
  const make = (rows) => ConfirmedCalibration.fromNumbers({ ...numericCalibration, rows });
  assert.throws(() => make([{ indicated: 0, etalon: 10 }]), /alespoň dvě/);
  assert.throws(() => make([{ indicated: 0, etalon: 0 }, { indicated: 0, etalon: 1 }]), /přísně růst/);
  assert.throws(() => make([{ indicated: 0, etalon: 0 }, { indicated: 4, etalon: -1 }]), /přísně růst/);
  assert.throws(() => make([{ indicated: 0, etalon: 0 }, { indicated: 4, etalon: NaN }]), /Neplatná číselná/);
  assert.throws(() => make([{ indicated: 0, etalon: 0 }, { indicated: 4, etalon: 7, correction: -3 }]), /Korekce/);
  assert.throws(() => ConfirmedCalibration.fromVerifiedJson({
    schema_version: 1, unit: "m", rows: numericCalibration.rows, status: "draft",
  }, numericCalibration.ref), /ověřený přepis/);
  const calibratedMode = { heightCorrectionMode: "pressure_calibrated" };
  assert.throws(() => pressureHeights(numericCalibration.recorder, calibratedMode), /potvrzená kalibrace/);
  const calibration = ConfirmedCalibration.fromNumbers(numericCalibration);
  assert.throws(() => pressureHeights({ ...numericCalibration.recorder, deviceId: "5CT" },
    { ...calibratedMode, calibration }), /neodpovídá/);
});

test("raw používá přímo tlakové výšky a nepoužitá revize jej neovlivňuje", () => {
  const first = ConfirmedCalibration.fromNumbers(numericCalibration);
  const second = ConfirmedCalibration.fromNumbers({
    ...numericCalibration,
    ref: { ...numericCalibration.ref, revision: 2 },
    rows: [{ indicated: 0, etalon: 0 }, { indicated: 100, etalon: 300 }],
  });
  const recorder = numericCalibration.recorder;
  assert.equal(pressureHeights(recorder).at(-150).heightM, -150);
  assert.deepEqual(pressureHeights(recorder).at(null), { heightM: null, reason: "pressure_unavailable" });
  assert.equal(pressureHeights(recorder, {
    heightCorrectionMode: "pressure_calibrated", calibration: first,
  }).at(50).heightM, 100);
  assert.equal(pressureHeights(recorder, {
    heightCorrectionMode: "pressure_calibrated", calibration: second,
  }).at(50).heightM, 150);
  for (const availableCalibration of [first, second]) {
    const raw = pressureHeights(recorder, { heightCorrectionMode: "pressure_raw", availableCalibration });
    assert.deepEqual(raw.settings, { heightCorrectionMode: "pressure_raw", appliedCalibrationRef: null });
    assert.equal(raw.between(-50, 50, 0.5).heightM, 0);
  }
});

test("geodetika WGS84 funguje pro shodný bod, datovou hranici i antipody", () => {
  const origin = { lat: 0, lon: 0 };
  assert.equal(distanceWgs84M(origin, origin), 0);
  assert.equal(distanceWgs84M({ lat: 90, lon: 0 }, { lat: 90, lon: 150 }), 0);
  const equatorPerDegree = 6378137 * Math.PI / 180;
  const dateLine = distanceWgs84M({ lat: 0, lon: 179.5 }, { lat: 0, lon: -179.5 });
  assert.ok(Math.abs(dateLine - equatorPerDegree) < 1e-6);
  assert.ok(Math.abs(distanceWgs84M(origin, { lat: 0, lon: 90 }) - 90 * equatorPerDegree) < 1e-6);
  assert.ok(Math.abs(distanceWgs84M(origin, { lat: 0, lon: 180 }) - 20_003_931.4586254) < 1e-4);
  assert.throws(() => distanceWgs84M(origin, { lat: 90.1, lon: 0 }), RangeError);
  assert.deepEqual(routeDistancesWgs84([origin]), { legsM: [], totalM: 0 });
});
