import { destinationWgs84, inverseWgs84, type Coordinates } from "./geodesy.js";
import { hasUsablePosition, recordedFixClockSeconds, type IgcFix } from "./igc.js";
import type { pressureHeights } from "./pressure.js";

export type TimedFix = IgcFix & { readonly time: NonNullable<IgcFix["time"]> & { readonly elapsedSeconds: number } };
export type PositionFix = TimedFix & { readonly coordinates: NonNullable<IgcFix["coordinates"]> };
export type Heights = ReturnType<typeof pressureHeights>;

export function isTimedFix(fix: IgcFix): fix is TimedFix {
  return fix.time?.elapsedSeconds != null;
}

export function isPositionFix(fix: IgcFix): fix is PositionFix {
  return hasUsablePosition(fix);
}

export function isCoveredFixTime(fix: IgcFix, before: TimedFix, after: TimedFix, delayedTimes?: ReadonlyMap<number, number>) {
  if (isTimedFix(fix)) {
    return fix.time.elapsedSeconds === before.time.elapsedSeconds || fix.time.elapsedSeconds === after.time.elapsedSeconds;
  }
  const delayed = delayedTimes?.get(fix.index);
  if (delayed !== undefined) return delayed <= before.time.elapsedSeconds || delayed >= after.time.elapsedSeconds;
  if (fix.time !== null || after.time.elapsedSeconds - before.time.elapsedSeconds >= 86_400) return false;
  // The surrounding usable records establish which day the raw clock belongs to.
  const clock = recordedFixClockSeconds(fix);
  return clock === before.time.secondsOfDay || clock === after.time.secondsOfDay;
}

export function coveredDuplicatePositionEnds(positions: readonly PositionFix[], source: readonly IgcFix[],
  shortClockTimes?: ReadonlySet<number>, delayedTimes?: ReadonlyMap<number, number>,
) {
  const ends = new Set<number>();
  for (let i = 1; i < positions.length; i++) {
    const before = positions[i - 1]!;
    const after = positions[i]!;
    const skippedCount = after.index - before.index - 1;
    if (skippedCount <= 0) continue;
    const skipped = source.slice(before.index + 1, after.index);
    const shortStep = after.time.elapsedSeconds - before.time.elapsedSeconds <= 3;
    if (skipped.length === skippedCount && skipped.every((fix) => isCoveredFixTime(fix, before, after, delayedTimes) ||
      (shortStep && isPositionFix(fix) && shortClockTimes?.has(fix.time.elapsedSeconds)))) ends.add(after.index);
  }
  return ends;
}

export function conflictingPositionTimes(positions: readonly PositionFix[]) {
  const conflicts = new Set<number>();
  for (let i = 1; i < positions.length; i++) {
    const before = positions[i - 1]!;
    const after = positions[i]!;
    if (before.time.elapsedSeconds !== after.time.elapsedSeconds) continue;
    if (!samePosition(before.coordinates, after.coordinates)) {
      conflicts.add(after.time.elapsedSeconds);
    }
  }
  return conflicts;
}

function samePosition(a: Coordinates, b: Coordinates) {
  const deltaLongitude = Math.abs(a.lon - b.lon);
  return a.lat === b.lat && (deltaLongitude === 0 || deltaLongitude === 360 || Math.abs(a.lat) === 90);
}

export interface DelayedPositionGroup {
  readonly first: PositionFix;
  readonly last: PositionFix;
  readonly positions: PositionFix[];
}

export function delayedFixEvidence(source: readonly IgcFix[]) {
  const delayed = new Map<number, IgcFix[]>();
  const ambiguous = new Map<number, IgcFix[]>();
  let previous: TimedFix["time"] | undefined;
  const daySeconds = 86_400;
  for (const fix of source) {
    for (const earlier of fix.time?.possibleEarlierElapsedSeconds ?? []) {
      const group = ambiguous.get(earlier);
      if (group) group.push(fix);
      else ambiguous.set(earlier, [fix]);
    }
    if (isTimedFix(fix)) {
      previous = fix.time;
    } else if (fix.time && previous) {
      // These records were rejected from the ordered timeline. Anchor their clock in the
      // previous half-day, which can straddle midnight.
      const backSeconds = (previous.secondsOfDay - fix.time.secondsOfDay + daySeconds) % daySeconds;
      if (backSeconds > daySeconds / 2) continue;
      const time = previous.elapsedSeconds - backSeconds;
      const group = delayed.get(time);
      if (group) group.push(fix);
      else delayed.set(time, [fix]);
    }
  }
  const evidence = { positionConflicts: new Set<number>(), interveningTimes: [] as number[], unlocatedPressures: new Set<number>(),
    pressuresByTime: new Map<number, Set<number>>(),
    uncertainPositionTimes: new Set<number>(), uncertainPressures: new Map<number, Set<number>>(), uncertainGnssTimes: new Set<number>(),
    elapsedByIndex: new Map<number, number>(), alternativesByIndex: new Map<number, PositionFix[]>(),
    positionGroups: new Map<number, DelayedPositionGroup>() };
  if (delayed.size === 0 && ambiguous.size === 0) return evidence;
  const recorded = new Map<number, TimedFix[]>();
  for (const fix of source) {
    if (!isTimedFix(fix) || (!delayed.has(fix.time.elapsedSeconds) && !ambiguous.has(fix.time.elapsedSeconds))) continue;
    const group = recorded.get(fix.time.elapsedSeconds);
    if (group) group.push(fix);
    else recorded.set(fix.time.elapsedSeconds, [fix]);
  }
  for (const [time, fixes] of delayed) {
    // A clock without a matching fix can still indicate pressure outside the supported range.
    const pressures = new Set(fixes.flatMap(({ pressureM }) => pressureM === null ? [] : [pressureM]));
    if (pressures.size > 0) evidence.pressuresByTime.set(time, pressures);
    const group = recorded.get(time);
    if (!group) {
      if (time > 0) evidence.interveningTimes.push(time);
      continue;
    }
    const positions = group.filter(isPositionFix);
    const positionGroup: DelayedPositionGroup | undefined = positions.length === 0 ? undefined
      : { first: positions[0]!, last: positions.at(-1)!, positions: [] };
    if (positionGroup) evidence.positionGroups.set(time, positionGroup);
    for (const fix of fixes) {
      const position = fix.quality === "A" ? fix.coordinates : null;
      if (position === null) {
        evidence.elapsedByIndex.set(fix.index, time);
        if (!group.some(({ pressureM }) => pressureM === fix.pressureM)) evidence.unlocatedPressures.add(time);
        continue;
      }
      const matching = positions.filter((timed) => samePosition(timed.coordinates, position));
      const resolved = { ...fix, coordinates: position, time: { ...group[0]!.time, intervalSeconds: null } };
      if (!matching.length) {
        evidence.positionConflicts.add(time);
        if (positionGroup) {
          positionGroup.positions.push(resolved);
          evidence.elapsedByIndex.set(fix.index, time);
        }
        continue;
      }
      evidence.elapsedByIndex.set(fix.index, time);
      for (const timed of matching) {
        const alternatives = evidence.alternativesByIndex.get(timed.index);
        if (alternatives) alternatives.push(resolved);
        else evidence.alternativesByIndex.set(timed.index, [resolved]);
      }
    }
  }
  for (const [time, fixes] of ambiguous) {
    const known = recorded.get(time);
    if (!known && time > 0) evidence.interveningTimes.push(time);
    const anchored = (delayed.get(time) ?? []).filter(({ index }) => evidence.elapsedByIndex.get(index) === time);
    const choices = [...(known ?? []), ...anchored];
    for (const fix of fixes) {
      const position = fix.quality === "A" ? fix.coordinates : null;
      const matches = position === null ? choices : choices.filter(({ quality, coordinates }) =>
        quality === "A" && coordinates !== null && samePosition(coordinates, position));
      if (known && position !== null && matches.length === 0) {
        evidence.uncertainPositionTimes.add(time);
        evidence.positionConflicts.add(time);
      }
      if (fix.pressureM !== null && !matches.some(({ pressureM }) => pressureM === fix.pressureM)) {
        const pressures = evidence.uncertainPressures.get(time);
        if (pressures) pressures.add(fix.pressureM);
        else evidence.uncertainPressures.set(time, new Set([fix.pressureM]));
      }
      if (position !== null && fix.gnssM !== null && !matches.some(({ gnssM }) => gnssM === fix.gnssM)) evidence.uncertainGnssTimes.add(time);
    }
  }
  evidence.interveningTimes.sort((a, b) => a - b);
  return evidence;
}

export function positionProofLine(fix: { fixIndex: number; lineNumber: number }, delayed: ReturnType<typeof delayedFixEvidence>,
  edge: "first" | "last",
) {
  const elapsed = delayed.elapsedByIndex.get(fix.fixIndex);
  const group = elapsed === undefined ? undefined : delayed.positionGroups.get(elapsed);
  return group?.[edge].lineNumber ?? fix.lineNumber;
}

/** A run of balanced 0, 2 second steps bounded by one-second cadence. */
export function shortClockAnomalies(fixes: readonly IgcFix[]) {
  const times = new Set<number>();
  const time = (i: number) => fixes[i]?.time?.elapsedSeconds ?? NaN;
  function balancedPair(i: number) {
    if (time(i + 1) !== time(i) || time(i + 2) !== time(i) + 2) return false;
    const first = fixes[i]!;
    const second = fixes[i + 1]!;
    const changedPosition = isPositionFix(first) && isPositionFix(second) && !samePosition(first.coordinates, second.coordinates);
    const changedPressure = first.pressureM !== null && second.pressureM !== null && first.pressureM !== second.pressureM;
    return changedPosition || changedPressure;
  }
  for (let i = 1; i + 3 < fixes.length; i++) {
    if (time(i) !== time(i - 1) + 1 || !balancedPair(i)) continue;
    const first = i;
    do i += 2;
    while (balancedPair(i));
    if (time(i + 1) === time(i) + 1) {
      for (let j = first; j < i; j += 2) times.add(time(j));
    }
  }
  return times;
}

export function fixReference(fix: TimedFix) {
  return {
    fixIndex: fix.index,
    lineNumber: fix.lineNumber,
    raw: fix.raw,
    clockUtc: fix.time.clockUtc,
    timestampUtc: fix.time.timestampUtc,
    elapsedSeconds: fix.time.elapsedSeconds,
    coordinates: fix.coordinates,
    quality: fix.quality,
    pressureRawM: fix.pressureM,
    gnssM: fix.gnssM,
  };
}

export function recordedEvidence(fix: TimedFix, heights: Heights) {
  const selected = heights.at(fix.pressureM);
  return {
    kind: "recorded",
    ...fixReference(fix),
    pressureCalibratedM: heights.settings.heightCorrectionMode === "pressure_calibrated" ? selected.heightM : null,
    heightCorrectionMode: heights.settings.heightCorrectionMode,
    ...selected,
  } as const;
}

export function fractionTime(before: PositionFix, after: PositionFix, fraction: number) {
  return before.time.elapsedSeconds + fraction * (after.time.elapsedSeconds - before.time.elapsedSeconds);
}

export function interpolatePosition(before: PositionFix, after: PositionFix, fraction: number) {
  const { distanceM, initialAzimuthDeg } = inverseWgs84(before.coordinates, after.coordinates);
  return destinationWgs84(before.coordinates, initialAzimuthDeg, fraction * distanceM);
}

function interpolateValue(before: number | null, after: number | null, fraction: number) {
  if (fraction === 0) return before;
  if (fraction === 1) return after;
  return before === null || after === null ? null : before + fraction * (after - before);
}

export function interpolatedEvidence(
  before: PositionFix, after: PositionFix, fraction: number, heights: Heights,
  coordinates = interpolatePosition(before, after, fraction),
) {
  const elapsedSeconds = fractionTime(before, after, fraction);
  const timestampUtc = before.time.timestampUtc === null ? null
    : new Date(Math.round(Date.parse(before.time.timestampUtc) +
      (elapsedSeconds - before.time.elapsedSeconds) * 1_000)).toISOString();
  const selected = fraction === 0 ? heights.at(before.pressureM)
    : fraction === 1 ? heights.at(after.pressureM)
    : heights.between(before.pressureM, after.pressureM, fraction);
  return {
    kind: "interpolated",
    before: fixReference(before),
    after: fixReference(after),
    fraction, elapsedSeconds, timestampUtc, coordinates,
    representativeFix: fixReference(fraction <= 0.5 ? before : after),
    recordedAtCrossing: fraction === 0 || fraction === 1,
    pressureRawM: interpolateValue(before.pressureM, after.pressureM, fraction),
    gnssM: interpolateValue(before.gnssM, after.gnssM, fraction),
    pressureCalibratedM: heights.settings.heightCorrectionMode === "pressure_calibrated" ? selected.heightM : null,
    heightCorrectionMode: heights.settings.heightCorrectionMode,
    ...selected,
  } as const;
}
