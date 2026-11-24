import { searchDiamondCourse, type CourseSelection } from "./diamond-course.js";
import { flightStatistics, positionGapTimes, releaseProposals, requirePosition, requireTimedFix, type DistanceOrigin } from "./flight-analysis.js";
import { fixReference, isPositionFix, isTimedFix, recordedEvidence, type interpolatedEvidence } from "./flight-evidence.js";
import type { ImportedIgc } from "./igc.js";
import { diamondDistance, diamondProfile, rulesAtEvaluation, type LocalRuleFiles, type ManualRulesCheck } from "./m3-rules.js";
import { pressureHeights, type HeightSelection, type HeightSettings } from "./pressure.js";
import { evaluatePerformances, type PerformanceSelections } from "./performances.js";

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
  readonly rules: Pick<ReturnType<typeof rulesAtEvaluation>, "status" | "rulesCheckedAt" | "source" | "checkedDocuments">;
  readonly history: readonly HistoryEntry[];
}

export type EvaluationSnapshot = Omit<ReturnType<typeof evaluateDiamondFlight>, "performances"> & {
  readonly performances?: ReturnType<typeof evaluatePerformances>;
};

interface EvaluationInput {
  readonly id: string;
  readonly evaluationAsOf: string;
  readonly coreVersion: string;
  readonly selections: EvaluationSelections;
  readonly heightSelection?: HeightSelection;
  readonly rulesCheck?: ManualRulesCheck;
  readonly localRuleFiles?: LocalRuleFiles;
  readonly previous?: PreviousEvaluation;
}

export function evaluateDiamondFlight(flight: ImportedIgc, input: EvaluationInput) {
  const { selections, previous, evaluationAsOf } = input;
  if (previous && (previous.igc.sha256 !== flight.sha256 || previous.id !== input.id)) {
    throw new Error("Předchozí hodnocení patří jinému letu nebo jinému ID hodnocení.");
  }
  if (previous && Date.parse(evaluationAsOf) < Date.parse(previous.evaluationAsOf)) {
    throw new Error("Nová revize nemůže předcházet původnímu hodnocení.");
  }
  const revision = (previous?.revision ?? 0) + 1;
  const heights = pressureHeights(flight.recorder, input.heightSelection);
  const positions = flight.fixes.filter(isPositionFix);
  const release = selections.release ? requirePosition(flight, selections.release.fixIndex, "Vypnutí") : null;
  const end = selections.endFixIndex === null ? null : requireTimedFix(flight, selections.endFixIndex, "Konec úseku");
  if (release && end && end.time.elapsedSeconds <= release.time.elapsedSeconds) {
    throw new Error("Konec úseku musí následovat po vypnutí.");
  }

  const proposals = releaseProposals(flight, positions, heights);
  if (selections.release?.status === "confirmed" &&
      ![...proposals.logger, ...proposals.manoeuvres].some(({ evidence }) => evidence?.fixIndex === release?.index)) {
    throw new Error("Potvrdit lze fix z návrhů vypnutí. Jiný fix zadejte jako ruční volbu.");
  }
  const statistics = flightStatistics(flight, heights, release, end, selections.distanceOrigin);
  const { continuity } = statistics;
  const course = searchDiamondCourse(flight, positions, heights, selections.course, release, end, positionGapTimes(continuity.position));
  const selected = course.selected;
  const check = applicableRulesCheck(input);
  const rules = rulesAtEvaluation(evaluationAsOf, input.localRuleFiles, check,
    check === input.rulesCheck ? "this_evaluation" : "previous_evaluation");
  const lastLine = selected?.finish.evidence.after.lineNumber ?? end?.lineNumber ?? Infinity;
  const firstLine = release?.lineNumber ?? 0;
  const ambiguousDays = flight.diagnostics.filter(({ code, lineNumber }) =>
    code === "ambiguous_fix_day" && lineNumber !== null && lineNumber >= firstLine && lineNumber <= lastLine);
  const startM = selected?.start.evidence.heightM ?? null;
  const finishM = selected?.finish.evidence.heightM ?? null;
  const heightRecordConflicts = selected
    ? pressureConflicts(flight, [selected.start.evidence, selected.finish.evidence]) : [];
  const altitudeOutOfScope = selected && (
    (startM !== null && startM >= diamondProfile.pressureAltitudeCeilingM) ||
    (finishM !== null && finishM >= diamondProfile.pressureAltitudeCeilingM) ||
    flight.fixes.some((fix) => {
      const time = fix.time?.elapsedSeconds;
      return time != null && time >= selected.start.evidence.elapsedSeconds &&
        time <= selected.finish.evidence.elapsedSeconds &&
        Math.max(fix.pressureM ?? -Infinity, heights.at(fix.pressureM).heightM ?? -Infinity) >=
          diamondProfile.pressureAltitudeCeilingM;
    })
  );
  const calculation = selected && !altitudeOutOfScope && heightRecordConflicts.length === 0 &&
    startM !== null && finishM !== null && course.courseM !== null
    ? diamondDistance(course.courseM, selected.cylinderOnlyCount, startM, finishM) : null;
  const calculationStatus = altitudeOutOfScope ? "altitude_scope_unsupported"
    : heightRecordConflicts.length > 0 ? "height_time_ambiguity"
    : calculation === null ? "unavailable"
    : ambiguousDays.length > 0 ? "time_ambiguity"
    : heights.settings.heightCorrectionMode === "pressure_raw" ? "raw_analysis_only"
    : rules.status !== "verified_current" ? "local_rules_only" : "conditional";
  const continuityNeedsReview = ambiguousDays.length > 0 || continuity.position.conflictingFixes.length > 0 ||
    [continuity.position, continuity.pressure, continuity.gnssHeight]
      .some(({ longGaps, repeatedShortGaps }) => longGaps.length > 0 || repeatedShortGaps);

  return {
    schemaVersion: 1,
    id: input.id, revision, previousRevision: previous?.revision ?? null, evaluationAsOf,
    coreVersion: input.coreVersion,
    igc: { sha256: flight.sha256, flightDate: flight.flightDate, recorder: flight.recorder },
    ...heights.settings,
    selections,
    history: selectionHistory(input, heights.settings, revision),
    rules,
    originalDeclaration: flight.originalDeclaration,
    release: {
      selected: release && selections.release && {
        ...selections.release, evidence: recordedEvidence(release, heights), rules: diamondProfile.rules.release,
      },
      proposals,
    },
    end: end ? { status: "manual_override", evidence: recordedEvidence(end, heights) } : null,
    statistics,
    performances: evaluatePerformances(flight, positions, release, end, heights, selections.performances,
      input.heightSelection?.heightCorrectionMode === "pressure_calibrated" ? input.heightSelection.calibration : null,
      rules, evaluationAsOf),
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

function pressureConflicts(flight: ImportedIgc, crossings: readonly ReturnType<typeof interpolatedEvidence>[]) {
  const usedTimes = new Set(crossings.flatMap(({ before, after, fraction }) =>
    fraction === 0 ? [before.elapsedSeconds] : fraction === 1 ? [after.elapsedSeconds]
      : [before.elapsedSeconds, after.elapsedSeconds]));
  const atUsedTimes = flight.fixes.filter(isTimedFix).filter((fix) =>
    usedTimes.has(fix.time.elapsedSeconds) && fix.pressureM !== null);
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

function applicableRulesCheck(input: EvaluationInput): ManualRulesCheck | undefined {
  const previous = input.previous;
  if (!previous) return input.rulesCheck;

  const { rulesCheckedAt, source, checkedDocuments } = previous.rules;
  if (rulesCheckedAt === null || source === null) return input.rulesCheck;

  const previousCheckTime = Date.parse(rulesCheckedAt);
  const previousEvaluationTime = Date.parse(previous.evaluationAsOf);
  if (!(previousCheckTime <= previousEvaluationTime)) return input.rulesCheck;

  const newCheck = input.rulesCheck;
  if (newCheck) {
    const newCheckTime = Date.parse(newCheck.checkedAt);
    if (newCheckTime <= Date.parse(input.evaluationAsOf) && newCheckTime >= previousCheckTime) {
      return newCheck;
    }
  }
  return { checkedAt: rulesCheckedAt, source, documents: checkedDocuments };
}

function selectionHistory(input: EvaluationInput, height: HeightSettings, revision: number) {
  const previous = input.previous;
  if (!previous) return [];
  const before = { ...previous.selections, heightCorrectionMode: previous.heightCorrectionMode,
    appliedCalibrationRef: previous.appliedCalibrationRef };
  const after = { ...input.selections, ...height };
  const changes = (Object.keys(after) as (keyof typeof after)[]).flatMap((field) =>
    JSON.stringify(before[field]) === JSON.stringify(after[field])
      ? [] : [{ field, before: before[field] ?? null, after: after[field] ?? null }]);
  return changes.length === 0 ? previous.history
    : [...previous.history, { revision, evaluatedAt: input.evaluationAsOf, changes }];
}
