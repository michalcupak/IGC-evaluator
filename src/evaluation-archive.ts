import type { EvaluationSnapshot } from "./evaluation.js";
import { proposedGroundEvents } from "./evaluation-events.js";
import { performanceCalibrationStatuses, performanceCatalog } from "./performances.js";

function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Očekáván objekt JSON.");
  }
  return value as Record<string, unknown>;
}

export function validIndex(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function utcIso(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === (value.length === 20 ? value.replace("Z", ".000Z") : value);
}

export function readEvaluationArchive(text: string, igcSha256: string): EvaluationSnapshot {
  const data = object(JSON.parse(text));
  if (data.schemaVersion !== 1 || typeof data.id !== "string" || data.id === "" ||
      !validIndex(data.revision) || data.revision === 0 || data.revision >= Number.MAX_SAFE_INTEGER ||
      !utcIso(data.evaluationAsOf) || !Array.isArray(data.history) ||
      !Array.isArray(data.claims) || typeof data.coreVersion !== "string") {
    throw new Error("Nepodporovaný formát uloženého hodnocení.");
  }
  if (object(data.igc).sha256 !== igcSha256) throw new Error("SHA-256 hodnocení neodpovídá původnímu IGC.");
  const selections = object(data.selections);
  const course = object(selections.course);
  const order = course.turnpointOrder;
  const validId = (value: unknown) => value === null || typeof value === "string" && value !== "";
  if (!Array.isArray(order) || order.length !== 2 || !["1,2", "2,1"].includes(order.join(",")) ||
      order.some((value) => typeof value !== "number") ||
      !validId(course.startId) || !validId(course.finishId) ||
      (selections.endFixIndex !== null && !validIndex(selections.endFixIndex))) {
    throw new Error("Neplatná uložená volba trati.");
  }
  if (selections.release !== null) {
    const release = object(selections.release);
    if (!validIndex(release.fixIndex) || (release.status !== "confirmed" && release.status !== "manual_override") ||
        (release.source !== "user" && release.source !== "manual_reference") || typeof release.note !== "string") {
      throw new Error("Neplatná uložená volba vypnutí.");
    }
  }
  if (selections.distanceOrigin !== null) {
    const origin = object(selections.distanceOrigin);
    if (origin.kind !== "release" && origin.kind !== "declared_start" && !(origin.kind === "fix" && validIndex(origin.fixIndex))) {
      throw new Error("Neplatný uložený počátek měření vzdálenosti.");
    }
  }
  if (selections.performances !== undefined) {
    const choices = object(selections.performances);
    if ((choices.rollStartFixIndex !== null && !validIndex(choices.rollStartFixIndex)) ||
        (choices.landingFixIndex != null && !validIndex(choices.landingFixIndex)) ||
        typeof choices.gnssPositionRecorder !== "boolean") throw new Error("Neplatné volby výkonů.");
    if (choices.finishFixIndices !== undefined && Object.entries(object(choices.finishFixIndices)).some(([key, value]) =>
      !["gold_distance", "diamond_distance", "diploma"].includes(key) || !validIndex(value))) {
      throw new Error("Neplatný cílový fix nároku.");
    }
  }
  const landingFixIndex = selections.performances === undefined ? null : object(selections.performances).landingFixIndex ?? null;
  const rollStartFixIndex = selections.performances === undefined ? null : object(selections.performances).rollStartFixIndex;
  if (selections.confirmedEvents !== undefined) {
    const applied = { end: selections.endFixIndex, landing: landingFixIndex, rollStart: rollStartFixIndex };
    if (Object.entries(object(selections.confirmedEvents)).some(([event, index]) =>
      !Object.hasOwn(applied, event) || !validIndex(index) || applied[event as keyof typeof applied] !== index)) {
      throw new Error("Neplatné potvrzení uložené události.");
    }
  }
  if (data.eventProposals !== undefined) {
    const proposals = object(data.eventProposals);
    const confirmed = selections.confirmedEvents === undefined ? {} : object(selections.confirmedEvents);
    for (const kind of proposedGroundEvents) {
      const list = proposals[kind];
      if (!Array.isArray(list) || list.some((entry) => {
        const { evidence, note } = object(entry);
        return typeof note !== "string" || object(evidence).kind !== "recorded" || !pointEvidence(evidence);
      }) || (confirmed[kind] !== undefined && !list.some(({ evidence }) => evidence.fixIndex === confirmed[kind]))) {
        throw new Error("Neplatné uložené návrhy události.");
      }
    }
  }
  if (data.performances !== undefined) {
    if (data.end === null ? selections.endFixIndex !== null : !matchesEnd(data.end, selections.endFixIndex)) {
      throw new Error("Neplatný uložený konec úseku.");
    }
    validatePerformances(data.performances, landingFixIndex, rollStartFixIndex);
  }
  if (data.heightCorrectionMode === "pressure_calibrated") {
    const calibration = object(data.appliedCalibrationRef);
    if (typeof calibration.id !== "string" || !validIndex(calibration.revision) || calibration.revision === 0 ||
        typeof calibration.sourceSha256 !== "string" || !/^[0-9a-f]{64}$/.test(calibration.sourceSha256) ||
        (calibration.calibrationSha256 !== undefined &&
          (typeof calibration.calibrationSha256 !== "string" || !/^[0-9a-f]{64}$/.test(calibration.calibrationSha256)))) {
      throw new Error("Neplatná uložená revize kalibrace.");
    }
  } else if (data.heightCorrectionMode !== "pressure_raw" || data.appliedCalibrationRef !== null) {
    throw new Error("Neplatný uložený výškový režim.");
  }
  const rules = object(data.rules);
  if ((rules.policy !== "implemented_editions" && rules.policy !== "latest_at_evaluation") ||
      typeof rules.profileId !== "string" || rules.profileId === "" ||
      !Array.isArray(rules.documents) || rules.documents.length === 0 || !rules.documents.every((entry) => {
        const { id, edition, sha256 } = object(entry);
        return typeof id === "string" && id !== "" && typeof edition === "string" && edition !== "" &&
          typeof sha256 === "string" && /^[0-9a-f]{64}$/.test(sha256);
      })) {
    throw new Error("Neplatná uložená vydání pravidel.");
  }
  if (rules.policy === "latest_at_evaluation" && rules.rulesCheckedAt !== null) validateArchivedRulesCheck(rules);
  return data as unknown as EvaluationSnapshot;
}

const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value);
const optionalNumber = (value: unknown) => value === null || finite(value);
const stringArray = (value: unknown) => Array.isArray(value) && value.every((part) => typeof part === "string");
const distanceTypes = ["straight", "goal", "three_turnpoint", "out_and_return", "triangle"];
const optionalText = (value: unknown) => value === null || typeof value === "string";
const optionalFinishClaim = (value: unknown) => value === null ||
  value === "gold_distance" || value === "diamond_distance" || value === "diploma";
const heightSource = (value: unknown) => value === "pressure_raw" || value === "pressure_calibrated" || value === "gnss_pr";

function coordinates(value: unknown) {
  const { lat, lon } = object(value);
  return typeof lat === "number" && Math.abs(lat) <= 90 && typeof lon === "number" && Math.abs(lon) <= 180;
}

function fixLink(value: unknown) {
  const fix = object(value);
  return validIndex(fix.fixIndex) && validIndex(fix.lineNumber) && fix.lineNumber > 0 &&
    typeof fix.raw === "string" && finite(fix.elapsedSeconds);
}

function gapLink(value: unknown) {
  const gap = object(value);
  const before = object(gap.before);
  const after = object(gap.after);
  if (!fixLink(before) || !fixLink(after)) return false;
  if (gap.unavailableRecords === undefined) return true;
  const { count, firstLineNumber, lastLineNumber } = object(gap.unavailableRecords);
  return validIndex(count) && count > 0 && validIndex(firstLineNumber) && validIndex(lastLineNumber) &&
    validIndex(before.lineNumber) && validIndex(after.lineNumber) &&
    before.lineNumber < firstLineNumber && firstLineNumber <= lastLineNumber && lastLineNumber < after.lineNumber &&
    count <= lastLineNumber - firstLineNumber + 1;
}

function pointEvidence(value: unknown) {
  const point = object(value);
  return finite(point.elapsedSeconds) && (point.timestampUtc === null || utcIso(point.timestampUtc)) &&
    (point.coordinates === null || coordinates(point.coordinates)) &&
    [point.pressureRawM, point.pressureCalibratedM, point.gnssM].every(optionalNumber) &&
    (point.kind === "recorded" ? fixLink(point) && typeof point.clockUtc === "string"
      : point.kind === "interpolated" && typeof point.fraction === "number" && point.fraction >= 0 && point.fraction <= 1 &&
        fixLink(point.before) && fixLink(point.after) && fixLink(point.representativeFix));
}

function matchesEnd(value: unknown, fixIndex: unknown) {
  const evidence = object(object(value).evidence);
  return evidence.kind === "recorded" && evidence.fixIndex === fixIndex && pointEvidence(evidence);
}

function performancePoints(value: unknown) {
  return Array.isArray(value) && value.every((entry) => {
    const { evidence, name, directionAfter, alternativeCrossings } = object(entry);
    return typeof name === "string" && (directionAfter == null || fixLink(directionAfter)) && pointEvidence(evidence) &&
      (alternativeCrossings === undefined || (object(evidence).kind === "interpolated" &&
        Array.isArray(alternativeCrossings) && alternativeCrossings.every((entry) => {
          const { evidence, directionAfter } = object(entry);
          return pointEvidence(evidence) && object(evidence).kind === "interpolated" &&
            (directionAfter === null || fixLink(directionAfter));
        })));
  });
}

function variantShape(value: unknown) {
  const variant = object(value);
  return typeof variant.type === "string" && distanceTypes.includes(variant.type) &&
    (variant.startKind === "release" || variant.startKind === "line") &&
    (variant.finishKind === "fix" || variant.finishKind === "line") &&
    optionalText(variant.issue) && optionalFinishClaim(variant.requestedFor) && heightSource(variant.heightSource) &&
    Array.isArray(variant.turnpointOrder) && variant.turnpointOrder.every(validIndex);
}

function distanceVariant(value: unknown) {
  const variant = object(value);
  if (!variantShape(variant) || typeof variant.id !== "string" || !finite(variant.courseM) ||
      !optionalNumber(variant.distanceFromRollM) || !performancePoints(variant.points) ||
      !Array.isArray(variant.waypoints) || !variant.waypoints.every(coordinates)) return false;
  if (variant.score === null) return variant.possibleM === undefined;
  const score = object(variant.score);
  return optionalNumber(score.officialM) && [score.lossM, score.limitM, score.zoneDeductionM, score.heightDeductionM].every(finite) &&
    (variant.possibleM === undefined || (finite(variant.possibleM) && finite(score.officialM) &&
      Number(variant.possibleM) > Number(score.officialM)));
}

function matchesRecordedPosition(value: unknown, index: unknown) {
  if (value === null) return index === null;
  const point = object(value);
  return point.kind === "recorded" && point.fixIndex === index && point.coordinates !== null && pointEvidence(point);
}

function validatePerformances(value: unknown, landingFixIndex: unknown, rollStartFixIndex: unknown) {
  const data = object(value);
  const fail = () => { throw new Error("Neplatný uložený přehled výkonů."); };
  if (!Array.isArray(data.claims) || data.claims.length !== performanceCatalog.length ||
      !matchesRecordedPosition(data.landing, landingFixIndex) ||
      (data.rollStart !== undefined && !matchesRecordedPosition(data.rollStart, rollStartFixIndex))) return fail();
  for (const [index, item] of data.claims.entries()) {
    const claim = object(item);
    const expected = performanceCatalog[index]!;
    const coverage = object(claim.searchCoverage);
    const evidence = object(claim.evidence);
    const calibration = object(evidence.calibration);
    const period = object(calibration.period);
    const gap = evidence.continuityGap === null ? null : object(evidence.continuityGap);
    const omitted = evidence.gainHeightData === null ? null : object(evidence.gainHeightData);
    if (claim.id !== expected.id || typeof claim.name !== "string" || claim.unit !== expected.unit ||
        typeof claim.article !== "string" || !validIndex(claim.page) ||
        (claim.unit === "duration" ? claim.heightSource !== null : !heightSource(claim.heightSource)) ||
        !finite(claim.threshold) || !optionalNumber(claim.actual) || !optionalNumber(claim.difference) ||
        !optionalNumber(claim.diplomaLevelM) || typeof claim.satisfaction !== "string" ||
        !["satisfied", "not_satisfied", "undetermined", "unsupported"].includes(claim.satisfaction) ||
        !stringArray(claim.reasons) || (claim.calculationBlockers !== undefined && !stringArray(claim.calculationBlockers)) ||
        !performancePoints(claim.points) ||
        !Array.isArray(claim.measurementAlternatives) || !claim.measurementAlternatives.every((entry) => {
          const alternative = object(entry);
          return finite(alternative.value) && optionalText(alternative.issue) && performancePoints(alternative.points);
        }) ||
        (claim.nominatedFinishFixIndex !== null && !validIndex(claim.nominatedFinishFixIndex)) ||
        (claim.numericalConditionMet !== null && typeof claim.numericalConditionMet !== "boolean") ||
        !Array.isArray(claim.citations) || !claim.citations.every((entry) => {
          const { document, article, pdfPage } = object(entry);
          return typeof document === "string" && typeof article === "string" && validIndex(pdfPage);
        }) ||
        typeof coverage.complete !== "boolean" || !stringArray(coverage.notes) ||
        !Array.isArray(coverage.attempts) || !coverage.attempts.every(variantShape) ||
        typeof object(evidence.declaration).status !== "string" || typeof object(evidence.recorderApproval).requirement !== "string" ||
        !Array.isArray(evidence.secondCrewLines) || !evidence.secondCrewLines.every(validIndex) ||
        !performanceCalibrationStatuses.some((status) => status === calibration.status) ||
        ![period.date, period.from, period.to].every(optionalText) ||
        (gap !== null && (!gapLink(gap) || typeof gap.affectsProof !== "boolean" ||
          !Array.isArray(gap.conflictingFixes) || !gap.conflictingFixes.every(fixLink) ||
          !Array.isArray(gap.earlier) || !gap.earlier.every(gapLink))) ||
        (omitted !== null && (!validIndex(omitted.count) || !fixLink(omitted.first) || !optionalText(omitted.reason))) ||
        !Array.isArray(claim.variants) || !claim.variants.every(distanceVariant) ||
        (claim.selectedVariantId !== null && !claim.variants.some((variant) => object(variant).id === claim.selectedVariantId))) {
      return fail();
    }
  }
}

function validateArchivedRulesCheck(rules: Record<string, unknown>) {
  const { rulesCheckedAt, source, checkedDocuments } = rules;
  if (!utcIso(rulesCheckedAt) || typeof source !== "string" || !Array.isArray(checkedDocuments) ||
      checkedDocuments.length === 0) throw new Error("Neplatný historický záznam kontroly pravidel.");
  const url = new URL(source);
  if (url.protocol !== "https:" || (url.hostname !== "fai.org" && !url.hostname.endsWith(".fai.org"))) {
    throw new Error("Kontrola pravidel musí odkazovat na oficiální zdroj FAI.");
  }
  const ids = checkedDocuments.map((entry: unknown) => {
    const data = object(entry);
    if (typeof data.id !== "string" || data.id === "" ||
        typeof data.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(data.sha256)) {
      throw new Error("Každý zkontrolovaný dokument vyžaduje identifikátor a SHA-256.");
    }
    return data.id;
  });
  if (new Set(ids).size !== ids.length) throw new Error("Dokumenty kontroly se opakují.");
}
