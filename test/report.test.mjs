import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { ConfirmedCalibration } from "../dist/calibration.js";
import { evaluateDiamondFlight, evaluationCoreVersion } from "../dist/evaluation.js";
import { importIgc } from "../dist/igc.js";
import { pressureHeights } from "../dist/pressure.js";
import { createFlightReport } from "../dist/report-pdf.js";
import { currentReportProof, emptyReport, evidenceUtc, readReportDraft, reportFieldProblem, reportOptions, reportProof } from "../dist/report-model.js";
import { prefillReport } from "../dist/report-prefill.js";
import { interpolatedEvidence, recordedEvidence } from "../dist/flight-evidence.js";
import { sha256Hex } from "../dist/sha256.js";

const read = (path) => readFile(new URL("../" + path, import.meta.url));
const file = "references/flight/559vfap1.igc";

test("PDF spojí skutečné důkazy vzdálenosti a převýšení a zachová ruční kontroly a diakritiku", async () => {
  const flight = await importIgc(await read(file));
  const calibration = ConfirmedCalibration.fromVerifiedJson(JSON.parse(await read("fixtures/calibration-FAP-2023.json")),
    { id: "FAP-2023", revision: 1 });
  const heightSelection = { heightCorrectionMode: "pressure_calibrated", calibration };
  const time = "2026-11-25T18:00:00.000Z";
  const index = (clock) => flight.fixes.find((point) => point.time?.clockUtc === clock).index;
  const result = evaluateDiamondFlight(flight, {
    id: "pdf-reference", evaluationAsOf: time, coreVersion: evaluationCoreVersion, heightSelection,
    selections: { release: { fixIndex: index("08:59:18"), status: "manual_override", source: "user", note: "" },
      endFixIndex: index("15:23:13"), distanceOrigin: null, course: { turnpointOrder: [1, 2], startId: null, finishId: null },
      performances: { rollStartFixIndex: index("08:55:59"), landingFixIndex: index("15:23:13"), gnssPositionRecorder: false } },
  });
  const claims = result.performances.claims;
  const distance = claims.find(({ id }) => id === "diamond_distance");
  const variant = distance.variants.find((candidate) => candidate.type === "three_turnpoint" && candidate.startKind === "line" &&
    candidate.finishKind === "line" && candidate.turnpointOrder.join(",") === "1,2" && candidate.issue === null);
  const height = claims.find(({ id }) => id === "silver_height");
  assert.ok(variant);
  const reversed = { ...variant, id: "reversed", turnpointOrder: [2, 1] };
  const fromRelease = { ...variant, id: "from-release", startKind: "release", finishKind: "fix" };
  const [declaredOption, alternateOption, releaseOption] =
    reportOptions({ ...distance, variants: [variant, reversed, fromRelease] }, result.originalDeclaration);
  assert.equal(declaredOption.label, "Deklarace · 3TP · páska → OB1 → OB2 → páska · 510,081 km");
  assert.equal(alternateOption.label, "3TP · páska → OB2 → OB1 → páska · 510,081 km");
  assert.equal(releaseOption.label, "3TP · vypnutí → OB1 → OB2 → cílový fix · 510,081 km");
  const choose = (claim, choice, checks = {}) => ({ claimId: claim.id, choice, fingerprint: reportProof(result, claim, choice).fingerprint, checks });
  const selection = choose(distance, "v:" + variant.id,
    { signature: { status: "concern", by: "Zkušební rozhodčí", date: "2026-11-25", note: "Čeká na výstup validátoru." } });
  assert.equal(currentReportProof(result, selection).actual, variant.score.officialM);
  assert.equal(currentReportProof(result, { ...selection, fingerprint: "stale" }), null);
  const address = "Zkušební adresa " + "Dlouhé řádky v hlášení ".repeat(12);
  const draft = { ...emptyReport, fields: { pilot: "Jiří" + " ".repeat(200) + "Černý", address, takeoffPlace: "Medlánky",
    takeoffTime: "2025-05-09T08:56", landingElevation: "285" },
    selections: [selection, choose(height, "result")],
    attachments: [{ name: "kalibrace.pdf", sha256: calibration.ref.sourceSha256, role: "calibration" }],
  };
  assert.deepEqual(readReportDraft(JSON.parse(JSON.stringify(draft))), draft);
  assert.throws(() => readReportDraft({ ...draft, fields: { takeoffTime: "2025-02-31T12:00" } }), /platné datum a čas/);
  assert.throws(() => readReportDraft({ ...draft, fields: { landingElevation: "chyba" } }), /musí být číslo/);
  const fontBytes = await read("node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf");
  const args = { result, fixes: flight.fixes, flightName: "559vfap1.igc", fontBytes,
    appVersion: "test", exportedAt: time, calibratedHeights: pressureHeights(flight.recorder, heightSelection) };
  await assert.rejects(() => createFlightReport({ ...args, draft: { ...draft, selections: [{ ...selection, fingerprint: "stale" }] } }),
    /Znovu potvrďte/);
  await assert.rejects(() => createFlightReport({ ...args, draft: { ...draft, fields: { takeoffTime: "2025-05-09T15:40" } } }),
    /mezi začátek rozjezdu a vypnutí/);
  await assert.rejects(() => createFlightReport({ ...args, draft: { ...draft, fields: { landingTime: "2025-05-09T09:00" } } }),
    /posledního fixu použitého ve vybraných důkazech/);
  const { fields, sources } = prefillReport(flight, result, { towDuration: "0:12:34" }, draft.fields);
  assert.equal(fields.takeoffElevation, "209.677");
  assert.equal(fields.landingElevation, "285");
  assert.equal(sources.takeoffElevation, "pressure_calibrated");
  assert.equal(prefillReport(flight, { ...result, performances: undefined }, {}, {}, args.calibratedHeights)
    .fields.takeoffElevation, "209.677");
  assert.equal(sources.landingElevation, undefined);
  assert.equal(fields.towDuration, "0:03:18");
  const { pdf, record } = await createFlightReport({ ...args, draft: { ...draft, fields }, sources });
  assert.equal(record.pdfSha256, await sha256Hex(pdf));
  assert.equal(record.igcSha256, flight.sha256);
  assert.equal(record.evaluationRevision, result.revision);
  const task = getDocument({ data: pdf.slice() });
  const parsed = await task.promise;
  try {
    assert.ok(parsed.numPages >= 4);
    const extract = async (index) => {
      const page = await parsed.getPage(index);
      const { width, height: pageHeight } = page.getViewport({ scale: 1 });
      assert.ok(Math.abs(width - 595.28) < .02 && Math.abs(pageHeight - 841.89) < .02);
      return (await page.getTextContent()).items.map(({ str }) => str).join(" ");
    };
    const first = await extract(1);
    assert.match(first, /Hlášení o splnění podmínky výkonného plachtaře/);
    assert.match(first, /Jiří Černý/);
    assert.match(first, /Potvrzení údajů a podpisy/);
    assert.match(first, /285 m n\. m\./);
    assert.match(first, /Sportovní odlet .* Startovní páska · LKCM BARAKY/);
    const full = (await Promise.all(Array.from({ length: parsed.numPages }, (_, n) => extract(n + 1)))).join(" ");
    assert.match(full, /Viz doplnění formuláře/);
    assert.match(full, /Zkušební adresa/);
    assert.match(full, /Diamant na vzdálenost/);
    assert.match(full, /510,081 km/);
    assert.match(full, /Traťové body použité pro výpočet vzdálenosti .* LKCM BARAKY · 49\.2408333°/);
    assert.match(full, /Stříbrné převýšení/);
    assert.match(full, /interpolace .* fixy #.* řádky/);
    assert.match(full, /G-podpisu .* Výhrada .* Zkušební rozhodčí/);
    assert.match(full, /Barogram .* Kalibrovaná tlaková výška/);
    assert.match(full, /kalibrace\.pdf/);
    assert.match(full, /209,677 m \(kalibrovaná tlaková výška\)/);
    assert.match(full, /0:03:18 \(při aerovleku\)/);
    assert.match(full, /Nadmořská výška místa vzletu \(m\) · Kalibrovaná tlaková výška/);
  } finally { await task.destroy(); }
});

test("předvyplnění přes půlnoc používá zvolené fixy a respektuje tlakový zdroj a způsob vzletu", async () => {
  const original = [
    "ALXVFAP", "HFDTE090525", "HFALGALTGPS:GEO", "HFPLTPILOT:Jan Novák",
    "B2359504900000N01600000EA0020000320", "B0000104900300N01600100EA0070000800",
    "B0019104900040N01600050EA0020000310",
  ];
  const flight = await importIgc(Buffer.from(original.join("\r\n")));
  const selections = { performances: { rollStartFixIndex: 0, landingFixIndex: 2 },
    release: { fixIndex: 1, status: "confirmed" } };
  const result = { selections, heightCorrectionMode: "pressure_raw" };
  assert.equal(reportFieldProblem({}, result), null);
  const automatic = prefillReport(flight, result, {}, {});
  assert.equal(automatic.fields.takeoffTime, "2025-05-09T23:59:50");
  assert.equal(automatic.fields.landingTime, "2025-05-10T00:19:10");
  assert.equal(automatic.fields.towDuration, "0:00:20");
  assert.equal(automatic.fields.takeoffElevation, "200");
  assert.equal(automatic.sources.takeoffElevation, "pressure_raw");
  const missingCalibrated = prefillReport(flight, { ...result, heightCorrectionMode: "pressure_calibrated",
    performances: { rollStart: { fixIndex: 0, raw: flight.fixes[0].raw, heightCorrectionMode: "pressure_calibrated",
      pressureCalibratedM: null } } }, {}, {});
  assert.equal(missingCalibrated.fields.takeoffElevation, undefined);
  assert.equal(missingCalibrated.sources.takeoffElevation, undefined);
  assert.equal(prefillReport(flight, result, { launchMethod: "Naviják" }, {}).fields.towDuration, undefined);
  assert.equal(prefillReport(flight, result, { birthDate: "2025-02-31" }, {}).fields.birthDate, undefined);
  assert.equal(prefillReport(flight, result, { birthDate: "0000-02-29" }, {}).fields.birthDate, undefined);
  assert.equal(prefillReport(flight, result, {}, { takeoffElevation: "" }).fields.takeoffElevation, "");
  const undated = await importIgc(Buffer.from(original.filter((row) => !row.startsWith("HFDTE")).join("\r\n")));
  assert.equal(prefillReport(undated, result, {}, {}).fields.takeoffTime, undefined);
  assert.equal(prefillReport(undated, result, {}, {}).fields.towDuration, "0:00:20");
  assert.equal(prefillReport(undated, result, {}, { takeoffTime: "2025-05-09T23:59:55" }).fields.towDuration, undefined);
  const noPressure = await importIgc(Buffer.from(original.join("\r\n").replace("EA0020000320", "EA-----00320")));
  assert.equal(prefillReport(noPressure, result, {}, {}).fields.takeoffElevation, undefined);
  assert.match(reportFieldProblem({ takeoffTime: "2025-05-10T00:19", landingTime: "2025-05-09T23:59" }), /musí následovat/);
});

test("hlášení odliší převýšení před první dlouhou mezerou od hlavního důkazu za ní", async () => {
  const rows = [
    ["080000", 400], ["080020", 1400], ["080040", 1000], ["080150", 500],
    ["080210", 2500], ["080230", 1900], ["080430", 500], ["080450", 700],
  ];
  const flight = await importIgc(Buffer.from([
    "ALXVFAP", "HFDTE090525", "HFFTYFRTYPE:LXNAV,LX9050PF",
    ...rows.map(([time, height]) => "B" + time + "4900000N01600000EA" + String(height).padStart(5, "0") + "00800"),
  ].join("\r\n")));
  const calibration = ConfirmedCalibration.fromNumbers({
    ref: { id: "test", revision: 1, sourceSha256: "a".repeat(64) },
    recorder: flight.recorder, serial: "test", date: "2025-04-01", unit: "m",
    rows: [{ indicated: 0, etalon: 0 }, { indicated: 6500, etalon: 6500 }],
  });
  const result = evaluateDiamondFlight(flight, {
    id: "pdf-gaps", evaluationAsOf: "2026-11-25T18:00:00.000Z", coreVersion: evaluationCoreVersion,
    heightSelection: { heightCorrectionMode: "pressure_calibrated", calibration },
    selections: { release: { fixIndex: 0, status: "manual_override", source: "user", note: "" },
      endFixIndex: rows.length - 1, distanceOrigin: null, course: { turnpointOrder: [1, 2], startId: null, finishId: null } },
  });
  const height = result.performances.claims.find(({ id }) => id === "silver_height");
  assert.equal(height.evidence.continuityGap.seconds, 120);
  assert.equal(height.evidence.continuityGap.affectsProof, false);
  assert.equal(reportProof(result, height, "result").actual, 2100);
  assert.equal(reportProof(result, height, "result").status, "K posouzení");
  assert.equal(reportProof(result, height, "m:0").actual, 1000);
  assert.equal(reportProof(result, height, "m:0").status, "Výpočtem splněno");
  assert.equal(reportOptions(height, result.originalDeclaration).find(({ id }) => id === "m:0").label, "Samostatný důkaz · 1 000 m");
});

test("důkazní časy v hlášení mají datum UTC i při průletu přes půlnoc", async () => {
  const flight = await importIgc(Buffer.from([
    "ALXVFAP", "HFDTE090525", "B2359594900000N01600000EA0040000800", "B0000014900000N01600050EA0040200800",
  ].join("\r\n")));
  const [before, after] = flight.fixes;
  const heights = pressureHeights(flight.recorder);
  assert.equal(evidenceUtc(recordedEvidence(before, heights)), "2025-05-09 23:59:59 UTC");
  assert.equal(evidenceUtc(interpolatedEvidence(before, after, .75, heights)), "2025-05-10 00:00:00.500 UTC");
  assert.equal(evidenceUtc(recordedEvidence(after, heights)), "2025-05-10 00:00:01 UTC");
});
