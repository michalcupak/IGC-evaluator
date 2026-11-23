import { destinationWgs84, inverseWgs84 } from "./geodesy.js";
import { hasUsablePosition, type IgcFix } from "./igc.js";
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

export function conflictingPositionTimes(positions: readonly PositionFix[]) {
  const conflicts = new Set<number>();
  for (let i = 1; i < positions.length; i++) {
    const before = positions[i - 1]!;
    const after = positions[i]!;
    if (before.time.elapsedSeconds !== after.time.elapsedSeconds) continue;
    const sameLatitude = before.coordinates.lat === after.coordinates.lat;
    const deltaLongitude = Math.abs(before.coordinates.lon - after.coordinates.lon);
    const samePosition = sameLatitude && (deltaLongitude === 0 || deltaLongitude === 360 ||
      Math.abs(before.coordinates.lat) === 90);
    if (!samePosition) {
      conflicts.add(after.time.elapsedSeconds);
    }
  }
  return conflicts;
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
