export const ruleDocuments = [
  {
    id: "SC3-2025",
    file: "sc3_2025.pdf",
    edition: "2025 Edition",
    effectiveFrom: "2025-10-01",
    documentDate: null,
    sha256: "4a234d39448af25c527ef7e9f26ac208b886eac8ab6c11240216254264e70894",
    role: "normative",
  },
  {
    id: "SC3B-AL15",
    file: "250102_sc3b_to_amendment_list_15.pdf",
    edition: "Edition 3, amendments 1–15",
    effectiveFrom: null,
    documentDate: "2025-03-31",
    sha256: "b105427df970eeebade033d68d630b2143e46baebce18cda3f07c578c92a9e49",
    role: "normative",
  },
  {
    id: "SC3C-2024a",
    file: "sc3c_2024_0.pdf",
    edition: "Current to the 2024a Sporting Code",
    effectiveFrom: null,
    documentDate: "2024-10-14",
    sha256: "810753eab1bd5fc12387f31f8413f588b3ab48bb0d41cb49cc9dae7f74fa3d3b",
    role: "guidance",
  },
] as const;

export const diamondProfile = {
  id: "sc3-2025-diamond-distance-3tp-pressure",
  variant: "two_declared_turnpoints_and_lines",
  distanceThresholdM: 500_000,
  lineLengthM: 1_000,
  cylinderRadiusM: 500,
  sectorAngleDeg: 90,
  cylinderDeductionM: 1_000,
  longCourseThresholdM: 100_000,
  longCourseLossLimitM: 1_000,
  longCourseLossMultiplier: 100,
  shortCourseLossFraction: 0.01,
  pressureAltitudeCeilingM: 15_000,
  gapReviewSeconds: 60,
  rules: {
    declaration: ["SC3-2025 1.1.4", "SC3-2025 2.3b/c"],
    release: ["SC3-2025 2.4.2a", "SC3C-2024a 10.8b"],
    start: ["SC3-2025 1.2.12", "SC3-2025 1.3.1a", "SC3-2025 2.4.2b", "SC3-2025 2.4.3b"],
    finish: ["SC3-2025 1.2.12", "SC3-2025 1.3.2b", "SC3-2025 2.4.2b", "SC3-2025 2.4.3b"],
    turnpoint: ["SC3-2025 1.2.6", "SC3-2025 2.4.2c", "SC3C-2024a 2.12"],
    course: ["SC3-2025 1.4.2f", "SC3-2025 1.4.4", "SC3-2025 1.3.7", "SC3-2025 2.2.3b"],
    deductions: ["SC3-2025 1.3.6", "SC3-2025 2.4.4"],
    calibration: ["SC3-2025 2.4.3a", "SC3-2025 2.4.6b", "SC3B-AL15 2.1.4", "SC3B-AL15 2.2.1"],
    gain: ["SC3-2025 1.3.5"],
    continuity: ["SC3-2025 2.4.5", "SC3-2025 4.3.5b"],
    signature: ["SC3-2025 4.3.4a", "SC3B-AL15 1.7.1"],
    recorder: ["SC3-2025 2.2.6b", "SC3-2025 2.4.2", "SC3B-AL15 1.1.3–4"],
    propulsion: ["SC3-2025 2.4.7", "SC3B-AL15 1.4.2"],
  },
} as const;

export interface ManualRulesCheck {
  readonly checkedAt: string;
  readonly source: string;
  readonly documents: readonly { readonly id: string; readonly sha256: string }[];
}

export type LocalRuleFiles = Readonly<Partial<Record<typeof ruleDocuments[number]["id"], string>>>;

export function rulesAtEvaluation(
  asOf: string, files: LocalRuleFiles = {}, suppliedCheck?: ManualRulesCheck,
  checkOrigin: "this_evaluation" | "previous_evaluation" = "this_evaluation",
) {
  const documents = ruleDocuments.map((document) => ({
    ...document,
    source: "https://www.fai.org/sites/default/files/" + document.file,
    localStatus: files[document.id] === undefined ? "unavailable"
      : files[document.id] === document.sha256 ? "verified" : "hash_mismatch",
  }));
  const check = suppliedCheck && Date.parse(suppliedCheck.checkedAt) <= Date.parse(asOf) ? suppliedCheck : undefined;
  const sameEvaluationDay = check && checkOrigin === "this_evaluation" &&
    check.checkedAt.slice(0, 10) === asOf.slice(0, 10);
  const sameEditions = check?.documents.length === documents.length && documents.every(
    ({ id, sha256 }) => check.documents.some((entry) => entry.id === id && entry.sha256 === sha256),
  );
  const profileEffective = documents.every(({ effectiveFrom }) => effectiveFrom === null || effectiveFrom <= asOf.slice(0, 10));
  const status = check && !sameEditions ? "update_required"
    : !sameEvaluationDay ? "freshness_unverified"
    : !profileEffective || documents.some(({ localStatus }) => localStatus !== "verified") ? "implementation_pending"
    : "verified_current";
  return {
    policy: "latest_at_evaluation",
    status,
    rulesCheckedAt: check?.checkedAt ?? null,
    method: check ? "manual" : null,
    checkOrigin: check ? checkOrigin : null,
    source: check?.source ?? null,
    checkedDocuments: check?.documents ?? [],
    profileId: diamondProfile.id,
    documents,
  } as const;
}

export function diamondDistance(courseM: number, cylinderOnlyCount: number, startM: number, finishM: number) {
  const profile = diamondProfile;
  const heightLossM = startM - finishM;
  const longCourse = courseM > profile.longCourseThresholdM;
  const heightLossLimitM = longCourse ? profile.longCourseLossLimitM : courseM * profile.shortCourseLossFraction;
  const zoneDeductionM = cylinderOnlyCount * profile.cylinderDeductionM;
  const heightLossDeductionM = longCourse
    ? profile.longCourseLossMultiplier * Math.max(0, heightLossM - heightLossLimitM) : 0;
  const heightLimitMet = longCourse || heightLossM <= heightLossLimitM;
  const correctedDistanceM = heightLimitMet ? courseM - zoneDeductionM - heightLossDeductionM : null;
  return {
    courseM, cylinderOnlyCount, zoneDeductionM, heightLossM, heightLossLimitM, heightLossDeductionM,
    heightLimitMet, correctedDistanceM,
    distanceThresholdM: profile.distanceThresholdM,
    numericalDistanceConditionMet: correctedDistanceM !== null && correctedDistanceM >= profile.distanceThresholdM,
    rules: [...profile.rules.course, ...profile.rules.deductions],
  };
}
