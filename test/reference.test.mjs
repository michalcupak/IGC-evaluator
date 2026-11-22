import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { ConfirmedCalibration } from "../dist/calibration.js";
import { runInspectionCommand } from "../dist/cli.js";
import { routeDistancesWgs84 } from "../dist/geodesy.js";
import { hasUsablePosition, importIgc } from "../dist/igc.js";
import { pressureHeights } from "../dist/pressure.js";

const project = new URL("../", import.meta.url);
const load = (path) => readFile(new URL(path, project));
const loadJson = async (path) => JSON.parse((await load(path)).toString("utf8"));
const [expected, calibrationJson] = await Promise.all([
  loadJson("fixtures/expected-559vfap1.json"),
  loadJson("fixtures/calibration-FAP-2023.json"),
]);
const bytes = await load(expected.sources.igc);
const flight = await importIgc(bytes);
const revision = { id: "FAP-2023", revision: 1 };
const calibration = ConfirmedCalibration.fromVerifiedJson(calibrationJson, revision);
const raw = pressureHeights(flight.recorder);
const calibrated = pressureHeights(flight.recorder, { heightCorrectionMode: "pressure_calibrated", calibration });
const byTime = new Map(flight.fixes.map((fix) => [fix.time?.clockUtc, fix]));

function closeTo(actual, reference, tolerance) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - reference) <= tolerance,
    'Očekáváno ' + reference + ' ± ' + tolerance + ', získáno ' + actual);
}

function compareFixFacts(igc, facts) {
  assert.equal(igc.flightDate, facts.flight_date);
  assert.equal(igc.lineCount, facts.all_line_count ?? facts.line_count);
  assert.equal(igc.fixes.length, facts.b_fix_count);
  assert.equal(igc.fixes.filter(hasUsablePosition).length, facts.valid_a_fix_count);
  assert.equal(igc.fixes.filter((fix) => fix.quality === "V").length, facts.invalid_v_fix_count);
  assert.equal(igc.fixes[0].time.clockUtc, facts.first_fix);
  assert.equal(igc.fixes.at(-1).time.clockUtc, facts.last_fix);
}

function verifyAsset(data, file) {
  assert.equal(data.byteLength, file.size_bytes, file.path);
  assert.equal(createHash("sha256").update(data).digest("hex"), file.sha256, file.path);
}

test("559vfap1 zachovává původní bajty, identitu loggeru a 23 366 platných fixů", () => {
  assert.equal(flight.sha256, expected.sources.igc_sha256);
  assert.deepEqual(Buffer.from(flight.originalBytes), bytes);
  compareFixFacts(flight, expected.parser);
  assert.equal(flight.recorder.manufacturer, expected.parser.manufacturer);
  assert.equal(flight.recorder.model, expected.parser.recorder_type);
  assert.equal(flight.recorder.deviceId, expected.parser.device_id);
  assert.equal(flight.recorder.firmware, expected.parser.firmware);
  assert.equal(flight.gliderId, expected.parser.glider_id);
  assert.ok(flight.signature.records.length > 0);
  assert.equal(flight.signature.validation, expected.parser.g_signature_validation);
  const intervals = {};
  for (const { time } of flight.fixes.slice(1)) {
    const seconds = time.intervalSeconds;
    intervals[seconds] = (intervals[seconds] ?? 0) + 1;
  }
  assert.deepEqual(intervals, expected.parser.interval_counts_seconds);
});

test("deklarované body pocházejí z C-záznamů a ramena mají očekávané délky WGS84", () => {
  const { route, turnpointCount, points } = flight.originalDeclaration;
  assert.equal(turnpointCount, 2);
  assert.equal(points[0].coordinates, null);
  assert.equal(points.at(-1).coordinates, null);
  assert.equal(route.length, expected.declared_route.length);
  assert.ok(flight.comments.some(({ raw }) => raw.startsWith("LLXV::SOARINGBEGIN")));
  for (const [index, { role, name, lat, lon }] of expected.declared_route.entries()) {
    assert.equal(route[index].role, role.replace(/_\d+$/, ""));
    assert.equal(route[index].name, name);
    closeTo(route[index].coordinates.lat, lat, 1e-12);
    closeTo(route[index].coordinates.lon, lon, 1e-12);
  }
  const { legsM, totalM } = routeDistancesWgs84(route.map(({ coordinates }) => coordinates));
  const toleranceKm = expected.comparison_tolerances.geodesic_distance_km;
  assert.equal(legsM.length, expected.declared_distances.leg_distances_km.length);
  legsM.forEach((metres, index) =>
    closeTo(metres / 1000, expected.declared_distances.leg_distances_km[index], toleranceKm));
  closeTo(totalM / 1000, expected.declared_distances.sum_km, toleranceKm);
});

test("výchozí raw i výslovně zapnutá FAP kalibrace reprodukují výšky vybraných fixů", () => {
  assert.deepEqual(raw.settings, { heightCorrectionMode: "pressure_raw", appliedCalibrationRef: null });
  assert.deepEqual(calibrated.settings, {
    heightCorrectionMode: "pressure_calibrated",
    appliedCalibrationRef: { ...revision, sourceSha256: calibrationJson.source_sha256 },
  });
  assert.deepEqual(calibration.rows.map(({ indicated, etalon }) => [indicated, etalon]),
    expected.calibration.pairs_indicated_etalon_m);
  for (const selection of expected.reference_selections.events) {
    const fix = byTime.get(selection.time);
    assert.ok(fix, selection.time);
    assert.equal(fix.pressureM, selection.pressure_m);
    assert.deepEqual(raw.at(fix.pressureM), { heightM: selection.pressure_m });
    closeTo(calibrated.at(fix.pressureM).heightM, selection.calibrated_m,
      expected.comparison_tolerances.calibration_height_m);
  }
});

test("pro zadané dvojice fixů a zadaný zlomek souhlasí interpolované výšky pásek", () => {
  const reference = expected.independently_detected;
  for (const crossing of [reference.start_crossing_after_reference_release, reference.first_finish_crossing_after_both_turnpoints]) {
    const before = byTime.get(crossing.before_fix);
    const after = byTime.get(crossing.after_fix);
    assert.equal(before.lineNumber, crossing.before_igc_line);
    assert.equal(after.lineNumber, crossing.after_igc_line);
    assert.equal(after.index, before.index + 1);
    const tolerance = expected.comparison_tolerances.interpolated_height_m;
    closeTo(raw.between(before.pressureM, after.pressureM, crossing.fraction).heightM, crossing.pressure_m, tolerance);
    closeTo(calibrated.between(before.pressureM, after.pressureM, crossing.fraction).heightM, crossing.calibrated_m, tolerance);
  }
});

test("CLI pro oba režimy označuje vypnutí 08:59:18 jako ruční výběr", async () => {
  const inspect = async (args) => JSON.parse(await runInspectionCommand(args));
  const [defaultOutput, correctedOutput] = await Promise.all([
    inspect(["--calibration", "soubor-ktery-neexistuje.json"]),
    inspect(["--mode", "pressure_calibrated", "--calibration", "fixtures/calibration-FAP-2023.json"]),
  ]);
  for (const output of [defaultOutput, correctedOutput]) {
    assert.equal(output.sha256, expected.sources.igc_sha256);
    assert.equal(output.validPositionFixCount, 23_366);
    const release = output.referenceSelections.find(({ event }) => event === "release");
    assert.equal(release.selectionSource, "manual_reference");
    assert.equal(release.timeUtc, expected.reference_selections.release_assumption_for_dependent_checks);
    assert.equal(release.pressureM, 831);
  }
  assert.equal(defaultOutput.heightCorrectionMode, "pressure_raw");
  assert.equal(defaultOutput.appliedCalibrationRef, null);
  assert.equal(correctedOutput.heightCorrectionMode, "pressure_calibrated");
  assert.deepEqual(defaultOutput.declaredDistancesWgs84, correctedOutput.declaredDistancesWgs84);
  const release = (output) => output.referenceSelections.find(({ event }) => event === "release");
  assert.equal(release(defaultOutput).heightM, 831);
  closeTo(release(correctedOutput).heightM, 833.6653386454184, 1e-6);
  await assert.rejects(runInspectionCommand(["--mode", "pressure_calibrated"]), /zadejte ověřený přepis/);
});

test("původní soubory ze zdrojového manifestu odpovídají kontrolním součtům", async () => {
  const { files } = await loadJson("references/source-manifest.json");
  for (const file of files) verifyAsset(await load(file.path), file);
});

const { cases: registeredCases } = await loadJson("references/cases/index.json");
for (const entry of registeredCases) {
  test("kontrolní součty a fakta z IGC pro " + entry.id, async () => {
    const files = [entry.legacy_workbook, entry.legacy_template, entry.calibration_document].filter(Boolean);
    for (const file of files) verifyAsset(await load(file.path), file);
    const fixture = await loadJson(entry.igc_facts_fixture);
    for (const recording of entry.recordings) {
      const data = await load(recording.path);
      verifyAsset(data, recording);
      const parsed = await importIgc(data);
      const facts = fixture.parser ?? fixture.recordings.find(({ source }) => source.path === recording.path);
      assert.equal(parsed.sha256, facts.source?.sha256 ?? fixture.sources.igc_sha256);
      assert.equal(parsed.recorder.deviceId, recording.device_id);
      compareFixFacts(parsed, facts);
      assert.ok(parsed.originalDeclaration);
      if (facts.invalid_v_fix_count > 0) {
        assert.ok(parsed.fixes.find((fix) => fix.quality === "V" && fix.pressureM !== null));
      }
    }
  });
}
