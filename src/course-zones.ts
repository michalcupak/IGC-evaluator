import type { PositionGapTimes } from "./flight-analysis.js";
import {
  conflictingPositionTimes, fixReference, fractionTime, interpolatedEvidence, isCoveredFixTime, recordedEvidence,
  type DelayedPositionGroup, type Heights, type PositionFix,
} from "./flight-evidence.js";
import { destinationWgs84, inverseWgs84, type Coordinates } from "./geodesy.js";
import type { IgcFix } from "./igc.js";
import { diamondProfile as profile } from "./m3-rules.js";

const radians = Math.PI / 180;
const timeResolution = 1e-6;
const boundaryToleranceM = 1e-6;
// A conservative bound near the cut locus: π times the smallest meridional curvature radius of WGS84.
const projectionLimitM = Math.PI * 6_335_439;

function bearing(degrees: number) {
  return ((degrees % 360) + 360) % 360;
}

interface Frame {
  readonly center: Coordinates;
  readonly forwardAzimuthDeg: number;
  readonly sectorAvailable?: boolean;
}

interface Vector {
  readonly x: number;
  readonly y: number;
}

function orientedProjection(frame: Frame, inverse: ReturnType<typeof inverseWgs84>): Vector {
  const angle = (inverse.initialAzimuthDeg - frame.forwardAzimuthDeg) * radians;
  return { x: inverse.distanceM * Math.cos(angle), y: inverse.distanceM * Math.sin(angle) };
}

function project(frame: Frame, coordinates: Coordinates) {
  return orientedProjection(frame, inverseWgs84(frame.center, coordinates));
}

export function cachedProjection() {
  const centers = new Map<string, WeakMap<Coordinates, ReturnType<typeof inverseWgs84>>>();
  return (frame: Frame, coordinates: Coordinates) => {
    const key = frame.center.lat + ":" + frame.center.lon;
    let cache = centers.get(key);
    if (!cache) {
      cache = new WeakMap();
      centers.set(key, cache);
    }
    let inverse = cache.get(coordinates);
    if (!inverse) {
      inverse = inverseWgs84(frame.center, coordinates);
      cache.set(coordinates, inverse);
    }
    return orientedProjection(frame, inverse);
  };
}

function unproject(frame: Frame, { x, y }: Vector) {
  return destinationWgs84(frame.center,
    frame.forwardAzimuthDeg + Math.atan2(y, x) / radians, Math.hypot(x, y));
}

type ReviewReason = "gap_or_missing_fix" | "short_gap" | "conflicting_duplicate_position" | "ambiguous_fix_day" | "projection_ambiguity";
type DelayedLinePositions = {
  readonly elapsedByIndex: ReadonlyMap<number, number>;
  readonly positionGroups: ReadonlyMap<number, DelayedPositionGroup>;
  readonly uncertainPositionTimes: ReadonlySet<number>;
};

function segmentReview(
  before: PositionFix, after: PositionFix, conflicts: ReadonlySet<number>, gapTimes: PositionGapTimes | undefined,
  coveredDuplicateEnds: ReadonlySet<number> | undefined,
) {
  const reasons: ReviewReason[] = [];
  const dt = after.time.elapsedSeconds - before.time.elapsedSeconds;
  const endTime = after.time.elapsedSeconds;
  if ((after.index !== before.index + 1 && !coveredDuplicateEnds?.has(after.index)) ||
      dt > profile.gapReviewSeconds || dt < 0 || (dt > 0 && gapTimes?.unavailable.has(endTime))) {
    reasons.push("gap_or_missing_fix");
  }
  if (conflicts.has(before.time.elapsedSeconds) || conflicts.has(after.time.elapsedSeconds)) {
    reasons.push("conflicting_duplicate_position");
  }
  if (dt > 0 && dt <= profile.gapReviewSeconds && gapTimes?.review.has(endTime)) reasons.push("short_gap");
  return reasons;
}

function coveredLineSegment(before: PositionFix, after: PositionFix, source: readonly IgcFix[], gapTimes?: PositionGapTimes,
  delayed?: DelayedLinePositions,
) {
  const end = after.time.elapsedSeconds;
  const seconds = end - before.time.elapsedSeconds;
  // An alternative has its own original line. Check continuity against the recorded
  // envelopes of both time groups, which bracket the segment in file order.
  const first = delayed?.positionGroups.get(before.time.elapsedSeconds)?.first ?? before;
  const last = delayed?.positionGroups.get(end)?.last ?? after;
  return seconds > 0 && seconds <= profile.gapReviewSeconds &&
    !gapTimes?.unavailable.has(end) && !gapTimes?.review.has(end) &&
    source.slice(first.index + 1, last.index).every((fix) => isCoveredFixTime(fix, before, after, delayed?.elapsedByIndex));
}

function radiusOf(point: Vector) {
  return Math.hypot(point.x, point.y);
}

function trackLength(before: PositionFix, after: PositionFix) {
  return inverseWgs84(before.coordinates, after.coordinates).distanceM;
}

function canReachFiniteZone(
  p: Vector, q: Vector, before: PositionFix, after: PositionFix, radiusM: number,
) {
  // If the segment reached the zone, each endpoint would be at most its path length to the point plus the radius.
  return radiusOf(p) + radiusOf(q) <= trackLength(before, after) + 2 * (radiusM + boundaryToleranceM);
}

function sectorProjectionNeedsReview(p: Vector, q: Vector, before: PositionFix, after: PositionFix) {
  const sum = radiusOf(p) + radiusOf(q);
  // The triangle inequality bounds the greatest possible radius anywhere on the geodesic segment.
  return sum >= projectionLimitM && sum + trackLength(before, after) >= 2 * projectionLimitM;
}

export function courseFrames(points: readonly [Coordinates, Coordinates, Coordinates, Coordinates]) {
  const frames = distanceCourseFrames(points);
  if (!frames || frames.turns.some(({ sectorAvailable }) => !sectorAvailable)) return null;
  return { ...frames, turns: [frames.turns[0]!, frames.turns[1]!] as const };
}

export function distanceCourseFrames(points: readonly Coordinates[]) {
  const legs = points.slice(1).map((point, index) => inverseWgs84(points[index]!, point));
  const first = legs[0];
  const last = legs.at(-1);
  if (!first || !last || legs.some(({ distanceM }) => distanceM === 0)) return null;
  const turns = points.slice(1, -1).map((center, index) => {
    const forwardAzimuthDeg = outsideBisector(legs[index]!.finalAzimuthDeg + 180, legs[index + 1]!.initialAzimuthDeg);
    return { center, forwardAzimuthDeg: forwardAzimuthDeg ?? 0, sectorAvailable: forwardAzimuthDeg !== null };
  });
  return {
    start: { center: points[0]!, forwardAzimuthDeg: bearing(first.initialAzimuthDeg) },
    finish: { center: points.at(-1)!, forwardAzimuthDeg: bearing(last.finalAzimuthDeg) },
    turns,
    legsM: legs.map(({ distanceM }) => distanceM),
  };
}

function outsideBisector(towardPrevious: number, towardNext: number) {
  const a = towardPrevious * radians;
  const b = towardNext * radians;
  const east = Math.sin(a) + Math.sin(b);
  const north = Math.cos(a) + Math.cos(b);
  return Math.hypot(east, north) < 1e-12 ? null : bearing(Math.atan2(east, north) / radians + 180);
}

function lineSide(x: number) {
  return Math.abs(x) <= boundaryToleranceM ? 0 : Math.sign(x);
}

export interface AdjacentCrossingPath {
  readonly elapsedSeconds: number;
  readonly fixIndices: readonly [before: number, choice: number, after: number];
}

function linePositions(timed: readonly PositionFix[], groups: ReadonlyMap<number, DelayedPositionGroup> | undefined) {
  if (!groups?.size) return timed;
  const positions: PositionFix[] = [];
  for (const fix of timed) {
    positions.push(fix);
    const group = groups.get(fix.time.elapsedSeconds);
    if (group?.last === fix) positions.push(...group.positions);
  }
  return positions;
}

export function lineCrossings(
  timedPositions: readonly PositionFix[], frame: Frame, role: "start" | "finish", heights: Heights,
  gapTimes?: PositionGapTimes,
  projection = project,
  coveredDuplicateEnds?: ReadonlySet<number>,
  source?: readonly IgcFix[],
  delayed?: DelayedLinePositions,
) {
  const positions = linePositions(timedPositions, source ? delayed?.positionGroups : undefined);
  const points = positions.map((fix) => projection(frame, fix.coordinates));
  const conflicts = conflictingPositionTimes(positions);
  const hasUncertainDay = (before: PositionFix, after: PositionFix) =>
    delayed?.uncertainPositionTimes.has(before.time.elapsedSeconds) || delayed?.uncertainPositionTimes.has(after.time.elapsedSeconds);
  function reviewSegment(before: PositionFix, after: PositionFix) {
    const reasons = segmentReview(before, after, conflicts, gapTimes, coveredDuplicateEnds);
    if (hasUncertainDay(before, after)) reasons.push("ambiguous_fix_day");
    return reasons;
  }
  const alternatives = new Set(conflicts);
  if (source) {
    for (let i = 1; i < positions.length; i++) {
      const a = positions[i - 1]!;
      const b = positions[i]!;
      if (a.time.elapsedSeconds === b.time.elapsedSeconds && (a.pressureM !== b.pressureM || a.gnssM !== b.gnssM)) {
        alternatives.add(b.time.elapsedSeconds);
      }
    }
  }
  const zone = { ...frame, type: "line", lengthM: profile.lineLengthM } as const;
  function intersection(i: number, j: number, reviewReasons: ReviewReason[],
    directionAfter: ReturnType<typeof fixReference> | null,
  ) {
    const p = points[i]!;
    const q = points[j]!;
    const before = positions[i]!;
    const after = positions[j]!;
    const fraction = lineSide(q.x) === 0 ? 1 : -p.x / (q.x - p.x);
    const crossTrackM = p.y + fraction * (q.y - p.y);
    if (Math.abs(crossTrackM) > profile.lineLengthM / 2 + boundaryToleranceM ||
        !canReachFiniteZone(p, q, before, after, profile.lineLengthM / 2)) return null;
    const evidence = interpolatedEvidence(before, after, fraction, heights, unproject(frame, { x: 0, y: crossTrackM }));
    const group = delayed?.positionGroups.get(evidence.representativeFix.elapsedSeconds);
    const representative = group && evidence.representativeFix.fixIndex > group.last.index
      ? fixReference(group.last) : evidence.representativeFix;
    return {
      id: role + ":" + before.index + ":" + after.index,
      role, zone, crossTrackM, needsReview: reviewReasons.length > 0, reviewReasons, directionAfter,
      alternativesAgree: false as boolean,
      adjacentAgreement: undefined as AdjacentCrossingPath | undefined,
      evidence: { ...evidence, representativeFix: representative },
      method: "forward_projected_line_intersection",
      rules: profile.rules[role],
    } as const;
  }
  const candidates: NonNullable<ReturnType<typeof intersection>>[] = [];
  for (let i = 1; i < positions.length; i++) {
    const p = points[i - 1]!;
    const q = points[i]!;
    const before = positions[i - 1]!;
    const after = positions[i]!;
    if (lineSide(p.x) !== -1 || lineSide(q.x) < 0 || after.time.elapsedSeconds <= before.time.elapsedSeconds) continue;
    let directionAfter = null;
    const reviewReasons = new Set(reviewSegment(before, after));
    if (lineSide(q.x) === 0) {
      let next = i + 1;
      while (next < points.length && lineSide(points[next]!.x) === 0) next++;
      if (next === points.length || lineSide(points[next]!.x) !== 1 ||
          positions[next]!.time.elapsedSeconds <= after.time.elapsedSeconds) continue;
      if (points.slice(i, next).some(({ y }) => Math.abs(y) > profile.lineLengthM / 2 + boundaryToleranceM)) continue;
      for (let j = i; j < next; j++) {
        for (const reason of reviewSegment(positions[j]!, positions[j + 1]!)) {
          reviewReasons.add(reason);
        }
      }
      directionAfter = fixReference(positions[next]!);
    }
    const crossing = intersection(i - 1, i, [...reviewReasons], directionAfter);
    if (crossing) candidates.push(crossing);
  }
  if (source && alternatives.size > 0) {
    const byId = new Map(candidates.map((crossing) => [crossing.id, crossing]));
    // A conflict at one recorded second can affect either of its neighbouring segments.
    // Keep these possibilities as review evidence, with their actual endpoints.
    for (const [i, j, directionAfter] of alternativeLineSegments(positions, points, alternatives, source, gapTimes, delayed)) {
      const reasons: ReviewReason[] = ["conflicting_duplicate_position"];
      if (hasUncertainDay(positions[i]!, positions[j]!)) reasons.push("ambiguous_fix_day");
      const crossing = intersection(i, j, reasons, directionAfter);
      if (!crossing) continue;
      const existing = byId.get(crossing.id);
      if (!existing || (existing.needsReview && (existing.reviewReasons.length > 1 ||
          (directionAfter?.elapsedSeconds ?? Infinity) < (existing.directionAfter?.elapsedSeconds ?? Infinity)))) {
        byId.set(crossing.id, crossing);
      }
    }
    return markAgreement([...byId.values()], source).sort((a, b) => a.evidence.elapsedSeconds - b.evidence.elapsedSeconds);
  }
  return candidates;

  function markAgreement(found: typeof candidates, records: readonly IgcFix[]) {
    const groups = new Map<number, { first: number; end: number }>();
    for (const [i, { time: { elapsedSeconds: time } }] of positions.entries()) {
      const group = groups.get(time);
      if (group) group.end = i + 1;
      else groups.set(time, { first: i, end: i + 1 });
    }
    const adjacent = adjacentCrossingAgreements(found, groups, records);
    const halfLength = profile.lineLengthM / 2 + boundaryToleranceM;
    function agreedDirection(time: number) {
      let earlier = groups.get(time)!;
      let conflict = false;
      while (earlier.end < positions.length) {
        const before = positions[earlier.first]!;
        const nextTime = positions[earlier.end]!.time.elapsedSeconds;
        const later = groups.get(nextTime)!;
        const after = positions[later.end - 1]!;
        if (hasUncertainDay(before, after) || !coveredLineSegment(before, after, records, gapTimes, delayed)) return null;
        conflict ||= alternatives.has(nextTime);
        let forward = true;
        for (let i = later.first; i < later.end; i++) {
          const point = points[i]!;
          const side = lineSide(point.x);
          if (side < 0 || (side === 0 && Math.abs(point.y) > halfLength)) return null;
          if (side === 0) forward = false;
        }
        if (forward) return { fix: fixReference(positions[later.first]!), conflict };
        earlier = later;
      }
      return null;
    }
    const bracket = ({ evidence }: typeof candidates[number]) => evidence.before.elapsedSeconds + ":" + evidence.after.elapsedSeconds;
    const sizes = new Map<string, number>();
    const comparable = found.map((crossing) => {
      const direction = crossing.directionAfter && agreedDirection(crossing.evidence.after.elapsedSeconds);
      const eligible = crossing.reviewReasons.every((reason) => reason === "conflicting_duplicate_position") &&
        (crossing.directionAfter === null || direction !== null);
      if (eligible) sizes.set(bracket(crossing), (sizes.get(bracket(crossing)) ?? 0) + 1);
      return { crossing, direction, eligible };
    });
    function count(time: number) {
      const { first, end } = groups.get(time)!;
      return end - first;
    }
    return comparable.map(({ crossing, direction, eligible }) => {
      const { before, after } = crossing.evidence;
      const total = count(before.elapsedSeconds) * count(after.elapsedSeconds);
      const adjacentAgreement = adjacent.get(crossing.id);
      if (eligible && (total > 1 || direction?.conflict) && sizes.get(bracket(crossing)) === total) {
        return { ...crossing, alternativesAgree: true, directionAfter: direction?.fix ?? crossing.directionAfter };
      }
      return adjacentAgreement === undefined ? crossing : { ...crossing, adjacentAgreement };
    });
  }

  function adjacentCrossingAgreements(found: typeof candidates,
    groups: ReadonlyMap<number, { first: number; end: number }>, records: readonly IgcFix[],
  ) {
    const agreements = new Map<string, AdjacentCrossingPath>();
    const byId = new Map(found.map((crossing) => [crossing.id, crossing]));
    disputedTime: for (const time of alternatives) {
      const middle = groups.get(time)!;
      const left = positions[middle.first - 1];
      const right = positions[middle.end];
      if (!left || !right || alternatives.has(left.time.elapsedSeconds) || alternatives.has(right.time.elapsedSeconds) ||
          lineSide(points[middle.first - 1]!.x) !== -1 || lineSide(points[middle.end]!.x) !== 1) continue;
      const before = groups.get(left.time.elapsedSeconds)!;
      const after = groups.get(right.time.elapsedSeconds)!;
      const middleFix = positions[middle.first]!;
      if (hasUncertainDay(left, middleFix) || hasUncertainDay(middleFix, right) ||
          !coveredLineSegment(positions[before.first]!, positions[middle.end - 1]!, records, gapTimes, delayed) ||
          !coveredLineSegment(positions[middle.first]!, positions[after.end - 1]!, records, gapTimes, delayed)) continue;
      const crossings: { id: string; fixIndices: AdjacentCrossingPath["fixIndices"] }[] = [];
      let earlier = false;
      let later = false;
      for (let i = middle.first; i < middle.end; i++) {
        const side = lineSide(points[i]!.x);
        const neighbours = side >= 0 ? before : after;
        earlier ||= side >= 0;
        later ||= side < 0;
        for (let j = neighbours.first; j < neighbours.end; j++) {
          const a = positions[side >= 0 ? j : i]!;
          const b = positions[side >= 0 ? i : j]!;
          const id = role + ":" + a.index + ":" + b.index;
          const crossing = byId.get(id);
          if (!crossing || crossing.reviewReasons.some((reason) => reason !== "conflicting_duplicate_position") ||
              (side === 0 && crossing.directionAfter?.elapsedSeconds !== right.time.elapsedSeconds)) continue disputedTime;
          crossings.push({ id, fixIndices: [side >= 0 ? a.index : left.index, positions[i]!.index, side >= 0 ? right.index : b.index] });
        }
      }
      if (earlier && later) {
        for (const { id, fixIndices } of crossings) agreements.set(id, { elapsedSeconds: time, fixIndices });
      }
    }
    return agreements;
  }
}

function* alternativeLineSegments(positions: readonly PositionFix[], points: readonly Vector[],
  conflicts: ReadonlySet<number>, source: readonly IgcFix[], gapTimes?: PositionGapTimes, delayed?: DelayedLinePositions,
) {
  const time = (i: number) => positions[i]!.time.elapsedSeconds;
  const nextTime = (from: number) => {
    let i = from + 1;
    while (i < positions.length && time(i) === time(from)) i++;
    return i;
  };
  function covered(i: number, j: number) {
    return coveredLineSegment(positions[i]!, positions[j]!, source, gapTimes, delayed);
  }
  const halfLength = profile.lineLengthM / 2 + boundaryToleranceM;
  const onLine = (i: number) => lineSide(points[i]!.x) === 0 && Math.abs(points[i]!.y) <= halfLength;
  function alternativeDirection(touch: number, start: number, conflicted: boolean) {
    let last = touch;
    for (let first = start; first < positions.length; first = nextTime(first)) {
      const end = nextTime(first);
      if (!covered(last, end - 1)) return null;
      conflicted ||= conflicts.has(time(first));
      let nextTouch: number | null = null;
      let positive: PositionFix | null = null;
      for (let i = first; i < end; i++) {
        if (onLine(i)) nextTouch ??= i;
        if (lineSide(points[i]!.x) > 0 && (positive === null || positions[i]!.raw < positive.raw)) positive = positions[i]!;
      }
      if (positive && conflicted) return fixReference(positive);
      if (nextTouch === null) return null;
      last = nextTouch;
    }
    return null;
  }
  for (let first = 0, second = nextTime(first); second < positions.length; first = second, second = nextTime(second)) {
    const third = nextTime(second);
    const conflicted = conflicts.has(time(first)) || conflicts.has(time(second));
    if (!conflicted && !onLine(second)) continue;
    if (!covered(first, third - 1)) continue;
    for (let i = first; i < second; i++) {
      if (lineSide(points[i]!.x) !== -1) continue;
      for (let j = second; j < third; j++) {
        if (conflicted && lineSide(points[j]!.x) > 0) yield [i, j, null] as const;
        else if (onLine(j)) {
          const directionAfter = alternativeDirection(j, third, conflicted);
          if (directionAfter) yield [i, j, directionAfter] as const;
        }
      }
    }
  }
}

type Interval = readonly [number, number];
type ZoneKind = "sector" | "cylinder";

function cylinderInterval(p: Vector, q: Vector): Interval | null {
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  const squaredLength = dx * dx + dy * dy;
  const radiusM = profile.cylinderRadiusM + boundaryToleranceM;
  if (squaredLength === 0) return Math.hypot(p.x, p.y) <= radiusM ? [0, 1] : null;
  const t = -(p.x * dx + p.y * dy) / squaredLength;
  const closestM = Math.hypot(p.x + t * dx, p.y + t * dy);
  if (closestM > radiusM) return null;
  const half = Math.sqrt((radiusM * radiusM - closestM * closestM) / squaredLength);
  const from = Math.max(0, t - half);
  const to = Math.min(1, t + half);
  return from <= to ? [from, to] : null;
}

function sectorInterval(p: Vector, q: Vector): Interval | null {
  const tangent = Math.tan(profile.sectorAngleDeg / 2 * radians);
  // Clip against the two half planes of the outward sector.
  let from = 0;
  let to = 1;
  for (const side of [-1, 1]) {
    const a = p.x * tangent + side * p.y + boundaryToleranceM;
    const b = q.x * tangent + side * q.y + boundaryToleranceM;
    if (a < 0 && b < 0) return null;
    if (a < 0) from = Math.max(from, a / (a - b));
    if (b < 0) to = Math.min(to, a / (a - b));
  }
  return from <= to ? [from, to] : null;
}

interface Entry {
  readonly before: PositionFix;
  readonly after: PositionFix;
  readonly start: number;
  readonly end: number;
}

function entry(before: PositionFix, after: PositionFix, [start, end]: Interval): Entry {
  return { before, after, start: fractionTime(before, after, start), end: fractionTime(before, after, end) };
}

export function observeTurnpoint(
  positions: readonly PositionFix[], frame: Frame, gapTimes?: PositionGapTimes,
  projection = project,
  coveredDuplicateEnds?: ReadonlySet<number>,
  delayedPositionConflicts?: ReadonlySet<number>,
) {
  const projected = positions.map((fix) => ({ fix, vector: projection(frame, fix.coordinates) }));
  const conflicts = conflictingPositionTimes(positions);
  if (delayedPositionConflicts) {
    for (const time of delayedPositionConflicts) conflicts.add(time);
  }
  const cylinder: Entry[] = [];
  const sector: Entry[] = [];
  const recordedEntries: Record<ZoneKind, Entry[]> = { cylinder: [], sector: [] };
  const uncertain: (Entry & { kind: ZoneKind; reasons: ReviewReason[] })[] = [];
  const uncertainFixes: { fix: PositionFix; kind: ZoneKind; reason: ReviewReason }[] = [];
  for (const [i, { fix, vector }] of projected.entries()) {
    const previous = projected[i - 1];
    if (previous && fix.time.elapsedSeconds > previous.fix.time.elapsedSeconds) {
      for (const [kind, interval] of [
        ["cylinder", cylinderInterval(previous.vector, vector)],
        ["sector", frame.sectorAvailable === false ? null : sectorInterval(previous.vector, vector)],
      ] as const) {
        if (!interval) continue;
        if (kind === "cylinder" && !canReachFiniteZone(previous.vector, vector, previous.fix, fix, profile.cylinderRadiusM)) {
          continue;
        }
        const segment = entry(previous.fix, fix, interval);
        const reasons = segmentReview(previous.fix, fix, conflicts, gapTimes, coveredDuplicateEnds);
        if (kind === "sector" && sectorProjectionNeedsReview(previous.vector, vector, previous.fix, fix)) {
          reasons.push("projection_ambiguity");
        }
        if (reasons.length > 0) uncertain.push({ ...segment, kind, reasons });
        else (kind === "cylinder" ? cylinder : sector).push(segment);
      }
    }
    const recorded = entry(fix, fix, [0, 0]);
    for (const [kind, inside] of [
      ["cylinder", cylinderInterval(vector, vector)],
      ["sector", frame.sectorAvailable === false ? null : sectorInterval(vector, vector)],
    ] as const) {
      if (!inside) continue;
      if (conflicts.has(fix.time.elapsedSeconds)) uncertainFixes.push({ fix, kind, reason: "conflicting_duplicate_position" });
      else if (kind === "sector" && radiusOf(vector) >= projectionLimitM) {
        uncertainFixes.push({ fix, kind, reason: "projection_ambiguity" });
      } else {
        recordedEntries[kind].push(recorded);
        (kind === "cylinder" ? cylinder : sector).push(recorded);
      }
    }
  }
  return { frame, projected, cylinder, sector, recordedEntries, uncertain, uncertainFixes, conflicts };
}

export type TurnObservation = ReturnType<typeof observeTurnpoint>;
export type TurnProof = { readonly kind: ZoneKind; readonly entry: Entry; readonly time: number };

function firstEntry(entries: readonly Entry[], after: number, before: number) {
  // Entries are ordered by end and start (one segment and its following fix).
  let lo = 0;
  let hi = entries.length;
  const minimum = after + timeResolution;
  while (lo < hi) {
    const i = (lo + hi) >>> 1;
    if (entries[i]!.end < minimum) lo = i + 1;
    else hi = i;
  }
  const next = entries[lo];
  return next && Math.max(next.start, minimum) < before
    ? { entry: next, time: Math.max(next.start, minimum) } : null;
}

export function turnProof(observation: TurnObservation, after: number, before: number, kind?: ZoneKind): TurnProof | null {
  const cylinder = kind === "sector" ? null : firstEntry(observation.cylinder, after, before);
  const sector = kind === "cylinder" ? null : firstEntry(observation.sector, after, before);
  if (sector && (!cylinder || sector.time <= cylinder.time)) return { ...sector, kind: "sector" };
  return cylinder ? { ...cylinder, kind: "cylinder" } : null;
}

export function earliestTurnProof(regions: readonly TurnObservation[], after: number, before: number, kind: ZoneKind,
  recordedOnly = false,
): TurnProof | null {
  let earliest: TurnProof | null = null;
  for (const region of regions) {
    const entry = firstEntry(recordedOnly ? region.recordedEntries[kind] : region[kind], after, before);
    if (entry && (earliest === null || entry.time < earliest.time)) earliest = { ...entry, kind };
  }
  return earliest;
}

export function preferRecordedTurnSequence(regions: readonly (readonly TurnObservation[])[],
  proofs: readonly TurnProof[], from: number, to: number,
) {
  function canFinish(nextIndex: number, after: number) {
    for (let i = nextIndex; i < proofs.length; i++) {
      const next = earliestTurnProof(regions[i]!, after, to, proofs[i]!.kind);
      if (next === null) return false;
      after = next.time;
    }
    return true;
  }
  const selected: TurnProof[] = [];
  let after = from;
  for (const [index, { kind }] of proofs.entries()) {
    const areas = regions[index]!;
    const fix = earliestTurnProof(areas, after, to, kind, true);
    // The first fix leaves the largest window for the remaining turns. Keep the
    // earliest intersection when taking that fix would lose the sequence.
    const next = fix && canFinish(index + 1, fix.time) ? fix : earliestTurnProof(areas, after, to, kind);
    if (next === null) return null;
    selected.push(next);
    after = next.time;
  }
  return selected;
}

export function turnEvidence(observation: TurnObservation, proof: TurnProof, heights: Heights) {
  const { before, after } = proof.entry;
  if (proof.time === before.time.elapsedSeconds) return recordedEvidence(before, heights);
  if (proof.time === after.time.elapsedSeconds) return recordedEvidence(after, heights);
  const fraction = (proof.time - before.time.elapsedSeconds) / (after.time.elapsedSeconds - before.time.elapsedSeconds);
  const p = project(observation.frame, before.coordinates);
  const q = project(observation.frame, after.coordinates);
  return interpolatedEvidence(before, after, fraction, heights, unproject(observation.frame, {
    x: p.x + (q.x - p.x) * fraction,
    y: p.y + (q.y - p.y) * fraction,
  }));
}

export function describeTurnpoint(
  observation: TurnObservation, after: number, before: number, proof: TurnProof | null, heights: Heights,
) {
  const cylinder = turnProof(observation, after, before, "cylinder");
  const sector = turnProof(observation, after, before, "sector");
  const eligibleFixes = observation.projected.filter(({ fix }) =>
    fix.time.elapsedSeconds > after && fix.time.elapsedSeconds < before && !observation.conflicts.has(fix.time.elapsedSeconds));
  const firstCylinderFix = eligibleFixes.find(({ vector }) => cylinderInterval(vector, vector));
  const firstSectorFix = eligibleFixes.find(({ vector }) => radiusOf(vector) < projectionLimitM && sectorInterval(vector, vector));
  let closest: { fix: PositionFix; distanceM: number } | null = null;
  for (const { fix, vector } of eligibleFixes) {
    const distanceM = Math.hypot(vector.x, vector.y);
    if (closest === null || distanceM < closest.distanceM) closest = { fix, distanceM };
  }
  return {
    zone: { center: observation.frame.center, sectorAzimuthDeg: observation.frame.forwardAzimuthDeg,
      sectorAngleDeg: profile.sectorAngleDeg, sectorRadiusM: null, cylinderRadiusM: profile.cylinderRadiusM },
    window: { afterElapsedSeconds: after, beforeElapsedSeconds: before },
    selectedZone: proof?.kind ?? null,
    selected: proof && turnEvidence(observation, proof, heights),
    firstCylinderEntry: cylinder && turnEvidence(observation, cylinder, heights),
    firstSectorEntry: sector && turnEvidence(observation, sector, heights),
    firstCylinderFix: firstCylinderFix ? recordedEvidence(firstCylinderFix.fix, heights) : null,
    firstSectorFix: firstSectorFix ? recordedEvidence(firstSectorFix.fix, heights) : null,
    closestFix: closest ? { ...recordedEvidence(closest.fix, heights), distanceM: closest.distanceM } : null,
    uncertainSegments: observation.uncertain.filter((gap) => gap.end > after && gap.start < before)
      .map((gap) => ({ zone: gap.kind, reasons: gap.reasons, before: fixReference(gap.before), after: fixReference(gap.after) })),
    uncertainFixes: observation.uncertainFixes.filter(({ fix }) =>
      fix.time.elapsedSeconds > after && fix.time.elapsedSeconds < before)
      .map(({ fix, kind, reason }) => ({ zone: kind, reason, evidence: recordedEvidence(fix, heights) })),
    rules: profile.rules.turnpoint,
    method: "recorded_fix_or_projected_segment",
  };
}
