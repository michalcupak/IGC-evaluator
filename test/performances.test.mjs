import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { ConfirmedCalibration } from "../dist/calibration.js";
import { readEvaluationArchive } from "../dist/evaluation-archive.js";
import { evaluateDiamondFlight } from "../dist/evaluation.js";
import { importIgc } from "../dist/igc.js";
import { ruleDocuments } from "../dist/m3-rules.js";
import { distanceScore } from "../dist/performance-distance.js";

const asOf = "2026-11-23T12:00:00Z";
const localRuleFiles = Object.fromEntries(ruleDocuments.map(({ id, sha256 }) => [id, sha256]));
const syntheticRulesCheck = {
  checkedAt: asOf, source: "https://www.fai.org/page/documents-0",
  documents: ruleDocuments.map(({ id, sha256 }) => ({ id, sha256 })),
};

function coordinate(degrees, digits) {
  const minutes = Math.round(Math.abs(degrees) * 60_000);
  return String(Math.floor(minutes / 60_000)).padStart(digits, "0") + String(minutes % 60_000).padStart(5, "0");
}

function location(lat, lon) {
  return coordinate(lat, 2) + (lat < 0 ? "S" : "N") + coordinate(lon, 3) + (lon < 0 ? "W" : "E");
}

function igc(fixes, route) {
  const declaration = route ? [
    "C0905250700000000000001" + String(route.length - 2).padStart(2, "0"),
    "C0000000N00000000E",
    ...route.map(([lat, lon], i) => "C" + location(lat, lon) + "BOD" + i),
    "C0000000N00000000E",
  ] : [];
  return importIgc(Buffer.from([
    "ALXVFAP", "HFDTE090525", "HFFTYFRTYPE:LXNAV,LX9050PF", ...declaration,
    ...fixes.map(([seconds, lon, pressure, gnss = 800, lat = 0, quality = "A"]) => {
      const time = new Date(Date.UTC(2025, 4, 9, 0, 0, seconds)).toISOString().slice(11, 19).replaceAll(":", "");
      const height = (n) => n === null ? "     " : String(n).padStart(5, "0");
      return "B" + time + location(lat, lon) + quality + height(pressure) + height(gnss);
    }),
  ].join("\r\n")));
}

function calibration(date = "2023-02-17") {
  return {
    heightCorrectionMode: "pressure_calibrated",
    calibration: ConfirmedCalibration.fromNumbers({
      ref: { id: "FAP-test", revision: 1, sourceSha256: "a".repeat(64) },
      recorder: { manufacturer: "LXNAV", model: "LX9050PF", deviceId: "FAP" },
      serial: "test", date, unit: "m", rows: [{ indicated: 0, etalon: 0 }, { indicated: 6500, etalon: 6500 }],
    }),
  };
}

function evaluate(flight, { release = 1, end = flight.fixes.length - 1, roll = null, landing = null, gnss = false, chosen = {},
  heights = calibration(), verified = true, previous, legacyFinish = null } = {}) {
  return evaluateDiamondFlight(flight, {
    id: "m6-test", evaluationAsOf: asOf, coreVersion: "m6-test", previous,
    selections: {
      release: release === null ? null : { status: "manual_override", source: "user", fixIndex: release, note: "Testovací důkaz." },
      endFixIndex: end, distanceOrigin: null, course: { turnpointOrder: [1, 2], startId: null, finishId: legacyFinish },
      performances: { rollStartFixIndex: roll, landingFixIndex: landing, gnssPositionRecorder: gnss, finishFixIndices: chosen },
    },
    heightSelection: heights, localRuleFiles, rulesCheck: verified ? syntheticRulesCheck : undefined,
  });
}

const claim = (snapshot, id) => snapshot.performances.claims.find((item) => item.id === id);
const eqMetres = 111_319.49079327357;
const near = (actual, expected, tolerance) => assert.ok(Math.abs(actual - expected) < tolerance, actual + " ≈ " + expected);

function withUnusableDuplicates(fixes, before) {
  return fixes.flatMap((fix, index) => {
    if (index === 0 || index === fixes.length - 1) return [fix];
    const duplicate = [fix[0], 0, null, null, 0, "V"];
    return before ? [duplicate, fix] : [fix, duplicate];
  });
}

test("stříbro hledá cíl splňující obě vzdálenosti a výškovou mez", async () => {
  const flight = await igc([
    [28800, 0.30, 300], [28830, 0, 1100],
    [28860, 0.60, 1100], // Dost od vypnutí, ale jen 33 km od rozjezdu.
    [28890, -0.48, 500], // Dost od obou, s nepřípustnou ztrátou 600 m.
    [28920, -0.47, 900], // Vítěz navzdory kratší vzdálenosti.
  ]);
  const onlyOne = claim(evaluate(flight, { roll: 0, end: 2 }), "silver_distance");
  assert.equal(onlyOne.numericalConditionMet, false);
  assert.equal(onlyOne.satisfaction, "not_satisfied");
  near(onlyOne.variants[0].distanceFromRollM, 0.30 * eqMetres, 0.01);
  const both = claim(evaluate(flight, { roll: 0 }), "silver_distance");
  assert.equal(both.satisfaction, "satisfied");
  assert.equal(both.points.at(-1).evidence.fixIndex, 4);
  near(both.actual, 0.47 * eqMetres, 0.01);
  near(both.variants[0].distanceFromRollM, 0.77 * eqMetres, 0.01);
  assert.equal(claim(evaluate(flight), "silver_distance").satisfaction, "undetermined");
});

test("vytrvalost přes půlnoc a převýšení mají vlastní dvojice, po změně vypnutí zůstávají volby nároků", async () => {
  const fixes = Array.from({ length: 302 }, (_, i) => [84600 + 60 * i, 0.1 + 0.001 * i,
    i === 0 ? 5800 : i === 10 ? 1000 : i === 150 ? 4200 : i === 250 ? 800 : 1300]);
  const flight = await igc(fixes);
  const snapshot = evaluate(flight, { roll: 0, chosen: { diamond_distance: 200 } });
  assert.equal(snapshot.performances.claims.length, 10);
  assert.equal(snapshot.performances.pilotHistory, "unknown");
  const duration = claim(snapshot, "silver_duration");
  assert.equal(duration.actual, 18000);
  assert.equal(duration.satisfaction, "satisfied");
  assert.equal(duration.evidence.declaration.status, "exempt");
  assert.equal(duration.points[1].evidence.timestampUtc, "2025-05-10T04:31:00.000Z");
  const gain = claim(snapshot, "gold_height");
  assert.equal(gain.actual, 3200);
  assert.deepEqual(gain.points.map(({ evidence }) => evidence.fixIndex), [10, 150]);
  assert.equal(gain.satisfaction, "satisfied");
  const revised = evaluate(flight, { release: 11, roll: 0, chosen: { diamond_distance: 200 }, previous: snapshot });
  assert.equal(claim(revised, "gold_duration").satisfaction, "not_satisfied");
  assert.equal(claim(revised, "gold_height").actual, 2900);
  assert.equal(claim(revised, "diamond_distance").nominatedFinishFixIndex, 200);
  assert.deepEqual(revised.history.at(-1).changes.map(({ field }) => field), ["release"]);
  assert.deepEqual(readEvaluationArchive(JSON.stringify(revised), flight.sha256).performances, revised.performances);
});

test("pozdější cílová páska zlepší výsledek po srážce; otevřená trať nedokládá diamant na cíl", async () => {
  const route = [[0, 0], [0, 3]];
  const flight = await igc([
    [28800, 1.5, 1800], [28830, 1.4, 1800], [28860, -0.01, 2100], [28890, 0.01, 2100],
    [28920, 2.99, 500], [28950, 3.01, 500], [28980, 2.99, 1300], [29010, 3.01, 1300],
  ], route);
  const snapshot = evaluate(flight);
  const gold = claim(snapshot, "gold_distance");
  assert.equal(gold.satisfaction, "satisfied");
  const [later, first] = gold.variants.filter(({ type }) => type === "goal");
  assert.equal(later.points.at(-1).evidence.after.fixIndex, 7);
  assert.ok(first.score.officialM < 300000);
  assert.ok(gold.actual > 333000);
  assert.equal(claim(snapshot, "diamond_goal").satisfaction, "undetermined");
  assert.equal(claim(snapshot, "diamond_distance").satisfaction, "undetermined");
  assert.equal(claim(snapshot, "diamond_distance").searchCoverage.complete, false);
});

test("reálný let s uzavřeným tříbodovým trojúhelníkem má odlišný diamant na cíl a stupeň diplomu", async () => {
  const flight = await importIgc(await read("references/cases/diplom_750/36IVFAP1.igc"));
  const release = flight.fixes.find(({ time }) => time?.clockUtc === "08:32:41").index;
  const result = evaluate(flight, { release, heights: await fap(), verified: false });
  const goal = claim(result, "diamond_goal");
  const diploma = claim(result, "diploma");
  assert.equal(goal.variants[0].type, "triangle");
  assert.deepEqual(goal.variants[0].turnpointOrder, [1, 2, 3]);
  assert.ok(goal.actual > 750000 && goal.actual < 756000);
  assert.equal(diploma.diplomaLevelM, 750000);
  assert.equal(diploma.evidence.recorderApproval.requirement, "FR 1–2");
  assert.equal(diploma.evidence.calibration.status, "within_period_certificate_not_verified");
  assert.equal(diploma.satisfaction, "undetermined");
  assert.notEqual(goal.variants[0].type, diploma.variants[0].type);
});

test("stejná kalibrace má pro zlaté a diamantové převýšení odlišnou použitelnost", async () => {
  const flight = await igc([[28800, 0, 5500], [28830, 0, 400], [28860, 0.01, 5500], [28890, 0.02, 300]]);
  const snapshot = evaluate(flight, { heights: calibration("2019-05-09") });
  assert.equal(claim(snapshot, "gold_height").satisfaction, "satisfied");
  const diamond = claim(snapshot, "diamond_height");
  assert.equal(diamond.actual, 5100);
  assert.equal(diamond.satisfaction, "undetermined");
  assert.equal(diamond.evidence.calibration.status, "outside_period");
  assert.equal(claim(evaluate(flight, { heights: calibration("2020-05-09") }), "diamond_height").satisfaction, "satisfied");
  assert.equal(claim(evaluate(flight, { heights: calibration("2025-07-09") }), "diamond_height").satisfaction, "satisfied");
  assert.equal(claim(evaluate(flight, { heights: calibration("2025-07-10") }), "diamond_height").satisfaction, "undetermined");
  const raw = evaluate(flight, { heights: { heightCorrectionMode: "pressure_raw" } });
  assert.equal(claim(raw, "diamond_height").actual, 5100);
  assert.equal(claim(raw, "diamond_height").satisfaction, "undetermined");
  assert.equal(claim(evaluate(flight, { verified: false }), "diamond_height").satisfaction, "undetermined");
});

test("GNSS z PR je výslovná volba pro stříbro a zlato s rezervou 100 m", async () => {
  const flight = await igc([[28800, 0, null, 400], [28830, 0.01, null, 400], [28860, 0.02, null, 1499]]);
  const raw = { heightCorrectionMode: "pressure_raw" };
  assert.equal(claim(evaluate(flight, { heights: raw }), "silver_height").actual, null);
  const result = evaluate(flight, { heights: raw, gnss: true });
  const silver = claim(result, "silver_height");
  assert.equal(silver.heightSource, "gnss_pr");
  assert.equal(silver.threshold, 1100);
  assert.equal(silver.actual, 1099);
  assert.equal(silver.satisfaction, "not_satisfied");
  assert.equal(claim(result, "diamond_height").actual, null);
  assert.equal(distanceScore(50_000, 0, 400, "gnss_pr").officialM, 50_000);
  assert.equal(distanceScore(50_000, 0, 400.01, "gnss_pr").officialM, null);
  assert.equal(distanceScore(100_000, 0, 1000.01, "pressure_calibrated").officialM, null);
  assert.equal(distanceScore(105_000, 0, 1050, "gnss_pr").officialM, 90_000);
});

test("délka přerušeného záznamu sama neprokazuje pět hodin", async () => {
  const flight = await igc([[28800, 0, 400], [28830, 0.01, 400], [28890, 0.02, 410],
    [46890, 0.03, 430], [46950, 0.04, 440]]);
  const duration = claim(evaluate(flight), "silver_duration");
  assert.equal(duration.actual, 60);
  assert.equal(duration.searchCoverage.complete, false);
  assert.equal(duration.satisfaction, "undetermined");
});

test("převýšení i čas po dlouhé mezeře zůstanou k posouzení, dřívější důkaz se zachová", async () => {
  const flight = await igc([[28800, 0, 400], [28830, 0, 400], [28860, 0.01, 1500],
    ...Array.from({ length: 301 }, (_, i) => [45000 + i * 60, 0.02, 5500 + (i === 1 ? 100 : 0)])]);
  const result = evaluate(flight);
  const silver = claim(result, "silver_height");
  assert.equal(silver.satisfaction, "satisfied");
  assert.equal(silver.actual, 1100);
  assert.equal(silver.evidence.continuityGap.affectsProof, false);
  const diamond = claim(result, "diamond_height");
  assert.equal(diamond.satisfaction, "undetermined");
  assert.equal(diamond.actual, 5200);
  assert.equal(diamond.evidence.continuityGap.affectsProof, true);
  assert.equal(diamond.evidence.continuityGap.before.fixIndex, 2);
  const duration = claim(result, "silver_duration");
  assert.equal(duration.actual, 18000);
  assert.equal(duration.satisfaction, "undetermined");
  assert.equal(duration.evidence.continuityGap.after.fixIndex, 3);
});

test("180 s bez polohy překlene časovaná tlaková stopa, skutečný výpadek výšek zůstane k posouzení", async () => {
  const cruise = Array.from({ length: 18_101 }, (_, i) => [28800 + i, 0.05 + i * 0.000036, 500 + Math.min(2500, i)]);
  const withoutPosition = (hasPressure) => cruise.map(([time, lon, h], index) =>
    index > 120 && index < 300 ? [time, lon, hasPressure ? h : null, null, 0, "V"] : [time, lon, h]);
  const launch = [28790, 0, 500];
  const baseline = evaluate(await igc([launch, ...cruise]), { roll: 0 });
  const covered = evaluate(await igc([launch, ...withoutPosition(true)]), { roll: 0 });
  const uncovered = evaluate(await igc([launch, ...withoutPosition(false)]), { roll: 0 });
  assert.equal(covered.statistics.continuity.position.longGaps[0].seconds, 180);
  for (const id of ["silver_duration", "silver_distance", "silver_height"]) {
    const full = claim(baseline, id);
    const pressure = claim(covered, id);
    const noEvidence = claim(uncovered, id);
    assert.equal(pressure.actual, full.actual);
    assert.equal(pressure.satisfaction, "satisfied");
    assert.equal(pressure.evidence.continuityGap, null);
    assert.equal(pressure.evidence.formalAcceptance, "not_determined");
    assert.equal(noEvidence.satisfaction, "undetermined");
    assert.equal(noEvidence.evidence.continuityGap.seconds, 180);
    assert.equal(noEvidence.evidence.continuityGap.unavailableRecords.count, 179);
  }
  assert.equal(claim(covered, "silver_duration").actual, 18_100);
  assert.equal(claim(uncovered, "silver_duration").actual, 17_800);
});

test("časovaná tlaková stopa uvnitř dlouhé polohové mezery nedokládá průlet páskou", async () => {
  const flight = await igc([
    [28800, -0.02, 500], [28830, -0.01, 500],
    [28860, -0.005, 500, null, 0, "V"], [28890, 0, 500, null, 0, "V"],
    [28920, 0.01, 500], [28950, 2.99, 500], [28980, 3.01, 500],
  ], [[0, 0], [0, 3]]);
  const gold = claim(evaluate(flight), "gold_distance");
  assert.equal(gold.evidence.continuityGap, null);
  assert.equal(gold.satisfaction, "satisfied");
  assert.ok(gold.variants.some(({ type, startKind }) => type === "straight" && startKind === "release"));
  assert.ok(!gold.variants.some(({ type }) => type === "goal"));
  assert.equal(gold.searchCoverage.attempts.find(({ type }) => type === "goal").provenSequences, 0);
});

test("vytrvalost dosáhne až k poslednímu časovanému tlakovému fixu a ten lze vybrat jako konec", async () => {
  const flight = await igc([
    [28790, 0, 500],
    ...Array.from({ length: 18_721 }, (_, i) => {
      const time = 28800 + i;
      const lon = 0.05 + i * 0.00001;
      const height = 500 + Math.min(i, 1800);
      return i <= 17_400 ? [time, lon, height] : [time, lon, height, null, 0, "V"];
    }),
    [47521, 0.25, null, null, 0, "V"],
  ]);
  const lastTimed = flight.fixes.length - 2;
  const automatic = claim(evaluate(flight, { roll: 0, end: null }), "silver_duration");
  assert.equal(automatic.actual, 18_720);
  assert.equal(automatic.satisfaction, "undetermined");
  assert.equal(automatic.searchCoverage.end, "last_timed_fix");
  const explicit = evaluate(flight, { roll: 0, end: lastTimed });
  const duration = claim(explicit, "silver_duration");
  assert.equal(duration.actual, 18_720);
  assert.equal(duration.satisfaction, "satisfied");
  assert.equal(duration.searchCoverage.complete, true);
  assert.equal(duration.points.at(-1).evidence.quality, "V");
  assert.equal(explicit.end.evidence.fixIndex, lastTimed);
  assert.equal(readEvaluationArchive(JSON.stringify(explicit), flight.sha256).end.evidence.fixIndex, lastTimed);
  const wrongEnd = { ...explicit, selections: { ...explicit.selections, endFixIndex: lastTimed - 1 } };
  assert.throws(() => readEvaluationArchive(JSON.stringify(wrongEnd), flight.sha256), /Neplatný uložený konec úseku/);
  const distance = claim(explicit, "silver_distance");
  assert.equal(distance.satisfaction, "undetermined");
  assert.equal(distance.searchCoverage.complete, false);
  assert.equal(distance.points.at(-1).evidence.fixIndex, 17_401);
  assert.throws(() => evaluate(flight, { end: lastTimed + 1 }), /Konec úseku vyžaduje fix s použitelným časem/);
});

test("úplnost hledání vytrvalosti a převýšení závisí na jejich důkazech", async () => {
  const fixes = Array.from({ length: 17_801 }, (_, i) => [
    28800 + i, 0.05 + i * 0.00001, 500 + Math.min(i, 750),
  ]);
  const launch = [28790, 0, 500];
  const control = evaluate(await igc([launch, ...fixes]), { roll: 0 });
  const pressureOnly = fixes.map(([time, lon, height], i) =>
    i > 120 && i < 300 ? [time, lon, height, null, 0, "V"] : [time, lon, height]);
  const dropout = evaluate(await igc([launch, ...pressureOnly]), { roll: 0 });
  for (const id of ["silver_duration", "silver_height"]) {
    const full = claim(control, id);
    const item = claim(dropout, id);
    assert.equal(item.actual, full.actual);
    assert.equal(item.evidence.continuityGap, null);
    assert.equal(item.satisfaction, "not_satisfied");
    assert.equal(item.searchCoverage.complete, true);
  }
  assert.equal(claim(dropout, "silver_distance").satisfaction, "undetermined");
  const missingHeight = evaluate(await igc([launch, ...fixes.map((fix, i) =>
    i === 150 ? [fix[0], fix[1], null] : fix)]));
  assert.equal(claim(missingHeight, "silver_duration").satisfaction, "not_satisfied");
  assert.equal(claim(missingHeight, "silver_height").satisfaction, "undetermined");
});

test("rozporné datum letu neprokazuje pětiletou platnost kalibrace", async () => {
  const clean = await igc([[28800, 0, 400], [28830, 0, 400], [28860, 0.01, 5500]]);
  const text = Buffer.from(clean.originalBytes).toString("utf8");
  const flight = await importIgc(Buffer.from(text.replace("HFDTE090525", "HFDTE090525\r\nHFDTE100525")));
  const result = evaluate(flight, { heights: calibration("2020-05-09") });
  assert.equal(claim(result, "diamond_height").satisfaction, "undetermined");
  assert.equal(claim(result, "diamond_height").evidence.calibration.status, "flight_date_conflict");
  assert.equal(claim(result, "gold_height").satisfaction, "satisfied");
});

test("předchozí fix dokládá orientaci pásky překročené při vypnutí", async () => {
  const flight = await igc([[28800, -0.01, 500], [28830, 0, 500], [28860, 0.01, 500],
    [28890, 1.49, 500], [28920, 1.51, 500], [28950, 0.01, 500], [28980, -0.01, 500]],
  [[0, 0], [0, 1.5], [0, 0]]);
  const goal = claim(evaluate(flight), "diamond_goal");
  assert.equal(goal.satisfaction, "satisfied");
  assert.equal(goal.variants[0].type, "out_and_return");
  assert.equal(goal.points[0].evidence.before.fixIndex, 0);
  assert.equal(goal.points[0].evidence.after.fixIndex, 1);
  assert.equal(goal.points[0].evidence.fraction, 1);
  assert.equal(goal.points[0].directionAfter.fixIndex, 2);
  assert.equal(goal.points[0].directionAfter.lineNumber, flight.fixes[2].lineNumber);
  near(goal.actual, 3 * eqMetres, 0.01);
});

test("časově pokrytý záznam V zachová důkaz pásky a skutečně chybějící poloha průlet zadrží", async () => {
  const route = [[0, 0], [0, 1.5], [0, 0]];
  const fixes = [[28780, -0.03, 1000], [28800, -0.02, 1000], [28820, -0.01, 1000]];
  for (let i = 1; i <= 151; i++) fixes.push([28820 + i * 20, i / 100, 1000]);
  for (let i = 150; i >= 1; i--) fixes.push([fixes.at(-1)[0] + 20, i / 100, 1000]);
  fixes.push([fixes.at(-1)[0] + 20, -0.01, 1000]);
  const before = fixes.at(-2);
  const after = fixes.at(-1);
  const withExtra = (extra) => igc([...fixes.slice(0, -1), extra, after], route);
  const baseline = claim(evaluate(await igc(fixes, route), { roll: 0 }), "diamond_goal");
  assert.equal(baseline.satisfaction, "satisfied");
  for (const extra of [
    [before[0], 0, 1000, null, 0, "V"], [before[0], 0, null, null, 0, "V"],
    [after[0], 0, 1000, null, 0, "V"], [after[0], 0, null, null, 0, "V"],
  ]) {
    const trial = claim(evaluate(await withExtra(extra), { roll: 0 }), "diamond_goal");
    assert.equal(trial.satisfaction, "satisfied");
    near(trial.actual, 3 * eqMetres, 0.01);
    assert.equal(trial.points.at(-1).evidence.before.fixIndex, fixes.length - 2);
    assert.equal(trial.points.at(-1).evidence.after.fixIndex, fixes.length);
  }
  const broken = claim(evaluate(await withExtra([before[0] + 10, 0, 1000, null, 0, "V"]), { roll: 0 }), "diamond_goal");
  assert.equal(broken.satisfaction, "undetermined");
  assert.equal(broken.actual, null);
  const disputed = claim(evaluate(await withExtra([before[0], 0, 1400, null, 0, "V"]), { roll: 0 }), "diamond_goal");
  assert.equal(disputed.satisfaction, "undetermined");
  assert.ok(disputed.reasons.includes("Rozporné hodnoty ve fixech důkazu."));
});

test("opakované kratší mezery zadrží závěry za třetí mezerou a uchovají její fixy", async () => {
  const track = Array.from({ length: 1820 }, (_, index) => [
    28800 + index * 10, index < 150 ? 0 : 0.60, index < 140 ? 500 : 5650,
  ]).filter((_, index) => ![60, 80, 100].includes(index));
  const flight = await igc(track);
  const result = evaluate(flight, { roll: 0 });
  for (const id of ["silver_distance", "silver_duration", "diamond_height"]) {
    const item = claim(result, id);
    assert.equal(item.satisfaction, "undetermined");
    assert.equal(item.evidence.continuityGap.kind, "repeated_short_gaps");
    assert.equal(item.evidence.continuityGap.earlier.length, 2);
  }
  assert.ok(claim(result, "silver_duration").actual > 18_000);
  assert.equal(claim(result, "diamond_height").actual, 5150);
});

test("časově pokryté duplicity zachovají výchozí kadenci a všechny tři kratší mezery", async () => {
  const fixes = [[28_000, 0, 1000], [28_010, 0, 1000]];
  for (const seconds of [10, 10, 50, 10, 10, 50, 10, 10, 50]) {
    fixes.push([fixes.at(-1)[0] + seconds, 0, 1000]);
  }
  for (let second = fixes.at(-1)[0] + 10; second <= 46_020; second += 10) {
    fixes.push([second, 0, 1000]);
  }
  const expectedGaps = [
    ["07:47:10", "07:48:00", 50], ["07:48:20", "07:49:10", 50], ["07:49:30", "07:50:20", 50],
  ];
  const describeGaps = (gaps) => gaps.map(({ before, after, seconds }) => [before.clockUtc, after.clockUtc, seconds]);
  for (const track of [fixes, withUnusableDuplicates(fixes, false), withUnusableDuplicates(fixes, true)]) {
    const flight = await igc(track);
    const release = flight.fixes.findIndex((fix, index) => index > 0 && fix.quality === "A");
    const result = evaluate(flight, { roll: 0, release });
    for (const id of ["silver_duration", "gold_duration"]) {
      const item = claim(result, id);
      assert.equal(item.actual, 18_010);
      assert.equal(item.numericalConditionMet, true);
      assert.equal(item.satisfaction, "undetermined");
      assert.equal(item.searchCoverage.complete, false);
      const gap = item.evidence.continuityGap;
      assert.equal(gap.kind, "repeated_short_gaps");
      assert.equal(gap.affectsProof, true);
      assert.deepEqual(describeGaps([...gap.earlier, gap]), expectedGaps);
    }
    for (const channel of Object.values(result.statistics.continuity)) {
      assert.equal(channel.cadenceSeconds, 10);
      assert.deepEqual(describeGaps(channel.shortGaps), expectedGaps);
      assert.deepEqual(channel.longGaps, []);
    }
  }
});

test("přesné duplikáty krajních fixů nezakryjí B-záznam v nedoloženém čase ani přes půlnoc", async () => {
  const releaseTime = 86_394;
  const track = [[releaseTime - 20, 0, 1000],
    ...Array.from({ length: 921 }, (_, i) => [releaseTime + i * 20, 0, 1000])];
  const holeStarts = [1, 7, 13];
  const expectedGaps = [
    ["23:59:54", "00:00:14", 20], ["00:01:54", "00:02:14", 20], ["00:03:54", "00:04:14", 20],
  ];
  for (const [duplicateBefore, duplicateAfter] of [[false, false], [true, false], [false, true], [true, true]]) {
    const flight = await igc(track.flatMap((fix, i) => {
      if (!holeStarts.includes(i)) return [fix];
      const after = track[i + 1];
      const missing = (offset) => [fix[0] + offset, 0, null, null, 0, "V"];
      return [fix, missing(3), ...(duplicateBefore ? [fix] : []), ...(duplicateAfter ? [after] : []), missing(8)];
    }));
    const result = evaluate(flight, { roll: 0 });
    const checkGaps = (gaps) => {
      assert.deepEqual(gaps.map(({ before, after, seconds }) => [before.clockUtc, after.clockUtc, seconds]), expectedGaps);
      for (const { before, after, unavailableRecords } of gaps) {
        assert.equal(unavailableRecords.count, 2);
        for (const line of [unavailableRecords.firstLineNumber, unavailableRecords.lastLineNumber]) {
          assert.equal(flight.fixes.find(({ lineNumber }) => lineNumber === line).quality, "V");
          assert.ok(before.lineNumber < line && line < after.lineNumber);
        }
        for (const endpoint of [before, after]) {
          assert.equal(flight.fixes[endpoint.fixIndex].raw, endpoint.raw);
          assert.equal(flight.fixes[endpoint.fixIndex].lineNumber, endpoint.lineNumber);
        }
      }
    };
    for (const channel of Object.values(result.statistics.continuity)) {
      assert.equal(channel.cadenceSeconds, 20);
      assert.deepEqual(channel.longGaps, []);
      assert.equal(channel.repeatedShortGaps, true);
      checkGaps(channel.shortGaps);
    }
    for (const id of ["silver_duration", "gold_duration"]) {
      const item = claim(result, id);
      assert.equal(item.actual, 18_400);
      assert.equal(item.satisfaction, "undetermined");
      assert.equal(item.searchCoverage.complete, false);
      const gap = item.evidence.continuityGap;
      assert.equal(gap.kind, "repeated_short_gaps");
      assert.equal(gap.affectsProof, true);
      checkGaps([...gap.earlier, gap]);
    }
    const restored = readEvaluationArchive(JSON.stringify(result), flight.sha256);
    assert.deepEqual(claim(restored, "silver_duration"), claim(result, "silver_duration"));
  }
});

test("rozporné polohy bez výšky nezakryjí skutečný výpadek záznamu", async () => {
  const flight = await igc([[28790, 0.01, 100], [28800, 0.02, 100], [28810, 0.03, 100],
    [28870, 1, null, null], [28870, 2, null, null],
    ...Array.from({ length: 1802 }, (_, index) => [28930 + index * 10, 0.54, 2000])]);
  const result = evaluate(flight, { roll: 0 });
  for (const id of ["silver_duration", "silver_distance", "silver_height"]) {
    const item = claim(result, id);
    assert.equal(item.satisfaction, "undetermined");
    assert.equal(item.evidence.continuityGap.seconds, 120);
    assert.equal(item.evidence.continuityGap.affectsProof, true);
    assert.deepEqual(item.evidence.continuityGap.conflictingFixes.map(({ fixIndex }) => fixIndex), [3, 4]);
  }
});

test("kadenci bezmotorového úseku neovlivní polohový záznam po přistání", async () => {
  const air = [[28780, 0, 500], ...Array.from({ length: 901 }, (_, i) => [
    28800 + i * 20, i > 100 ? 0.6 : 0, i > 100 ? 2000 : 500,
  ])];
  const ground = Array.from({ length: 902 }, (_, i) => [46801 + i, 0.6, 2000]);
  const clean = evaluate(await igc(air), { roll: 0, landing: 901 });
  const extended = evaluate(await igc([...air, ...ground]), { roll: 0, landing: 901 });
  for (const id of ["silver_duration", "silver_distance", "silver_height"]) {
    assert.equal(claim(clean, id).satisfaction, "satisfied");
    assert.deepEqual(claim(extended, id), claim(clean, id));
  }
});

test("souvislý záznam s přechodem z jedné sekundy na dvacet sekund zachová všechna tři stříbra", async () => {
  const dense = [[28790, 0, 500],
    ...Array.from({ length: 1801 }, (_, i) => [28800 + i, 0.05 + i * 0.00015, 500])];
  const coarse = Array.from({ length: 911 }, (_, i) => [
    30620 + i * 20, 0.32 + i * 0.00032, 500 + Math.min(i, 170) * 12,
  ]);
  const jittered = coarse.map(([time, lon, height], i) => [time + (i % 2), lon, height]);
  const records = [
    [dense[0], ...dense.slice(1).filter(([time]) => (time - 28800) % 20 === 0), ...coarse],
    [...dense, ...coarse],
    [...dense, ...jittered],
    withUnusableDuplicates([...dense, ...coarse], false),
  ];
  const conditions = new Map([
    ["silver_duration", 20_020], ["silver_distance", (0.32 + 910 * 0.00032 - 0.05) * eqMetres], ["silver_height", 2040],
  ]);
  for (const fixes of records) {
    const result = evaluate(await igc(fixes), { roll: 0 });
    for (const [id, expected] of conditions) {
      const item = claim(result, id);
      assert.equal(item.satisfaction, "satisfied");
      assert.equal(item.evidence.continuityGap, null);
      near(item.actual, expected, id === "silver_distance" ? 2 : 0.01);
    }
  }
});

test("po přechodu na pomalejší kadenci se skutečné opakované kratší mezery dál hlásí", async () => {
  const fast = [[28790, 0, 500], ...Array.from({ length: 901 }, (_, i) => [28800 + i, 0, 500])];
  const slow = Array.from({ length: 100 }, (_, i) => [29720 + 20 * i, i < 85 ? 0 : 0.6, i < 85 ? 500 : 1800])
    .filter((_, index) => ![20, 40, 60].includes(index));
  const result = evaluate(await igc([...fast, ...slow]), { roll: 0 });
  const distance = claim(result, "silver_distance");
  assert.equal(distance.satisfaction, "undetermined");
  assert.equal(distance.numericalConditionMet, true);
  assert.equal(distance.evidence.continuityGap.kind, "repeated_short_gaps");
  assert.equal(distance.evidence.continuityGap.seconds, 40);
  assert.deepEqual(distance.evidence.continuityGap.earlier.map(({ seconds }) => seconds), [40, 40]);
});

test("většina vyřazených B-záznamů neurčuje pomalejší kadenci a nezakryje výpadky", async () => {
  const fixes = [[28790, 0, 500], ...Array.from({ length: 20_001 }, (_, i) => {
    const time = 28800 + i;
    const lon = 0.05 + i * 0.000032;
    return i <= 30 || i % 20 === 0 ? [time, lon, 500 + Math.min(i, 2500)]
      : [time, lon, null, null, 0, "V"];
  })];
  const flight = await igc(fixes);
  const result = evaluate(flight, { roll: 0 });
  assert.equal(result.statistics.continuity.position.cadenceSeconds, 1);
  for (const id of ["silver_duration", "silver_distance", "silver_height"]) {
    const item = claim(result, id);
    assert.equal(item.numericalConditionMet, true);
    assert.equal(item.satisfaction, "undetermined");
    assert.equal(item.evidence.continuityGap.kind, "repeated_short_gaps");
    assert.equal(item.evidence.continuityGap.unavailableRecords.count, 19);
    assert.equal(item.evidence.continuityGap.affectsProof, true);
  }
});

test("nepoužitelné fixy při třech změnách kadence zůstanou doloženými mezerami i přes půlnoc", async () => {
  const launch = 86_290;
  const release = 86_300;
  const prefix = [[launch, 0, 500], ...Array.from({ length: 96 }, (_, i) => [release + i, 0.05, 500])];
  const track = (pressureBackup) => {
    const fixes = [...prefix];
    let intervalStart = 86_395;
    for (let repeat = 0; repeat < 3; repeat++) {
      for (let second = 1; second < 20; second++) {
        fixes.push([intervalStart + second, 0.05, pressureBackup ? 500 : null, null, 0, "V"]);
      }
      for (let step = 1; step <= 5; step++) fixes.push([intervalStart + 20 * step, 0.05, 500]);
      for (let step = 1; step <= 96; step++) fixes.push([intervalStart + 100 + step, 0.05, 500]);
      intervalStart += 196;
    }
    for (let i = 1; i <= 18_100; i++) {
      fixes.push([intervalStart + i, 0.05 + i * 0.00004, 500 + Math.min(i, 2000)]);
    }
    return igc(fixes);
  };
  const flight = await track(false);
  const withoutPressure = evaluate(flight, { roll: 0 });
  const withPressure = evaluate(await track(true), { roll: 0 });
  for (const id of ["silver_duration", "silver_distance", "silver_height"]) {
    const item = claim(withoutPressure, id);
    assert.equal(item.numericalConditionMet, true);
    assert.equal(item.satisfaction, "undetermined");
    assert.equal(item.evidence.continuityGap.affectsProof, true);
    const gaps = [...item.evidence.continuityGap.earlier, item.evidence.continuityGap];
    for (const { seconds, before, after, unavailableRecords } of gaps) {
      assert.equal(seconds, 20);
      assert.deepEqual(unavailableRecords, {
        count: 19, firstLineNumber: before.lineNumber + 1, lastLineNumber: after.lineNumber - 1,
      });
    }
    assert.equal(gaps[0].before.clockUtc, "23:59:55");
    assert.equal(gaps[0].after.clockUtc, "00:00:15");
    assert.equal(claim(withPressure, id).satisfaction, "satisfied");
    assert.equal(claim(withPressure, id).evidence.continuityGap, null);
  }
  const restored = readEvaluationArchive(JSON.stringify(withoutPressure), flight.sha256);
  assert.deepEqual(claim(restored, "silver_duration"), claim(withoutPressure, "silver_duration"));
});

test("neplatná duplicita v čase platného fixu se nepovažuje za výpadek", async () => {
  const fixes = [[28790, 0, 500], ...Array.from({ length: 201 }, (_, i) => [28800 + i, 0.05, 500])];
  for (let i = 1; i <= 891; i++) {
    const time = 29000 + 20 * i;
    const lon = 0.05 + i * 0.00065;
    const height = 500 + Math.min(i * 2, 1500);
    fixes.push(i % 2 ? [time, lon, null, null, 0, "V"] : [time, lon, height], [time, lon, height]);
  }
  const item = claim(evaluate(await igc(fixes), { roll: 0 }), "silver_duration");
  assert.equal(item.actual, 18_020);
  assert.equal(item.satisfaction, "satisfied");
  assert.equal(item.evidence.continuityGap, null);
});

test("současné nepoužitelné údaje nemění úplnost ani závěry stříbrných nároků", async () => {
  const track = [[28780, 0, 500], ...Array.from({ length: 597 }, (_, i) => [
    28800 + i * 30, i * 0.0001, 500 + Math.min(i, 500),
  ])];
  const [time, lon, height] = track[151];
  const withExtra = async (extra, after = false) => {
    const index = 151 + Number(after);
    return evaluate(await igc([...track.slice(0, index), extra, ...track.slice(index)]), { roll: 0 });
  };
  const base = evaluate(await igc(track), { roll: 0 });
  for (const variant of [
    await withExtra([time, 0, null, null, 0, "V"]),
    await withExtra([time, 0, null, null, 0, "V"], true),
    await withExtra([time, 0, height, null, 0, "V"]),
    await withExtra([time, lon, null]),
  ]) {
    for (const id of ["silver_duration", "silver_height", "silver_distance"]) {
      const result = claim(variant, id);
      assert.equal(result.actual, claim(base, id).actual);
      assert.equal(result.satisfaction, "not_satisfied");
      assert.equal(result.searchCoverage.complete, true);
      assert.equal(result.evidence.continuityGap, null);
    }
  }
  const uncovered = await withExtra([time - 1, 0, null, null, 0, "V"]);
  for (const id of ["silver_duration", "silver_height", "silver_distance"]) {
    assert.equal(claim(uncovered, id).satisfaction, "undetermined");
    assert.equal(claim(uncovered, id).searchCoverage.complete, false);
  }
  const conflicting = await withExtra([time, 0, height + 100, null, 0, "V"]);
  assert.equal(claim(conflicting, "silver_duration").satisfaction, "not_satisfied");
  assert.equal(claim(conflicting, "silver_height").satisfaction, "undetermined");
  assert.equal(claim(conflicting, "silver_distance").satisfaction, "undetermined");
});

test("shodný časovaný tlak zůstane použitelný při rozporné poloze", async () => {
  const fixes = [[28770, 0, 900], [28800, 0.01, 400], [28830, 0.02, 650], [28860, 0.04, 1800]];
  const positionConflict = await igc([...fixes, [28860, 0.045, 1800], [28890, 0.06, 500]]);
  const result = evaluate(positionConflict, { roll: 0 });
  const height = claim(result, "silver_height");
  assert.equal(height.satisfaction, "satisfied");
  assert.equal(height.actual, 1400);
  assert.equal(height.searchCoverage.complete, true);
  assert.deepEqual(height.points.map(({ evidence }) => evidence.pressureRawM), [400, 1800]);
  assert.equal(claim(result, "silver_distance").satisfaction, "undetermined");
  assert.equal(claim(result, "silver_distance").searchCoverage.complete, false);
  const pressureConflict = await igc([...fixes, [28860, 0.045, 1900], [28890, 0.06, 500]]);
  const disputed = claim(evaluate(pressureConflict, { roll: 0 }), "silver_height");
  assert.equal(disputed.satisfaction, "undetermined");
  assert.equal(disputed.searchCoverage.complete, false);
  const releaseConflict = evaluate(await igc([...fixes.slice(0, 2), [28800, 0.015, 400], ...fixes.slice(2),
    [28890, 0.06, 500]]), { roll: 0 });
  assert.equal(claim(releaseConflict, "silver_duration").satisfaction, "not_satisfied");
  assert.equal(claim(releaseConflict, "silver_duration").actual, 90);
  assert.equal(claim(releaseConflict, "silver_distance").satisfaction, "undetermined");
});

test("neplatný polohový fix V nezneplatní výšku GNSS ze stejné sekundy", async () => {
  const fixes = [[28770, 0, null, 900], [28800, 0.01, null, 400], [28830, 0.02, null, 650], [28860, 0.04, null, 1800]];
  const options = { roll: 0, gnss: true, heights: { heightCorrectionMode: "pressure_raw" } };
  const withV = await igc([...fixes, [28860, 0.04, 0, 500, 0, "V"], [28890, 0.06, null, 500]]);
  const height = claim(evaluate(withV, options), "silver_height");
  assert.equal(height.satisfaction, "satisfied");
  assert.equal(height.actual, 1400);
  assert.equal(height.searchCoverage.complete, true);
  assert.deepEqual(height.points.map(({ evidence }) => evidence.gnssM), [400, 1800]);
  const conflictingA = await igc([...fixes, [28860, 0.04, null, 500], [28890, 0.06, null, 500]]);
  assert.equal(claim(evaluate(conflictingA, options), "silver_height").satisfaction, "undetermined");
});

test("nulové převýšení má dva výškové fixy se správným časovým pořadím", async () => {
  for (const heights of [[600, 600, 600], [700, 600, 500]]) {
    const flight = await igc([[28770, 0, 900], ...heights.map((height, i) => [28800 + 30 * i, 0.01 * i, height])]);
    const result = claim(evaluate(flight, { roll: 0 }), "silver_height");
    assert.equal(result.satisfaction, "not_satisfied");
    assert.equal(result.actual, 0);
    assert.deepEqual(result.points.map(({ evidence }) => evidence.fixIndex), [1, 2]);
    assert.ok(!result.reasons.some((reason) => reason.includes("Chybí použitelná dvojice")));
  }
});

test("chybějící tlak uvnitř dvojice neodstraní číselný výsledek a druhý člen posádky je viditelný", async () => {
  const clean = await igc([[28800, 0, 500], [28830, 0, 500], [28860, 0, null], [28890, 0, 5600]]);
  const text = Buffer.from(clean.originalBytes).toString("utf8");
  const flight = await importIgc(Buffer.from(text.replace("HFDTE090525", "HFDTE090525\r\nHFCM2CREW2:Test")));
  const diamond = claim(evaluate(flight), "diamond_height");
  assert.equal(diamond.actual, 5100);
  assert.equal(diamond.searchCoverage.complete, false);
  assert.equal(diamond.evidence.gainHeightData.first.fixIndex, 2);
  assert.equal(diamond.evidence.soloFlight, "crew_recorded_requires_review");
  assert.deepEqual(diamond.evidence.secondCrewLines, [3]);
});

test("přistání omezí výšku a cíle a starý výsledek zůstane v předchozí revizi", async () => {
  const flight = await igc([[28800, 0, 500], [28830, 0, 500], [28860, 0.2, 1000],
    [28890, 0.25, 950], [28920, 0.8, 2200]]);
  const before = evaluate(flight, { roll: 0, chosen: { diamond_distance: 4 } });
  assert.equal(claim(before, "silver_height").actual, 1700);
  assert.equal(claim(before, "silver_distance").satisfaction, "satisfied");
  const after = evaluate(flight, { roll: 0, landing: 3, chosen: { diamond_distance: 4 }, previous: before });
  assert.equal(claim(after, "silver_height").actual, 500);
  assert.equal(claim(after, "silver_distance").satisfaction, "not_satisfied");
  assert.equal(claim(after, "silver_distance").searchCoverage.end, "selected_landing");
  assert.ok(claim(after, "diamond_distance").reasons.some((reason) => reason.includes("Zvolený cílový fix")));
  assert.equal(after.performances.landing.fixIndex, 3);
  assert.equal(claim(before, "silver_height").actual, 1700);
});

test("kolineární OB zůstává dosažitelný válcem i bez osy sektoru", async () => {
  const flight = await igc([[28800, -0.02, 500], [28830, -0.01, 500], [28860, 0.01, 500], [28890, 1, 500],
    [28920, 2, 500], [28950, 2.999, 500, 500, 0.999], [28980, 3.001, 500, 500, 1.001]],
  [[0, 0], [0, 1], [0, 2], [1, 3]]);
  const gold = claim(evaluate(flight), "gold_distance");
  const variant = gold.variants.find(({ turnpointOrder, startKind, finishKind }) =>
    turnpointOrder.join(",") === "1,2" && startKind === "line" && finishKind === "line");
  assert.match(variant.points[1].name, /válec/);
  assert.ok(variant.score.zoneDeductionM >= 1000);
});

test("ruční cíl jednoho nároku nemění pokrytí ani varianty jiného nároku", async () => {
  const flight = await igc([[28800, -0.01, 400], [28830, -0.01, 400], [28860, 0.01, 400], [28890, 2.9, 400],
    [28920, 2.9, 400, 400, 4], [28950, 2.9, 400, 400, 4.1], [28980, 2.9, 400, 400, 4.2]], [[0, 0], [0, 4]]);
  const initial = evaluate(flight);
  const changed = evaluate(flight, { chosen: { gold_distance: 3 }, previous: initial });
  assert.deepEqual(claim(initial, "diamond_distance"), claim(changed, "diamond_distance"));
  assert.ok(claim(changed, "gold_distance").searchCoverage.attempts.some(({ requestedFor, provenSequences }) =>
    requestedFor === "gold_distance" && provenSequences > 0));
});

test("výslovná volba GNSS mění pouze stříbrné a zlaté výškové nároky", async () => {
  const flight = await igc([[28800, -0.01, 500, 500], [28830, -0.01, 2100, 2200], [28860, 0.01, 2000, 2000],
    [28890, 1, 1000, 550], [28920, 2, 550, 1600], [28950, 2.9, 300, 1600], [28980, 3.1, 300, 1600],
    [29010, 3.2, 1400, 700], [29040, 2.8, 1000, 1900]], [[0, 0], [0, 1], [0, 3]]);
  const before = evaluate(flight);
  const withGnss = evaluate(flight, { gnss: true });
  assert.deepEqual(claim(withGnss, "diamond_distance"), claim(before, "diamond_distance"));
  assert.deepEqual(claim(withGnss, "diploma"), claim(before, "diploma"));
  assert.equal(claim(withGnss, "gold_distance").heightSource, "gnss_pr");
});

test("při opakovaných průletech lze zkontrolovat všechny prokázané cílové pásky", async () => {
  const fixes = [[28800, 1.4, 1100], [28830, 1.4, 1100], [28860, -0.01, 2000], [28890, 0.01, 2000],
    ...[500, 700, 900, 1300].flatMap((height, i) => [[28920 + i * 60, 2.99, height], [28950 + i * 60, 3.01, height]])];
  const flight = await igc(fixes, [[0, 0], [0, 3]]);
  const variants = claim(evaluate(flight), "gold_distance").variants.filter(({ type }) => type === "goal");
  assert.deepEqual(variants.map(({ points }) => points.at(-1).evidence.after.fixIndex).sort((a, b) => a - b), [5, 7, 9, 11]);
});

test("archiv zachová starší hodnocení a odmítne poškozený přehled", async () => {
  const flight = await igc([[28800, 0, 400], [28830, 0, 400], [28860, 0.01, 5500]]);
  const result = evaluate(flight);
  const damaged = { ...result, performances: { ...result.performances, claims: [null] } };
  assert.throws(() => readEvaluationArchive(JSON.stringify(damaged), flight.sha256), /Neplatný uložený přehled/);
  const malformedText = structuredClone(result);
  claim(malformedText, "silver_duration").article = { doc: "SC3" };
  assert.throws(() => readEvaluationArchive(JSON.stringify(malformedText), flight.sha256));
  const malformedVariant = structuredClone(result);
  claim(malformedVariant, "gold_distance").variants[0].issue = ["Chybějící údaj"];
  assert.throws(() => readEvaluationArchive(JSON.stringify(malformedVariant), flight.sha256));
  for (const status of ["__proto__", "constructor", "unknown_status"]) {
    const malformedCalibration = structuredClone(result);
    claim(malformedCalibration, "silver_height").evidence.calibration.status = status;
    assert.throws(() => readEvaluationArchive(JSON.stringify(malformedCalibration), flight.sha256), /Neplatný uložený přehled/);
  }
  const landing = structuredClone(evaluate(flight, { landing: 2 }));
  assert.equal(readEvaluationArchive(JSON.stringify(landing), flight.sha256).performances.landing.fixIndex, 2);
  landing.performances.landing.timestampUtc = { malformed: true };
  assert.throws(() => readEvaluationArchive(JSON.stringify(landing), flight.sha256));
  landing.performances.landing.timestampUtc = null;
  landing.selections.performances.landingFixIndex = 1;
  assert.throws(() => readEvaluationArchive(JSON.stringify(landing), flight.sha256));
  const { performances, ...legacy } = result;
  assert.deepEqual(readEvaluationArchive(JSON.stringify(legacy), flight.sha256), legacy);
});

const read = (path) => readFile(new URL("../" + path, import.meta.url));
const fap = async () => ({
  heightCorrectionMode: "pressure_calibrated",
  calibration: ConfirmedCalibration.fromVerifiedJson(JSON.parse(await read("fixtures/calibration-FAP-2023.json")),
    { id: "FAP-2023", revision: 1 }),
});

test("původní let 500 km má vlastní body pro zlato, diamant a převýšení; mapa Excelu zůstává oddělená", async () => {
  const fixture = JSON.parse(await read("fixtures/rules/sc3-2025-diamond-distance-559vfap1.json"));
  const flight = await importIgc(await read("references/flight/559vfap1.igc"));
  const release = flight.fixes.find(({ time }) => time?.clockUtc === fixture.inputs.manual_release_reference_utc).index;
  const result = evaluate(flight, { release, heights: await fap(), verified: false, legacyFinish: "start:0:1" });
  assert.equal(result.claims[0].calculation, null);
  const diamond = claim(result, "diamond_distance");
  assert.equal(diamond.numericalConditionMet, true);
  assert.ok(diamond.variants.some((variant) => variant.startKind === "line" && variant.finishKind === "line" &&
    Math.abs(variant.score?.officialM - fixture.expected.official_distance_m) < 0.001));
  assert.equal(claim(result, "diamond_goal").numericalConditionMet, null);
  const gain = claim(result, "silver_height");
  assert.ok(gain.actual >= 1000);
  assert.equal(gain.evidence.continuityGap.affectsProof, false);
  near(gain.measurementAlternatives[0].value, 1578.57, 0.02);
  assert.match(gain.measurementAlternatives[0].issue, /kratším mezerám/);
  assert.notDeepEqual(gain.points.map(({ evidence }) => evidence.elapsedSeconds),
    diamond.points.slice(-2).map(({ evidence }) => evidence.elapsedSeconds));
});
