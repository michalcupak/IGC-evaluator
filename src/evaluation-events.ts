import type { EvaluationSelections } from "./evaluation.js";
import type { releaseProposals } from "./flight-analysis.js";
import { conflictingPositionTimes, coveredDuplicatePositionEnds, isTimedFix, recordedEvidence, shortClockAnomalies,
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

export function recommendedRelease(proposals: ReturnType<typeof releaseProposals>, bounds: {
  readonly rollStart?: number | null;
  readonly end?: number | null;
  readonly landing?: number | null;
} = {}) {
  const start = bounds.rollStart ?? -Infinity;
  const limit = Math.min(bounds.end ?? Infinity, bounds.landing ?? Infinity);
  return [...proposals.logger, ...proposals.manoeuvres]
    .find(({ evidence }) => evidence && evidence.elapsedSeconds > start && evidence.elapsedSeconds < limit)?.evidence ?? null;
}

interface MotionLeg {
  readonly fix: PositionFix;
  readonly speed: number;
}

interface MotionPhase {
  readonly moving: boolean;
  readonly start: PositionFix;
  end: PositionFix;
  peak: number;
  readonly legs: MotionLeg[];
}

function motionPhases(positions: readonly PositionFix[], fixes: readonly IgcFix[]) {
  const phases: MotionPhase[] = [];
  const conflicts = conflictingPositionTimes(positions);
  const clockAnomalies = shortClockAnomalies(fixes);
  const samples = positions.filter((fix, index) => {
    const time = fix.time.elapsedSeconds;
    return !(conflicts.has(time) && clockAnomalies.has(time)) && time !== positions[index - 1]?.time.elapsedSeconds;
  });
  const covered = coveredDuplicatePositionEnds(samples, fixes, clockAnomalies);
  for (let index = 1; index < samples.length; index++) {
    const before = samples[index - 1]!;
    const after = samples[index]!;
    const dt = after.time.elapsedSeconds - before.time.elapsedSeconds;
    if ((after.index !== before.index + 1 && !covered.has(after.index)) || dt <= 0 || dt > 15 ||
        conflicts.has(before.time.elapsedSeconds) || conflicts.has(after.time.elapsedSeconds)) continue;
    const speed = distanceWgs84M(before.coordinates, after.coordinates) / dt;
    const moving = speed > 2.5;
    const last = phases.at(-1);
    const leg = { fix: after, speed };
    if (last?.moving === moving && last.end === before) {
      last.end = after;
      last.peak = Math.max(last.peak, speed);
      last.legs.push(leg);
    } else phases.push({ moving, start: before, end: after, peak: speed, legs: [leg] });
  }
  return phases;
}

const second = (fix: TimedFix) => fix.time.elapsedSeconds;

function median(values: readonly (number | null)[]) {
  const sorted = values.filter((value) => value !== null).sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (!sorted.length) return null;
  return (sorted[middle]! + sorted[Math.floor((sorted.length - 1) / 2)]!) / 2;
}

function enl(fix: IgcFix) {
  const value = fix.extensions.ENL;
  return value && /^\d{3}$/.test(value) ? Number(value) : null;
}

function landingSignals(fixes: readonly IgcFix[]) {
  const byTime = new Map<number, { pressure: number | null | undefined; noise: number | null | undefined }>();
  // An absent measurement leaves the current value alone. A conflict persists for the whole second.
  const agree = (previous: number | null | undefined, next: number | null) =>
    next === null || previous === null ? previous : previous === undefined || next === previous ? next : null;
  for (const fix of fixes) {
    if (!isTimedFix(fix)) continue;
    const time = second(fix);
    const current = byTime.get(time);
    byTime.set(time, { pressure: agree(current?.pressure, fix.pressureM), noise: agree(current?.noise, enl(fix)) });
  }
  return {
    pressureAt: (fix: PositionFix) => byTime.get(second(fix))?.pressure ?? null,
    noiseAt: (fix: PositionFix) => byTime.get(second(fix))?.noise ?? null,
  };
}

function stoppedLegs(phase: MotionPhase) {
  if (phase.moving || second(phase.end) - second(phase.start) < 8) return [];
  const sample = phase.legs.filter(({ fix }) => second(fix) <= second(phase.start) + 15);
  return (median(sample.map(({ speed }) => speed)) ?? Infinity) <= 1.2 ? sample : [];
}

function approachLegs(phases: readonly MotionPhase[], stopIndex: number) {
  const cutoff = second(phases[stopIndex]!.start) - 95;
  const preceding: MotionPhase[] = [];
  for (let i = stopIndex - 1; i >= 0; i--) {
    const phase = phases[i]!;
    if (phase.end !== phases[i + 1]!.start || second(phase.end) <= cutoff || stoppedLegs(phase).length) break;
    preceding.unshift(phase);
  }
  if (!preceding.some((phase) => phase.moving && second(phase.end) - second(phase.start) >= 20 && phase.peak >= 5)) return [];
  return preceding.flatMap((phase) => phase.legs.slice(phase.legs.findIndex(({ fix }) => second(fix) > cutoff)));
}

function resumedApproach(legs: readonly MotionLeg[], initialSpeed: number) {
  const slowdown = initialSpeed - Math.max(2.5, initialSpeed * 0.12);
  const approach = initialSpeed - Math.max(1.2, initialSpeed * 0.06);
  let slowed = false;
  let resumedAt: number | null = null;
  for (const { fix, speed } of legs) {
    if (speed <= slowdown) slowed = true;
    if (!slowed || speed < approach) {
      resumedAt = null;
      continue;
    }
    const time = second(fix);
    resumedAt ??= time;
    if (time - resumedAt >= 4) return true;
  }
  return false;
}

function detectTouchdown(rollout: readonly MotionLeg[], stop: readonly MotionLeg[], stopTime: number, release: PositionFix,
  { pressureAt, noiseAt }: ReturnType<typeof landingSignals>) {
  const slow = median(stop.map(({ speed }) => speed))!;
  const ground = median(stop.map(({ fix }) => pressureAt(fix)));
  let heightMatch: PositionFix | null = null;
  let noiseMatch: PositionFix | null = null;
  let speedMatch: PositionFix | null = null;
  for (const [i, { fix, speed }] of rollout.entries()) {
    const t = second(fix);
    if (t <= second(release) || speed < 3) continue;
    const previousFix = rollout[i - 1]?.fix;
    if (!previousFix) continue;
    const nextFix = (rollout[i + 1] ?? stop[0])!.fix;
    const spacing = Math.max(t - second(previousFix), second(nextFix) - t);
    const previous = rollout.slice(0, i).filter((leg) => second(leg.fix) >= t - Math.max(8, 2 * spacing));
    const followingTime = t + Math.max(9, 2 * spacing);
    const following = [...rollout.slice(i + 1), ...stop].filter((leg) => second(leg.fix) <= followingTime);
    const lead = median(previous.map((leg) => leg.speed));
    const trailing = median(following.map((leg) => leg.speed)) ?? (followingTime >= stopTime ? slow : null);
    if (lead === null || trailing === null || lead - speed < Math.min(0.8, lead * 0.07) ||
        lead - trailing < Math.max(1, lead * 0.1) || resumedApproach(rollout.slice(i), lead)) continue;
    const pressure = pressureAt(fix);
    const unknownHeight = ground === null || pressure === null;
    const nextHeights = following.flatMap(({ fix: next }) => {
      const value = pressureAt(next);
      return value === null ? [] : [{ time: second(next), value }];
    });
    const lastHeight = nextHeights.at(-1);
    const levelAfter = !unknownHeight && lastHeight && Math.abs(ground - pressure) <= 10 &&
      Math.abs(lastHeight.value - pressure) / (lastHeight.time - t) <= 1.7 &&
      nextHeights.every(({ value }) => Math.abs(value - ground) <= 12);
    const soundBefore = median(previous.map(({ fix: near }) => noiseAt(near)));
    const sound = noiseAt(fix);
    const noiseRise = soundBefore !== null && sound !== null && sound - soundBefore >= 100 &&
      following.some(({ fix: next }) => second(next) <= t + Math.max(5, spacing) && (noiseAt(next) ?? -Infinity) - soundBefore >= 65);
    if (levelAfter && noiseRise && (!heightMatch || t - second(heightMatch) <= 10)) {
      return { fix, note: "Začátek dojezdu poblíž ustálené tlakové výšky. Návrh podporuje nárůst ENL." };
    }
    if (levelAfter) heightMatch ??= fix;
    if (unknownHeight && noiseRise && (!speedMatch || t - second(speedMatch) <= 10)) noiseMatch ??= fix;
    if (unknownHeight && lead >= 10) speedMatch ??= fix;
  }
  if (heightMatch) return { fix: heightMatch, note: "První zpomalení do zastavení poblíž ustálené tlakové výšky." };
  if (noiseMatch) return { fix: noiseMatch, note: "Nástup dojezdu podporuje nárůst ENL. Chybí srovnatelná tlaková výška." };
  if (speedMatch) return { fix: speedMatch, note: "Možný první dotyk podle zpomalování do zastavení. Chybí srovnatelná tlaková výška." };
  return null;
}

export function groundEventProposals(fixes: readonly IgcFix[], positions: readonly PositionFix[], heights: Heights,
  release: PositionFix | null, landing: PositionFix | null) {
  const phases = motionPhases(positions, fixes);
  const rollStart: { fix: PositionFix; motionSeconds: number }[] = [];
  const landings: NonNullable<ReturnType<typeof detectTouchdown>>[] = [];
  let signals: ReturnType<typeof landingSignals> | undefined;
  const elapsed = (phase: MotionPhase) => phase.end.time.elapsedSeconds - phase.start.time.elapsedSeconds;
  for (let i = 1; i < phases.length; i++) {
    const before = phases[i - 1]!;
    const after = phases[i]!;
    if (before.end !== after.start) continue;
    const transition = after.start;
    const t = transition.time.elapsedSeconds;
    if (!before.moving && after.moving && elapsed(before) >= 8 && elapsed(after) >= 8 && after.peak >= 10 &&
        (release === null || t < release.time.elapsedSeconds)) rollStart.push({ fix: transition, motionSeconds: elapsed(after) });
    if (release && t > second(release) && !after.moving) {
      const stop = stoppedLegs(after);
      if (!stop.length) continue;
      const rollout = approachLegs(phases, i);
      if (!rollout.length) continue;
      signals ??= landingSignals(fixes);
      const touchdown = detectTouchdown(rollout, stop, t, release, signals);
      if (touchdown) landings.push(touchdown);
    }
  }
  rollStart.sort((a, b) => b.motionSeconds - a.motionSeconds || a.fix.index - b.fix.index);

  const proposal = (fix: TimedFix, note: string) => ({ evidence: recordedEvidence(fix, heights), note });
  const endCandidates = new Map<number, ReturnType<typeof proposal>>();
  const addEnd = (fix: TimedFix, note: string) => {
    if ((release === null || fix.time.elapsedSeconds > release.time.elapsedSeconds) &&
        (landing === null || fix.time.elapsedSeconds <= landing.time.elapsedSeconds) && !endCandidates.has(fix.index)) {
      endCandidates.set(fix.index, proposal(fix, note));
    }
  };
  if (landing) addEnd(landing, "Zvolené přistání. Případné dřívější ukončení bezmotorového letu zkontrolujte na záznamu.");
  for (const { fix } of landings) addEnd(fix, "Odhad konce letu podle návrhu prvního dotyku při přistání.");
  const last = fixes.findLast(isTimedFix);
  if (last) addEnd(last, "Poslední časovaný fix. Bez motorového dokladu ověřte, kde bezmotorový úsek skončil.");
  return {
    rollStart: rollStart.map(({ fix }) => proposal(fix, "Po delším stání následuje souvislý rozjezd a nárůst rychlosti.")),
    end: [...endCandidates.values()],
    landing: landings.map(({ fix, note }) => proposal(fix, note)),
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
