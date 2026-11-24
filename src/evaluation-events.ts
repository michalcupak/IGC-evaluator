import type { EvaluationSelections } from "./evaluation.js";
import { conflictingPositionTimes, coveredDuplicatePositionEnds, isTimedFix, recordedEvidence,
  type Heights, type PositionFix, type TimedFix } from "./flight-evidence.js";
import { distanceWgs84M } from "./geodesy.js";
import type { IgcFix } from "./igc.js";

export const eventKinds = ["rollStart", "release", "end", "landing"] as const;
export type EventKind = typeof eventKinds[number];
type ConfirmableEvent = Exclude<EventKind, "release">;
export const proposedGroundEvents = ["rollStart", "end", "landing"] as const;
export type EventConfirmations = Readonly<Partial<Record<ConfirmableEvent, number>>>;

export function eventIndex(selections: EvaluationSelections, event: EventKind) {
  switch (event) {
    case "release": return selections.release?.fixIndex ?? null;
    case "end": return selections.endFixIndex;
    case "rollStart": return selections.performances?.rollStartFixIndex ?? null;
    case "landing": return selections.performances?.landingFixIndex ?? null;
  }
}

export function withEvent(selections: EvaluationSelections, event: EventKind, index: number | null,
  status: "confirmed" | "manual_override" = "manual_override"): EvaluationSelections {
  if (event === "release") return { ...selections, release: index === null ? null : {
    fixIndex: index, status, source: "user", note: status === "confirmed" ? "Potvrzený návrh vypnutí." : "Ruční volba vypnutí.",
  } };

  const confirmed = { ...selections.confirmedEvents };
  if (index !== null && status === "confirmed") confirmed[event] = index;
  else delete confirmed[event];
  const { confirmedEvents: _previous, ...previous } = selections;
  const next = Object.keys(confirmed).length ? { ...previous, confirmedEvents: confirmed } : previous;
  if (event === "end") return { ...next, endFixIndex: index };
  return { ...next, performances: { rollStartFixIndex: null, gnssPositionRecorder: false, ...next.performances,
    [event === "rollStart" ? "rollStartFixIndex" : "landingFixIndex"]: index } };
}

interface MotionPhase {
  readonly moving: boolean;
  readonly start: PositionFix;
  end: PositionFix;
  peak: number;
}

function motionPhases(positions: readonly PositionFix[], fixes: readonly IgcFix[]) {
  const phases: MotionPhase[] = [];
  const conflicts = conflictingPositionTimes(positions);
  const samples = positions.filter((fix, index) => index === 0 ||
    fix.time.elapsedSeconds !== positions[index - 1]!.time.elapsedSeconds);
  const covered = coveredDuplicatePositionEnds(samples, fixes);
  for (let index = 1; index < samples.length; index++) {
    const before = samples[index - 1]!;
    const after = samples[index]!;
    const dt = after.time.elapsedSeconds - before.time.elapsedSeconds;
    if ((after.index !== before.index + 1 && !covered.has(after.index)) || dt <= 0 || dt > 15 ||
        conflicts.has(before.time.elapsedSeconds) || conflicts.has(after.time.elapsedSeconds)) continue;
    const speed = distanceWgs84M(before.coordinates, after.coordinates) / dt;
    const moving = speed > 2.5;
    const last = phases.at(-1);
    if (last?.moving === moving && last.end === before) {
      last.end = after;
      last.peak = Math.max(last.peak, speed);
    } else phases.push({ moving, start: before, end: after, peak: speed });
  }
  return phases;
}

export function groundEventProposals(fixes: readonly IgcFix[], positions: readonly PositionFix[], heights: Heights,
  release: PositionFix | null, landing: PositionFix | null) {
  const phases = motionPhases(positions, fixes);
  const rollStart: { fix: PositionFix; motionSeconds: number }[] = [];
  const landings: { fix: PositionFix; motionSeconds: number }[] = [];
  const elapsed = (phase: MotionPhase) => phase.end.time.elapsedSeconds - phase.start.time.elapsedSeconds;
  for (let i = 1; i < phases.length; i++) {
    const before = phases[i - 1]!;
    const after = phases[i]!;
    if (before.end !== after.start) continue;
    const transition = after.start;
    const t = transition.time.elapsedSeconds;
    if (!before.moving && after.moving && elapsed(before) >= 8 && elapsed(after) >= 8 && after.peak >= 10 &&
        (release === null || t < release.time.elapsedSeconds)) rollStart.push({ fix: transition, motionSeconds: elapsed(after) });
    if (before.moving && !after.moving && elapsed(before) >= 20 && before.peak >= 10 && elapsed(after) >= 10 &&
        (release === null || t > release.time.elapsedSeconds)) landings.push({ fix: transition, motionSeconds: elapsed(before) });
  }
  rollStart.sort((a, b) => b.motionSeconds - a.motionSeconds || a.fix.index - b.fix.index);
  landings.sort((a, b) => b.motionSeconds - a.motionSeconds || b.fix.index - a.fix.index);

  const proposal = (fix: TimedFix, note: string) => ({ evidence: recordedEvidence(fix, heights), note });
  const endCandidates = new Map<number, ReturnType<typeof proposal>>();
  const addEnd = (fix: TimedFix, note: string) => {
    if ((release === null || fix.time.elapsedSeconds > release.time.elapsedSeconds) &&
        (landing === null || fix.time.elapsedSeconds <= landing.time.elapsedSeconds) && !endCandidates.has(fix.index)) {
      endCandidates.set(fix.index, proposal(fix, note));
    }
  };
  if (landing) addEnd(landing, "Zvolené přistání. Případné dřívější ukončení bezmotorového letu zkontrolujte na záznamu.");
  for (const { fix } of landings) addEnd(fix, "Odhad konce letu podle přechodu do stání.");
  const last = fixes.findLast(isTimedFix);
  if (last) addEnd(last, "Poslední časovaný fix. Bez motorového dokladu ověřte, kde bezmotorový úsek skončil.");
  return {
    rollStart: rollStart.map(({ fix }) => proposal(fix, "Po delším stání následuje souvislý rozjezd a nárůst rychlosti.")),
    end: [...endCandidates.values()],
    landing: landings.map(({ fix }) => proposal(fix, "Po pohybu následuje zpomalení a delší stání. Ověřte přistání v okolí fixu.")),
  };
}

export function evaluateEventConfirmations(selections: EvaluationSelections,
  previous: EventConfirmations | undefined, proposals: ReturnType<typeof groundEventProposals>): EvaluationSelections {
  const { confirmedEvents, ...choices } = selections;
  if (!confirmedEvents) return selections;
  const confirmed: Partial<Record<ConfirmableEvent, number>> = {};
  for (const kind of proposedGroundEvents) {
    const index = confirmedEvents[kind];
    if (index === undefined) continue;
    if (index !== eventIndex(selections, kind)) throw new Error("Potvrzení události neodpovídá vybranému fixu.");
    if (proposals[kind].some(({ evidence }) => evidence.fixIndex === index)) confirmed[kind] = index;
    else if (previous?.[kind] !== index) throw new Error("Potvrdit lze pouze fix z návrhů události.");
  }
  return Object.keys(confirmed).length ? { ...choices, confirmedEvents: confirmed } : choices;
}
