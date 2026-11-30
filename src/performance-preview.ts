import { type ConfirmedCalibration } from "./calibration.js";
import { searchDiamondCourse } from "./diamond-course.js";
import { eventIndex, recommendedRelease, type EventKind } from "./evaluation-events.js";
import { evaluationCoreVersion, type EvaluationSnapshot } from "./evaluation.js";
import { firstSectionEnd, flightStatistics, positionGapTimes } from "./flight-analysis.js";
import { delayedFixEvidence, isPositionFix, isTimedFix, recordedEvidence } from "./flight-evidence.js";
import type { ImportedIgc } from "./igc.js";
import { implementedRuleSet } from "./m3-rules.js";
import { evaluatePerformances } from "./performances.js";
import { pressureHeights } from "./pressure.js";

export interface PerformancePreview {
  readonly results: ReturnType<typeof evaluatePerformances>;
  readonly assumptions: readonly { kind: EventKind; evidence: ReturnType<typeof recordedEvidence> }[];
  readonly statistics: Pick<ReturnType<typeof flightStatistics>, "gain" | "farthest">;
  readonly course: ReturnType<typeof searchDiamondCourse>;
}

export function calculatePerformancePreview(flight: ImportedIgc, result: EvaluationSnapshot,
  calibration: ConfirmedCalibration | null): PerformancePreview | null {
  if (result.coreVersion !== evaluationCoreVersion || result.igc.sha256 !== flight.sha256 ||
      result.rules.policy !== "implemented_editions" || !result.eventProposals) return null;
  const rules = implementedRuleSet();
  if (result.rules.profileId !== rules.profileId || result.rules.documents.length !== rules.documents.length ||
      !rules.documents.every((doc, i) => doc.sha256 === result.rules.documents[i]?.sha256)) return null;
  const applied = result.appliedCalibrationRef;
  if (result.heightCorrectionMode === "pressure_calibrated" && (!calibration || !applied ||
      applied.id !== calibration.ref.id || applied.revision !== calibration.ref.revision ||
      applied.sourceSha256 !== calibration.ref.sourceSha256 || applied.calibrationSha256 !== calibration.ref.calibrationSha256)) return null;
  const heights = pressureHeights(flight.recorder, result.heightCorrectionMode === "pressure_calibrated" && calibration
    ? { heightCorrectionMode: "pressure_calibrated", calibration } : undefined);
  const { selections, eventProposals } = result;
  const selectedFix = (kind: EventKind) => flight.fixes[eventIndex(selections, kind) ?? -1];
  const candidatePosition = (index: number | undefined) => {
    const fix = flight.fixes[index ?? -1];
    return fix && isPositionFix(fix) ? fix : null;
  };
  const end = selectedFix("end");
  const actualEnd = end && isTimedFix(end) ? end : null;
  const landing = selectedFix("landing");
  const actualLanding = landing && isPositionFix(landing) ? landing : null;
  const releaseCandidate = recommendedRelease(result.release.proposals, {
    rollStart: selectedFix("rollStart")?.time?.elapsedSeconds,
    end: actualEnd?.time.elapsedSeconds,
    landing: actualLanding?.time.elapsedSeconds,
  });
  const release = candidatePosition(eventIndex(selections, "release") ?? releaseCandidate?.fixIndex);
  if (!release) return null;
  const releaseTime = release.time.elapsedSeconds;
  const upperBound = actualEnd?.time.elapsedSeconds ?? Infinity;
  const elapsed = ({ evidence }: { evidence: { elapsedSeconds: number } }) => evidence.elapsedSeconds;
  const rollProposal = eventIndex(selections, "rollStart") === null ? candidatePosition(
    eventProposals.rollStart.find((candidate) => elapsed(candidate) < releaseTime)?.evidence.fixIndex) : null;
  const landingProposal = !actualLanding ? candidatePosition(eventProposals.landing.find((candidate) =>
    elapsed(candidate) > releaseTime && elapsed(candidate) <= upperBound)?.evidence.fixIndex) : null;
  const landingTime = (actualLanding ?? landingProposal)?.time.elapsedSeconds ?? Infinity;
  const proposedEndEvidence = !actualEnd ? eventProposals.end.find((candidate) =>
    elapsed(candidate) > releaseTime && elapsed(candidate) <= landingTime)?.evidence : undefined;
  const proposedEnd = proposedEndEvidence && proposedEndEvidence.elapsedSeconds !== landingTime
    ? flight.fixes[proposedEndEvidence.fixIndex] : undefined;
  const endProposal = proposedEnd && isTimedFix(proposedEnd) ? proposedEnd : null;
  const candidates = { release: selections.release ? null : release, rollStart: rollProposal, end: endProposal, landing: landingProposal };
  const kinds = ["rollStart", "release", "end", "landing"] as const;
  const assumptions = kinds.flatMap((kind) => {
    const fix = candidates[kind];
    return fix ? [{ kind, evidence: recordedEvidence(fix, heights) }] : [];
  });
  if (!assumptions.length) return null;
  const positions = flight.fixes.filter(isPositionFix);
  const endOfSection = actualEnd ?? endProposal;
  const sectionBound = firstSectionEnd(endOfSection, actualLanding ?? landingProposal, release);
  const delayed = delayedFixEvidence(flight.fixes);
  const stats = flightStatistics(flight, heights, release, sectionBound, selections.distanceOrigin, delayed.elapsedByIndex);
  const course = searchDiamondCourse(flight, positions, heights, selections.course, release, sectionBound,
    positionGapTimes(stats.continuity.position, positions, delayed.interveningTimes), delayed);
  const results = evaluatePerformances(flight, positions, release, endOfSection,
    heights, { rollStartFixIndex: null, gnssPositionRecorder: false, ...selections.performances,
      ...(rollProposal && { rollStartFixIndex: rollProposal.index }),
      ...(landingProposal && { landingFixIndex: landingProposal.index }),
    }, result.heightCorrectionMode === "pressure_calibrated" ? calibration : null, result.evaluationAsOf, delayed);
  return { assumptions, results, statistics: { gain: stats.gain, farthest: stats.farthest }, course };
}
