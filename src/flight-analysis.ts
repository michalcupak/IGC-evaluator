import {
  conflictingPositionTimes, fixReference, isCoveredFixTime, isPositionFix, isTimedFix, recordedEvidence, shortClockAnomalies,
  type Heights, type PositionFix, type TimedFix,
} from "./flight-evidence.js";
import { distanceWgs84M, inverseWgs84, type Coordinates } from "./geodesy.js";
import { recordedFixClockSeconds, type IgcFix, type ImportedIgc } from "./igc.js";
import { diamondProfile } from "./m3-rules.js";

function utcStamp(value: string) {
  return value.slice(0, 4) + "-" + value.slice(4, 6) + "-" + value.slice(6, 8) +
    "T" + value.slice(8, 10) + ":" + value.slice(10, 12) + ":" + value.slice(12, 14) + ".000Z";
}

const turnDifference = (a: number, b: number) => Math.abs((a - b + 540) % 360 - 180);

export function releaseProposals(flight: ImportedIgc, positions: readonly PositionFix[], heights: Heights) {
  const logger = flight.comments.flatMap((record) => {
    const match = /^LLXV::SOARINGBEGIN:\d+,(\d{14})(?:,|$)/.exec(record.raw);
    if (!match) return [];
    const timestampUtc = utcStamp(match[1]!);
    const date = Date.parse(timestampUtc);
    if (!Number.isFinite(date) || new Date(date).toISOString() !== timestampUtc) return [];
    const matched = positions.filter((fix) => fix.time.timestampUtc === timestampUtc);
    return [{
      status: "candidate", method: "logger_metadata", timestampUtc, record,
      evidence: matched.length === 1 ? recordedEvidence(matched[0]!, heights) : null,
      rules: diamondProfile.rules.release,
    }] as const;
  });
  const first = positions[0]?.time.elapsedSeconds;
  if (first === undefined) return { logger, manoeuvres: [] };
  const hint = logger.find(({ evidence }) => evidence !== null)?.evidence?.elapsedSeconds;
  const begin = hint === undefined ? first : hint - 45;
  const end = hint === undefined ? first + 20 * 60 : hint + 90;
  const conflicts = conflictingPositionTimes(positions);
  const window = positions.filter((fix) => fix.time.elapsedSeconds >= begin && fix.time.elapsedSeconds <= end &&
    !conflicts.has(fix.time.elapsedSeconds));
  const motion = window.map((fix, index) => {
    const previous = window[index - 1];
    const dt = previous ? fix.time.elapsedSeconds - previous.time.elapsedSeconds : 0;
    if (!previous || dt <= 0 || dt > 4 || previous.index + 1 !== fix.index) return { fix, speedMps: null, bearingDeg: null };
    const leg = inverseWgs84(previous.coordinates, fix.coordinates);
    return {
      fix, speedMps: leg.distanceM / dt,
      bearingDeg: leg.distanceM === 0 ? null : leg.finalAzimuthDeg,
    };
  });
  const manoeuvres = [];
  let lastOnset = -Infinity;
  for (const [i, sample] of motion.entries()) {
    const time = sample.fix.time.elapsedSeconds;
    if (time - lastOnset < 25 || sample.speedMps === null || sample.speedMps < 10 || sample.bearingDeg === null) continue;
    const before = motion.slice(Math.max(0, i - 8), i).find(({ fix }) => {
      const dt = time - fix.time.elapsedSeconds;
      return dt >= 4 && dt <= 8;
    });
    const after = motion.slice(i + 1, i + 10).find(({ fix }) => fix.time.elapsedSeconds - time >= 6);
    if (!before || !after || before.bearingDeg === null || after.bearingDeg === null ||
        after.fix.time.elapsedSeconds - time > 9 ||
        motion.slice(motion.indexOf(before), motion.indexOf(after) + 1).some(({ speedMps }) => speedMps === null)) continue;
    const earlyTurnDeg = turnDifference(before.bearingDeg, sample.bearingDeg);
    const turnDeg = turnDifference(sample.bearingDeg, after.bearingDeg);
    const { pressureM } = sample.fix;
    const dropM = pressureM === null || after.fix.pressureM === null ? null : pressureM - after.fix.pressureM;
    const previousDropM = pressureM === null || before.fix.pressureM === null ? null : before.fix.pressureM - pressureM;
    const steepTurn = earlyTurnDeg <= 35 && turnDeg >= 50;
    const descent = dropM !== null && previousDropM !== null && dropM >= 20 && previousDropM <= 8;
    if (!steepTurn && !descent) continue;
    lastOnset = time;
    manoeuvres.push({
      status: "candidate",
      method: "manoeuvre_onset_heuristic",
      note: "Možný začátek zatáčky nebo klesání k potvrzení hodnotitelem.",
      evidence: recordedEvidence(sample.fix, heights),
      metrics: { turnDeg, earlyTurnDeg, dropM, previousDropM },
      samples: motion.slice(Math.max(0, i - 8), i + 10).map(({ fix, ...kinematics }) =>
        ({ ...recordedEvidence(fix, heights), ...kinematics })),
      rules: diamondProfile.rules.release,
    } as const);
  }
  return { logger, manoeuvres, searchWindow: { fromElapsedSeconds: begin, toElapsedSeconds: end } };
}

export type DistanceOrigin = { readonly kind: "release" | "declared_start" }
  | { readonly kind: "fix"; readonly fixIndex: number };

export function requirePosition(flight: ImportedIgc, index: number, meaning: string): PositionFix {
  const fix = flight.fixes[index];
  if (!fix || !isPositionFix(fix)) throw new Error(meaning + " vyžaduje polohový fix s časovou osou.");
  return fix;
}

export function requireTimedFix(flight: ImportedIgc, index: number, meaning: string): TimedFix {
  const fix = flight.fixes[index];
  if (!fix || !isTimedFix(fix)) throw new Error(meaning + " vyžaduje fix s použitelným časem.");
  return fix;
}

export function firstSectionEnd(end: TimedFix | null, landing: PositionFix | null, release: PositionFix | null) {
  if (!landing || (release && landing.time.elapsedSeconds <= release.time.elapsedSeconds)) return end;
  return !end || landing.time.elapsedSeconds <= end.time.elapsedSeconds ? landing : end;
}

type Sample = { fix: TimedFix; heightM: number };

function extrema(samples: readonly Sample[], heights: Heights) {
  const low: Sample[] = [];
  const high: Sample[] = [];
  for (const sample of samples) {
    if (low.length === 0 || sample.heightM < low[0]!.heightM) low.length = 0;
    if (high.length === 0 || sample.heightM > high[0]!.heightM) high.length = 0;
    if (low.length === 0 || sample.heightM === low[0]!.heightM) low.push(sample);
    if (high.length === 0 || sample.heightM === high[0]!.heightM) high.push(sample);
  }
  return {
    minimum: low.map(({ fix }) => recordedEvidence(fix, heights)),
    maximum: high.map(({ fix }) => recordedEvidence(fix, heights)),
    tiePolicy: "first_in_record",
  } as const;
}

function largestGain(samples: readonly Sample[], heights: Heights) {
  let nextPrior = 0;
  let minGroup: Sample[] = [];
  let gainM: number | null = null;
  let matches: { high: Sample; lows: Sample[]; lowCount: number }[] = [];
  for (const high of samples) {
    while (nextPrior < samples.length && samples[nextPrior]!.fix.time.elapsedSeconds < high.fix.time.elapsedSeconds) {
      const low = samples[nextPrior++]!;
      if (minGroup.length === 0 || low.heightM < minGroup[0]!.heightM) minGroup = [low];
      else if (low.heightM === minGroup[0]!.heightM) minGroup.push(low);
    }
    if (minGroup.length === 0) continue;
    const gain = Math.max(0, high.heightM - minGroup[0]!.heightM);
    if (gainM === null || gain > gainM) {
      gainM = gain;
      matches = [];
    }
    if (gain > 0 && gain === gainM) matches.push({ high, lows: minGroup, lowCount: minGroup.length });
  }
  const groups = new Map<Sample[], { id: number; count: number }>();
  const highCandidates = matches.map(({ high, lows, lowCount }) => {
    const group = groups.get(lows) ?? { id: groups.size, count: 0 };
    group.count = Math.max(group.count, lowCount);
    groups.set(lows, group);
    return { high: recordedEvidence(high.fix, heights), lowGroup: group.id, lowCandidateCount: lowCount };
  });
  const selected = matches[0];
  return {
    gainM,
    selected: selected ? {
      low: recordedEvidence(selected.lows[0]!.fix, heights), high: recordedEvidence(selected.high.fix, heights),
    } : null,
    lowGroups: [...groups].map(([samples, { id, count }]) =>
      ({ id, candidates: samples.slice(0, count).map(({ fix }) => recordedEvidence(fix, heights)) })),
    highCandidates,
    rules: diamondProfile.rules.gain,
  };
}

interface Gap {
  before: ReturnType<typeof fixReference>;
  after: ReturnType<typeof fixReference>;
  seconds: number;
  unavailableRecords?: { count: number; firstLineNumber: number; lastLineNumber: number };
}

export const continuityWarningSeconds = 20;

export function continuityWarnings({ longGaps, shortGaps }: ReturnType<typeof gapSummary>) {
  return [...shortGaps.filter(({ seconds }) => seconds > continuityWarningSeconds), ...longGaps];
}

export function continuityWarning(seconds: number) {
  return seconds > diamondProfile.gapReviewSeconds
    ? "Mezera v záznamu " + seconds + " s. K doložení kontinuity je potřeba záznam z druhého zapisovače."
    : "Mezera v záznamu " + seconds + " s. Ověřte kontinuitu podle okolních fixů a tlakové stopy.";
}

interface FixTimeGroup {
  first: TimedFix;
  last: TimedFix;
}

function inspectSkippedFixes(
  source: readonly IgcFix[], earlier: FixTimeGroup, later: FixTimeGroup, seconds: number, isLastInterval: boolean,
  delayedTimes?: ReadonlyMap<number, number>,
) {
  const secondsPerDay = 86_400;
  if (seconds >= secondsPerDay) return null;
  let before = earlier.last;
  let after = later.first;
  let unavailableRecords: Gap["unavailableRecords"];
  let onlyEndpointDuplicates = true;
  for (let index = earlier.first.index + 1; index < later.last.index; index++) {
    const fix = source[index]!;
    if (isCoveredFixTime(fix, earlier.first, later.first, delayedTimes)) continue;
    const clock = recordedFixClockSeconds(fix);
    // The two timed samples anchor the raw clock, including a short gap across midnight.
    const offset = isTimedFix(fix) ? fix.time.elapsedSeconds - earlier.first.time.elapsedSeconds
      : clock === null ? null : (clock - earlier.first.time.secondsOfDay + secondsPerDay) % secondsPerDay;
    const insideGap = offset === null || (offset > 0 && offset < seconds);
    const betweenGroups = index > earlier.last.index && index < later.first.index;
    // A row between copies can belong to either adjacent interval. Without a clock, count it once on the outgoing side.
    const unreadableBelongsToNextGap = offset === null && index > later.first.index && !isLastInterval;
    if (!betweenGroups && (!insideGap || unreadableBelongsToNextGap)) continue;
    onlyEndpointDuplicates = false;
    if (seconds <= 1 || !insideGap) continue;
    unavailableRecords ??= { count: 0, firstLineNumber: fix.lineNumber, lastLineNumber: fix.lineNumber };
    unavailableRecords.count++;
    unavailableRecords.lastLineNumber = fix.lineNumber;
    if (index < earlier.last.index) before = earlier.first;
    if (index > later.first.index) after = later.last;
  }
  return { before, after, unavailableRecords, onlyEndpointDuplicates };
}

/** When source is supplied, fixes contains all usable samples for the channel being assessed. */
export function gapSummary(fixes: readonly TimedFix[], source?: readonly IgcFix[],
  clockAnomalies = source ? shortClockAnomalies(source) : new Set<number>(),
  delayedTimes?: ReadonlyMap<number, number>,
) {
  const intervals: Record<number, number> = {};
  const groups: FixTimeGroup[] = [];
  for (const fix of fixes) {
    const group = groups.at(-1);
    if (group && fix.time.elapsedSeconds === group.first.time.elapsedSeconds) {
      group.last = fix;
      intervals[0] = (intervals[0] ?? 0) + 1;
    } else {
      groups.push({ first: fix, last: fix });
    }
  }
  const cadenceIntervals: Record<number, number> = {};
  const samples: { before: TimedFix; after: TimedFix; seconds: number; consecutive: boolean; clockStep: boolean;
    unavailableRecords: Gap["unavailableRecords"] }[] = [];
  const runs: { start: number; end: number; shortest: number; longest: number }[] = [];
  for (let i = 1; i < groups.length; i++) {
    const earlier = groups[i - 1]!;
    const later = groups[i]!;
    const seconds = later.first.time.elapsedSeconds - earlier.first.time.elapsedSeconds;
    intervals[seconds] = (intervals[seconds] ?? 0) + 1;
    if (seconds <= 0) continue;
    const adjacent = later.first.index === earlier.last.index + 1;
    const hasIntermediateRows = later.last.index > earlier.first.index + 1;
    const skipped = source && hasIntermediateRows
      ? inspectSkippedFixes(source, earlier, later, seconds, i === groups.length - 1, delayedTimes) : null;
    const consecutive = skipped?.onlyEndpointDuplicates ?? adjacent;
    const before = skipped?.before ?? earlier.last;
    const after = skipped?.after ?? later.first;
    const clockStep = consecutive && seconds === 2 && earlier.first !== earlier.last &&
      clockAnomalies.has(earlier.first.time.elapsedSeconds);
    samples.push({ before, after, seconds, consecutive, clockStep, unavailableRecords: skipped?.unavailableRecords });
    if (!consecutive || clockStep || seconds > diamondProfile.gapReviewSeconds) continue;
    cadenceIntervals[seconds] = (cadenceIntervals[seconds] ?? 0) + 1;
    const run = runs.at(-1);
    const shortest = Math.min(run?.shortest ?? seconds, seconds);
    const longest = Math.max(run?.longest ?? seconds, seconds);
    const end = samples.length;
    if (run && run.end === end - 1 && (shortest === longest || (shortest >= 3 && longest - shortest <= 2))) {
      run.end = end;
      run.shortest = shortest;
      run.longest = longest;
    } else {
      runs.push({ start: end - 1, end, shortest: seconds, longest: seconds });
    }
  }
  // Estimate cadence from short, positive intervals, choosing the smaller interval on a tie.
  const cadenceSeconds = Object.entries(cadenceIntervals)
    .map(([seconds, count]) => ({ seconds: Number(seconds), count }))
    .sort((a, b) => b.count - a.count || a.seconds - b.seconds)[0]?.seconds ?? null;
  // An isolated interval can also be a transition into or out of a steady cadence.
  const localCadence = new Map<number, number>();
  for (const { start, end, shortest } of runs) {
    if (end - start < 4) continue;
    for (let i = Math.max(0, start - 1); i <= Math.min(end, samples.length - 1); i++) {
      if (samples[i]!.consecutive) localCadence.set(i, Math.max(localCadence.get(i) ?? 0, shortest));
    }
  }
  const longGaps: Gap[] = [];
  const shortGaps: Gap[] = [];
  for (const [i, { before, after, seconds, clockStep, unavailableRecords }] of samples.entries()) {
    if (clockStep) continue;
    const expected = localCadence.get(i) ?? cadenceSeconds;
    if (seconds > diamondProfile.gapReviewSeconds) {
      longGaps.push({ before: fixReference(before), after: fixReference(after), seconds, ...(unavailableRecords ? { unavailableRecords } : {}) });
    } else if (unavailableRecords || (expected !== null &&
      (seconds >= 2 * expected || (seconds > continuityWarningSeconds && seconds > expected + 2)))) {
      shortGaps.push({ before: fixReference(before), after: fixReference(after), seconds, ...(unavailableRecords ? { unavailableRecords } : {}) });
    }
  }
  return { sampleCount: fixes.length, intervals, cadenceSeconds, longGaps, shortGaps };
}

export interface PositionGapTimes {
  review: ReadonlySet<number>;
  unavailable: ReadonlySet<number>;
}

export function positionGapTimes(summary: ReturnType<typeof gapSummary>, positions: readonly PositionFix[] = [],
  interveningTimes: readonly number[] = [],
): PositionGapTimes {
  const unavailable = new Set(summary.shortGaps.filter(({ unavailableRecords }) => unavailableRecords).map(({ after }) => after.elapsedSeconds));
  // A delayed record can fall between two position fixes even when its line is elsewhere in the file.
  let next = 1;
  for (const time of interveningTimes) {
    while (next < positions.length && positions[next]!.time.elapsedSeconds <= time) next++;
    const before = positions[next - 1];
    const after = positions[next];
    if (before && after && before.time.elapsedSeconds < time) unavailable.add(after.time.elapsedSeconds);
  }
  return {
    review: new Set(continuityWarnings(summary).map(({ after }) => after.elapsedSeconds)),
    unavailable,
  };
}

export function flightStatistics(
  flight: ImportedIgc, heights: Heights, release: PositionFix | null, end: TimedFix | null,
  origin: DistanceOrigin | null, delayedTimes?: ReadonlyMap<number, number>,
) {
  const timed = flight.fixes.filter(isTimedFix);
  const from = release?.time.elapsedSeconds ?? timed[0]?.time.elapsedSeconds ?? null;
  const to = end?.time.elapsedSeconds ?? timed.at(-1)?.time.elapsedSeconds ?? null;
  const scope = {
    fromElapsedSeconds: from, toElapsedSeconds: to,
    start: release ? "selected_release" : "first_timestamp",
    end: end ? "selected_end" : "last_timestamp",
  } as const;
  const inScope = timed.filter((fix) => fix.time.elapsedSeconds >= (from ?? Infinity) &&
    fix.time.elapsedSeconds <= (to ?? -Infinity));
  const clockAnomalies = shortClockAnomalies(flight.fixes.slice(release?.index ?? 0, end ? end.index + 1 : undefined));
  const positioned = inScope.filter(isPositionFix);
  const conflicts = conflictingPositionTimes(positioned);
  const coverage = { total: inScope.length, missingPressure: 0, outsideCalibration: 0 };
  const samples: Sample[] = [];
  for (const fix of inScope) {
    const { heightM } = heights.at(fix.pressureM);
    if (heightM !== null) samples.push({ fix, heightM });
    else if (fix.pressureM === null) coverage.missingPressure++;
    else coverage.outsideCalibration++;
  }
  const beginning = distanceBeginning(flight, release, origin);
  const farthest: PositionFix[] = [];
  let farthestM: number | null = null;
  if (beginning !== null) {
    for (const fix of positioned) {
      const distanceM = distanceWgs84M(beginning.coordinates, fix.coordinates);
      if (farthestM === null || distanceM > farthestM) {
        farthestM = distanceM;
        farthest.length = 0;
      }
      if (distanceM === farthestM) farthest.push(fix);
    }
  }
  return {
    scope, coverage, heights: extrema(samples, heights),
    gain: release ? largestGain(samples, heights) : null,
    farthest: origin ? {
      origin, reference: beginning, distanceM: farthestM,
      candidates: farthest.map((fix) => recordedEvidence(fix, heights)),
    } : null,
    continuity: {
      position: { ...gapSummary(positioned, flight.fixes, clockAnomalies, delayedTimes),
        conflictingFixes: positioned.filter(({ time }) => conflicts.has(time.elapsedSeconds)).map(fixReference) },
      pressure: gapSummary(inScope.filter(({ pressureM }) => pressureM !== null), flight.fixes, clockAnomalies, delayedTimes),
      gnssHeight: gapSummary(positioned.filter(({ gnssM }) => gnssM !== null), flight.fixes, clockAnomalies, delayedTimes),
    },
  };
}

function distanceBeginning(
  flight: ImportedIgc, release: PositionFix | null, origin: DistanceOrigin | null,
): { coordinates: Coordinates; fix: ReturnType<typeof fixReference> | null } | null {
  if (origin === null) return null;
  if (origin.kind === "declared_start") {
    const point = flight.originalDeclaration?.route[0];
    return point ? { coordinates: point.coordinates, fix: null } : null;
  }
  const fix = origin.kind === "fix" ? requirePosition(flight, origin.fixIndex, "Počátek měření") : release;
  return fix ? { coordinates: fix.coordinates, fix: fixReference(fix) } : null;
}
