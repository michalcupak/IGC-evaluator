import type { Heights, interpolatedEvidence } from "./flight-evidence.js";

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

export function reachesPressureCeiling(pressureM: number | null, heights: Heights) {
  return Math.max(pressureM ?? -Infinity, heights.at(pressureM).heightM ?? -Infinity) >= diamondProfile.pressureAltitudeCeilingM;
}

export function crossingReachesPressureCeiling({ before, after, fraction }: ReturnType<typeof interpolatedEvidence>, heights: Heights) {
  return (fraction < 1 && reachesPressureCeiling(before.pressureRawM, heights)) ||
    (fraction > 0 && reachesPressureCeiling(after.pressureRawM, heights));
}

export function pressureCeilingTimes(pressures: ReadonlyMap<number, ReadonlySet<number>>, heights: Heights) {
  const times: number[] = [];
  for (const [time, values] of pressures) {
    if ([...values].some((pressure) => reachesPressureCeiling(pressure, heights))) times.push(time);
  }
  return times;
}

export interface EvaluationRuleSet {
  readonly policy: "implemented_editions" | "latest_at_evaluation";
  readonly profileId: string;
  readonly documents: readonly { readonly id: string; readonly edition: string; readonly sha256: string;
    readonly effectiveFrom?: string | null; readonly documentDate?: string | null }[];
}

export function implementedRuleSet() {
  return {
    policy: "implemented_editions",
    profileId: diamondProfile.id,
    documents: ruleDocuments.map((document) => ({
      ...document, source: "https://www.fai.org/sites/default/files/" + document.file,
    })),
  } as const satisfies EvaluationRuleSet;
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
