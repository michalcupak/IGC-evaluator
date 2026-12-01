import { searchDiamondCourse, type CourseSelection } from "./diamond-course.js";
import { evaluateEventConfirmations, groundEventProposals, recommendedRelease, type EventConfirmations } from "./evaluation-events.js";
import { continuityWarnings, firstSectionEnd, flightStatistics, gapSummary, positionGapTimes,
  releaseProposals, requirePosition, requireTimedFix, type DistanceOrigin } from "./flight-analysis.js";
import { delayedFixEvidence, fixReference, isPositionFix, isTimedFix, positionProofLine, recordedEvidence,
  type interpolatedEvidence } from "./flight-evidence.js";
import type { ImportedIgc } from "./igc.js";
import { crossingReachesPressureCeiling, diamondDistance, diamondProfile, implementedRuleSet, pressureCeilingTimes, reachesPressureCeiling,
  type EvaluationRuleSet } from "./m3-rules.js";
import { pressureHeights, type HeightSelection, type HeightSettings } from "./pressure.js";
import { evaluatePerformances, type PerformanceSelections } from "./performances.js";

export const evaluationCoreVersion = "m6-24";

export interface ReleaseSelection {
  readonly fixIndex: number;
  readonly status: "confirmed" | "manual_override";
  readonly source: "user" | "manual_reference";
  readonly note: string;
}

export interface EvaluationSelections {
  readonly release: ReleaseSelection | null;
  readonly endFixIndex: number | null;
  readonly distanceOrigin: DistanceOrigin | null;
  readonly course: CourseSelection;
  readonly performances?: PerformanceSelections;
  readonly confirmedEvents?: EventConfirmations;
}

interface HistoryEntry {
  readonly revision: number;
  readonly evaluatedAt: string;
  readonly changes: readonly { readonly field: string; readonly before: unknown; readonly after: unknown }[];
}

export interface PreviousEvaluation {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly revision: number;
  readonly evaluationAsOf: string;
  readonly igc: { readonly sha256: string };
  readonly selections: EvaluationSelections;
  readonly heightCorrectionMode: HeightSettings["heightCorrectionMode"];
  readonly appliedCalibrationRef: HeightSettings["appliedCalibrationRef"];
  readonly history: readonly HistoryEntry[];
}

type CalculatedEvaluation = ReturnType<typeof evaluateDiamondFlight>;
type DiamondClaim = CalculatedEvaluation["claims"][number];

export type EvaluationSnapshot = Omit<CalculatedEvaluation, "claims" | "rules" | "performances" | "eventProposals"> & {
  readonly claims: readonly (Omit<DiamondClaim, "calculationStatus"> & {
    readonly calculationStatus: DiamondClaim["calculationStatus"] | "local_rules_only";
  })[];
  readonly rules: EvaluationRuleSet;
  readonly performances?: ReturnType<typeof evaluatePerformances>;
  readonly eventProposals?: ReturnType<typeof groundEventProposals>;
};

interface EvaluationInput {
  readonly id: string;
  readonly evaluationAsOf: string;
  readonly coreVersion: string;
  readonly selections: EvaluationSelections;
  readonly heightSelection?: HeightSelection;
  readonly previous?: PreviousEvaluation;
}

export function evaluateDiamondFlight(flight: ImportedIgc, input: EvaluationInput) {
  const { selections: requested, previous, evaluationAsOf } = input;
  if (previous && (previous.igc.sha256 !== flight.sha256 || previous.id !== input.id)) {
    throw new Error("Předchozí hodnocení patří jinému letu nebo jinému ID hodnocení.");
  }
  if (previous && Date.parse(evaluationAsOf) < Date.parse(previous.evaluationAsOf)) {
    throw new Error("Nová revize nemůže předcházet původnímu hodnocení.");
  }
  const revision = (previous?.revision ?? 0) + 1;
  const heights = pressureHeights(flight.recorder, input.heightSelection);
  const positions = flight.fixes.filter(isPositionFix);
  const release = requested.release ? requirePosition(flight, requested.release.fixIndex, "Vypnutí") : null;
  const end = requested.endFixIndex === null ? null : requireTimedFix(flight, requested.endFixIndex, "Konec úseku");
  const landingIndex = requested.performances?.landingFixIndex;
  const landing = landingIndex == null ? null : requirePosition(flight, landingIndex, "Přistání");
  if (release && end && end.time.elapsedSeconds <= release.time.elapsedSeconds) {
    throw new Error("Konec úseku musí následovat po vypnutí.");
  }

  const proposals = releaseProposals(flight, positions, heights);
  const roll = flight.fixes[requested.performances?.rollStartFixIndex ?? -1];
  const candidate = recommendedRelease(proposals, {
    rollStart: roll?.time?.elapsedSeconds, end: end?.time.elapsedSeconds, landing: landing?.time.elapsedSeconds,
  });
  const eventProposals = groundEventProposals(flight.fixes, positions, heights,
    release ?? (candidate ? requirePosition(flight, candidate.fixIndex, "Návrh vypnutí") : null), landing);
  const selections = evaluateEventConfirmations(requested, previous?.selections.confirmedEvents, eventProposals);
  if (selections.release?.status === "confirmed" &&
      ![...proposals.logger, ...proposals.manoeuvres].some(({ evidence }) => evidence?.fixIndex === release?.index)) {
    throw new Error("Potvrdit lze fix z návrhů vypnutí. Jiný fix zadejte jako ruční volbu.");
  }
  const bound = firstSectionEnd(end, landing, release);
  const delayed = delayedFixEvidence(flight.fixes);
  const statistics = flightStatistics(flight, heights, release, bound, selections.distanceOrigin, delayed.elapsedByIndex);
  const { continuity } = statistics;
  const course = searchDiamondCourse(flight, positions, heights, selections.course, release, bound,
    positionGapTimes(continuity.position, positions, delayed.interveningTimes), delayed);
  const selected = course.selected;
  const lastLine = selected ? positionProofLine(selected.finish.directionAfter ?? selected.finish.evidence.after, delayed, "last")
    : bound?.lineNumber ?? Infinity;
  const firstLine = release?.lineNumber ?? 0;
  const datedLines = new Set([...delayed.elapsedByIndex.keys()].map((index) => flight.fixes[index]!.lineNumber));
  const ambiguousDays = flight.diagnostics.filter(({ code, lineNumber }) =>
    code === "ambiguous_fix_day" && lineNumber !== null && lineNumber >= firstLine && lineNumber <= lastLine && !datedLines.has(lineNumber));
  const startM = selected?.start.evidence.heightM ?? null;
  const finishM = selected?.finish.evidence.heightM ?? null;
  const heightRecordConflicts = selected
    ? pressureConflicts(flight, [selected.start.evidence, selected.finish.evidence], delayed.elapsedByIndex) : [];
  const uncertainHeightDay = selected && (
    [selected.start.evidence, selected.finish.evidence].some(({ before, after, fraction }) =>
      (fraction < 1 && delayed.uncertainPressures.has(before.elapsedSeconds)) ||
      (fraction > 0 && delayed.uncertainPressures.has(after.elapsedSeconds))) ||
    pressureCeilingTimes(delayed.uncertainPressures, heights).some((time) =>
      time >= selected.start.evidence.elapsedSeconds && time <= selected.finish.evidence.elapsedSeconds)
  );
  const altitudeOutOfScope = selected && (
    crossingReachesPressureCeiling(selected.start.evidence, heights) ||
    crossingReachesPressureCeiling(selected.finish.evidence, heights) ||
    pressureCeilingTimes(delayed.pressuresByTime, heights).some((time) =>
      time >= selected.start.evidence.elapsedSeconds && time <= selected.finish.evidence.elapsedSeconds) ||
    flight.fixes.some((fix) => {
      const time = fix.time?.elapsedSeconds;
      return time != null && time >= selected.start.evidence.elapsedSeconds &&
        time <= selected.finish.evidence.elapsedSeconds &&
        reachesPressureCeiling(fix.pressureM, heights);
    })
  );
  const calculation = selected && !altitudeOutOfScope && heightRecordConflicts.length === 0 &&
    startM !== null && finishM !== null && course.courseM !== null
    ? diamondDistance(course.courseM, selected.cylinderOnlyCount, startM, finishM) : null;
  const calculationStatus = altitudeOutOfScope ? "altitude_scope_unsupported"
    : heightRecordConflicts.length > 0 ? "height_time_ambiguity"
    : calculation === null ? "unavailable"
    : ambiguousDays.length > 0 || uncertainHeightDay ? "time_ambiguity"
    : heights.settings.heightCorrectionMode === "pressure_raw" ? "raw_analysis_only" : "conditional";
  const performances = evaluatePerformances(flight, positions, release, end, heights, selections.performances,
    input.heightSelection?.heightCorrectionMode === "pressure_calibrated" ? input.heightSelection.calibration : null, evaluationAsOf, delayed);
  const continuityNeedsReview = ambiguousDays.length > 0 ||
    performances.claims.some(({ evidence }) => evidence.continuity === "review_required") ||
    (release === null && continuityWarnings(gapSummary(flight.fixes.filter(isTimedFix)
      .filter((fix) => isPositionFix(fix) || fix.pressureM !== null), flight.fixes, undefined, delayed.elapsedByIndex)).length > 0);

  return {
    schemaVersion: 1,
    id: input.id, revision, previousRevision: previous?.revision ?? null, evaluationAsOf,
    coreVersion: input.coreVersion,
    igc: { sha256: flight.sha256, flightDate: flight.flightDate, recorder: flight.recorder },
    ...heights.settings,
    selections,
    history: selectionHistory({ ...input, selections }, heights.settings, revision),
    rules: implementedRuleSet(),
    originalDeclaration: flight.originalDeclaration,
    release: {
      selected: release && selections.release && {
        ...selections.release, evidence: recordedEvidence(release, heights), rules: diamondProfile.rules.release,
      },
      proposals,
    },
    end: end ? { status: selections.confirmedEvents?.end === end.index ? "confirmed" : "manual_override",
      evidence: recordedEvidence(end, heights) } : null,
    eventProposals,
    statistics,
    performances,
    claims: [{
      claimType: "diamond_distance",
      profileId: diamondProfile.id,
      satisfaction: course.status === "unsupported" ? "unsupported" : "undetermined",
      searchCoverage: { scope: "selected_order_and_lines_only", completeFlight: false, courseStatus: course.status },
      course,
      calculationStatus,
      calculation,
      evidence: {
        signature: { status: flight.signature.validation, rules: diamondProfile.rules.signature },
        declaration: {
          status: flight.originalDeclaration ? "recorded_not_verified" : "missing",
          rules: diamondProfile.rules.declaration,
        },
        recorderApproval: { status: "not_verified", rules: diamondProfile.rules.recorder },
        calibration: {
          status: heights.settings.appliedCalibrationRef ? "applied_certificate_not_verified" : "not_applied",
          rules: diamondProfile.rules.calibration,
        },
        heightRecordConflicts,
        continuity: {
          status: continuityNeedsReview ? "review_required" : "not_verified",
          rules: diamondProfile.rules.continuity,
          ambiguousDays,
        },
        propulsion: { status: "not_performed", rules: diamondProfile.rules.propulsion },
        formalAcceptance: "not_determined",
      },
    }],
  } as const;
}

function pressureConflicts(flight: ImportedIgc, crossings: readonly ReturnType<typeof interpolatedEvidence>[],
  delayedTimes: ReadonlyMap<number, number>,
) {
  const usedFixes = crossings.flatMap(({ before, after, fraction }) => fraction === 0 ? [before] : fraction === 1 ? [after] : [before, after]);
  const usedTimes = new Map(usedFixes.map((fix) => [fix.elapsedSeconds, fix]));
  const atUsedTimes = flight.fixes.filter(isTimedFix).filter((fix) =>
    usedTimes.has(fix.time.elapsedSeconds) && fix.pressureM !== null);
  for (const [index, elapsedSeconds] of delayedTimes) {
    const anchor = usedTimes.get(elapsedSeconds);
    const fix = flight.fixes[index]!;
    if (anchor && fix.time && fix.pressureM !== null) {
      atUsedTimes.push({ ...fix, time: { ...fix.time, elapsedSeconds, timestampUtc: anchor.timestampUtc } });
    }
  }
  const conflicted = new Set<number>();
  const firstPressure = new Map<number, number>();
  for (const fix of atUsedTimes) {
    const time = fix.time.elapsedSeconds;
    const pressure = fix.pressureM!;
    const first = firstPressure.get(time);
    if (first === undefined) firstPressure.set(time, pressure);
    else if (first !== pressure) conflicted.add(time);
  }
  return atUsedTimes.filter(({ time }) => conflicted.has(time.elapsedSeconds)).map(fixReference);
}

function selectionHistory(input: EvaluationInput, height: HeightSettings, revision: number) {
  const previous = input.previous;
  if (!previous) return [];
  const before = { ...previous.selections, heightCorrectionMode: previous.heightCorrectionMode,
    appliedCalibrationRef: previous.appliedCalibrationRef };
  const after = { ...input.selections, ...height };
  const fields = new Set([...Object.keys(before), ...Object.keys(after)] as (keyof typeof after)[]);
  const changes = [...fields].flatMap((field) =>
    JSON.stringify(before[field]) === JSON.stringify(after[field])
      ? [] : [{ field, before: before[field] ?? null, after: after[field] ?? null }]);
  return changes.length === 0 ? previous.history
    : [...previous.history, { revision, evaluatedAt: input.evaluationAsOf, changes }];
}
