import {
  conflictingPositionTimes, fixReference, isPositionFix, isTimedFix, recordedEvidence,
  type Heights, type PositionFix, type TimedFix,
} from "./flight-evidence.js";
import { distanceWgs84M, inverseWgs84, type Coordinates } from "./geodesy.js";
import type { ImportedIgc } from "./igc.js";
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

function gapSummary(fixes: readonly TimedFix[]) {
  const intervals: Record<number, number> = {};
  for (let i = 1; i < fixes.length; i++) {
    const seconds = fixes[i]!.time.elapsedSeconds - fixes[i - 1]!.time.elapsedSeconds;
    intervals[seconds] = (intervals[seconds] ?? 0) + 1;
  }
  // Estimate cadence from short, positive intervals, choosing the smaller interval on a tie.
  const cadenceSeconds = Object.entries(intervals)
    .map(([seconds, count]) => ({ seconds: Number(seconds), count }))
    .filter(({ seconds }) => seconds > 0 && seconds <= diamondProfile.gapReviewSeconds)
    .sort((a, b) => b.count - a.count || a.seconds - b.seconds)[0]?.seconds ?? null;
  const longGaps = [];
  const shortGaps = [];
  for (let i = 1; i < fixes.length; i++) {
    const before = fixes[i - 1]!;
    const after = fixes[i]!;
    const seconds = after.time.elapsedSeconds - before.time.elapsedSeconds;
    if (seconds > diamondProfile.gapReviewSeconds) {
      longGaps.push({ before: fixReference(before), after: fixReference(after), seconds });
    } else if (cadenceSeconds !== null && seconds >= 2 * cadenceSeconds) {
      shortGaps.push({ before: fixReference(before), after: fixReference(after), seconds });
    }
  }
  return { sampleCount: fixes.length, intervals, cadenceSeconds, longGaps, shortGaps, repeatedShortGaps: shortGaps.length >= 3 };
}

export function flightStatistics(
  flight: ImportedIgc, heights: Heights, release: PositionFix | null, end: PositionFix | null,
  origin: DistanceOrigin | null,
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
      position: { ...gapSummary(positioned),
        conflictingFixes: positioned.filter(({ time }) => conflicts.has(time.elapsedSeconds)).map(fixReference) },
      pressure: gapSummary(inScope.filter(({ pressureM }) => pressureM !== null)),
      gnssHeight: gapSummary(positioned.filter(({ gnssM }) => gnssM !== null)),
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
