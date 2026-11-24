import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ConfirmedCalibration } from "../dist/calibration.js";
import { lineCrossings, observeTurnpoint, describeTurnpoint, turnProof } from "../dist/course-zones.js";
import { evaluateDiamondFlight } from "../dist/evaluation.js";
import { runEvaluationCommand } from "../dist/evaluate-cli.js";
import { gapSummary, positionGapTimes } from "../dist/flight-analysis.js";
import { coveredDuplicatePositionEnds, interpolatedEvidence, isPositionFix } from "../dist/flight-evidence.js";
import { importIgc } from "../dist/igc.js";
import { diamondDistance, ruleDocuments, rulesAtEvaluation } from "../dist/m3-rules.js";
import { pressureHeights } from "../dist/pressure.js";

const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root));
const readJson = async (path) => JSON.parse((await read(path)).toString("utf8"));
const time = "2026-11-22T15:00:00.000Z";
const input = (overrides = {}) => ({
  id: "test-m3", evaluationAsOf: time, coreVersion: "test",
  selections: { release: null, endFixIndex: null, distanceOrigin: null,
    course: { turnpointOrder: [1, 2], startId: null, finishId: null } },
  ...overrides,
});
const releaseChoice = (fixIndex) => ({
  fixIndex, status: "manual_override", source: "user", note: "Volba referenčního fixu pro test.",
});
const near = (actual, expected, tolerance) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, actual + " ≈ " + expected);

const baseline = await readJson("fixtures/expected-559vfap1.json");
const scoring = await readJson("fixtures/rules/sc3-2025-diamond-distance-559vfap1.json");
const sample = await importIgc(await read(baseline.sources.igc));
const calibration = ConfirmedCalibration.fromVerifiedJson(await readJson("fixtures/calibration-FAP-2023.json"),
  { id: "FAP-2023", revision: 1 });
const corrected = { heightCorrectionMode: "pressure_calibrated", calibration };
const fixAt = (clock) => sample.fixes.find((fix) => fix.time?.clockUtc === clock).index;
const sampleSelections = {
  release: releaseChoice(fixAt(scoring.inputs.manual_release_reference_utc)),
  endFixIndex: fixAt(baseline.reference_selections.events.find(({ event }) => event === "landing").time),
  distanceOrigin: { kind: "release" },
  course: { turnpointOrder: [1, 2], startId: null, finishId: null },
};

test("referenční let nezávisle najde VBT, OB a KBT a spočítá podmíněnou vzdálenost", () => {
  const result = evaluateDiamondFlight(sample, input({ selections: sampleSelections, heightSelection: corrected }));
  const claim = result.claims[0];
  const { selected } = claim.course;
  const independent = baseline.independently_detected;
  for (const [actual, expected] of [
    [selected.start.evidence, independent.start_crossing_after_reference_release],
    [selected.finish.evidence, independent.first_finish_crossing_after_both_turnpoints],
  ]) {
    assert.equal(actual.before.lineNumber, expected.before_igc_line);
    assert.equal(actual.after.lineNumber, expected.after_igc_line);
    near(actual.fraction, expected.fraction, 0.00001);
    near(actual.heightM, expected.calibrated_m, 0.00001);
  }
  selected.turnpoints.forEach((turn, index) => {
    const expected = independent.turnpoints[index];
    assert.equal(turn.firstCylinderFix.clockUtc, expected.first_inside_fix);
    assert.equal(turn.closestFix.clockUtc, expected.closest_fix);
    near(turn.closestFix.distanceM, expected.closest_distance_m, 0.01);
    assert.equal(turn.selectedZone, "cylinder");
    assert.equal(turn.firstSectorEntry, null);
  });
  assert.ok(claim.course.startCandidates.some((candidate) => candidate.eligibility === "before_release"));
  assert.ok(claim.course.finishCandidates.some((candidate) => candidate.eligibility === "before_required_turnpoints"));
  near(claim.calculation.correctedDistanceM, scoring.expected.official_distance_m, 0.001);
  assert.equal(claim.calculation.zoneDeductionM, scoring.expected.zone_deduction_m);
  assert.equal(claim.calculation.heightLossDeductionM, scoring.expected.height_loss_deduction_m);
  assert.equal(claim.calculation.numericalDistanceConditionMet, true);
  assert.equal(claim.calculationStatus, "local_rules_only");
  assert.equal(claim.satisfaction, "undetermined");
  assert.equal(claim.evidence.signature.status, "not_performed");
  assert.equal(claim.evidence.calibration.status, "applied_certificate_not_verified");
  assert.equal(claim.evidence.formalAcceptance, "not_determined");
  assert.equal(result.rules.policy, "latest_at_evaluation");

  assert.deepEqual(result.statistics.heights.maximum.map(({ clockUtc }) => clockUtc),
    independent.maximum_pressure_height.all_equal_fix_times);
  near(result.statistics.gain.gainM, independent.maximum_gain_after_reference_release.calibrated_gain_m, 1e-6);
  assert.equal(result.statistics.gain.selected.low.clockUtc, independent.maximum_gain_after_reference_release.low_time);
  assert.equal(result.statistics.farthest.candidates[0].lineNumber, independent.farthest_fix.igc_line);
  near(result.statistics.farthest.distanceM, independent.farthest_fix.from_reference_release_km * 1_000, 0.001);
  assert.equal(result.release.selected.evidence.clockUtc, "08:59:18");
  assert.equal(result.release.proposals.logger[0].evidence.clockUtc, "08:59:02");
  assert.ok(result.release.proposals.manoeuvres.some(({ samples, evidence, metrics }) =>
    samples.some(({ speedMps, pressureRawM }) => speedMps > 0 && pressureRawM !== null) &&
    evidence.elapsedSeconds < samples.at(-1).elapsedSeconds && metrics.turnDeg >= 50));
});

test("jiné deklarované pořadí a pozdější konec lze zvolit bez změny originálu", () => {
  const raw = evaluateDiamondFlight(sample, input({ selections: sampleSelections }));
  const candidates = raw.claims[0].course.finishCandidates;
  const later = candidates.filter(({ eligibility }) => eligibility === "eligible").at(-1);
  const manual = evaluateDiamondFlight(sample, input({
    selections: { ...sampleSelections, course: { ...sampleSelections.course, finishId: later.id } },
  }));
  assert.equal(manual.claims[0].course.selected.finish.id, later.id);
  assert.equal(manual.claims[0].course.selected.finish.status, "manual_override");
  assert.equal(manual.claims[0].calculationStatus, "raw_analysis_only");
  assert.equal(manual.appliedCalibrationRef, null);
  const early = candidates.find(({ eligibility }) => eligibility === "before_required_turnpoints");
  const premature = evaluateDiamondFlight(sample, input({
    selections: { ...sampleSelections, course: { ...sampleSelections.course, finishId: early.id } },
  }));
  assert.equal(premature.claims[0].course.status, "selected_sequence_unavailable");
  assert.equal(premature.claims[0].course.selected, null);
  assert.equal(premature.claims[0].course.finishCandidates.find(({ id }) => id === later.id).eligibility, "eligible");
  const reverse = evaluateDiamondFlight(sample, input({
    selections: { ...sampleSelections, course: { ...sampleSelections.course, turnpointOrder: [2, 1] } },
  }));
  assert.deepEqual(reverse.originalDeclaration, sample.originalDeclaration);
  assert.deepEqual(reverse.claims[0].course.route.slice(1, 3).map(({ name }) => name), ["JABLUNKOV", "VELKE PORICI"]);
  assert.notEqual(reverse.claims[0].course.status, "unsupported");
  assert.equal(reverse.claims[0].satisfaction, "undetermined");
});

function igcCoordinates(lat, lon) {
  return formatCoordinate(lat, 2) + (lat < 0 ? "S" : "N") +
    formatCoordinate(lon, 3) + (lon < 0 ? "W" : "E");
}

function formatCoordinate(value, degreeDigits) {
  const total = Math.round(Math.abs(value) * 60_000);
  return String(Math.floor(total / 60_000)).padStart(degreeDigits, "0") + String(total % 60_000).padStart(5, "0");
}

function igcFix(clock, lat, lon, pressure = 400, quality = "A") {
  const altitude = pressure === null ? "     " : pressure < 0
    ? "-" + String(-pressure).padStart(4, "0") : String(pressure).padStart(5, "0");
  return "B" + clock + igcCoordinates(lat, lon) + quality + altitude + "00800";
}

const synthetic = (fixes, declaration = []) =>
  importIgc(Buffer.from(["ALXVFAP", "HFDTE090525", "HFFTYFRTYPE:LXNAV,LX9050PF", ...declaration, ...fixes].join("\r\n")));
const declaration = (points) => [
  "C090525070000000000000102",
  "C0000000N00000000E",
  ...points.map(([lat, lon, label]) => "C" + igcCoordinates(lat, lon) + label),
  "C0000000N00000000E",
];
const openRoute = declaration([[49, 16, "START"], [49, 16.02, "PRVNI"], [49.02, 16.02, "DRUHY"], [49.02, 16, "CIL"]]);
const clockAt = (seconds) => new Date(Date.UTC(2025, 4, 9, 8, 0, seconds)).toISOString().slice(11, 19).replaceAll(":", "");

test("po dřívějším vstupu do válce lze pro stejný OB použít pozdější sektor", async () => {
  const coords = [
    [49, 15.999], [49, 16.002], [49.001, 16.019], [48.993, 16.028],
    [49.018, 16.019], [49.02, 16.003], [49.02, 15.998],
  ];
  const flight = await synthetic(coords.map(([lat, lon], i) => igcFix(clockAt(i * 30), lat, lon)), openRoute);
  const selections = { ...input().selections, release: releaseChoice(0) };
  const result = evaluateDiamondFlight(flight, input({ selections }));
  const { selected } = result.claims[0].course;
  assert.equal(selected.turnpoints[0].firstCylinderFix.fixIndex, 2);
  assert.equal(selected.turnpoints[0].firstSectorFix.fixIndex, 3);
  assert.equal(selected.turnpoints[0].selectedZone, "sector");
  assert.equal(selected.turnpoints[1].selectedZone, "cylinder");
  assert.equal(result.claims[0].calculation.zoneDeductionM, 1_000);
});

test("válec lze protnout mezi vnějšími fixy, spojnice přes mezeru zůstane nejistá", async () => {
  for (const [clock, quality, expectProof] of [["080002", null, true], ["080101", null, false], ["080002", "V", false]]) {
    const flight = await synthetic([
      igcFix("080000", 0, -0.007),
      ...(quality ? [igcFix("080001", 0, 0, 400, quality)] : []),
      igcFix(clock, 0, 0.007),
    ]);
    const heights = pressureHeights(flight.recorder);
    const zone = observeTurnpoint(flight.fixes.filter(isPositionFix), { center: { lat: 0, lon: 0 }, forwardAzimuthDeg: 0 });
    const proof = turnProof(zone, -1, 70, "cylinder");
    const result = describeTurnpoint(zone, -1, 70, proof, heights);
    assert.equal(result.firstCylinderFix, null);
    assert.equal(result.selected?.kind === "interpolated", expectProof);
    assert.equal(result.uncertainSegments.some(({ zone }) => zone === "cylinder"), !expectProof);
  }
});

test("průnik válcem překročí časovou duplicitu, skutečný výpadek zůstane nejistý", async () => {
  for (const [duplicate, proven] of [
    [igcFix("080000", 0, 0, null, "V"), true],
    [igcFix("080002", 0, 0, 500, "V"), true],
    [igcFix("080001", 0, 0, null, "V"), false],
    ["B080002", false],
  ]) {
    const flight = await synthetic([igcFix("080000", 0, -0.007), duplicate, igcFix("080002", 0, 0.007)]);
    const positions = flight.fixes.filter(isPositionFix);
    const heights = pressureHeights(flight.recorder);
    const observation = observeTurnpoint(positions, { center: { lat: 0, lon: 0 }, forwardAzimuthDeg: 0 }, undefined,
      undefined, coveredDuplicatePositionEnds(positions, flight.fixes));
    const proof = turnProof(observation, -1, 3, "cylinder");
    assert.equal(proof !== null, proven);
    if (!proof) assert.ok(observation.uncertain.some(({ reasons }) => reasons.includes("gap_or_missing_fix")));
    else assert.equal(describeTurnpoint(observation, -1, 3, proof, heights).selected.after.fixIndex, 2);
  }
});

test("kopie krajního fixu nemění neověřený průlet přes skutečný výpadek polohy", async () => {
  const before = igcFix("080000", 0, -0.007);
  const after = igcFix("080020", 0, 0.007);
  const missing = igcFix("080008", 0, 0, null, "V");
  for (const rows of [[before, missing, after], [before, missing, before, after], [before, after, missing, after]]) {
    const flight = await synthetic(rows);
    const positions = flight.fixes.filter(isPositionFix);
    const gaps = gapSummary(positions, flight.fixes);
    assert.equal(gaps.repeatedShortGaps, false);
    assert.equal(gaps.shortGaps.length, 1);
    const times = positionGapTimes(gaps);
    const covered = coveredDuplicatePositionEnds(positions, flight.fixes);
    const frame = { center: { lat: 0, lon: 0 }, forwardAzimuthDeg: 90 };
    const [crossing] = lineCrossings(positions, frame, "start", pressureHeights(flight.recorder), times, undefined, covered);
    assert.deepEqual(crossing.reviewReasons, ["gap_or_missing_fix"]);
    const turn = observeTurnpoint(positions, frame, times, undefined, covered);
    assert.equal(turnProof(turn, -1, 21, "cylinder"), null);
    assert.ok(turn.uncertain.some(({ reasons }) => reasons.includes("gap_or_missing_fix")));
  }
});

test("páska rozlišuje dotyk, směr a šířku, průlet přes půlnoc má správné UTC", async () => {
  const flight = await synthetic([
    igcFix("235955", 0, -0.004), igcFix("235956", 0, 0), igcFix("235957", 0, -0.004),
    igcFix("235958", 0.007, -0.004), igcFix("235959", 0.007, 0.004),
    igcFix("000000", 0, -0.004), igcFix("000002", 0, 0.004),
  ]);
  const crossings = lineCrossings(flight.fixes.filter(isPositionFix),
    { center: { lat: 0, lon: 0 }, forwardAzimuthDeg: 90 }, "start", pressureHeights(flight.recorder));
  assert.equal(crossings.length, 1);
  assert.equal(crossings[0].evidence.timestampUtc, "2025-05-10T00:00:01.000Z");
  assert.equal(crossings[0].evidence.elapsedSeconds, 6);
  near(crossings[0].evidence.fraction, 0.5, 1e-9);
  assert.equal(crossings[0].needsReview, false);
});

test("spojnice u protilehlého bodu neprokáže průlet vzdálenou páskou ani zónou", async () => {
  const flight = await synthetic([
    igcFix("080000", -0.0005, -179.9995), igcFix("080010", 0.0005, 179.9995),
  ]);
  const positions = flight.fixes.filter(isPositionFix);
  const frame = { center: { lat: 0, lon: 0 }, forwardAzimuthDeg: 0 };
  const heights = pressureHeights(flight.recorder);
  assert.equal(lineCrossings(positions, frame, "start", heights).length, 0);
  const observation = observeTurnpoint(positions, frame);
  assert.equal(turnProof(observation, -1, 11), null);
  const evidence = describeTurnpoint(observation, -1, 11, null, heights);
  assert.ok(evidence.uncertainSegments.some(({ zone, reasons }) =>
    zone === "sector" && reasons.includes("projection_ambiguity")));
  assert.equal(evidence.firstCylinderEntry, null);
});

test("rozporné polohy ve stejné sekundě se nezapočítají jako jistý důkaz", async () => {
  for (const duplicate of [-0.006, 0.001]) {
    const flight = await synthetic([
      igcFix("080000", -0.006, 0), igcFix("080001", 0.001, 0),
      igcFix("080001", duplicate, 0), igcFix("080002", -0.006, 0),
    ]);
    const positions = flight.fixes.filter(isPositionFix);
    const heights = pressureHeights(flight.recorder);
    const frame = { center: { lat: 0, lon: 0 }, forwardAzimuthDeg: 0 };
    const conflict = duplicate < 0;
    const [line] = lineCrossings(positions, frame, "start", heights);
    assert.equal(line.needsReview, conflict);
    assert.equal(line.reviewReasons.includes("conflicting_duplicate_position"), conflict);
    const observation = observeTurnpoint(positions, frame);
    assert.equal(turnProof(observation, -1, 3, "cylinder") === null, conflict);
    const evidence = describeTurnpoint(observation, -1, 3, null, heights);
    assert.equal(evidence.uncertainFixes.some(({ reason }) => reason === "conflicting_duplicate_position"), conflict);
  }
});

test("identická duplicita na pásce neznehodnotí doklad správného směru", async () => {
  const atLine = igcFix("080001", 0, 0);
  const flight = await synthetic([
    igcFix("080000", -0.005, 0), atLine, atLine, igcFix("080002", 0.005, 0),
  ]);
  const crossings = lineCrossings(flight.fixes.filter(isPositionFix),
    { center: { lat: 0, lon: 0 }, forwardAzimuthDeg: 0 }, "start", pressureHeights(flight.recorder));
  assert.equal(crossings.length, 1);
  assert.equal(crossings[0].evidence.elapsedSeconds, 1);
  assert.equal(crossings[0].directionAfter.elapsedSeconds, 2);
  assert.equal(crossings[0].needsReview, false);
});

test("směr průletu musí být doložen před ručně zvoleným koncem úseku", async () => {
  const route = declaration([[0, 0, "START"], [0, 0.03, "PRVNI"], [0.03, 0.03, "DRUHY"], [0.03, 0, "CIL"]]);
  const coords = [
    [0, 0, -0.002], [5, 0, 0.002], [15, -0.001, 0.028], [25, 0.028, 0.031],
    [35, 0.03, 0.002], [40, 0.03, 0], [41, 0.03, 0], [44, 0.03, -0.002],
  ];
  const flight = await synthetic(coords.map(([t, lat, lon]) => igcFix(clockAt(t), lat, lon)), route);
  const selections = { ...input().selections, release: releaseChoice(0), endFixIndex: 5 };
  const earlyEnd = evaluateDiamondFlight(flight, input({ selections })).claims[0].course;
  assert.equal(earlyEnd.selected, null);
  assert.equal(earlyEnd.finishCandidates[0].eligibility, "after_end");
  assert.equal(earlyEnd.finishCandidates[0].directionAfter.fixIndex, 7);
  const laterEnd = evaluateDiamondFlight(flight, input({ selections: { ...selections, endFixIndex: 7 } })).claims[0].course;
  assert.equal(laterEnd.status, "sequence_found");
  assert.equal(laterEnd.selected.finish.evidence.elapsedSeconds, 40);
});

test("shodná poloha s rozpornými tlaky umožní geometrii a zadrží výškový výsledek", async () => {
  const coords = [
    [0, 49, 15.999, 400], [30, 49, 16.002, 400], [30, 49, 16.002, 900],
    [60, 49.001, 16.019, 500], [90, 49.018, 16.019, 600],
    [120, 49.02, 16.003, 600], [150, 49.02, 15.998, 600],
  ];
  const flight = await synthetic(coords.map(([t, lat, lon, pressure]) => igcFix(clockAt(t), lat, lon, pressure)), openRoute);
  const selections = { ...input().selections, release: releaseChoice(0) };
  const claim = evaluateDiamondFlight(flight, input({ selections })).claims[0];
  assert.equal(claim.course.status, "sequence_found");
  assert.equal(claim.calculationStatus, "height_time_ambiguity");
  assert.deepEqual(claim.evidence.heightRecordConflicts.map(({ pressureRawM }) => pressureRawM), [400, 900]);
  assert.equal(claim.calculation, null);
});

test("nejasná půlnoc v hodnoceném úseku zůstane označená u výpočtu", async () => {
  const coords = [
    ["235958", 49, 15.999], ["000000", 49, 15.999], ["235959", 49, 15.999],
    ["000001", 49, 15.999], ["000002", 49, 16.002], ["000010", 49.001, 16.019],
    ["000020", 49.018, 16.019], ["000030", 49.02, 16.003], ["000040", 49.02, 15.998],
  ];
  const flight = await synthetic(coords.map(([t, lat, lon]) => igcFix(t, lat, lon)), openRoute);
  const selections = { ...input().selections, release: releaseChoice(0) };
  const claim = evaluateDiamondFlight(flight, input({ selections })).claims[0];
  assert.equal(claim.course.status, "sequence_found");
  assert.equal(claim.calculationStatus, "time_ambiguity");
  assert.equal(claim.evidence.continuity.ambiguousDays.length, 1);
  assert.equal(claim.satisfaction, "undetermined");
});

test("při výpadku polohy zůstane tlaková kontinuita a při výpadku tlaku chybí profilová výška", async () => {
  const flight = await synthetic([
    igcFix("080000", 49, 15.999, 300), igcFix("080035", 49, 15.999, 320, "V"),
    igcFix("080110", 49, 16.002, 400), igcFix("080111", 49, 16.003, null),
  ], openRoute);
  const statistics = evaluateDiamondFlight(flight, input({
    selections: { ...input().selections, release: releaseChoice(0) },
  })).statistics;
  assert.equal(statistics.continuity.position.longGaps.length, 1);
  assert.equal(statistics.continuity.pressure.longGaps.length, 0);
  assert.equal(statistics.continuity.pressure.sampleCount, 3);
  assert.equal(statistics.coverage.missingPressure, 1);
  assert.equal(statistics.heights.maximum[0].heightM, 400);
  const proof = interpolatedEvidence(flight.fixes[2], flight.fixes[3], 0.5, pressureHeights(flight.recorder));
  assert.equal(proof.heightM, null);
  assert.equal(proof.gnssM, 800);
});

test("opakované kratší výpadky vyžádají posouzení, pravidelná pomalejší kadence projde", async () => {
  const sparseBursts = Array.from({ length: 12 }, (_, i) => [60 * i, 60 * i + 1]).flat();
  const regular = Array.from({ length: 24 }, (_, i) => 59 * i);
  for (const [clockValues, review] of [[sparseBursts, true], [regular, false]]) {
    const flight = await synthetic(clockValues.map((t) => igcFix(clockAt(t), 49, 16)));
    const result = evaluateDiamondFlight(flight, input());
    assert.equal(result.claims[0].evidence.continuity.status, review ? "review_required" : "not_verified");
    for (const channel of Object.values(result.statistics.continuity)) {
      assert.equal(channel.cadenceSeconds, review ? 1 : 59);
      assert.equal(channel.longGaps.length, 0);
      assert.equal(channel.shortGaps.length, review ? 11 : 0);
      if (review) assert.equal(channel.shortGaps[0].seconds, 59);
    }
  }
});

test("průlety ve spojnicích opakovaných 59sekundových mezer zůstávají k posouzení", async () => {
  const coords = [[49, 15.999], [49, 16.002], [49.001, 16.019], [49.018, 16.019], [49.02, 16.003], [49.02, 15.998]];
  const flight = await synthetic(coords.flatMap(([lat, lon], i) => [
    igcFix(clockAt(60 * i), lat, lon), igcFix(clockAt(60 * i + 1), lat, lon),
  ]), openRoute);
  const selections = { ...input().selections, release: releaseChoice(0) };
  const claim = evaluateDiamondFlight(flight, input({ selections })).claims[0];
  assert.equal(claim.evidence.continuity.status, "review_required");
  assert.equal(claim.course.selected, null);
  for (const candidates of [claim.course.startCandidates, claim.course.finishCandidates]) {
    assert.ok(candidates.some(({ eligibility, reviewReasons }) =>
      eligibility === "needs_gap_review" && reviewReasons.includes("repeated_short_gap")));
  }
  assert.ok(claim.course.incompleteObservations[0].firstCylinderFix);
  assert.equal(claim.calculation, null);
});

test("průlet přes kalibrační uzel interpoluje výšky už přepočtených fixů", async () => {
  const flight = await synthetic([igcFix("080000", 0, -0.001, 400), igcFix("080001", 0, 0.001, 600)]);
  const proof = interpolatedEvidence(flight.fixes[0], flight.fixes[1], 0.5, pressureHeights(flight.recorder, corrected));
  const expected = (400 * 500 / 496 + (500 + (600 - 496) * 500 / (998 - 496))) / 2;
  near(proof.heightM, expected, 1e-9);
  assert.notEqual(proof.heightM, calibration.calibrate(500));
  assert.equal(proof.pressureRawM, 500);
});

test("ověření pravidel rozlišuje účinnost, nedostupnou sadu a nové vydání", () => {
  const documents = ruleDocuments.map(({ id, sha256 }) => ({ id, sha256 }));
  const files = Object.fromEntries(documents.map(({ id, sha256 }) => [id, sha256]));
  const matching = { checkedAt: "2026-11-22T14:00:00Z", source: "https://www.fai.org/page/documents-0", documents };
  assert.equal(rulesAtEvaluation(time, files).status, "freshness_unverified");
  assert.equal(rulesAtEvaluation(time, files, matching).status, "verified_current");
  assert.equal(rulesAtEvaluation(time, {}, matching).status, "implementation_pending");
  assert.equal(rulesAtEvaluation(time, files, { ...matching, checkedAt: "2026-11-21T14:00:00Z" }).status,
    "freshness_unverified");
  assert.equal(rulesAtEvaluation(time, files, {
    ...matching, documents: [{ ...documents[0], sha256: "b".repeat(64) }, ...documents.slice(1)],
  }).status, "update_required");
  const conflicting = { ...matching, documents: [{ ...documents[0], sha256: "b".repeat(64) }, ...documents.slice(1)] };
  assert.equal(rulesAtEvaluation("2026-11-23T01:00:00Z", files, conflicting).status, "update_required");
  assert.equal(rulesAtEvaluation("2026-11-21T23:59:59Z", files, conflicting).status, "freshness_unverified");
});

test("nová revize zachová poslední kontrolu pravidel bez potvrzení aktuálnosti", async () => {
  const flight = await synthetic([igcFix("080000", 49, 16)]);
  const documents = ruleDocuments.map(({ id, sha256 }) => ({ id, sha256 }));
  const localRuleFiles = Object.fromEntries(documents.map(({ id, sha256 }) => [id, sha256]));
  const check = { checkedAt: "2026-11-22T14:00:00Z", source: "https://www.fai.org/page/documents-0", documents };
  const first = evaluateDiamondFlight(flight, input({ localRuleFiles, rulesCheck: check }));
  assert.equal(first.rules.status, "verified_current");
  for (const evaluationAsOf of ["2026-11-22T16:00:00Z", "2026-11-23T08:00:00Z"]) {
    const next = evaluateDiamondFlight(flight, input({ localRuleFiles, evaluationAsOf, previous: first }));
    assert.equal(next.rules.status, "freshness_unverified");
    assert.equal(next.rules.checkOrigin, "previous_evaluation");
    assert.equal(next.rules.rulesCheckedAt, check.checkedAt);
    assert.equal(next.rules.source, check.source);
    assert.deepEqual(next.rules.checkedDocuments, documents);
  }
});

test("budoucí datum kontroly pravidel se neukládá ani nepřebírá ze starého archivu", async () => {
  const flight = await synthetic([igcFix("080000", 49, 16)]);
  const documents = ruleDocuments.map(({ id, sha256 }) => ({ id, sha256 }));
  const localRuleFiles = Object.fromEntries(documents.map(({ id, sha256 }) => [id, sha256]));
  const check = { checkedAt: "2026-11-22T16:00:00Z", source: "https://www.fai.org/page/documents-0", documents };
  const first = evaluateDiamondFlight(flight, input({ localRuleFiles, rulesCheck: check }));
  assert.equal(first.rules.status, "freshness_unverified");
  assert.equal(first.rules.rulesCheckedAt, null);
  assert.equal(first.rules.source, null);
  assert.equal(first.rules.checkOrigin, null);
  assert.deepEqual(first.rules.checkedDocuments, []);

  const legacy = { ...first, rules: { ...first.rules, rulesCheckedAt: check.checkedAt, source: check.source,
    checkOrigin: "this_evaluation", method: "manual", checkedDocuments: documents } };
  const validCheck = { ...check, checkedAt: "2026-11-22T14:30:00Z" };
  const next = evaluateDiamondFlight(flight, input({
    evaluationAsOf: "2026-11-22T15:30:00Z", localRuleFiles, rulesCheck: validCheck, previous: legacy,
  }));
  assert.equal(next.rules.status, "verified_current");
  assert.equal(next.rules.rulesCheckedAt, validCheck.checkedAt);
  assert.equal(next.rules.checkOrigin, "this_evaluation");

  const later = evaluateDiamondFlight(flight, input({
    evaluationAsOf: "2026-11-22T17:00:00Z", localRuleFiles, previous: legacy,
  }));
  assert.equal(later.rules.status, "freshness_unverified");
  assert.equal(later.rules.rulesCheckedAt, null);
  assert.equal(legacy.rules.rulesCheckedAt, check.checkedAt);

  const keepValid = evaluateDiamondFlight(flight, input({
    evaluationAsOf: "2026-11-22T15:45:00Z", localRuleFiles, rulesCheck: check, previous: next,
  }));
  assert.equal(keepValid.rules.status, "freshness_unverified");
  assert.equal(keepValid.rules.rulesCheckedAt, validCheck.checkedAt);
  assert.equal(keepValid.rules.checkOrigin, "previous_evaluation");
});

test("srážky rozlišují 1000 m, 1001 m, 100 km a hranici nároku bez zaokrouhlení", () => {
  assert.equal(diamondDistance(501_000, 1, 2000, 1000).heightLossDeductionM, 0);
  assert.equal(diamondDistance(501_000, 1, 2001, 1000).heightLossDeductionM, 100);
  const short = diamondDistance(100_000, 0, 2001, 1000);
  assert.equal(short.heightLossDeductionM, 0);
  assert.equal(short.heightLimitMet, false);
  assert.equal(short.correctedDistanceM, null);
  assert.equal(diamondDistance(500_999.9, 1, 2000, 1000).numericalDistanceConditionMet, false);
  assert.equal(diamondDistance(501_000, 1, 2000, 1000).numericalDistanceConditionMet, true);
});

test("archiv zachová režim a nová revize zaznamená změnu bez přepsání původního JSON", async () => {
  const folder = await mkdtemp(join(tmpdir(), "igc-m3-test-"));
  try {
    const cal = fileURLToPath(new URL("fixtures/calibration-FAP-2023.json", root));
    const p1 = join(folder, "first.json");
    const p2 = join(folder, "second.json");
    const rulesCheck = join(folder, "rules.json");
    await writeFile(rulesCheck, JSON.stringify({
      checkedAt: new Date().toISOString(), source: "https://www.fai.org/page/documents-0",
      documents: ruleDocuments.map(({ id, sha256 }, index) => ({ id, sha256: index === 0 ? "b".repeat(64) : sha256 })),
    }));
    const execute = (...args) => runEvaluationCommand(args);
    await execute("--reference", "--mode", "pressure_calibrated", "--calibration", cal, "--rules-check", rulesCheck, "--write", p1);
    const first = await readFile(p1, "utf8");
    const opened = await execute("--reference", "--open", p1);
    assert.equal(opened + "\n", first);
    await execute("--reference", "--previous", p1, "--mode", "pressure_raw", "--write", p2);
    const second = JSON.parse(await readFile(p2, "utf8"));
    assert.equal(second.id, JSON.parse(first).id);
    assert.equal(second.revision, 2);
    assert.equal(second.previousRevision, 1);
    assert.equal(second.appliedCalibrationRef, null);
    assert.equal(second.rules.status, "update_required");
    assert.ok(second.history[0].changes.some(({ field }) => field === "heightCorrectionMode"));
    await assert.rejects(execute("--reference", "--previous", p1, "--mode", "pressure_raw", "--write", p1), /EEXIST/);
    assert.equal(await readFile(p1, "utf8"), first);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
