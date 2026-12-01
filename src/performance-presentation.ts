import { isDeclaredLineVariant, type DistanceVariant } from "./performance-distance.js";
import type { ImportedIgc } from "./igc.js";
import { distanceThresholdIssue, performanceOutcomeNotes, type evaluatePerformances } from "./performances.js";

type Claim = ReturnType<typeof evaluatePerformances>["claims"][number];
const outcomeNotes = new Set<string>(Object.values(performanceOutcomeNotes));

export function performanceRouteLabels(route: Pick<DistanceVariant, "startKind" | "finishKind" | "turnpointOrder">,
  declaration: ImportedIgc["originalDeclaration"],
) {
  const points = declaration?.route;
  const named = (label: string, name: string | undefined) => name ? label + " · " + name : label;
  return [route.startKind === "release" ? "Vypnutí" : named("Startovní páska", points?.[0]?.name),
    ...route.turnpointOrder.map((index) => named("OB " + index, points?.[index]?.name)),
    route.finishKind === "fix" ? "Cílový fix" : named("Cílová páska", points?.at(-1)?.name)];
}

export function freeDistance(variants: readonly DistanceVariant[]) {
  let provenM: number | null = null;
  let reviewM: number | null = null;
  for (const { score, possibleM, issue } of variants) {
    const distance = score?.officialM;
    // An unresolved threshold can retain a supported lower distance even when
    // an alternative height or time would make the performance qualify.
    const proven = issue === null || (issue === distanceThresholdIssue && possibleM !== undefined);
    if (distance != null && proven) provenM = Math.max(provenM ?? -Infinity, distance);
    const possible = possibleM ?? (issue !== null ? distance : null);
    if (possible != null) reviewM = Math.max(reviewM ?? -Infinity, possible);
  }
  return { provenM, reviewM: reviewM !== null && (provenM === null || reviewM > provenM) ? reviewM : null };
}

export function declarationBadge(variant: DistanceVariant, declaration: ImportedIgc["originalDeclaration"],
  status: Claim["evidence"]["declaration"]["status"],
) {
  if (!declaration || status !== "recorded_not_verified") return null;
  return isDeclaredLineVariant(variant, declaration.route) ? "Deklarace" : null;
}

export function defaultPerformanceVariant(claim: Claim, declaration: ImportedIgc["originalDeclaration"], status: Claim["satisfaction"]) {
  const best = claim.variants.find(({ id }) => id === claim.selectedVariantId) ?? null;
  if (status !== "satisfied" || claim.unit !== "distance" || claim.id === "silver_distance" || best?.issue !== null) return best;
  const minimum = claim.id === "diploma" ? claim.diplomaLevelM : claim.threshold;
  if (minimum === null) return best;

  let preferred: DistanceVariant | null = null;
  for (const variant of claim.variants) {
    const distance = variant.score?.officialM;
    if (variant.issue !== null || variant.heightSource !== best.heightSource || distance == null || distance < minimum ||
        !declarationBadge(variant, declaration, claim.evidence.declaration.status)) continue;
    if (distance > (preferred?.score?.officialM ?? -Infinity)) preferred = variant;
  }
  return preferred ?? best;
}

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
