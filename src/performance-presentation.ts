import { performanceOutcomeNotes, type evaluatePerformances } from "./performances.js";

type Claim = ReturnType<typeof evaluatePerformances>["claims"][number];
const outcomeNotes = new Set<string>(Object.values(performanceOutcomeNotes));

export function performancePresentation(claim: Claim) {
  const raw = claim.heightSource === "pressure_raw";
  const calibration = claim.evidence.calibration.issue;
  const unavailable = claim.satisfaction === "unsupported";
  const blockers = claim.calculationBlockers ?? claim.reasons.filter((reason) => reason !== calibration && !outcomeNotes.has(reason));
  let status = claim.satisfaction;
  if (raw && claim.evidence.calibration.status === "not_applied" && calibration && status === "undetermined" && blockers.length === 0) {
    if (claim.numericalConditionMet === true && claim.actual !== null) status = "satisfied";
    if (claim.numericalConditionMet === false && claim.searchCoverage.complete) status = "not_satisfied";
  }
  const withoutCalibration = raw && !unavailable && (claim.actual !== null || status !== "undetermined");
  const chosen = claim.id === "silver_distance" ? claim.variants.find(({ id }) => id === claim.selectedVariantId) : undefined;
  const rollMargin = chosen?.distanceFromRollM == null ? Infinity : Math.abs(chosen.distanceFromRollM - claim.threshold);
  const calibrationRecommended = raw && !unavailable && claim.difference !== null &&
    Math.min(Math.abs(claim.difference), rollMargin) < 100;
  const missingInputs = !unavailable && claim.actual === null ? claim.reasons.filter((reason) => reason !== calibration) : [];
  return { status, withoutCalibration, calibrationRecommended, missingInputs };
}
