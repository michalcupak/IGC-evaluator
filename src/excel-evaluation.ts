import type { ConfirmedCalibration } from "./calibration.js";
import type { EvaluationSnapshot } from "./evaluation.js";
import { administrationFields, readExcelInputs, type ExcelInputs } from "./excel-fields.js";
import { checkLookupFix, readEventFix, readLookupSource, secondsPerDay } from "./excel-source.js";
import { evaluationTemplateSpec, eventRows, validateRelease, writeWorkbook, type CellValue } from "./excel-workbook.js";
import { isCoveredFixTime, isPositionFix, type fixReference, type recordedEvidence, type interpolatedEvidence } from "./flight-evidence.js";
import type { ImportedIgc } from "./igc.js";
import { diamondProfile } from "./m3-rules.js";
import { pressureHeights } from "./pressure.js";
import { sha256Hex } from "./sha256.js";

interface ExportInput {
  readonly flight: ImportedIgc;
  readonly evaluation: EvaluationSnapshot;
  readonly inputs: ExcelInputs;
  readonly calibration: ConfirmedCalibration | null;
  readonly template: Uint8Array<ArrayBuffer>;
  readonly manifest: unknown;
  readonly exportedAt: string;
}

type SourceFix = ReturnType<typeof readEventFix>;
type FixReference = ReturnType<typeof fixReference>;
type Recorded = ReturnType<typeof recordedEvidence>;
type Crossing = ReturnType<typeof interpolatedEvidence>;
type Event = {
  readonly representative: SourceFix;
  readonly heightM: number;
  readonly evidence: Recorded | Crossing | null;
  readonly directionAfter?: FixReference | null;
  readonly place?: string;
  readonly label?: string;
};

const recordedLabels = new Map([
  [3, "VZLET"], [8, "VYPNUTÍ"], [18, "1. OB"], [23, "2. OB"], [43, "PŘISTÁNÍ"], [48, "MIN. VÝŠKA"], [53, "MAX. VÝŠKA"],
]);
const near = (a: number | null, b: number | null) =>
  a !== null && b !== null && Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 1e-6;

function verifyReference(flight: ImportedIgc, proof: FixReference) {
  const fix = flight.fixes[proof.fixIndex];
  if (!fix || !isPositionFix(fix) || proof.lineNumber !== fix.lineNumber || proof.timestampUtc !== fix.time.timestampUtc ||
      proof.elapsedSeconds !== fix.time.elapsedSeconds || proof.pressureRawM !== fix.pressureM || fix.raw !== proof.raw) {
    throw new Error("Uložený důkaz nesouhlasí s původním IGC v řádku " + proof.lineNumber + ".");
  }
  return fix;
}

function sourceFix(flight: ImportedIgc, proof: FixReference) {
  verifyReference(flight, proof);
  return readEventFix(flight, proof.fixIndex);
}

function excelDate(date: string) {
  const timestamp = Date.parse(date + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(timestamp) || date < "1900-01-01" ||
      new Date(timestamp).toISOString().slice(0, 10) !== date) {
    throw new Error("Datum pro Excel musí být platné datum od 1. 1. 1900.");
  }
  const epoch = Date.UTC(1899, 11, 31);
  return (timestamp - epoch) / 86_400_000 + (date >= "1900-03-01" ? 1 : 0);
}

function calibrationRows(calibration: ConfirmedCalibration, fixes: readonly SourceFix[]) {
  const count = 10;
  const { rows } = calibration;
  if (rows.length < count) throw new Error("Vzorce v4-3 potřebují deset doložených uzlů kalibrace.");
  const min = Math.min(...fixes.map(({ pressureM }) => pressureM));
  const max = Math.max(...fixes.map(({ pressureM }) => pressureM));
  let incompatible: SourceFix | undefined;
  for (let offset = 0; offset <= rows.length - count; offset++) {
    const first = rows[offset]!;
    const second = rows[offset + 1]!;
    if (first.indicated > min || rows[offset + count - 1]!.indicated < max) continue;
    // J4 refers to the fixed 0 m baseline in the template.
    if (first.etalon !== 0 && min < second.indicated) {
      incompatible ??= fixes.find(({ pressureM }) => pressureM < second.indicated);
      continue;
    }
    return rows.slice(offset, offset + count).map((row, i) => ({ ...row, index: offset + i }));
  }
  if (incompatible) {
    throw new Error("První úsek kalibrace v4-3 používá pevný etalon 0 m. Fix v " +
      incompatible.timeUtc + " UTC vyžaduje jiný etalon.");
  }
  throw new Error("Použité výšky nelze pokrýt deseti navazujícími uzly potvrzené kalibrace v šabloně v4-3.");
}

export async function exportEvaluationWorkbook(input: ExportInput) {
  const { flight, evaluation, calibration } = input;
  if (evaluation.igc.sha256 !== flight.sha256) throw new Error("Hodnocení patří k jinému IGC.");
  const savedInputs = readExcelInputs(input.inputs);
  const inputs = { ...savedInputs, takeoff: evaluation.selections.performances?.rollStartFixIndex ?? null };
  if (inputs.takeoff === null || inputs.landing === null) throw new Error("Zvolte zaznamenané fixy začátku rozjezdu a přistání.");
  const claim = evaluation.claims.find(({ profileId, claimType }) => profileId === diamondProfile.id && claimType === "diamond_distance");
  if (!claim || !claim.course.selected || !("route" in claim.course) || !claim.course.route ||
      claim.course.route.length !== 4 || claim.course.selected.turnpoints.length !== 2) {
    throw new Error("Šablona v4-3 vyžaduje vybranou trať Diamond Distance se dvěma OB a průlety páskami.");
  }
  const { course, calculation } = claim;
  if (!calculation || claim.calculationStatus === "time_ambiguity") {
    throw new Error("Zvolené hodnocení nemá použitelný výškový ani vzdálenostní výsledek pro export.");
  }
  const selected = course.selected!;
  const route = claim.course.route;
  const release = evaluation.release.selected;
  if (!release) throw new Error("Pro export potvrďte vypnutí nebo zvolte jeho fix.");
  const gain = evaluation.statistics.gain;
  if (!gain?.selected) throw new Error("Šablona v4-3 vyžaduje doložený nízký a vysoký fix pro výpočet převýšení.");

  const raw = evaluation.heightCorrectionMode === "pressure_raw";
  const ref = evaluation.appliedCalibrationRef;
  if (raw ? ref !== null : evaluation.heightCorrectionMode !== "pressure_calibrated" || !calibration || !ref ||
    ref.id !== calibration.ref.id || ref.revision !== calibration.ref.revision ||
    ref.sourceSha256 !== calibration.ref.sourceSha256 || ref.calibrationSha256 !== calibration.ref.calibrationSha256) {
    throw new Error("Pro export obnovte přesnou revizi kalibrace použitou v hodnocení.");
  }
  const heights = pressureHeights(flight.recorder, raw ? undefined : { heightCorrectionMode: "pressure_calibrated", calibration: calibration! });
  const { igcLines, keyCounts } = readLookupSource(flight);
  const used = new Map<number, Event>();
  const neededFixes: SourceFix[] = [];
  function addFix(row: number, representative: SourceFix, evidence: Recorded | Crossing | null, place?: string) {
    const heightM = heights.at(representative.pressureM).heightM;
    if (heightM === null) throw new Error("Výška fixu " + representative.timeUtc + " UTC je mimo rozsah použité kalibrace.");
    if (evidence?.kind === "recorded" && !near(evidence.heightM, heightM)) {
      throw new Error("Uložená výška fixu " + representative.timeUtc + " UTC nesouhlasí s použitým režimem.");
    }
    const finalHeight = evidence?.kind === "recorded" ? evidence.heightM! : heightM;
    const title = recordedLabels.get(row);
    const label = !raw && title && finalHeight === 0 && representative.pressureM !== 0 ? title + " · 0 m kor." : undefined;
    used.set(row, { representative, evidence, place, label, heightM: finalHeight });
  }
  function addLine(row: number, proof: Crossing, directionAfter: FixReference | null, place: string) {
    const first = verifyReference(flight, proof.before);
    const last = verifyReference(flight, proof.after);
    const before = readEventFix(flight, first.index);
    const after = readEventFix(flight, last.index);
    const representative = sourceFix(flight, proof.representativeFix);
    const { fraction } = proof;
    const elapsed = before.elapsedSeconds + fraction * (after.elapsedSeconds - before.elapsedSeconds);
    if (last.index <= first.index || !flight.fixes.slice(first.index + 1, last.index).every((fix) => isCoveredFixTime(fix, first, last)) ||
        after.elapsedSeconds <= before.elapsedSeconds ||
        [before, after].some((fix) => fix.timestampUtc.slice(0, 10) !== flight.flightDate) ||
        (representative.fixIndex !== before.fixIndex && representative.fixIndex !== after.fixIndex) ||
        !Number.isFinite(fraction) || fraction < 0 || fraction > 1 ||
        !near(proof.elapsedSeconds, elapsed) || proof.timestampUtc !==
          new Date(Math.round(Date.parse(before.timestampUtc) + 1000 * (elapsed - before.elapsedSeconds))).toISOString()) {
      throw new Error("Průlet páskou vyžaduje návazné fixy téhož dne a platný parametr interpolace.");
    }
    const height = heights.between(before.pressureM, after.pressureM, fraction).heightM;
    if (!near(proof.heightM, height)) throw new Error("Uložená výška průletu páskou nesouhlasí s použitým režimem.");
    if (directionAfter) verifyReference(flight, directionAfter);
    used.set(row, { representative, evidence: proof, directionAfter, place, heightM: proof.heightM! });
    neededFixes.push(before, after);
  }

  const takeoff = readEventFix(flight, inputs.takeoff);
  const landing = readEventFix(flight, inputs.landing);
  const releaseFix = sourceFix(flight, release.evidence);
  if (takeoff.elapsedSeconds >= releaseFix.elapsedSeconds) throw new Error("Začátek rozjezdu musí předcházet vypnutí.");
  const scope = evaluation.statistics.scope;
  const endTime = scope?.end === "selected_end" && typeof scope.toElapsedSeconds === "number" && Number.isFinite(scope.toElapsedSeconds)
    ? scope.toElapsedSeconds : evaluation.end?.evidence.elapsedSeconds;
  if (landing.elapsedSeconds < selected.finish.evidence.elapsedSeconds ||
      landing.elapsedSeconds < gain.selected.high.elapsedSeconds ||
      (endTime !== undefined && landing.elapsedSeconds < endTime)) {
    throw new Error("Přistání musí následovat po cíli, převýšení a konci hodnoceného úseku.");
  }
  if (selected.finish.directionAfter && landing.elapsedSeconds < selected.finish.directionAfter.elapsedSeconds) {
    throw new Error("Směr průletu cílem dokládá až fix v " + selected.finish.directionAfter.clockUtc +
      " UTC. Vyberte přistání v tomto čase nebo později.");
  }
  addFix(3, takeoff, null);
  addFix(8, releaseFix, release.evidence);
  addLine(13, selected.start.evidence, selected.start.directionAfter, route[0]!.name);
  for (const [i, turn] of selected.turnpoints.entries()) {
    const proof = turn.selected;
    const exportFix = proof?.kind === "recorded" ? proof
      : turn.selectedZone === "sector" ? turn.firstSectorFix : turn.firstCylinderFix;
    if (!proof || !exportFix) {
      throw new Error("Šablona v4-3 potřebuje zaznamenaný fix v použité zóně OB " + (i + 1) + ".");
    }
    addFix(18 + i * 5, sourceFix(flight, exportFix), exportFix, turn.waypoint.name);
  }
  addLine(38, selected.finish.evidence, selected.finish.directionAfter, route[3]!.name);
  addFix(43, landing, null);
  addFix(48, sourceFix(flight, gain.selected.low), gain.selected.low);
  addFix(53, sourceFix(flight, gain.selected.high), gain.selected.high);
  for (const { representative } of used.values()) {
    checkLookupFix(representative, flight.flightDate, keyCounts);
    neededFixes.push(representative);
  }
  const loss = used.get(13)!.heightM - used.get(38)!.heightM;
  const gainM = used.get(53)!.heightM - used.get(48)!.heightM;
  if (!near(loss, calculation.heightLossM) || !near(gainM, gain.gainM) || !near(course.courseM, calculation.courseM) ||
      !Number.isFinite(calculation.zoneDeductionM) || !Number.isFinite(calculation.heightLossDeductionM) ||
      (calculation.correctedDistanceM === null) === calculation.heightLimitMet ||
      (calculation.correctedDistanceM !== null && !near(calculation.correctedDistanceM,
        calculation.courseM - calculation.zoneDeductionM - calculation.heightLossDeductionM))) {
    throw new Error("Souhrn uloženého hodnocení nesouhlasí s vybranými body nebo srážkami.");
  }

  const releaseInfo = await validateRelease(input.template, input.manifest, evaluationTemplateSpec);
  const times = new Map<string, CellValue>();
  for (const row of eventRows) {
    const event = used.get(row);
    if (!event) {
      if (raw) times.set("L" + row, null);
      continue;
    }
    times.set("C" + row, event.representative.secondsOfDay / secondsPerDay);
    if (event.label) times.set("B" + row, event.label);
    if (event.place) times.set("D" + row, event.place);
    if (raw || row === 13 || row === 38) times.set("L" + row, event.heightM);
  }

  const pairs = raw ? [] : calibrationRows(calibration!, neededFixes);
  const calibrationCells = new Map<string, CellValue>();
  for (let i = 0; i < 10; i++) {
    calibrationCells.set("A" + (i + 4), pairs[i]?.indicated ?? null);
    calibrationCells.set("B" + (i + 4), null);
    calibrationCells.set("C" + (i + 4), pairs[i]?.etalon ?? null);
  }

  const { administration } = inputs;
  const zeroCrossings = [13, 38].filter((row) => used.get(row)!.heightM === 0).map((row) =>
    (row === 13 ? "VBT" : "KBT") + " 0 m (fix " + used.get(row)!.representative.pressureM + " m QNE)");
  const chartTime = (proof: Crossing) => proof.timestampUtc!.slice(11, 23).replace(".", ",");
  const heading = raw ? "BEZ KALIBRAČNÍ KOREKCE" : "KALIBROVANÉ TLAKOVÉ VÝŠKY";
  const reviewContinuity = claim.evidence.continuity.status === "review_required";
  const unchecked = ["pohon", "deklarace", "logger"];
  if (!reviewContinuity) unchecked.push("kontinuita");
  const notes = [
    "Pracovní podklad.",
    "Ověřit " + unchecked.join(", ") + ".",
    reviewContinuity ? "Kontinuita k posouzení." : "",
    raw ? "I „kor.“ = původní tlak." : "",
    "Časy fixů. Interp. výšek " + chartTime(selected.start.evidence) + "/" +
      chartTime(selected.finish.evidence) + " UTC.",
    zeroCrossings.length ? zeroCrossings.join(", ") + "." : "",
    "Vypnutí " + (release.status === "confirmed" ? "potvrzeno." : "ruční.") + " OB " + course.turnpointOrder?.join("→") + ".",
    calculation.heightLimitMet ? "" : "Ztráta nad limitem.",
  ].filter(Boolean).join(" ");
  const information = new Map<string, CellValue>([
    ["C3", "Diamond Distance / 3TP – " + heading],
    ["F14", flight.flightDate ? excelDate(flight.flightDate) : null],
    ["B28", raw ? null : "Kalibrace, doklad k ověření"],
    ["B29", "IGC · G-podpis neověřen"],
    ["B34", notes],
  ]);
  for (const field of administrationFields) {
    if (!("cell" in field)) continue;
    const entered = administration[field.key];
    // Direct links in Plachta would display an actually empty input as 0.
    const directlyPrinted = field.cell === "C2" || /^F(?:[6-9]|1\d)$/.test(field.cell);
    information.set(field.cell, entered && "date" in field ? excelDate(entered) : entered ?? (directlyPrinted ? "" : null));
  }
  const summary = new Map<string, CellValue>([
    ["K8", calculation.courseM / 1000], ["K9", calculation.correctedDistanceM === null ? "—" : calculation.correctedDistanceM / 1000],
    ...["C10", "G10", "K10"].map((cell) => [cell, administration.evaluator ?? ""] as const),
  ]);
  const { workbook, replacedHeightFormulas } = writeWorkbook(input.template, {
    igcLines, raw, times, calibration: calibrationCells, information, summary,
  }, releaseInfo.exportMappingVersion);
  const bytes = new Uint8Array(workbook);
  return {
    workbook: bytes,
    record: {
      ...releaseInfo, exportedAt: input.exportedAt, workbookSha256: await sha256Hex(bytes),
      evaluationId: evaluation.id, evaluationRevision: evaluation.revision, evaluationAsOf: evaluation.evaluationAsOf,
      coreVersion: evaluation.coreVersion, igcSha256: flight.sha256, claimType: claim.claimType,
      profileId: claim.profileId, variant: diamondProfile.variant, heightCorrectionMode: evaluation.heightCorrectionMode,
      appliedCalibrationRef: ref, heightRepresentation: raw ? "raw_direct" : "calibration_formulas",
      rules: evaluation.rules, evidence: claim.evidence, inputs, calculation, calculationStatus: claim.calculationStatus,
      heightGainM: gainM, recalculation: "required",
      calibrationPairIndexes: pairs.map(({ index }) => index),
      events: Object.fromEntries(used),
      turnpointEvidence: selected.turnpoints.map(({ order, declarationIndex, selectedZone, selected }) =>
        ({ order, declarationIndex, selectedZone, selected })),
      heightWrites: [...replacedHeightFormulas].map(([cell, formula]) =>
        ({ cell: "Casy!" + cell, originalFormula: formula, value: times.get(cell), source: used.get(Number(cell.slice(1))) ?? null })),
    } as const,
  };
}

export type EvaluationWorkbook = Awaited<ReturnType<typeof exportEvaluationWorkbook>>;
export type ExcelExportRecord = EvaluationWorkbook["record"];
