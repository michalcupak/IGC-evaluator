import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { ConfirmedCalibration } from "../dist/calibration.js";
import { readEvaluationArchive } from "../dist/evaluation-archive.js";
import { evaluateDiamondFlight, evaluationCoreVersion } from "../dist/evaluation.js";
import { importIgc } from "../dist/igc.js";
import { distanceScore } from "../dist/performance-distance.js";
import { calculatePerformancePreview } from "../dist/performance-preview.js";
import { defaultPerformanceVariant, freeDistance, performancePresentation } from "../dist/performance-presentation.js";

const asOf = "2026-11-23T12:00:00Z";

function coordinate(degrees, digits) {
  const minutes = Math.round(Math.abs(degrees) * 60_000);
  return String(Math.floor(minutes / 60_000)).padStart(digits, "0") + String(minutes % 60_000).padStart(5, "0");
}

function location(lat, lon) {
  return coordinate(lat, 2) + (lat < 0 ? "S" : "N") + coordinate(lon, 3) + (lon < 0 ? "W" : "E");
}

function igc(fixes, route, declarationTime = "070000") {
  const declaration = route ? [
    "C090525" + declarationTime + "0000000001" + String(route.length - 2).padStart(2, "0"),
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

function calibration(date = "2023-02-17", rows = [{ indicated: 0, etalon: 0 }, { indicated: 6500, etalon: 6500 }]) {
  return {
    heightCorrectionMode: "pressure_calibrated",
    calibration: ConfirmedCalibration.fromNumbers({
      ref: { id: "FAP-test", revision: 1, sourceSha256: "a".repeat(64) },
      recorder: { manufacturer: "LXNAV", model: "LX9050PF", deviceId: "FAP" },
      serial: "test", date, unit: "m", rows,
    }),
  };
}

function evaluate(flight, { release = 1, end = flight.fixes.length - 1, roll = null, landing = null, gnss = false, chosen = {},
  heights = calibration(), previous, legacyFinish = null } = {}) {
  return evaluateDiamondFlight(flight, {
    id: "m6-test", evaluationAsOf: asOf, coreVersion: "m6-test", previous,
    selections: {
      release: release === null ? null : { status: "manual_override", source: "user", fixIndex: release, note: "Testovací důkaz." },
      endFixIndex: end, distanceOrigin: null, course: { turnpointOrder: [1, 2], startId: null, finishId: legacyFinish },
      performances: { rollStartFixIndex: roll, landingFixIndex: landing, gnssPositionRecorder: gnss, finishFixIndices: chosen },
    },
    heightSelection: heights,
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

test("rozporná poloha rozjezdu mění stříbrnou vzdálenost i při opožděném fixu", async () => {
  const roll = [28780, 0, 700];
  const shifted = [28780, 0.0008, 700];
  const release = [28800, 0.000025, 700];
  const cruise = Array.from({ length: 120 }, (_, i) => [28820 + 20 * i, 0.000025 + 0.449275 * (i + 1) / 120, 700]);
  for (const [ground, status] of [[roll, "satisfied"], [shifted, "not_satisfied"]]) {
    const result = claim(evaluate(await igc([ground, release, ...cruise]), { roll: 0 }), "silver_distance");
    assert.equal(result.satisfaction, status);
    assert.ok(result.actual > 50_000);
  }
  for (const [extra, status] of [[roll, "satisfied"], [shifted, "undetermined"]]) {
    for (const late of [false, true]) {
      const rows = late ? [roll, release, ...cruise.slice(0, -1), extra, cruise.at(-1)] : [roll, extra, release, ...cruise];
      const flight = await igc(rows);
      assert.equal(flight.fixes[rows.lastIndexOf(extra)].time.elapsedSeconds, late ? null : 0);
      const result = claim(evaluate(flight, { roll: 0, release: rows.indexOf(release) }), "silver_distance");
      assert.equal(result.satisfaction, status);
      assert.equal(result.reasons.includes("Poloha začátku rozjezdu je v záznamu rozporná."), status === "undetermined");
    }
  }
});

test("rozporná poloha rozjezdu nezakryje pozdní čas deklarace", async () => {
  const route = [[0, 0], [0, 1.5], [0, 0]];
  const roll = [28780, -0.02, 3500];
  const release = [28800, -0.01, 3500];
  const otherPosition = [28780, -0.019, 3500];
  const flightPath = [[28820, 0.01], [28840, 0.02], [28860, 1.51], [28880, 1.49], [28900, 0.02],
    [28910, 0.02], [28915, 0.02], [28920, -0.02], [28925, -0.02], [28930, -0.02]]
    .map(([time, lon]) => [time, lon, 3500]);
  for (const rows of [[roll, release, ...flightPath], [roll, otherPosition, release, ...flightPath],
    [roll, release, ...flightPath.slice(0, -1), otherPosition, flightPath.at(-1)]]) {
    for (const [declarationTime, status] of [["075930", "satisfied"], ["075950", "undetermined"]]) {
      const flight = await igc(rows, route, declarationTime);
      const result = claim(evaluate(flight, { roll: 0, release: rows.indexOf(release) }), "diamond_goal");
      assert.equal(result.satisfaction, status);
      const late = status === "undetermined";
      assert.equal(result.evidence.declaration.status, late ? "late_recorded_declaration" : "recorded_not_verified");
      assert.equal(result.variants[0].issue, late ? "Použitá C-deklarace je pozdější než začátek letu." : null);
      near(result.actual, 3 * eqMetres, 0.01);
    }
  }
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
  const result = evaluate(flight, { release, heights: await fap() });
  const goal = claim(result, "diamond_goal");
  const diploma = claim(result, "diploma");
  assert.equal(goal.variants[0].type, "triangle");
  assert.deepEqual(goal.variants[0].turnpointOrder, [1, 2, 3]);
  assert.ok(goal.actual > 750000 && goal.actual < 756000);
  assert.equal(diploma.diplomaLevelM, 750000);
  assert.equal(diploma.evidence.recorderApproval.requirement, "FR 1–2");
  assert.equal(diploma.evidence.calibration.status, "within_period_certificate_not_verified");
  assert.equal(diploma.evidence.formalAcceptance, "not_determined");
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

test("celá doba přes dlouhou mezeru se vypočte a čeká na druhý zapisovač", async () => {
  const flight = await igc([[28800, 0, 400], [28830, 0.01, 400], [28890, 0.02, 410],
    [46890, 0.03, 430], [46950, 0.04, 440]]);
  const duration = claim(evaluate(flight), "silver_duration");
  assert.equal(duration.actual, 18_120);
  assert.equal(duration.numericalConditionMet, true);
  assert.equal(duration.searchCoverage.complete, false);
  assert.equal(duration.satisfaction, "undetermined");
  assert.match(duration.reasons.join(" "), /druhého zapisovače/);
});

test("převýšení i celý čas se vypočtou přes výpadek a jejich kontinuita zůstane k doložení", async () => {
  const flight = await igc([[28800, 0, 400], [28830, 0, 400], [28860, 0.01, 1500],
    ...Array.from({ length: 301 }, (_, i) => [45000 + i * 60, 0.02, 5500 + (i === 1 ? 100 : 0)])]);
  const result = evaluate(flight);
  const silver = claim(result, "silver_height");
  assert.equal(silver.satisfaction, "satisfied");
  assert.equal(silver.actual, 5200);
  assert.deepEqual(silver.measurementAlternatives.map(({ value, issue }) => [value, issue]), [[1100, null]]);
  assert.equal(silver.evidence.continuityGap.affectsProof, true);
  const diamond = claim(result, "diamond_height");
  assert.equal(diamond.satisfaction, "undetermined");
  assert.equal(diamond.actual, 5200);
  assert.equal(diamond.evidence.continuityGap.affectsProof, true);
  assert.equal(diamond.evidence.continuityGap.before.fixIndex, 2);
  const duration = claim(result, "silver_duration");
  assert.equal(duration.actual, 34_170);
  assert.equal(duration.satisfaction, "undetermined");
  assert.equal(duration.evidence.continuityGap.after.fixIndex, 3);
});

test("dosažená vzdálenost před mezerou obstojí vedle delší varianty k posouzení", async () => {
  const flight = await igc([[28800, -0.01, 1000], [28810, 0, 1000], [28820, 0.55, 1000],
    [28830, 0.6, 1000], [28895, 0.9, 1000], [28905, 1.1, 1000]]);
  const item = claim(evaluate(flight, { roll: 0 }), "silver_distance");
  assert.equal(item.satisfaction, "satisfied");
  near(item.actual, 0.6 * eqMetres, 0.01);
  assert.equal(item.evidence.continuityGap.affectsProof, false);
  const longer = item.variants.find((variant) => variant.id !== item.selectedVariantId);
  near(longer.score.officialM, 1.1 * eqMetres, 0.01);
  assert.match(longer.issue, /druhého zapisovače/);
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
  assert.equal(claim(uncovered, "silver_duration").actual, 18_100);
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
  assert.match(gold.variants.find(({ type }) => type === "goal").issue, /mezeru v polohovém/i);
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
  near(broken.actual, 3 * eqMetres, 0.01);
  assert.match(broken.variants[0].issue, /mezeru v polohovém/i);
  const disputed = claim(evaluate(await withExtra([before[0], 0, 1400, null, 0, "V"]), { roll: 0 }), "diamond_goal");
  assert.equal(disputed.satisfaction, "undetermined");
  assert.ok(disputed.reasons.includes("Rozporné hodnoty ve fixech důkazu."));
});

test("páska používá méně příznivý výsledek a upozorní při změně průletu nebo dosažení limitu", async () => {
  const route = [[0, 0], [0, 1.5], [0, 0]];
  const track = [[28780, -0.03, 2500], [28800, -0.02, 2500], [28820, -0.01, 2500]];
  for (let i = 1; i <= 151; i++) track.push([track.at(-1)[0] + 20, i / 100, 2500]);
  for (let i = 150; i >= 2; i--) track.push([track.at(-1)[0] + 20, i / 100, 2500]);
  const last = track.at(-1)[0];
  const first = [last + 20, 0.01, 1500];
  for (const [second, expected, issue] of [
    [[last + 20, 0.01, 1700], "satisfied", null],
    [[last + 20, 0.01, 500], "undetermined", /mohou změnit výsledek výkonu/],
    [[last + 20, 0.01, 1700, 800, 0.02], "undetermined", /mohou změnit průlet/],
  ]) {
    for (const pair of [[first, second], [second, first]]) {
      const after = [last + 40, -0.01, 1000];
      const flight = await igc([...track, ...pair, after], route);
      const result = evaluate(flight, { roll: 0 });
      const goal = claim(result, "diamond_goal");
      assert.equal(goal.satisfaction, expected);
      assert.ok(goal.actual !== null);
      if (issue) assert.match(goal.variants[0].issue, issue);
      else {
        assert.equal(goal.variants[0].issue, null);
        near(goal.actual, 3 * eqMetres - 25_000, 0.01);
      }
      const restored = readEvaluationArchive(JSON.stringify(result), flight.sha256);
      assert.deepEqual(claim(restored, "diamond_goal"), goal);
    }
  }
  const touch = [...track, [last + 20, 0.01, 2500], [last + 40, 0, 2500]];
  for (const otherLon of [-0.02, 0]) {
    const beyond = [[last + 60, -0.01, 2500], [last + 60, otherLon, 2500]];
    for (const pair of [beyond, [...beyond].reverse()]) {
      const flight = await igc([...touch, ...pair, [last + 80, -0.03, 2500]], route);
      const goal = claim(evaluate(flight, { roll: 0 }), "diamond_goal");
      assert.equal(goal.satisfaction, "satisfied");
      assert.equal(goal.variants[0].issue, null);
      near(goal.actual, 3 * eqMetres, 0.01);
      assert.equal(goal.points.at(-1).evidence.fraction, 1);
      assert.equal(goal.points.at(-1).directionAfter.elapsedSeconds, last + (otherLon === 0 ? 80 : 60) - track[0][0]);
    }
  }
});

test("průlet v obou sousedních intervalech prokazuje stejný výkon a uchová oba důkazy", async () => {
  const route = [[0, 0], [0, 1.5], [0, 0]];
  const track = [[28780, -0.02, 2500], [28800, -0.01, 2500], [28820, 0.01, 2500], [28840, 1.51, 2500],
    [28860, 1.49, 2500], [28880, 0.02, 2500]];
  const inbound = [28900, 0.01, 2500];
  const outbound = [28900, -0.01, 2500];
  const last = [28920, -0.02, 2500];
  for (const pair of [[inbound, outbound], [outbound, inbound]]) {
    const flight = await igc([...track, ...pair, last], route);
    const result = evaluate(flight, { roll: 0 });
    const goal = claim(result, "diamond_goal");
    assert.equal(goal.satisfaction, "satisfied");
    assert.equal(goal.variants[0].issue, null);
    near(goal.actual, 3 * eqMetres, 0.01);
    const finish = goal.points.at(-1);
    const proofs = [finish.evidence, ...finish.alternativeCrossings.map(({ evidence }) => evidence)]
      .sort((a, b) => a.elapsedSeconds - b.elapsedSeconds);
    assert.deepEqual(proofs.map(({ timestampUtc }) => timestampUtc.slice(11, 23)), ["08:01:33.333", "08:01:46.667"]);
    assert.equal(proofs[0].before.fixIndex, 5);
    assert.equal(flight.fixes[proofs[0].after.fixIndex].coordinates.lon, -0.01);
    assert.equal(flight.fixes[proofs[1].before.fixIndex].coordinates.lon, 0.01);
    assert.equal(proofs[1].after.fixIndex, 8);
    assert.deepEqual(claim(readEvaluationArchive(JSON.stringify(result), flight.sha256), "diamond_goal"), goal);
  }

  const outside = [28900, -0.01, 2500, 800, 0.02];
  const missing = [28910, 0, 2500, null, 0, "V"];
  for (const rows of [
    [inbound, outside, last],
    [outbound, inbound, missing, last],
    [outbound, inbound],
  ]) {
    const goal = claim(evaluate(await igc([...track, ...rows], route), { roll: 0 }), "diamond_goal");
    assert.equal(goal.satisfaction, "undetermined");
    assert.ok(goal.variants.every(({ issue }) => issue !== null));
    assert.ok(goal.points.every(({ alternativeCrossings }) => alternativeCrossings === undefined));
  }

  const heights = [...track.slice(0, -1), [28880, 0.02, 1500]];
  for (const [low, expected] of [[1200, "satisfied"], [500, "undetermined"]]) {
    const flight = await igc([...heights, [28900, -0.01, 1500], [28900, 0.01, low], [28920, -0.02, low]], route);
    const goal = claim(evaluate(flight, { roll: 0 }), "diamond_goal");
    assert.equal(goal.satisfaction, expected);
    near(goal.actual, 3 * eqMetres - (1500 - low) * 100, 0.01);
    near(goal.variants[0].possibleM, 3 * eqMetres, 0.01);
    if (low === 500) assert.match(goal.variants[0].issue, /mohou změnit výsledek výkonu/);
  }
});

test("opožděná poloha mimo pásku ponechá průlet v obou intervalech k posouzení", async () => {
  const route = [[0, 0], [0, 1.5], [0, 0]];
  const track = [[28780, -0.02, 2500], [28800, -0.01, 2500], [28820, 0.01, 2500], [28840, 1.51, 2500],
    [28860, 1.49, 2500], [28880, 0.02, 2500], [28900, 0.01, 2500], [28900, -0.01, 2500], [28920, -0.02, 2500]];
  for (const shift of [0, 86400 - 28910]) {
    for (const [late, expected] of [
      [[28900, -0.01, 2500, 800, 0.03], "undetermined"],
      [track[7], "satisfied"],
      [[28900, -0.01, 2500, 799], "satisfied"],
      [[28880, 0.02, 2500, 800, 0.03], "undetermined"],
    ]) {
      for (const copies of [[], [track.at(-1)]]) {
        const rows = [...track, late, ...copies, [28940, -0.03, 2500]].map(([time, ...rest]) => [time + shift, ...rest]);
        const flight = await igc(rows, route);
        assert.equal(flight.fixes[9].time.elapsedSeconds, null);
        const goal = claim(evaluate(flight, { roll: 0 }), "diamond_goal");
        assert.equal(goal.satisfaction, expected);
        assert.equal(goal.variants[0].issue === null, expected === "satisfied");
      }
    }
  }
});

test("rozporná výška opožděného fixu se posuzuje podle zdroje výšky výkonu", async () => {
  const route = [[0, 0], [0, 1.5], [0, 0]];
  const track = [[28780, -0.02], [28800, -0.01], [28820, 0.01], [28840, 1.51], [28860, 1.49],
    [28880, 0.02], [28900, 0.01], [28900, -0.01], [28920, -0.02]].map(([time, lon]) => [time, lon, 2500, 2500]);
  const end = [28940, -0.03, 2500, 2500];
  for (const [fix, affectedSource] of [
    [[28900, 0.01, 2500, 500], "gnss_pr"],
    [[28900, 0.01, 400, 2500], "pressure_raw"],
  ]) {
    const flight = await igc([...track, fix, end], route);
    const result = evaluate(flight, { roll: 0, gnss: true, heights: { heightCorrectionMode: "pressure_raw" } });
    const diamond = claim(result, "diamond_goal");
    const gold = claim(result, "gold_distance").variants.find(({ type }) => type === "out_and_return");
    assert.ok(gold);
    for (const variant of [diamond.variants[0], gold]) {
      assert.equal(variant.issue === null, variant.heightSource !== affectedSource);
      if (variant.issue) assert.match(variant.issue, /mohou změnit výsledek výkonu/);
      assert.equal(variant.points.at(-1).alternativeCrossings.length, variant.heightSource === affectedSource ? 2 : 1);
    }
  }
});

test("opožděná tlaková výška změní srážku, výhrada závisí na splnění limitu", async () => {
  const route = [[0, 0], [0, 1.5], [0, 0]];
  const track = [[28780, -0.02, 2500], [28800, -0.01, 2500], [28820, 0.01, 2500], [28840, 1.51, 2500],
    [28860, 1.49, 2500], [28880, 0.02, 2500], [28900, 0.01, 2500], [28900, -0.01, 2500], [28920, -0.02, 2500]];
  for (const [pressure, deduction, expected] of [[2499, 0, "satisfied"], [500, 100_000 / 3, "satisfied"], [400, 40_000, "undetermined"]]) {
    const flight = await igc([...track, [28900, 0.01, pressure], [28940, -0.03, 2500]], route);
    const snapshot = evaluate(flight, { roll: 0 });
    const goal = claim(snapshot, "diamond_goal");
    assert.equal(goal.satisfaction, expected);
    near(goal.actual, 3 * eqMetres - deduction, 0.01);
    assert.equal(goal.variants[0].issue === null, expected === "satisfied");
    const proof = goal.points.at(-1).evidence;
    assert.equal(proof.before.fixIndex, 9);
    assert.equal(proof.before.raw, flight.fixes[9].raw);
    assert.equal(proof.before.timestampUtc, flight.fixes[6].time.timestampUtc);
    assert.equal(proof.after.fixIndex, 8);
    assert.deepEqual(claim(readEvaluationArchive(JSON.stringify(snapshot), flight.sha256), "diamond_goal"), goal);
  }
});

test("lokální porovnání cíle prověří i opožděnou výšku a polohu běžného startu", async () => {
  const route = [[0, 0], [0, 1.5], [0, 0]];
  const track = [[28780, -0.02, 2500], [28800, -0.01, 2500], [28820, 0.01, 2500], [28840, 1.51, 2500],
    [28860, 1.49, 2500], [28880, 0.02, 2500], [28900, 0.01, 2500], [28900, -0.01, 2500], [28920, -0.02, 2500]];
  for (const [fix, issue, actual] of [
    [[28820, 0.01, 5500], /mohou změnit výsledek výkonu/, 3 * eqMetres - 50_000],
    [[28820, 0.01, 2500, 800, 0.03], /startovní pásky/, 3 * eqMetres],
  ]) {
    for (const index of [3, track.length]) {
      const flight = await igc([...track.slice(0, index), fix, ...track.slice(index), [28940, -0.03, 2500]], route);
      const goal = claim(evaluate(flight, { roll: 0 }), "diamond_goal");
      assert.equal(goal.satisfaction, "undetermined");
      assert.match(goal.variants[0].issue, issue);
      near(goal.actual, actual, 0.01);
    }
  }
});

test("dvě běžné pásky prověří opožděnou polohu i výšku stejně jako včasný fix", async () => {
  const route = [[0, 0], [0, 1.5], [0, 0]];
  const track = [[28780, -0.02, 2500], [28800, -0.01, 2500], [28820, 0.01, 2500], [28840, 1.51, 2500],
    [28860, 1.49, 2500], [28880, 0.02, 2500], [28900, 0.02, 2500], [28920, -0.02, 2500]];
  for (const [fix, deduction, issue] of [
    [[28820, 0.01, 2500, 800, 0.03], 0, /startovní pásky/],
    [[28820, 0.01, 5500], 50_000, /mohou změnit výsledek výkonu/],
    [[28900, 0.02, 0], 25_000, null],
  ]) {
    const inOrder = track.findIndex(([time]) => time === fix[0]) + 1;
    for (const index of [inOrder, track.length]) {
      const flight = await igc([...track.slice(0, index), fix, ...track.slice(index), [28940, -0.03, 2500]], route);
      const goal = claim(evaluate(flight, { roll: 0 }), "diamond_goal");
      assert.equal(goal.satisfaction, issue ? "undetermined" : "satisfied");
      near(goal.actual, 3 * eqMetres - deduction, 0.01);
      const variant = goal.variants[0];
      if (issue) assert.match(variant.issue, issue);
      else assert.equal(variant.issue, null);
      if (deduction > 0) near(variant.possibleM, 3 * eqMetres, 0.01);
    }
  }
});

test("opožděná poloha může potvrdit stejný průlet páskou a uchovat vlastní řádek", async () => {
  const route = [[0, 0], [0, 1.5], [0, 0]];
  const track = [[28780, -0.02, 2500], [28800, -0.01, 2500], [28820, 0.01, 2500], [28840, 0.02, 2500], [28860, 1.51, 2500],
    [28880, 1.49, 2500], [28900, 0.02, 2500], [28920, -0.02, 2500]];
  for (const shift of [0, 86400 - 28830]) {
    for (const lon of [0.02, -0.01]) {
      for (const index of [track.length - 1, track.length]) {
        const rows = [...track.slice(0, index), [28820, lon, 2500], ...track.slice(index), [28940, -0.03, 2500]]
          .map(([time, ...rest]) => [time + shift, ...rest]);
        const flight = await igc(rows, route);
        assert.equal(flight.fixes[index].time.elapsedSeconds, null);
        const result = evaluate(flight, { roll: 0 });
        const goal = claim(result, "diamond_goal");
        assert.equal(goal.satisfaction, "satisfied");
        assert.equal(goal.variants[0].issue, null);
        near(goal.actual, 3 * eqMetres, 0.01);
        const start = goal.points[0];
        const proofs = [start.evidence, ...start.alternativeCrossings.map(({ evidence }) => evidence)];
        const delayed = proofs.flatMap(({ before, after }) => [before, after]).find(({ fixIndex }) => fixIndex === index);
        assert.equal(delayed.raw, flight.fixes[index].raw);
        assert.equal(delayed.timestampUtc, flight.fixes[2].time.timestampUtc);
        assert.deepEqual(claim(readEvaluationArchive(JSON.stringify(result), flight.sha256), "diamond_goal"), goal);
      }
    }
  }
});

test("opožděná polohová alternativa u svědka směru ponechá pásku k posouzení", async () => {
  const route = [[0, 0], [0, 1.5], [0, 0]];
  const track = [[28780, -0.02, 2500], [28800, -0.01, 2500], [28820, 0, 2500], [28840, 0.02, 2500],
    [28860, 1.51, 2500], [28880, 1.49, 2500], [28900, 0.02, 2500], [28920, -0.02, 2500]];
  const flight = await igc([...track, [28840, -0.02, 2500], [28940, -0.03, 2500]], route);
  const goal = claim(evaluate(flight, { roll: 0 }), "diamond_goal");
  assert.equal(goal.satisfaction, "undetermined");
  assert.match(goal.variants[0].issue, /startovní pásky/);
});

test("dva opožděné fixy po půlnoci zachovají rozpory cílové pásky", async () => {
  const route = [[0, 0], [0, 1.5], [0, 0]];
  const track = [[28780, -0.02, 2500], [28800, -0.01, 2500], [28820, 0.01, 2500], [28840, 0.02, 2500], [28860, 1.51, 2500],
    [28880, 1.49, 2500], [28900, 0.02, 2500], [28920, -0.02, 2500]];
  for (const delayed of [
    [[28900, -0.02, 500], [28880, 1.495, 2500, 800, 0.03]],
    [[28900, -0.02, 500], [28881, 1.495, 2500, 800, 0.03]],
    [[28900, -0.02, 500], [28919, -0.02, 2500]],
    [[28900, -0.02, 500], [28903, -0.02, 2500]],
  ]) {
    for (const rows of [
      [...track, ...delayed],
      [...track, ...delayed.toReversed()],
      [...track, ...delayed].sort((a, b) => a[0] - b[0]),
    ]) {
      const flight = await igc([...rows, [28940, -0.03, 2500]].map(([time, ...rest]) => [time + 57_490, ...rest]), route);
      assert.equal(flight.fixes.at(-1).time.elapsedSeconds, 160);
      const goal = claim(evaluate(flight, { roll: 0 }), "diamond_goal");
      assert.equal(goal.satisfaction, "undetermined");
      assert.match(goal.variants[0].issue, /cílové pásky|mohou změnit/);
    }
  }
});

test("možný dřívější den fixu zpochybní cílovou pásku i po zvoleném cíli", async () => {
  const route = [[0, 0], [0, 1.5], [0, 0]];
  const track = [[28780, -0.02, 2500], [28800, -0.01, 2500], [28820, 0.01, 2500], [28840, 0.02, 2500], [28860, 1.51, 2500],
    [28880, 1.49, 2500], [28900, 0.02, 2500], [28920, -0.02, 2500]];
  const delayed = [[28900, -0.02, 500], [28909, -0.02, 2500], [28918, -0.02, 2500]];
  const flight = await igc([...track, ...delayed, [28940, -0.03, 2500]].map(([time, ...rest]) => [time + 57_490, ...rest]), route);
  assert.deepEqual(flight.fixes[8].time.possibleEarlierElapsedSeconds, [120]);
  assert.equal(flight.fixes.at(-1).time.elapsedSeconds, 86_560);
  const goal = claim(evaluate(flight, { roll: 0, end: 7 }), "diamond_goal");
  assert.equal(goal.satisfaction, "undetermined");
  assert.match(goal.variants[0].issue, /Nejednoznačné datum fixu/);

  const morning = [[28910, 0.02, 2500], [28915, 0.02, 2500], track.at(-1)];
  const withMorning = [...track.slice(0, -1), ...morning];
  const copies = [track[5], track[6], ...morning];
  const uninterrupted = await igc([...withMorning, ...copies].map(([time, ...rest]) => [time + 57_490, ...rest]), route);
  assert.ok(uninterrupted.fixes.at(-1).time.elapsedSeconds > 86_400);
  const identical = claim(evaluate(uninterrupted, { roll: 0, end: withMorning.length - 1 }), "diamond_goal");
  assert.equal(identical.satisfaction, "satisfied");
  near(identical.actual, 3 * eqMetres, 0.01);
});

test("možný dřívější den se posuzuje i pro rozpornou ranní výšku", async () => {
  const route = [[0, 0], [0, 1.5], [0, 0]];
  const track = [[28780, -0.02], [28800, -0.01], [28820, 0.01], [28840, 0.02], [28860, 1.51], [28880, 1.49],
    [28900, 0.02], [28910, 0.02], [28915, 0.02], [28920, -0.02]].map(([time, lon]) => [time, lon, 3500]);
  const conflict = [28920, -0.02, 0];
  const resumed = [28930, -0.02, 3500];
  const readRows = (rows) => igc(rows.map(([time, ...rest]) => [time + 57_490, ...rest]), route);
  const chronological = await readRows([...track, conflict, resumed]);
  const late = await readRows([...track, ...track.slice(5, -1), conflict, resumed]);
  assert.deepEqual(late.fixes.at(-2).time.possibleEarlierElapsedSeconds, [140]);
  assert.equal(late.fixes.at(-1).time.possibleEarlierElapsedSeconds, undefined);
  const orderedGoal = claim(evaluate(chronological, { roll: 0 }), "diamond_goal");
  assert.equal(orderedGoal.satisfaction, "undetermined");
  near(orderedGoal.actual, 3 * eqMetres - 75_000, 0.01);
  const lateGoal = claim(evaluate(late, { roll: 0, end: track.length - 1 }), "diamond_goal");
  assert.equal(lateGoal.satisfaction, "undetermined");
  assert.match(lateGoal.variants[0].issue, /Nejednoznačné datum fixu/);
});

test("nejasný den nezdvojí výhradu k již zohledněnému fixu", async () => {
  const route = [[0, 0], [0, 1.5], [0, 0]];
  const track = [[28780, -0.02], [28800, -0.01], [28820, 0.01], [28840, 0.02], [28860, 1.51], [28880, 1.49],
    [28900, 0.02], [28910, 0.02], [28915, 0.02], [28920, -0.02], [28925, -0.02], [28930, -0.02]]
    .map(([time, lon]) => [time, lon, 3500]);
  const assigned = [28920, -0.02, 3400];
  for (const [possible, status] of [
    [assigned, "satisfied"],
    [[28920, -0.02, 3400, 700], "satisfied"],
    [[28920, -0.02, 0], "undetermined"],
    [[28920, -0.02, 3400, 800, 0.03], "undetermined"],
  ]) {
    const ambiguousIndex = track.length + 1 + track.slice(5, 9).length;
    const rows = [...track, assigned, ...track.slice(5, 9), possible, ...track.slice(10)];
    const flight = await igc(rows.map(([time, ...rest]) => [time + 57_490, ...rest]), route);
    assert.equal(flight.fixes[track.length].time.elapsedSeconds, null);
    assert.deepEqual(flight.fixes[ambiguousIndex].time.possibleEarlierElapsedSeconds, [140]);
    const goal = claim(evaluate(flight, { roll: 0, end: track.length - 1 }), "diamond_goal");
    assert.equal(goal.satisfaction, status);
    near(goal.actual, 3 * eqMetres, 0.01);
    if (status === "satisfied") assert.equal(goal.variants[0].issue, null);
    else assert.match(goal.variants[0].issue, /Nejednoznačné datum fixu/);
  }

  const climb = track.map((row) => row[0] === assigned[0] ? [row[0], row[1], 6000] : row);
  const rows = [...climb, assigned, ...climb.slice(5, 9), assigned, ...climb.slice(10)];
  const flight = await igc(rows.map(([time, ...rest]) => [time + 57_490, ...rest]), route);
  const gain = claim(evaluate(flight, { roll: 0, end: climb.length - 1 }), "silver_height");
  assert.equal(gain.satisfaction, "undetermined");
  assert.equal(gain.actual, 0);
});

test("výškový rozsah pásky platí i pro krajní fix alternativní polohy", async () => {
  const route = [[0, 0], [0, 1.5], [0, 0]];
  const track = [[28780, -0.02], [28800, -0.01], [28820, 0.01], [28840, 0.02], [28860, 1.51], [28880, 1.49],
    [28900, 0.02], [28910, 0.02], [28915, 0.02], [28920, -0.02], [28925, -0.02], [28930, -0.02]]
    .map(([time, lon]) => [time, lon, 3500]);
  const raw = { heightCorrectionMode: "pressure_raw" };
  const identity = calibration("2023-02-17", [{ indicated: 0, etalon: 0 }, { indicated: 16_000, etalon: 16_000 }]);
  const corrected = calibration("2023-02-17", [{ indicated: 0, etalon: 200 }, { indicated: 16_000, etalon: 16_200 }]);
  for (const [pressure, heights, withinRange] of [
    [14999, identity, true], [15000, raw, false], [15100, identity, false], [14900, corrected, false],
  ]) {
    for (const lon of [-0.02, -0.01]) {
      const alternate = [28920, lon, pressure];
      for (const [rows, end] of [
        [[...track.slice(0, 10), alternate, ...track.slice(10)], track.length],
        [[...track, alternate, ...track.slice(5, 9), alternate, ...track.slice(10)], track.length - 1],
      ]) {
        const flight = await igc(rows.map(([time, ...rest]) => [time + 57_490, ...rest]), route);
        const goal = claim(evaluate(flight, { roll: 0, end, heights }), "diamond_goal");
        assert.equal(goal.satisfaction, withinRange ? "satisfied" : "undetermined", `${pressure} m, ${lon}°, ${heights.heightCorrectionMode}, konec ${end}`);
        near(goal.actual, 3 * eqMetres, 0.01);
        assert.equal(goal.variants[0].issue === null, withinRange);
      }
    }
  }
});

test("výškový rozsah zahrne opožděný tlak i v sekundě bez včasného fixu", async () => {
  const route = [[0, 0], [0, 1.5], [0, 0]];
  const before = [[28780, -0.02], [28800, -0.01], [28820, 0.01], [28840, 0.02], [28860, 1.51]]
    .map(([time, lon]) => [time, lon, 3500]);
  const after = [[28880, 1.49], [28900, 0.02], [28910, 0.02], [28915, 0.02], [28920, -0.02], [28925, -0.02], [28930, -0.02]]
    .map(([time, lon]) => [time, lon, 3500]);
  const heights = calibration("2023-02-17", [{ indicated: 0, etalon: 0 }, { indicated: 16_000, etalon: 16_000 }]);
  for (const [time, lon, pressure, withinRange] of [[28875, 1.49, 15100, false], [28875, 1.49, 14999, true], [28929, -0.02, 15100, true]]) {
    for (const quality of ["A", "V"]) {
      const extra = [time, lon, pressure, 800, 0, quality];
      for (const late of [false, true]) {
        const track = [...before, ...after];
        const rows = late ? [...track, extra] : [...track, extra].toSorted((a, b) => a[0] - b[0]);
        const flight = await igc([...rows, [28940, -0.03, 3500]], route);
        assert.equal(flight.fixes[rows.indexOf(extra)].time.elapsedSeconds, late ? null : time - 28780);
        const goal = claim(evaluate(flight, { roll: 0, heights }), "diamond_goal");
        assert.equal(goal.satisfaction, withinRange ? "satisfied" : "undetermined");
        near(goal.actual, 3 * eqMetres, 0.01);
        if (withinRange) assert.equal(goal.variants[0].issue, null);
        else assert.match(goal.variants[0].issue, /15 000 m/);
      }
    }
  }
});

test("možný dřívější den se zachová i při odmítnutí opožděného ranního fixu", async () => {
  const route = [[0, 0], [0, 1.5], [0, 0]];
  const track = [[28780, -0.02], [28800, -0.01], [28820, 0.01], [28840, 0.02], [28860, 1.51], [28880, 1.49],
    [28900, 0.02], [28910, 0.02], [28915, 0.02], [28917, 0.02], [28919, -0.02], [28920, -0.02]]
    .map(([time, lon]) => [time, lon, 3500]);
  const conflict = [28919, -0.02, 0];
  const readRows = (rows) => igc(rows.map(([time, ...rest]) => [time + 57_490, ...rest]), route);
  const ordered = await readRows([...track, conflict, [28931, -0.02, 3500]].toSorted((a, b) => a[0] - b[0]));
  const orderedGoal = claim(evaluate(ordered, { roll: 0 }), "diamond_goal");
  assert.equal(orderedGoal.satisfaction, "undetermined");
  near(orderedGoal.actual, 3 * eqMetres - 75_000, 0.01);
  for (const expected of [[139], [86_539, 139], [172_939, 86_539, 139]]) {
    const repetitions = expected.flatMap(() => track.slice(5));
    for (const extension of [[], [[28930, -0.02, 3500]]]) {
      const late = await readRows([...track, ...repetitions, ...extension, conflict, [28931, -0.02, 3500]]);
      assert.equal(late.fixes.at(-2).time.elapsedSeconds, null);
      assert.deepEqual(late.fixes.at(-2).time.possibleEarlierElapsedSeconds, expected);
      assert.equal(late.fixes.at(-1).time.possibleEarlierElapsedSeconds, undefined);
      const goal = claim(evaluate(late, { roll: 0, end: track.length - 1 }), "diamond_goal");
      assert.equal(goal.satisfaction, "undetermined");
      assert.match(goal.variants[0].issue, /Nejednoznačné datum fixu/);
    }
  }
});

test("možný dřívější fix se posoudí vůči výškovému stropu uvnitř důkazu", async () => {
  const route = [[0, 0], [0, 1.5], [0, 0]];
  const track = [[28780, -0.02], [28800, -0.01], [28820, 0.01], [28840, 0.02], [28860, 1.51], [28880, 1.49],
    [28900, 0.02], [28910, 0.02], [28915, 0.02], [28917, 0.02], [28919, -0.02], [28920, -0.02]]
    .map(([time, lon]) => [time, lon, 3500]);
  const corrected = calibration("2023-02-17", [{ indicated: 0, etalon: 200 }, { indicated: 16_000, etalon: 16_200 }]);
  for (const [pressure, heights] of [[15100, calibration()], [14900, corrected]]) {
    const rows = [...track, [28880, 1.49, pressure], ...track.slice(6), [28931, -0.02, 3500]];
    const flight = await igc(rows.map(([time, ...rest]) => [time + 57_490, ...rest]), route);
    assert.deepEqual(flight.fixes[track.length].time.possibleEarlierElapsedSeconds, [100]);
    const result = evaluate(flight, { roll: 0, end: track.length - 1, heights });
    const goal = claim(result, "diamond_goal");
    assert.equal(goal.satisfaction, "undetermined");
    assert.match(goal.variants[0].issue, /Nejednoznačné datum.*15 000 m/);
  }
  const morning = [[28910, 0.02, 3500], [28915, 0.02, 3500], [28920, 0.02, 3500], [28925, -0.02, 3500], [28930, -0.02, 3500]];
  const observed = [...track.slice(0, 7), ...morning];
  const interior = [28915, 0.02, 15100];
  const rows = [...observed, interior, ...track.slice(5, 7), morning[0], interior, ...morning.slice(2)];
  const repeated = await igc(rows.map(([time, ...rest]) => [time + 57_490, ...rest]), route);
  assert.equal(repeated.fixes[observed.length].time.elapsedSeconds, null);
  assert.deepEqual(repeated.fixes[observed.length + 4].time.possibleEarlierElapsedSeconds, [135]);
  const goal = claim(evaluate(repeated, { roll: 0, end: observed.length - 1 }), "diamond_goal");
  assert.equal(goal.satisfaction, "undetermined");
  assert.match(goal.variants[0].issue, /15 000 m/);
});

test("rozporná poloha u otočného bodu dává stejný výsledek v obou pořadích řádků", async () => {
  const route = [[0, 0], [0, 1.5], [0, 0]];
  const before = [[28780, -0.02, 2500], [28800, -0.01, 2500], [28820, 0.01, 2500], [28840, 1.51, 2500]];
  const after = [[28860, 1.49, 2500], [28880, 0.02, 2500], [28900, 0.01, 2500], [28900, -0.01, 2500], [28920, -0.02, 2500]];
  const disputed = [28840, 1.48, 2500, 800, 0.1];
  for (const [extra, independent, expected] of [
    [disputed, [], "undetermined"],
    [before.at(-1), [], "satisfied"],
    [disputed, [[28850, 1.51, 2500]], "satisfied"],
  ]) {
    for (const delayed of [false, true]) {
      const rows = [...before, ...(delayed ? [] : [extra]), ...independent, ...after, ...(delayed ? [extra] : []),
        [28940, -0.03, 2500]];
      const flight = await igc(rows, route);
      const index = delayed ? rows.length - 2 : before.length;
      assert.equal(flight.fixes[index].time.elapsedSeconds, delayed ? null : 60);
      const goal = claim(evaluate(flight, { roll: 0 }), "diamond_goal");
      assert.equal(goal.satisfaction, expected);
      if (expected === "satisfied") {
        assert.equal(goal.variants[0].issue, null);
        near(goal.actual, 3 * eqMetres, 0.01);
        if (independent.length) assert.equal(goal.points[1].evidence.elapsedSeconds, 70);
      } else {
        assert.equal(goal.actual, null);
      }
    }
  }
});

test("opožděný fix uprostřed spojnice může zpochybnit dosažení otočného bodu", async () => {
  const route = [[0, 0], [0, 1.5], [0, 0]];
  const before = [[28780, -0.02, 2500], [28800, -0.01, 2500], [28820, 0.01, 2500], [28840, 1.499, 2500, 800, 0.01]];
  const after = [[28860, 1.499, 2500, 800, -0.01], [28880, 0.02, 2500], [28900, 0.01, 2500], [28900, -0.01, 2500],
    [28920, -0.02, 2500]];
  const intervening = [28850, 1.48, 2500];
  for (const [independent, expected] of [[[], "undetermined"], [[[28855, 1.505, 2500]], "satisfied"]]) {
    for (const delayed of [false, true]) {
      const rows = [...before, ...(delayed ? [] : [intervening]), ...independent, ...after,
        ...(delayed ? [intervening] : []), [28940, -0.03, 2500]];
      const flight = await igc(rows, route);
      const index = delayed ? rows.length - 2 : before.length;
      assert.equal(flight.fixes[index].time.elapsedSeconds, delayed ? null : 70);
      const goal = claim(evaluate(flight, { roll: 0 }), "diamond_goal");
      assert.equal(goal.satisfaction, expected);
      if (expected === "satisfied") {
        assert.equal(goal.variants[0].issue, null);
        near(goal.actual, 3 * eqMetres, 0.01);
      }
    }
  }
});

test("výpočet deklarace se dvěma OB nepoužije fix s opožděnou rozpornou polohou", async () => {
  const route = [[0, 0], [0, 1.5], [0.2, 0.5], [0, 0]];
  const before = [[28780, -0.02, 2500], [28800, -0.01, 2500], [28820, 0.01, 2500], [28840, 1.51, 2500]];
  const after = [[28860, 1.49, 2500], [28880, 0.5, 2500, 800, 0.2], [28900, 0.02, 2500], [28920, -0.02, 2500]];
  const conflict = [28840, 1.48, 2500, 800, 0.1];
  const clean = await igc([...before, ...after], route);
  assert.equal(evaluate(clean, { roll: 0 }).claims[0].course.status, "sequence_found");
  for (const rows of [[...before, conflict, ...after], [...before, ...after, conflict, [28940, -0.03, 2500]]]) {
    const flight = await igc(rows, route);
    const { course } = evaluate(flight, { roll: 0 }).claims[0];
    assert.equal(course.status, "sequence_unproven");
    assert.ok(course.incompleteObservations[0].uncertainFixes.some(({ reason }) => reason === "conflicting_duplicate_position"));
  }
  const startConflict = await igc([...before, ...after, [28820, 0.01, 2500, 800, 0.03], [28940, -0.03, 2500]], route);
  const start = evaluate(startConflict, { roll: 0 }).claims[0];
  assert.equal(start.course.status, "sequence_unproven");
  assert.equal(start.course.startCandidates[0].eligibility, "needs_position_review");
  const pressure = await igc([...before, ...after, [28820, 0.01, 5500], [28940, -0.03, 2500]], route);
  const height = evaluate(pressure, { roll: 0 }).claims[0];
  assert.equal(height.calculationStatus, "height_time_ambiguity");
  assert.ok(height.evidence.heightRecordConflicts.some(({ fixIndex, pressureRawM }) => fixIndex === 8 && pressureRawM === 5500));
});

test("start na pásce a start v pozdějším intervalu vyžadují doložený směr", async () => {
  const route = [[0, 0], [0, 1.5], [0, 0]];
  const track = [[28780, -0.06, 2500], [28800, -0.05, 2500], [28820, -0.02, 2500]];
  const sameSecond = [[28840, 0, 2500], [28840, -0.01, 2500]];
  const rest = [[28860, 0.02, 2500], [28880, 1.51, 2500], [28900, 0.02, 2500], [28920, -0.02, 2500]];
  for (const pair of [sameSecond, [...sameSecond].reverse()]) {
    const goal = claim(evaluate(await igc([...track, ...pair, ...rest], route), { roll: 0 }), "diamond_goal");
    assert.equal(goal.satisfaction, "satisfied");
    const start = goal.points[0];
    const passages = [start, ...start.alternativeCrossings].sort((a, b) => a.evidence.elapsedSeconds - b.evidence.elapsedSeconds);
    assert.equal(passages[0].evidence.fraction, 1);
    assert.equal(passages[0].directionAfter.clockUtc, "08:01:00");
    assert.equal(passages[1].directionAfter, null);
    near(passages[1].evidence.fraction, 1 / 3, 1e-8);
  }
});

test("fix potvrzující směr lokálního startu může současně doložit otočný bod", async () => {
  const route = [[0, 0], [0, 0.005], [1.8, 1.6], [0, 0]];
  const head = [[28800, -0.005, 1500], [28820, -0.002, 1500]];
  const touch = [28840, 0, 1500];
  const inbound = [28840, -0.001, 1500];
  const rest = [[28860, 0.005, 1500], [28870, 0, 1500, null, 0, "V"], [28880, 0.05, 1500, 800, 0.05],
    [28900, 0.5, 1500, 800, 0.5], [28920, 1.59, 1500, 800, 1.79], [28940, 1.6, 1500, 800, 1.8],
    [28960, 1.59, 1500, 800, 1.79], [28980, 0.5, 1500, 800, 0.5], [29000, 0.01, 1500, 800, 0.01],
    [29020, -0.01, 1500, 800, -0.01]];
  for (const alternatives of [[touch], [inbound], [touch, inbound], [inbound, touch]]) {
    const goal = claim(evaluate(await igc([...head, ...alternatives, ...rest], route)), "diamond_goal");
    assert.equal(goal.satisfaction, "satisfied");
    near(goal.actual, 534_331.52, 0.01);
    assert.equal(goal.variants[0].issue, null);
  }
});

test("posloupnost s cílem v obou intervalech použije stejnou polohu i k doložení otočného bodu", async () => {
  const route = [[0, 0], [1.8, 1.6], [0, 0.001], [0, 0]];
  const head = [[28800, -0.01, 1500, 800, -0.01], [28820, -0.002, 1500, 800, -0.002],
    [28840, 0.005, 1500, 800, 0.005], [28860, 0.05, 1500, 800, 0.05], [28880, 0.5, 1500, 800, 0.5],
    [28900, 1.59, 1500, 800, 1.79], [28920, 1.6, 1500, 800, 1.8], [28940, 0.5, 1500, 800, 0.5],
    [28960, 0.01, 1500]];
  const options = [[28980, -0.001, 1500], [28980, 0.001, 1500]];
  for (const alternatives of [[options[0]], [options[1]], options, [...options].reverse()]) {
    const flight = await igc([...head, ...alternatives, [29000, -0.01, 1500]], route);
    const goal = claim(evaluate(flight), "diamond_goal");
    assert.equal(goal.satisfaction, "satisfied");
    near(goal.actual, 534_182.79, 0.01);
    const finish = goal.points.at(-1).evidence;
    const turn = goal.points.at(-2).evidence;
    const disputedFix = finish.before.elapsedSeconds === 180 ? finish.before : finish.after;
    assert.equal(turn.kind === "recorded" ? turn.fixIndex : turn.after.fixIndex, disputedFix.fixIndex);
  }
});

test("start a cíl se v jednom lokálním průběhu opírají o stejnou volbu rozporného fixu", async () => {
  const route = [[0, 0], [0, 0.001]];
  const options = [[28820, -0.001, 1500], [28820, 0.002, 1500]];
  for (const alternatives of [[options[0]], [options[1]], options, [...options].reverse()]) {
    const flight = await igc([[28800, -0.002, 1500], ...alternatives, [28840, 0.003, 1500]], route);
    const diploma = claim(evaluate(flight, { release: 0 }), "diploma");
    const goal = diploma.variants.find(({ type }) => type === "goal");
    assert.equal(goal.issue, null);
    near(goal.score.officialM, eqMetres / 1000, 0.01);
    const rawAtDisputedTime = ({ evidence }) => [evidence.before, evidence.after].find(({ elapsedSeconds }) => elapsedSeconds === 20);
    assert.equal(rawAtDisputedTime(goal.points[0]).fixIndex, rawAtDisputedTime(goal.points.at(-1)).fixIndex);
  }
});

test("opakované mezery po 20 sekundách nemění výpočet ani nevyžadují upozornění", async () => {
  const track = Array.from({ length: 1820 }, (_, index) => [
    28800 + index * 10, index < 150 ? 0 : 0.60, index < 140 ? 500 : 5650,
  ]).filter((_, index) => ![60, 80, 100].includes(index));
  const flight = await igc(track);
  const result = evaluate(flight, { roll: 0 });
  for (const id of ["silver_distance", "silver_duration", "diamond_height"]) {
    const item = claim(result, id);
    assert.equal(item.satisfaction, "satisfied");
    assert.equal(item.evidence.continuityGap, null);
  }
  assert.ok(claim(result, "silver_duration").actual > 18_000);
  assert.equal(claim(result, "diamond_height").actual, 5150);
});

test("nejistý vyšší stupeň diplomu zachová doložených 750 km", async () => {
  const route = [[0, 0], [0, 4.55], [0, 0]];
  const flight = await igc([
    [28780, -0.02, 5000], [28800, -0.015, 5000], [28820, 0.01, 5000],
    [28840, 4.54, 5000], [28860, 4.56, 5000], [28880, 0.04, 3800],
    [28900, 0.001, 4000], [28900, 0.0015, 4300], [28920, -0.019, 1000],
  ], route);
  const item = claim(evaluate(flight, { roll: 0 }), "diploma");
  assert.ok(item.actual >= 750_000 && item.actual < 1_000_000);
  assert.equal(item.satisfaction, "satisfied");
  assert.equal(item.diplomaLevelM, 750_000);
  const selected = item.variants.find(({ id }) => id === item.selectedVariantId);
  assert.ok(selected.possibleM >= 1_000_000);
  assert.equal(selected.issue, null);
  const distance = freeDistance(item.variants);
  assert.equal(distance.provenM, item.actual);
  assert.ok(distance.reviewM >= 1_000_000);
});

test("volná vzdálenost použije doloženou dolní mez i při nejistém splnění 750 km", async () => {
  const route = [[0, 0], [0, 3.42], [0, 0]];
  const track = [
    [28780, -0.02, 5000], [28800, -0.015, 5000], [28820, 0.01, 5000],
    [28840, 3.41, 5000], [28860, 3.43, 5000], [28880, 0.04, 3800],
    [28900, 0.001, 4000], [28900, 0.0015, 4300], [28920, -0.019, 1000],
  ];
  for (const [rows, expected] of [
    [track, 748_095.11],
    [[...track, [28900, 0.001, 4200, 800, 0, "V"], [28940, -0.02, 1000]], 738_642.33],
  ]) {
    const diploma = claim(evaluate(await igc(rows, route), { roll: 0 }), "diploma");
    assert.equal(diploma.satisfaction, "undetermined");
    const { provenM, reviewM } = freeDistance(diploma.variants);
    near(provenM, expected, 0.01);
    near(reviewM, 763_095.11, 0.01);
  }
});

test("přesná deklarace nedostane přednost před vyšším doloženým stupněm diplomu", async () => {
  const route = [[0, 0], [0, 4.25], [0, 0.40]];
  const flight = await igc([-0.02, -0.01, 0.01, 0.02, 4.26, 4.24, 0.41, 0.39, -0.60, -0.62]
    .map((lon, i) => [28780 + 20 * i, lon, 3500]), route);
  const diploma = claim(evaluate(flight, { roll: 0 }), "diploma");
  assert.equal(diploma.diplomaLevelM, 1_000_000);
  assert.ok(diploma.variants.some(({ startKind, finishKind, issue, score }) =>
    startKind === "line" && finishKind === "line" && issue === null && score.officialM >= 750_000 && score.officialM < 1_000_000));
  const defaultVariant = defaultPerformanceVariant(diploma, flight.originalDeclaration, performancePresentation(diploma).status);
  assert.equal(defaultVariant.id, diploma.selectedVariantId);
});

test("odstupy 20, 21, 60 a 61 sekund mění upozornění a nikdy nezkracují dobu", async () => {
  for (const [seconds, kind] of [[20, null], [21, "short_gap"], [60, "short_gap"], [61, "long_gap"]]) {
    const track = [[28799, 0, 500], ...Array.from({ length: 11 }, (_, i) => [28800 + i, 0, 500]),
      ...Array.from({ length: 11 }, (_, i) => [28810 + seconds + i, 0, 500])];
    const item = claim(evaluate(await igc(track), { roll: 0 }), "silver_duration");
    assert.equal(item.actual, 20 + seconds);
    assert.equal(item.evidence.continuityGap?.kind ?? null, kind);
    assert.equal(item.evidence.continuityGap?.seconds ?? null, kind ? seconds : null);
    assert.equal(item.reasons.some((reason) => reason.includes("druhého zapisovače")), seconds > 60);
  }
  const slower = Array.from({ length: 20 }, (_, i) => [28800 + i * 20 + (i >= 10 ? 19 : 0), 0, 500]);
  const item = claim(evaluate(await igc(slower)), "silver_duration");
  assert.equal(item.evidence.continuityGap?.seconds, 39);
});

test("seskupené časové anomálie 0/2 s neukončí vytrvalost ani nezakryjí skutečné výpadky", async () => {
  const fixes = Array.from({ length: 18_104 }, (_, i) => [
    28800 + i - Number(i % 8 === 3 || i % 8 === 5), i * 0.00036, 1000 + i % 21,
  ]);
  const original = claim(evaluate(await igc(fixes), { roll: 0 }), "silver_duration");
  assert.equal(original.actual, 18_102);
  assert.equal(original.satisfaction, "satisfied");
  assert.equal(original.evidence.continuityGap, null);
  assert.equal(original.searchCoverage.complete, true);
  const withGaps = fixes.filter((_, i) => i < 601 || i > 624);
  const interrupted = claim(evaluate(await igc(withGaps), { roll: 0 }), "silver_duration");
  assert.equal(interrupted.actual, original.actual);
  assert.equal(interrupted.evidence.continuityGap.kind, "short_gap");
  assert.equal(interrupted.evidence.continuityGap.affectsProof, true);
  assert.equal(interrupted.satisfaction, "satisfied");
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
      assert.equal(item.satisfaction, "satisfied");
      assert.equal(item.searchCoverage.complete, false);
      const gap = item.evidence.continuityGap;
      assert.equal(gap.kind, "short_gap");
      assert.equal(gap.affectsProof, true);
      assert.deepEqual(describeGaps([gap]), expectedGaps.slice(0, 1));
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
      checkGaps(channel.shortGaps);
    }
    for (const id of ["silver_duration", "gold_duration"]) {
      const item = claim(result, id);
      assert.equal(item.actual, 18_400);
      assert.equal(item.satisfaction, "satisfied");
      assert.equal(item.evidence.continuityGap, null);
    }
    const restored = readEvaluationArchive(JSON.stringify(result), flight.sha256);
    assert.deepEqual(claim(restored, "silver_duration"), claim(result, "silver_duration"));
  }
});

test("rozporné polohy zachovají časový doklad a okolní 60sekundový odstup k posouzení", async () => {
  const flight = await igc([[28790, 0.01, 100], [28800, 0.02, 100], [28810, 0.03, 100],
    [28870, 1, null, null], [28870, 2, null, null],
    ...Array.from({ length: 1802 }, (_, index) => [28930 + index * 10, 0.54, 2000])]);
  const result = evaluate(flight, { roll: 0 });
  for (const id of ["silver_duration", "silver_distance", "silver_height"]) {
    const item = claim(result, id);
    assert.equal(item.satisfaction, "satisfied");
    assert.equal(item.evidence.continuityGap.seconds, 60);
    assert.equal(item.evidence.continuityGap.affectsProof, true);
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
  assert.equal(distance.satisfaction, "satisfied");
  assert.equal(distance.numericalConditionMet, true);
  assert.equal(distance.evidence.continuityGap.kind, "short_gap");
  assert.equal(distance.evidence.continuityGap.seconds, 40);
  assert.deepEqual(result.statistics.continuity.position.shortGaps.map(({ seconds }) => seconds), [40, 40, 40]);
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
    assert.equal(item.satisfaction, "satisfied");
    assert.equal(item.evidence.continuityGap, null);
  }
  assert.equal(result.statistics.continuity.position.shortGaps[0].unavailableRecords.count, 9);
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
    assert.equal(item.satisfaction, "satisfied");
    assert.equal(item.evidence.continuityGap, null);
    assert.equal(claim(withPressure, id).satisfaction, "satisfied");
    assert.equal(claim(withPressure, id).evidence.continuityGap, null);
  }
  const gaps = withoutPressure.statistics.continuity.pressure.shortGaps;
  assert.equal(gaps.length, 3);
  for (const { seconds, before, after, unavailableRecords } of gaps) {
    assert.equal(seconds, 20);
    assert.deepEqual(unavailableRecords, {
      count: 19, firstLineNumber: before.lineNumber + 1, lastLineNumber: after.lineNumber - 1,
    });
  }
  assert.equal(gaps[0].before.clockUtc, "23:59:55");
  assert.equal(gaps[0].after.clockUtc, "00:00:15");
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

test("36IVALQ1 spočte celou vytrvalost a cílová páska je doložena v obou interpretacích", async () => {
  const path = "references/cases/36IVALQ1/36IVALQ1";
  const flight = await importIgc(await read(path + ".igc"));
  const archived = readEvaluationArchive((await read(path + "-hodnoceni-r1.json")).toString(), flight.sha256);
  assert.deepEqual(archived.eventProposals.landing, []);
  const result = evaluateDiamondFlight(flight, {
    id: archived.id, evaluationAsOf: archived.evaluationAsOf, coreVersion: evaluationCoreVersion,
    selections: archived.selections, previous: archived,
  });
  assert.equal(result.eventProposals.landing[0].evidence.clockUtc, "17:12:33");
  const preview = calculatePerformancePreview(flight, result, null);
  assert.ok(preview);
  assert.ok(preview.assumptions.some(({ kind, evidence }) => kind === "landing" && evidence.clockUtc === "17:12:33"));
  const duration = preview.results.claims.find(({ id }) => id === "silver_duration");
  assert.equal(duration.points.at(-1).evidence.clockUtc, "17:12:33");
  assert.equal(duration.satisfaction, "satisfied");
  assert.equal(duration.actual, 32_123);
  assert.equal(duration.evidence.continuityGap, null);
  const diploma = preview.results.claims.find(({ id }) => id === "diploma");
  const routes = diploma.variants.filter(({ startKind, finishKind, score }) =>
    startKind === "line" && finishKind === "line" && score?.officialM >= 750_000);
  assert.equal(diploma.satisfaction, "undetermined");
  assert.equal(performancePresentation(diploma).status, "satisfied");
  assert.equal(diploma.numericalConditionMet, true);
  const distance = freeDistance(diploma.variants);
  near(distance.provenM, 754_588.49, 0.01);
  assert.equal(distance.reviewM, null);
  assert.equal(routes.length, 1);
  for (const route of routes) {
    near(route.score.officialM, 753_178.46, 0.01);
    assert.equal(route.issue, null);
    assert.ok([43140, 43141].includes(route.points.at(-1).evidence.before.lineNumber));
    assert.equal(route.points.at(-1).evidence.after.lineNumber, 43143);
  }
  const preferred = defaultPerformanceVariant(diploma, flight.originalDeclaration, performancePresentation(diploma).status);
  assert.equal(preferred, routes[0]);
  const withIssue = { ...diploma, variants: diploma.variants.map((variant) =>
    variant === preferred ? { ...variant, issue: "Průlet přes mezeru v polohovém záznamu." } : variant) };
  assert.equal(defaultPerformanceVariant(withIssue, flight.originalDeclaration, "satisfied").id, diploma.selectedVariantId);
});

const fap = async () => ({
  heightCorrectionMode: "pressure_calibrated",
  calibration: ConfirmedCalibration.fromVerifiedJson(JSON.parse(await read("fixtures/calibration-FAP-2023.json")),
    { id: "FAP-2023", revision: 1 }),
});

test("původní let 500 km má vlastní body pro zlato, diamant a převýšení; mapa Excelu zůstává oddělená", async () => {
  const fixture = JSON.parse(await read("fixtures/rules/sc3-2025-diamond-distance-559vfap1.json"));
  const flight = await importIgc(await read("references/flight/559vfap1.igc"));
  const release = flight.fixes.find(({ time }) => time?.clockUtc === fixture.inputs.manual_release_reference_utc).index;
  const result = evaluate(flight, { release, heights: await fap(), legacyFinish: "start:0:1" });
  assert.equal(result.claims[0].calculation, null);
  const diamond = claim(result, "diamond_distance");
  const distance = freeDistance(claim(result, "diploma").variants);
  assert.ok(distance.provenM >= 500_000 && distance.provenM < 750_000);
  assert.equal(diamond.numericalConditionMet, true);
  assert.ok(diamond.variants.some((variant) => variant.startKind === "line" && variant.finishKind === "line" &&
    Math.abs(variant.score?.officialM - fixture.expected.official_distance_m) < 0.001));
  assert.equal(claim(result, "diamond_goal").numericalConditionMet, null);
  const gain = claim(result, "silver_height");
  near(gain.actual, 1578.57, 0.02);
  assert.equal(gain.evidence.continuityGap, null);
  assert.notDeepEqual(gain.points.map(({ evidence }) => evidence.elapsedSeconds),
    diamond.points.slice(-2).map(({ evidence }) => evidence.elapsedSeconds));
});
