import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ConfirmedCalibration } from "../dist/calibration.js";
import { lineCrossings, observeTurnpoint, describeTurnpoint, preferRecordedTurnSequence, turnEvidence, turnProof } from "../dist/course-zones.js";
import { evaluateDiamondFlight, evaluationCoreVersion } from "../dist/evaluation.js";
import { readEvaluationArchive } from "../dist/evaluation-archive.js";
import { withEvent } from "../dist/evaluation-events.js";
import { runEvaluationCommand } from "../dist/evaluate-cli.js";
import { fixMetrics } from "../dist/fix-metrics.js";
import { gapSummary, positionGapTimes } from "../dist/flight-analysis.js";
import { coveredDuplicatePositionEnds, interpolatedEvidence, isPositionFix } from "../dist/flight-evidence.js";
import { importIgc } from "../dist/igc.js";
import { diamondDistance } from "../dist/m3-rules.js";
import { pressureHeights } from "../dist/pressure.js";
import { calculatePerformancePreview } from "../dist/performance-preview.js";
import { performancePresentation } from "../dist/performance-presentation.js";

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
    assert.equal(turn.selected.kind, "recorded");
    assert.equal(turn.selected.clockUtc, expected.first_inside_fix);
    assert.equal(turn.firstSectorEntry, null);
  });
  assert.ok(claim.course.startCandidates.some((candidate) => candidate.eligibility === "before_release"));
  assert.ok(claim.course.finishCandidates.some((candidate) => candidate.eligibility === "before_required_turnpoints"));
  near(claim.calculation.correctedDistanceM, scoring.expected.official_distance_m, 0.001);
  assert.equal(claim.calculation.zoneDeductionM, scoring.expected.zone_deduction_m);
  assert.equal(claim.calculation.heightLossDeductionM, scoring.expected.height_loss_deduction_m);
  assert.equal(claim.calculation.numericalDistanceConditionMet, true);
  assert.equal(claim.calculationStatus, "conditional");
  assert.equal(claim.satisfaction, "undetermined");
  assert.equal(claim.evidence.signature.status, "not_performed");
  assert.equal(claim.evidence.calibration.status, "applied_certificate_not_verified");
  assert.equal(claim.evidence.formalAcceptance, "not_determined");
  assert.equal(result.rules.policy, "implemented_editions");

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

test("výpočet bez kalibrace zobrazí splněné převýšení i pod rezervou 100 m", async () => {
  const evaluated = async (gain, end) => {
    const flight = await synthetic([igcFix("080000", 49, 16, 400), igcFix("080010", 49, 16.001, 400 + gain),
      igcFix("080020", 49, 16.002, 400 + gain)]);
    const selections = withEvent(withEvent(input().selections, "release", 0), "end", end);
    return evaluateDiamondFlight(flight, input({ selections })).performances.claims.find(({ id }) => id === "silver_height");
  };
  for (const [gain, expected, warning] of [[960, "not_satisfied", true], [1000, "satisfied", true],
    [1099, "satisfied", true], [1100, "satisfied", false]]) {
    const claim = await evaluated(gain, 2);
    assert.equal(claim.actual, gain);
    assert.equal(claim.satisfaction, "undetermined");
    assert.equal(claim.evidence.calibration.status, "not_applied");
    assert.deepEqual(performancePresentation(claim), {
      status: expected, withoutCalibration: true, calibrationRecommended: warning, missingInputs: [],
    });
  }
  const blocked = await evaluated(1040, null);
  assert.equal(blocked.numericalConditionMet, true);
  assert.equal(performancePresentation(blocked).status, "undetermined");
  const incomplete = await evaluated(960, null);
  assert.equal(performancePresentation(incomplete).status, "undetermined");
});

test("starší hodnocení zobrazí výsledek průkazně krátké stříbrné vzdálenosti bez kalibrace", async () => {
  const flight = await synthetic(Array.from({ length: 9 }, (_, index) => igcFix(clockAt(index * 5), 49, 16 + index * 0.0001)));
  let selections = withEvent(input().selections, "rollStart", 0);
  selections = withEvent(selections, "release", 1);
  selections = withEvent(selections, "end", 8);
  const { claims } = evaluateDiamondFlight(flight, input({ selections })).performances;
  const claim = claims.find(({ id }) => id === "silver_distance");
  const { calculationBlockers, ...legacy } = claim;
  assert.deepEqual(calculationBlockers, []);
  assert.equal(legacy.numericalConditionMet, false);
  assert.equal(legacy.searchCoverage.complete, true);
  assert.ok(legacy.reasons.includes("Cílový fix je blíže než 50 km od začátku rozjezdu."));
  assert.equal(performancePresentation(legacy).status, "not_satisfied");
  assert.equal(performancePresentation({ ...legacy, reasons: [...legacy.reasons, "Chybí zvolené vypnutí."] }).status, "undetermined");
});

test("náhled obsahuje statistiky a dosažení OB i bez dokončené deklarované trati", async () => {
  const route = declaration([[49, 16, "START"], [49, 16.02, "PRVNI"], [49.02, 16.02, "DRUHY"],
    [49.02, 16.08, "TRETI"], [49.04, 16, "CIL"]]);
  route[0] = route[0].replace(/02$/, "03");
  const fixes = [
    igcFix("080000", 49, 15.998, 400), igcFix("080005", 49, 16.001, 440),
    igcFix("080010", 49, 16.018, 500), igcFix("080015", 49, 16.019, 650),
    igcFix("080020", 49, 16.020, 850), igcFix("080025", 49.001, 16.018, 900),
  ];
  const flight = await synthetic(fixes, [...route, "LLXV::SOARINGBEGIN:1,20250509080000"]);
  const result = evaluateDiamondFlight(flight, input({ coreVersion: evaluationCoreVersion,
    selections: { ...input().selections, distanceOrigin: { kind: "release" } } }));
  const preview = calculatePerformancePreview(flight, result, null);
  assert.equal(result.statistics.gain, null);
  assert.equal(preview.statistics.gain.gainM, 500);
  assert.ok(preview.statistics.farthest.candidates[0]);
  assert.equal(preview.course.selected, null);
  assert.equal(preview.course.incompleteObservations.length, 3);
  assert.ok(preview.course.incompleteObservations[0].firstCylinderEntry);
  assert.equal(preview.course.incompleteObservations[1].firstCylinderEntry, null);
});

test("zvolené přistání omezí statistiku i dosažení OB po potvrzení", async () => {
  const fixes = [
    igcFix("080000", 49, 15.998, 400), igcFix("080005", 49, 16.001, 400), igcFix("080010", 49, 16.003, 450),
    igcFix("080020", 49, 16.005, 500), igcFix("080025", 49, 16.019, 900), igcFix("080030", 49, 16.02, 1500),
  ];
  const flight = await synthetic(fixes, openRoute);
  const selections = withEvent(withEvent({ ...input().selections, distanceOrigin: { kind: "release" } }, "release", 1), "landing", 3);
  const result = evaluateDiamondFlight(flight, input({ selections, coreVersion: evaluationCoreVersion }));
  assert.ok(calculatePerformancePreview(flight, result, null) === null);
  assert.equal(result.statistics.gain.gainM, 100);
  assert.equal(result.statistics.farthest.candidates[0].clockUtc, "08:00:20");
  assert.equal(result.claims[0].course.incompleteObservations[0].firstCylinderEntry, null);
});

function approachTrack({ sound = true, height = true, gap = false, secondRelease = false,
  speedScale = 1, conflictingSecond, reverseConflict = false, taxi = false, twoApproaches = false, cadence = 1 } = {}) {
  let distance = 0;
  const length = twoApproaches ? 166 : cadence > 1 ? 111 : taxi ? 90 : 81;
  const release = cadence > 1 ? 2 * cadence : 24;
  return synthetic(Array.from({ length }, (_, elapsed) => {
    const t = twoApproaches ? elapsed % 85 : elapsed;
    const speed = t <= 12 ? 0 : Math.max(0, 25 - Math.max(0, t - 49) * 2.1);
    distance += taxi && t >= 64 && t <= 73 ? 5 : speedScale * speed;
    if (elapsed % cadence !== 0) return [];
    const pressure = t < 20 ? 399 : t <= 35 ? 455 : Math.max(400, 455 - (t - 35) * 4);
    const noise = t >= 51 && t <= (cadence > 1 ? 78 : 55) ? "290" : "004";
    const lon = 16 + distance / 73_100;
    const fix = igcFix(clockAt(elapsed), 49, lon, height ? pressure : null, gap && t === 53 ? "V" : "A") + noise;
    if (t !== conflictingSecond) return [fix];
    const conflict = igcFix(clockAt(elapsed), 49, lon, 500) + "004";
    return reverseConflict ? [conflict, fix] : [fix, conflict];
  }).flat(), [...(sound ? ["I013638ENL"] : []), "LLXV::SOARINGBEGIN:1,20250509" + clockAt(release),
    ...(secondRelease ? ["LLXV::SOARINGBEGIN:2,20250509080040"] : [])]);
}

test("návrhy vstupují do předběžného výpočtu a hodnocení až po potvrzení", async () => {
  const flight = await approachTrack();
  const options = input({ coreVersion: evaluationCoreVersion });
  const initial = evaluateDiamondFlight(flight, options);
  const indices = (kind) => initial.eventProposals[kind].map(({ evidence }) => evidence.fixIndex);
  assert.deepEqual(indices("rollStart"), [12]);
  assert.deepEqual(indices("landing"), [51]);
  assert.deepEqual(indices("end"), [51, 80]);
  assert.match(initial.eventProposals.landing[0].note, /ENL/);
  assert.equal(initial.release.selected, null);
  assert.equal(initial.performances.rollStart, null);
  assert.equal(initial.performances.landing, null);
  assert.equal(initial.end, null);
  const preview = calculatePerformancePreview(flight, initial, null);
  assert.deepEqual(preview.assumptions.map(({ kind, evidence }) => [kind, evidence.fixIndex]),
    [["rollStart", 12], ["release", 24], ["landing", 51]]);
  assert.equal(preview.results.claims.find(({ id }) => id === "silver_duration").actual, 27);
  assert.equal(initial.performances.claims.find(({ id }) => id === "silver_duration").actual, null);
  assert.equal(readEvaluationArchive(JSON.stringify(initial), flight.sha256).preview, undefined);

  const selections = withEvent(withEvent(withEvent(initial.selections, "rollStart", 12, "confirmed"),
    "landing", 51, "confirmed"), "end", 51, "confirmed");
  const updated = evaluateDiamondFlight(flight, { ...options, previous: initial,
    selections: withEvent(selections, "release", 24, "confirmed") });
  assert.equal(updated.performances.rollStart.fixIndex, 12);
  assert.equal(updated.performances.landing.fixIndex, 51);
  assert.equal(updated.end.status, "confirmed");
  assert.equal(calculatePerformancePreview(flight, updated, null), null);
  assert.deepEqual(readEvaluationArchive(JSON.stringify(updated), flight.sha256).selections.confirmedEvents,
    { rollStart: 12, landing: 51, end: 51 });
  const outsideProposal = withEvent(initial.selections, "rollStart", 13, "confirmed");
  assert.throws(() => evaluateDiamondFlight(flight, input({ selections: outsideProposal })), /z návrhů události/);
  const movedRelease = evaluateDiamondFlight(flight, input({
    previous: updated, selections: withEvent(updated.selections, "release", 10),
  }));
  assert.equal(movedRelease.performances.rollStart.fixIndex, 12);
  assert.equal(movedRelease.selections.confirmedEvents.rollStart, undefined);
  const wrong = { ...updated, selections: { ...updated.selections, confirmedEvents: { rollStart: 60 } } };
  assert.throws(() => readEvaluationArchive(JSON.stringify(wrong), flight.sha256), /potvrzení uložené události/);
  assert.equal(withEvent(selections, "rollStart", 13).confirmedEvents.rollStart, undefined);
});

test("přistání lze odhadnout bez ENL, výpadek před zastavením se nepřemostí", async () => {
  for (const height of [true, false]) {
    const flight = await approachTrack({ sound: false, height });
    const result = evaluateDiamondFlight(flight, input());
    const [landing] = result.eventProposals.landing;
    assert.ok(landing.evidence.fixIndex >= 49 && landing.evidence.fixIndex < 55);
    assert.match(landing.note, height ? /ustálené tlakové výšky/ : /Chybí srovnatelná tlaková výška/);
    const laterRelease = evaluateDiamondFlight(flight, input({
      selections: withEvent(result.selections, "release", 60),
    }));
    assert.deepEqual(laterRelease.eventProposals.landing, []);
  }
  const interrupted = evaluateDiamondFlight(await approachTrack({ gap: true }), input());
  assert.deepEqual(interrupted.eventProposals.landing, []);
});

test("ENL pomůže bez tlaku a nižší rychlost vůči zemi nevyloučí doložené přistání", async () => {
  const noPressure = evaluateDiamondFlight(await approachTrack({ height: false }), input());
  const candidate = noPressure.eventProposals.landing[0];
  assert.equal(candidate.evidence.fixIndex, 51);
  assert.match(candidate.note, /ENL.*Chybí srovnatelná tlaková výška/);

  const headwind = evaluateDiamondFlight(await approachTrack({ speedScale: 0.35 }), input());
  assert.ok(headwind.eventProposals.landing[0].evidence.fixIndex < 59);
});

test("pořadí rozporných tlaků a ENL ve stejné sekundě nemění navržený čas dotyku", async () => {
  const options = { conflictingSecond: 51 };
  const proposal = async (reverseConflict) =>
    evaluateDiamondFlight(await approachTrack({ ...options, reverseConflict }), input()).eventProposals.landing[0];
  const [forward, reverse] = await Promise.all([proposal(false), proposal(true)]);
  assert.equal(forward.evidence.elapsedSeconds, reverse.evidence.elapsedSeconds);
  assert.equal(forward.note, reverse.note);
  assert.notEqual(forward.evidence.clockUtc, "08:00:51");
});

test("návrh vypnutí respektuje zvolený rozjezd a konec", async () => {
  const flight = await approachTrack({ secondRelease: true });
  const options = input({ coreVersion: evaluationCoreVersion });
  const rollSelected = withEvent(options.selections, "rollStart", 30);
  const previewFor = (selections) => calculatePerformancePreview(flight, evaluateDiamondFlight(flight, { ...options, selections }), null);
  assert.equal(previewFor(rollSelected).assumptions.find(({ kind }) => kind === "release").evidence.fixIndex, 40);
  const fallback = previewFor(withEvent(rollSelected, "end", 39)).assumptions.find(({ kind }) => kind === "release");
  assert.ok(fallback.evidence.fixIndex > 30 && fallback.evidence.fixIndex < 39);
  assert.ok(previewFor(withEvent(rollSelected, "end", 31)) === null);
});

test("krátké zpomalení a další pojíždění před stáním neposune navržený dotyk", async () => {
  const flight = await approachTrack({ taxi: true });
  const result = evaluateDiamondFlight(flight, input());
  assert.deepEqual(result.eventProposals.landing.map(({ evidence }) => evidence.clockUtc), ["08:00:51"]);
});

test("pravidelná pomalejší kadence zachová návrh přistání", async () => {
  for (const cadence of [10, 12, 15]) {
    const flight = await approachTrack({ cadence });
    const result = evaluateDiamondFlight(flight, input());
    const [landing] = result.eventProposals.landing;
    assert.ok(landing?.evidence.elapsedSeconds >= 49 && landing.evidence.elapsedSeconds <= 65,
      "kadence " + cadence + " s, návrh " + landing?.evidence.clockUtc);
  }
});

test("zpomalování přerušené návratem na přibližovací rychlost neoznačí dotyk", async () => {
  let distance = 0;
  const fixes = Array.from({ length: 101 }, (_, t) => {
    const approaching = t >= 40 && t <= 51 ? 20 : 25;
    distance += t < 13 ? 0 : t >= 65 ? Math.max(0, 25 - (t - 64) * 2.1) : approaching;
    const pressure = t < 20 ? 400 : t < 40 ? 460 : t < 65 ? 408 : 400;
    const noise = t >= 65 && t <= 70 ? "290" : "004";
    return igcFix(clockAt(t), 49, 16 + distance / 73_100, pressure) + noise;
  });
  const flight = await synthetic(fixes, ["I013638ENL", "LLXV::SOARINGBEGIN:1,20250509080024"]);
  const result = evaluateDiamondFlight(flight, input());
  assert.deepEqual(result.eventProposals.landing.map(({ evidence }) => evidence.clockUtc), ["08:01:05"]);
});

test("po výběru druhého přistání předběžný výpočet nepoužije první dotyk", async () => {
  const flight = await approachTrack({ twoApproaches: true });
  const inputChoices = input({ coreVersion: evaluationCoreVersion });
  const selections = withEvent(withEvent(withEvent(inputChoices.selections, "rollStart", 12),
    "release", 24), "landing", 136);
  const result = evaluateDiamondFlight(flight, { ...inputChoices, selections });
  assert.deepEqual(result.eventProposals.landing.map(({ evidence }) => evidence.clockUtc), ["08:00:51", "08:02:16"]);
  assert.equal(result.eventProposals.end[0].evidence.clockUtc, "08:02:16");
  assert.ok(calculatePerformancePreview(flight, result, null) === null);
  assert.equal(result.performances.claims.find(({ id }) => id === "silver_duration").actual, 112);
});

test("údaje fixu používají uplynulý čas, zvolenou výšku a souvislé okno 60 sekund", async () => {
  const times = Array.from({ length: 21 }, (_, i) => i * 4);
  const flight = await synthetic(times.map((t) => igcFix(clockAt(t), 49, 16 + t * 0.0001, 400 + t * 2)));
  const recorded = flight.fixes[18];
  const height = (fix) => fix.pressureM / 2 + 100;
  const metrics = fixMetrics(flight.fixes, recorded, height);
  assert.ok(metrics.groundSpeedKmh > 25 && metrics.groundSpeedKmh < 28);
  assert.equal(metrics.varioMps, 1);
  assert.equal(metrics.vario60Mps, 1);
  assert.equal(fixMetrics(flight.fixes, flight.fixes[10], height).vario60Mps, null);
  const partial = fixMetrics(flight.fixes, recorded, (fix) => fix.index === 3 ? null : fix.pressureM);
  assert.equal(partial.varioMps, 2);
  assert.equal(partial.vario60Mps, null);
});

test("rozpor ve stejné sekundě zadrží jen dotčenou veličinu v barogramu", async () => {
  const makeFixes = () => Array.from({ length: 74 }, (_, t) => igcFix(clockAt(t), 49, 16 + t * 0.0001, 400 + t));
  const withDifferentPosition = makeFixes();
  withDifferentPosition.splice(71, 0, igcFix(clockAt(70), 49, 16.012, 470));
  const positionConflict = await synthetic(withDifferentPosition);
  for (const index of [70, 71, 72]) {
    assert.deepEqual(fixMetrics(positionConflict.fixes, positionConflict.fixes[index], (fix) => fix.pressureM),
      { groundSpeedKmh: null, varioMps: 1, vario60Mps: 1 });
  }
  const withDifferentPressure = makeFixes();
  withDifferentPressure.splice(71, 0, igcFix(clockAt(70), 49, 16.007, 483));
  const pressureConflict = await synthetic(withDifferentPressure);
  for (const index of [70, 71, 72]) {
    const metrics = fixMetrics(pressureConflict.fixes, pressureConflict.fixes[index], (fix) => fix.pressureM);
    assert.ok(metrics.groundSpeedKmh > 25);
    assert.equal(metrics.varioMps, null);
    assert.equal(metrics.vario60Mps, null);
  }
});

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
  assert.equal(selected.turnpoints[0].selected.fixIndex, 3);
  assert.equal(selected.turnpoints[1].selectedZone, "cylinder");
  assert.equal(result.claims[0].calculation.zoneDeductionM, 1_000);
});

test("fix uvnitř válce má přednost, pokud lze doložit následující OB", async () => {
  for (const [lastLon, firstKind] of [[-0.01, "interpolated"], [0.01, "recorded"]]) {
    const flight = await synthetic([[0, -0.01], [2, 0.01], [4, 0], [6, lastLon]]
      .map(([t, lon]) => igcFix(clockAt(t), 0, lon)));
    const zones = [0, 0.01].map((lon) => observeTurnpoint(flight.fixes.filter(isPositionFix), {
      center: { lat: 0, lon }, forwardAzimuthDeg: 0, sectorAvailable: false,
    }));
    const first = turnProof(zones[0], -1, 7, "cylinder");
    const second = turnProof(zones[1], first.time, 7, "cylinder");
    const selected = preferRecordedTurnSequence(zones.map((zone) => [zone]), [first, second], -1, 7);
    const heights = pressureHeights(flight.recorder);
    const points = selected.map((point, i) => turnEvidence(zones[i], point, heights));
    assert.equal(points[0].kind, firstKind);
    assert.equal(points[1].kind, "recorded");
    if (firstKind === "recorded") {
      assert.equal(points[0].fixIndex, 2);
      assert.equal(points[1].fixIndex, 3);
    } else {
      assert.equal(points[0].before.fixIndex, 0);
      assert.equal(points[0].after.fixIndex, 1);
      assert.equal(points[1].fixIndex, 1);
    }
  }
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

test("při rozporných fixech na pásce se prověří obě polohy a výpadek zůstane k posouzení", async () => {
  const near = igcFix("080001", 0, -0.003);
  const far = igcFix("080001", 0.02, -0.003);
  const frame = { center: { lat: 0, lon: 0 }, forwardAzimuthDeg: 90 };
  for (const [first, second] of [[near, far], [far, near]]) {
    for (const [after, realGap] of [["080003", false], ["080103", true]]) {
      const flight = await synthetic([igcFix("080000", 0, -0.004), first, second, igcFix(after, 0, 0.003)]);
      const positions = flight.fixes.filter(isPositionFix);
      const covered = coveredDuplicatePositionEnds(positions, flight.fixes);
      const pts = lineCrossings(positions, frame, "finish", pressureHeights(flight.recorder),
        positionGapTimes(gapSummary(positions, flight.fixes)), undefined, covered, flight.fixes);
      assert.ok(pts.every(({ needsReview }) => needsReview));
      const local = pts.filter(({ reviewReasons }) => reviewReasons.length === 1 && reviewReasons[0] === "conflicting_duplicate_position");
      assert.equal(local.length, realGap ? 0 : 1);
      if (!realGap) assert.equal(local[0].evidence.before.raw, near);
    }
  }
});

test("směr po dotyku pásky zůstane k posouzení při obou pořadích rozporného fixu", async () => {
  const before = igcFix("080002", 0, -0.001);
  const after = igcFix("080002", 0, 0.001);
  for (const pair of [[before, after], [after, before]]) {
    const flight = await synthetic([
      igcFix("080000", 0, -0.001), igcFix("080001", 0, 0), ...pair, igcFix("080003", 0, 0.001),
    ]);
    const positions = flight.fixes.filter(isPositionFix);
    const crossings = lineCrossings(positions, { center: { lat: 0, lon: 0 }, forwardAzimuthDeg: 90 }, "start",
      pressureHeights(flight.recorder), undefined, undefined, coveredDuplicatePositionEnds(positions, flight.fixes), flight.fixes);
    const touch = crossings.find(({ evidence }) => evidence.elapsedSeconds === 1);
    assert.equal(touch.directionAfter.raw, after);
    assert.deepEqual(touch.reviewReasons, ["conflicting_duplicate_position"]);
  }
});

test("druhý fix v čase dotyku pásky sám nedokládá následný směr", async () => {
  const touch = igcFix("080001", 0, 0);
  const after = igcFix("080001", 0, 0.001);
  for (const pair of [[touch, after], [after, touch]]) {
    const flight = await synthetic([igcFix("080000", 0, -0.001), ...pair, igcFix("080002", 0, -0.001)]);
    const positions = flight.fixes.filter(isPositionFix);
    const frame = { center: { lat: 0, lon: 0 }, forwardAzimuthDeg: 90 };
    const crossings = lineCrossings(positions, frame, "start", pressureHeights(flight.recorder),
      undefined, undefined, coveredDuplicatePositionEnds(positions, flight.fixes), flight.fixes);
    assert.equal(crossings.length, 1);
    assert.equal(crossings[0].needsReview, true);
    assert.equal(crossings[0].evidence.after.raw, after);
    assert.equal(crossings[0].directionAfter, null);
  }
});

test("stejná výška a prokázaná posloupnost u obou fixů cílové pásky zachovají výpočet pro Excel", async () => {
  const route = declaration([[0, 0, "START"], [0, 0.03, "PRVNI"], [0.03, 0.03, "DRUHY"], [0.03, 0, "CIL"]]);
  const base = [[0, 0, -0.002], [5, 0, 0.002], [15, -0.001, 0.028], [25, 0.028, 0.031]];
  const candidates = [[35, 0.03, 0.002], [35, 0.03, 0.004]];
  for (const afterHeight of [400, 300]) {
    async function scored(fixes) {
      const rows = [...base, ...fixes, [40, 0.03, -0.002, afterHeight]];
      const flight = await synthetic(rows.map(([t, lat, lon, height]) => igcFix(clockAt(t), lat, lon, height)), route);
      return evaluateDiamondFlight(flight, input({ selections: { ...input().selections, release: releaseChoice(0) } })).claims[0];
    }
    const alone = await Promise.all(candidates.map((fix) => scored([fix])));
    const worst = Math.min(...alone.map(({ course }) => course.selected.finish.evidence.heightM));
    for (const fixes of [candidates, [...candidates].reverse()]) {
      const claim = await scored(fixes);
      assert.equal(claim.course.status, "sequence_found");
      assert.equal(claim.course.selected.finish.evidence.heightM, worst);
      assert.equal(claim.calculationStatus, "raw_analysis_only");
      assert.equal(claim.course.finishCandidates.filter(({ eligibility }) => eligibility === "eligible").length, 1);
    }
  }
});

test("tlakový rozsah zahrne fix použitý k interpolaci výšky až za cílovou páskou", async () => {
  const route = declaration([[0, 0, "START"], [0, 0.03, "PRVNI"], [0.03, 0.03, "DRUHY"], [0.03, 0, "CIL"]]);
  const rows = [[0, 0, -0.002], [5, 0, 0.002], [15, -0.001, 0.028], [25, 0.028, 0.031], [35, 0.03, 0.002]];
  const selections = { ...input().selections, release: releaseChoice(0) };
  for (const [pressure, status] of [[14999, "raw_analysis_only"], [15000, "altitude_scope_unsupported"]]) {
    const flight = await synthetic([...rows.map(([t, lat, lon]) => igcFix(clockAt(t), lat, lon)),
      igcFix(clockAt(40), 0.03, -0.002, pressure)], route);
    const claim = evaluateDiamondFlight(flight, input({ selections })).claims[0];
    assert.equal(claim.course.status, "sequence_found");
    assert.ok(claim.course.selected.finish.evidence.heightM < 15_000);
    assert.equal(claim.calculationStatus, status);
  }
});

test("tlakový rozsah uvnitř průletů nezávisí na pořadí výškového fixu", async () => {
  const route = declaration([[0, 0, "START"], [0, 0.03, "PRVNI"], [0.03, 0.03, "DRUHY"], [0.03, 0, "CIL"]]);
  const rows = [[0, 0, -0.002], [5, 0, 0.002], [15, -0.001, 0.028], [25, 0.028, 0.031], [35, 0.03, 0.002], [40, 0.03, -0.002]];
  const selections = { ...input().selections, release: releaseChoice(0) };
  for (const [pressure, status] of [[14999, "raw_analysis_only"], [15100, "altitude_scope_unsupported"]]) {
    const peak = [30, 0.03, 0.02, pressure];
    for (const track of [[...rows.slice(0, 4), peak, ...rows.slice(4)], [...rows, peak]]) {
      const flight = await synthetic([...track, [45, 0.03, -0.006]].map(([t, lat, lon, h]) => igcFix(clockAt(t), lat, lon, h)), route);
      const claim = evaluateDiamondFlight(flight, input({ selections })).claims[0];
      assert.equal(claim.course.status, "sequence_found");
      assert.equal(claim.calculationStatus, status);
    }
  }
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
      eligibility === "needs_gap_review" && reviewReasons.includes("short_gap")));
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

test("použitá vydání pravidel nezávisí na dni nového hodnocení", async () => {
  const flight = await synthetic([igcFix("080000", 49, 16)]);
  const registry = await readJson("references/rules/registry.json");
  const first = evaluateDiamondFlight(flight, input());
  const next = evaluateDiamondFlight(flight, input({ previous: first, evaluationAsOf: "2026-12-01T09:00:00Z" }));
  assert.equal(next.rules.policy, "implemented_editions");
  assert.deepEqual(next.rules, first.rules);
  assert.deepEqual(next.rules.documents.map(({ id, sha256 }) => ({ id, sha256 })),
    registry.documents.map(({ id, sha256 }) => ({ id, sha256 })));
  assert.equal("rulesCheckedAt" in next.rules, false);
  assert.deepEqual(readEvaluationArchive(JSON.stringify(next), flight.sha256).rules, next.rules);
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
    const execute = (...args) => runEvaluationCommand(args);
    await execute("--reference", "--mode", "pressure_calibrated", "--calibration", cal, "--write", p1);
    const current = JSON.parse(await readFile(p1, "utf8"));
    assert.equal(current.rules.policy, "implemented_editions");
    const olderEdition = { ...current.rules.documents[0], id: "SC3-2024", edition: "2024 Edition" };
    const legacy = { ...current, coreVersion: "m6-10", rules: {
      ...current.rules, policy: "latest_at_evaluation", status: "update_required", rulesCheckedAt: current.evaluationAsOf,
      method: "manual", checkOrigin: "this_evaluation", source: "https://www.fai.org/page/documents-0",
      documents: [olderEdition, ...current.rules.documents.slice(1)],
      checkedDocuments: current.rules.documents.map(({ id, sha256 }) => ({ id, sha256 })),
    } };
    const first = JSON.stringify(legacy, null, 2) + "\n";
    await writeFile(p1, first);
    const opened = await execute("--reference", "--open", p1);
    assert.equal(opened + "\n", first);
    assert.equal(JSON.parse(opened).rules.documents[0].edition, "2024 Edition");
    await execute("--reference", "--previous", p1, "--mode", "pressure_raw", "--write", p2);
    const second = JSON.parse(await readFile(p2, "utf8"));
    assert.equal(second.id, JSON.parse(first).id);
    assert.equal(second.revision, 2);
    assert.equal(second.previousRevision, 1);
    assert.equal(second.appliedCalibrationRef, null);
    assert.deepEqual(second.rules, current.rules);
    assert.ok(second.history[0].changes.some(({ field }) => field === "heightCorrectionMode"));
    await assert.rejects(execute("--reference", "--previous", p1, "--mode", "pressure_raw", "--write", p1), /EEXIST/);
    assert.equal(await readFile(p1, "utf8"), first);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
