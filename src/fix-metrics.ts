import { conflictingPositionTimes, isPositionFix, isTimedFix, type PositionFix, type TimedFix } from "./flight-evidence.js";
import { distanceWgs84M } from "./geodesy.js";
import type { IgcFix } from "./igc.js";
import { diamondProfile } from "./m3-rules.js";

export const emptyFixMetrics = { groundSpeedKmh: null, varioMps: null, vario60Mps: null };

function sampleSecond(fixes: readonly IgcFix[], last: TimedFix, height: (fix: IgcFix) => number | null) {
  const time = last.time.elapsedSeconds;
  const positions: PositionFix[] = [];
  const heights = new Set<number>();
  let before = last.index;
  for (; before >= 0; before--) {
    const sample = fixes[before]!;
    if (sample.time?.elapsedSeconds !== time) break;
    const value = height(sample);
    if (value !== null) heights.add(value);
    if (isPositionFix(sample)) positions.push(sample);
  }
  return {
    time, before,
    height: heights.size === 1 ? heights.values().next().value! : null,
    position: conflictingPositionTimes(positions).size === 0 ? positions[0] ?? null : null,
  };
}

export function fixMetrics(fixes: readonly IgcFix[], fix: IgcFix, height: (fix: IgcFix) => number | null) {
  if (!isTimedFix(fix)) return emptyFixMetrics;
  const elapsed = fix.time.elapsedSeconds;
  let last = fix;
  for (let index = fix.index + 1; index < fixes.length; index++) {
    const next = fixes[index]!;
    if (!isTimedFix(next) || next.time.elapsedSeconds !== elapsed) break;
    last = next;
  }

  let right = sampleSecond(fixes, last, height);
  const heightNow = right.height !== null ? height(fix) : null;
  const target = elapsed - 60;
  let groundSpeedKmh: number | null = null;
  let varioMps: number | null = null;
  let vario60Mps: number | null = null;
  while (right.before >= 0) {
    const preceding = fixes[right.before]!;
    if (!isTimedFix(preceding)) break;
    const left = sampleSecond(fixes, preceding, height);
    const dt = right.time - left.time;
    if (dt <= 0 || dt > diamondProfile.gapReviewSeconds) break;
    if (right.time === elapsed) {
      if (right.position && left.position && isPositionFix(fix)) {
        groundSpeedKmh = distanceWgs84M(left.position.coordinates, fix.coordinates) / dt * 3.6;
      }
      if (left.height !== null && heightNow !== null) varioMps = (heightNow - left.height) / dt;
    }
    if (left.height === null || right.height === null || heightNow === null) break;
    if (left.time <= target) {
      const atTarget = left.height + (right.height - left.height) * (target - left.time) / dt;
      vario60Mps = (heightNow - atTarget) / 60;
      break;
    }
    right = left;
  }
  return { groundSpeedKmh, varioMps, vario60Mps };
}
