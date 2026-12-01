import { cachedProjection, distanceCourseFrames, earliestTurnProof, lineCrossings, observeTurnpoint, preferRecordedTurnSequence, turnEvidence, turnProof,
  type AdjacentCrossingPath, type TurnObservation, type TurnProof } from "./course-zones.js";
import type { PositionGapTimes } from "./flight-analysis.js";
import { interpolatedEvidence, isPositionFix, recordedEvidence,
  type delayedFixEvidence, type fixReference, type Heights, type PositionFix } from "./flight-evidence.js";
import { distanceWgs84M, type Coordinates } from "./geodesy.js";
import type { IgcFix, ImportedIgc } from "./igc.js";
import { crossingReachesPressureCeiling, diamondProfile, reachesPressureCeiling } from "./m3-rules.js";

export type PointEvidence = ReturnType<typeof recordedEvidence> | ReturnType<typeof interpolatedEvidence>;
export type HeightSource = Heights["settings"]["heightCorrectionMode"] | "gnss_pr";
export type DistanceType = "straight" | "goal" | "three_turnpoint" | "out_and_return" | "triangle";
type Endpoint = {
  evidence: PointEvidence;
  directionAfter?: ReturnType<typeof fixReference> | null;
  reviewId?: string;
  comparedTimes?: readonly number[];
  adjacentAgreement?: AdjacentCrossingPath;
  gap?: boolean;
  ambiguousDay?: boolean;
};
type CrossingPair = { a: Endpoint; b: Endpoint };
export type PerformancePoint = Endpoint & {
  name: string;
  alternativeCrossings?: readonly {
    evidence: ReturnType<typeof interpolatedEvidence>;
    directionAfter: ReturnType<typeof fixReference> | null;
  }[];
};
type Waypoint = NonNullable<ImportedIgc["originalDeclaration"]>["route"][number];
type StartKind = "release" | "line";
type FinishKind = "fix" | "line";
type TrackPoint = { fix: PositionFix; evidence: ReturnType<typeof recordedEvidence> };

export interface DistanceVariant {
  id: string;
  type: DistanceType;
  startKind: StartKind;
  finishKind: FinishKind;
  turnpointOrder: readonly number[];
  waypoints: readonly Coordinates[];
  points: readonly PerformancePoint[];
  heightSource: HeightSource;
  courseM: number;
  distanceFromRollM: number | null;
  score: ReturnType<typeof distanceScore> | null;
  possibleM?: number;
  issue: string | null;
  requestedFor: DistanceClaim | null;
}

type DistanceClaim = "gold_distance" | "diamond_distance" | "diploma";
type SearchStats = { testedFinishGeometries: number; unprovenFinishGeometries: number; provenSequences: number; issue: string | null };

export interface DistanceAttempt extends SearchStats {
  type: DistanceType;
  startKind: StartKind;
  finishKind: FinishKind;
  turnpointOrder: readonly number[];
  requestedFor: DistanceClaim | null;
  heightSource: HeightSource;
}

export function isDeclaredLineVariant(variant: DistanceVariant, route: readonly Waypoint[]) {
  return variant.startKind === "line" && variant.finishKind === "line" && variant.waypoints.length === route.length &&
    variant.turnpointOrder.length === route.length - 2 && variant.turnpointOrder.every((index, i) => index === i + 1) &&
    variant.waypoints.every(({ lat, lon }, index) => lat === route[index]!.coordinates.lat && lon === route[index]!.coordinates.lon);
}

function newSearchStats(): SearchStats {
  return { testedFinishGeometries: 0, unprovenFinishGeometries: 0, provenSequences: 0, issue: null };
}

export interface DistanceTrack {
  positions: readonly PositionFix[];
  source: readonly IgcFix[];
  fixes: readonly TrackPoint[];
  endElapsedSeconds: number;
  release: TrackPoint;
  heights: Heights;
  gapTimes: PositionGapTimes;
  coveredDuplicateEnds: ReadonlySet<number>;
  delayed: ReturnType<typeof delayedFixEvidence>;
  issue: (start: PointEvidence, finish: PointEvidence, source: HeightSource,
    directionAfter?: ReturnType<typeof fixReference> | null, startTimes?: readonly number[], finishTimes?: readonly number[]) => string | null;
  declarationIssue: string | null;
}

export function distanceScore(courseM: number, cylinderCount: number, lossM: number, source: HeightSource) {
  const longCourse = courseM > diamondProfile.longCourseThresholdM;
  const reserveM = source === "gnss_pr" ? 100 : 0;
  const limitM = (longCourse ? diamondProfile.longCourseLossLimitM : courseM * diamondProfile.shortCourseLossFraction) - reserveM;
  const zoneDeductionM = cylinderCount * diamondProfile.cylinderDeductionM;
  const heightDeductionM = longCourse ? diamondProfile.longCourseLossMultiplier * Math.max(0, lossM - limitM) : 0;
  return {
    lossM, limitM, zoneDeductionM, heightDeductionM,
    officialM: !longCourse && lossM > limitM ? null : courseM - zoneDeductionM - heightDeductionM,
  };
}

function height(point: PointEvidence, source: HeightSource) {
  return source === "gnss_pr" ? point.gnssM : point.heightM;
}

export function compareDistance(a: DistanceVariant, b: DistanceVariant) {
  const score = (item: DistanceVariant) => item.issue === null ? item.score?.officialM ?? -Infinity : -Infinity;
  return score(b) > score(a) ? 1 : score(b) < score(a) ? -1 : b.courseM - a.courseM;
}

export function compareMeasuredDistance(a: DistanceVariant, b: DistanceVariant) {
  const score = (item: DistanceVariant) => item.score?.officialM ?? -Infinity;
  return score(b) > score(a) ? 1 : score(b) < score(a) ? -1 : b.courseM - a.courseM;
}

function silverOrder(a: DistanceVariant, b: DistanceVariant, compare: typeof compareDistance) {
  const meetsRoll = (v: DistanceVariant) => (v.distanceFromRollM ?? -Infinity) >= 50_000;
  if (meetsRoll(a) !== meetsRoll(b)) return meetsRoll(a) ? -1 : 1;
  return compare(a, b);
}

function candidate(
  track: DistanceTrack, source: HeightSource, type: DistanceType, startKind: StartKind, finishKind: FinishKind,
  waypoints: readonly Coordinates[], turnpointOrder: readonly number[], start: Endpoint, finish: Endpoint,
  courseM: number, turns: readonly PerformancePoint[], cylinderCount: number, distanceFromRollM: number | null = null,
  geometry: CrossingPair = { a: start, b: finish },
): DistanceVariant {
  const a = height(start.evidence, source);
  const b = height(finish.evidence, source);
  const needsDeclaration = startKind === "line" || type !== "straight";
  const reviewStart = start.reviewId && !start.comparedTimes;
  const reviewFinish = finish.reviewId && !finish.comparedTimes;
  const tape = reviewStart && reviewFinish ? "startovní a cílové pásky." : reviewStart ? "startovní pásky." : "cílové pásky.";
  const positionIssue = start.ambiguousDay || finish.ambiguousDay ? "Nejednoznačné datum fixu v důkazu u " + tape :
    start.gap || finish.gap ? "Průlet přes mezeru v polohovém záznamu u " + tape :
    reviewStart || reviewFinish ? "Rozporné fixy se stejným časem mohou změnit průlet u " + tape : null;
  const aboveCeiling = source !== "gnss_pr" && (
    (start.evidence.kind === "interpolated" && crossingReachesPressureCeiling(start.evidence, track.heights)) ||
    (finish.evidence.kind === "interpolated" && crossingReachesPressureCeiling(finish.evidence, track.heights))
  );
  const issue = (needsDeclaration ? track.declarationIssue : null) ?? positionIssue ??
    track.issue(geometry.a.evidence, geometry.b.evidence, source, finish.directionAfter, start.comparedTimes, finish.comparedTimes) ??
    (aboveCeiling ? "Tlaková výška v úseku dosahuje hranice podporovaného rozsahu 15 000 m." : null) ??
    (a === null || b === null ? "Chybí použitelná výška startu nebo cíle." : null);
  return {
    id: [type, startKind, finishKind, turnpointOrder.join(","), source, start.evidence.elapsedSeconds,
      finish.evidence.elapsedSeconds, ...[start.reviewId, finish.reviewId].filter(Boolean)].join(":"),
    type, startKind, finishKind, heightSource: source, waypoints, turnpointOrder, courseM, distanceFromRollM,
    points: [{ name: startKind === "release" ? "Vypnutí" : "Startovní páska",
      evidence: start.evidence, directionAfter: start.directionAfter ?? null }, ...turns,
    { name: finishKind === "fix" ? "Cílový fix" : "Cílová páska",
      evidence: finish.evidence, directionAfter: finish.directionAfter ?? null }],
    score: a === null || b === null ? null : distanceScore(courseM, cylinderCount, a - b, source),
    issue, requestedFor: null,
  };
}

export function releaseDistances(track: DistanceTrack, source: HeightSource, roll: PositionFix | null,
  requested?: Partial<Readonly<Record<DistanceClaim, number>>>,
) {
  let best: DistanceVariant | null = null;
  let measured: DistanceVariant | null = null;
  let silver: DistanceVariant | null = null;
  let measuredSilver: DistanceVariant | null = null;
  const scoredTimes = new Set<number>();
  const unscoredTimes = new Set<number>();
  const requestedVariants: DistanceVariant[] = [];
  const requests = Object.entries(requested ?? {}) as [DistanceClaim, number][];
  const rollEvidence = roll ? recordedEvidence(roll, track.heights) : null;
  for (const { fix, evidence } of track.fixes) {
    const waypoints = [track.release.fix.coordinates, fix.coordinates];
    const courseM = distanceWgs84M(waypoints[0]!, waypoints[1]!);
    const fromRollM = roll ? distanceWgs84M(roll.coordinates, fix.coordinates) : null;
    const next = candidate(track, source, "straight", "release", "fix", waypoints, [], track.release,
      { evidence }, courseM, [], 0, fromRollM);
    for (const [claim, index] of requests) {
      if (index === fix.index) requestedVariants.push({ ...next, id: next.id + ":" + claim, requestedFor: claim });
    }
    (next.issue === null ? scoredTimes : unscoredTimes).add(evidence.elapsedSeconds);
    if (best === null || compareDistance(next, best) < 0) best = next;
    if (measured === null || compareMeasuredDistance(next, measured) < 0) measured = next;
    if (rollEvidence !== null) {
      if (silver === null || silverOrder(next, silver, compareDistance) < 0) silver = next;
      if (measuredSilver === null || silverOrder(next, measuredSilver, compareMeasuredDistance) < 0) measuredSilver = next;
    }
  }
  const unique = (a: DistanceVariant | null, b: DistanceVariant | null) => [a, b?.id !== a?.id ? b : null]
    .filter((item): item is DistanceVariant => item !== null);
  return {
    variants: unique(best, measured),
    silverVariants: rollEvidence ? unique(silver, measuredSilver).map((option) => ({ ...option,
      points: [{ name: "Začátek rozjezdu", evidence: rollEvidence }, ...option.points] })) : [],
    processed: track.fixes.length, allScored: [...unscoredTimes].every((time) => scoredTimes.has(time)), requestedVariants,
  };
}

function startAndFinishSettings(track: DistanceTrack, route: ReturnType<typeof distanceCourseFrames>,
  startKind: StartKind, finish: TrackPoint | null, projection: ReturnType<typeof cachedProjection>) {
  if (!route) return null;
  const from = track.release.evidence.elapsedSeconds;
  const lastTime = track.endElapsedSeconds;
  function endpoints(frame: Parameters<typeof lineCrossings>[1], role: "start" | "finish") {
    const byBracket = new Map<string, Endpoint[]>();
    for (const crossing of lineCrossings(track.positions, frame, role, track.heights, track.gapTimes,
      projection, track.coveredDuplicateEnds, track.source, track.delayed)) {
      const { id, evidence, directionAfter, reviewReasons, alternativesAgree, adjacentAgreement } = crossing;
      const times = [evidence.before.elapsedSeconds, evidence.after.elapsedSeconds];
      const comparable = alternativesAgree || adjacentAgreement !== undefined;
      const group = adjacentAgreement ? "adjacent:" + adjacentAgreement.elapsedSeconds : alternativesAgree ? times.join(":") : id;
      const alternatives = byBracket.get(group) ?? [];
      alternatives.push({
        evidence, directionAfter,
        ...(comparable ? { comparedTimes: times, adjacentAgreement, reviewId: id } : crossing.needsReview ? {
          reviewId: id, gap: reviewReasons.some((reason) => reason === "gap_or_missing_fix" || reason === "short_gap"),
          ambiguousDay: reviewReasons.includes("ambiguous_fix_day"),
        } : {}),
      });
      byBracket.set(group, alternatives);
    }
    return [...byBracket.values()].flatMap((alternatives) => {
      const inWindow = alternatives.filter(({ evidence, directionAfter }) =>
        evidence.elapsedSeconds >= from && evidence.elapsedSeconds <= lastTime &&
        (directionAfter?.elapsedSeconds ?? -Infinity) <= lastTime);
      return inWindow.length === 0 ? [] : inWindow.length === alternatives.length ? [inWindow]
        : inWindow.map(({ comparedTimes: _compared, adjacentAgreement: _adjacent, ...endpoint }) => [endpoint]);
    });
  }
  const starts: Endpoint[][] = startKind === "release" ? [[track.release]]
    : endpoints(route.start, "start");
  const finishes: Endpoint[][] = finish ? [[finish]]
    : endpoints(route.finish, "finish");
  return { starts, finishes };
}

function compareCrossingOptions(options: DistanceVariant[], starts: readonly Endpoint[], finishes: readonly Endpoint[], missing: number,
  hasDelayedOptions: boolean,
) {
  if (options.length + missing <= 1 || !options.length) return options[0];
  const keepAlternatives = hasDelayedOptions || starts[0]?.adjacentAgreement !== undefined || finishes[0]?.adjacentAgreement !== undefined;
  const ranked = options.sort((a, b) => compareMeasuredDistance(a, b) ||
    (keepAlternatives && a.score && b.score ? a.score.lossM - b.score.lossM : 0));
  const best = ranked[0]!;
  const worst = ranked.at(-1)!;
  const incomplete = missing > 0 || ranked.some(({ issue, score }) => issue !== null || score?.officialM == null);
  const variant = incomplete
    ? { ...best, issue: best.issue ?? "Rozporné fixy mohou změnit platnost posloupnosti průletů nebo výškové podmínky." }
    : best.score!.officialM! > worst.score!.officialM! ? { ...worst, possibleM: best.score!.officialM! } : worst;
  if (!keepAlternatives) return variant;

  function withAlternatives(point: PerformancePoint, endpoints: readonly Endpoint[], calculated: readonly PerformancePoint[]) {
    const seen = new Set<string>();
    const alternativeCrossings = [point, ...endpoints, ...calculated].flatMap(({ evidence, directionAfter }, index) => {
      if (evidence.kind !== "interpolated") return [];
      const key = [evidence.before.fixIndex, evidence.after.fixIndex, evidence.fraction].join(":");
      if (seen.has(key)) return [];
      seen.add(key);
      return index === 0 ? [] : [{ evidence, directionAfter: directionAfter ?? null }];
    });
    return alternativeCrossings.length ? { ...point, alternativeCrossings } : point;
  }
  return { ...variant, points: [withAlternatives(variant.points[0]!, starts, ranked.map(({ points }) => points[0]!)),
    ...variant.points.slice(1, -1), withAlternatives(variant.points.at(-1)!, finishes, ranked.map(({ points }) => points.at(-1)!))] };
}

function leastCylinderProofs(observations: readonly TurnObservation[], from: number, to: number,
  local: (observation: TurnObservation) => readonly TurnObservation[],
) {
  // At each turn the future depends only on the arrival time and number of cylinder deductions.
  let arrivals: (readonly TurnProof[] | null)[] = [[]];
  const regions = observations.map((observation) => [observation, ...local(observation)]);
  for (const areas of regions) {
    const next: (readonly TurnProof[] | null)[] = Array.from({ length: arrivals.length + 1 }, () => null);
    for (const [count, proofs] of arrivals.entries()) {
      if (!proofs) continue;
      const previousTime = proofs.at(-1)?.time ?? from;
      for (const kind of ["sector", "cylinder"] as const) {
        const proof = earliestTurnProof(areas, previousTime, to, kind);
        const index = count + Number(kind === "cylinder");
        if (proof && proof.time < (next[index]?.at(-1)?.time ?? Infinity)) next[index] = [...proofs, proof];
      }
    }
    arrivals = next;
  }
  const earliest = arrivals.find((proofs) => proofs !== null);
  return earliest ? preferRecordedTurnSequence(regions, earliest, from, to) : null;
}

function matchesCrossingChoices(a: Endpoint, b: Endpoint) {
  if (!a.comparedTimes && !b.comparedTimes) return true;
  function choices({ evidence, adjacentAgreement }: Endpoint) {
    const fixes = evidence.kind === "recorded" ? [evidence] : [evidence.before, evidence.after];
    return adjacentAgreement ? [...fixes, { elapsedSeconds: adjacentAgreement.elapsedSeconds, fixIndex: adjacentAgreement.fixIndices[1] }]
      : fixes;
  }
  const otherChoices = choices(b);
  return choices(a).every((first) => otherChoices.every((second) =>
    first.elapsedSeconds !== second.elapsedSeconds || first.fixIndex === second.fixIndex));
}

function crossingHeightAnchors({ evidence }: Endpoint) {
  if (evidence.kind !== "interpolated") return [];
  return [{ fix: evidence.before, fraction: 1 - evidence.fraction }, { fix: evidence.after, fraction: evidence.fraction }]
    .filter(({ fraction }) => fraction > 0);
}

function delayedHeightPairs(track: DistanceTrack, source: HeightSource, pair: CrossingPair, positionAt: (index: number) => IgcFix): CrossingPair[] {
  const result = [pair];
  if (track.delayed.alternativesByIndex.size === 0) return result;
  type Choice = { indices: number[]; weight: number; low: PositionFix; high: PositionFix; unusable?: PositionFix };
  const choices = new Map<string, Choice>();
  const heightAt = (fix: PositionFix) => source === "gnss_pr" ? fix.gnssM : track.heights.at(fix.pressureM).heightM;
  const rawHeight = (fix: PositionFix) => source === "gnss_pr" ? fix.gnssM : fix.pressureM;
  for (const [point, sign] of [[pair.a, 1], [pair.b, -1]] as const) {
    for (const { fix, fraction } of crossingHeightAnchors(point)) {
      const original = positionAt(fix.fixIndex);
      const alternatives = track.delayed.alternativesByIndex.get(fix.fixIndex);
      if (!alternatives || !isPositionFix(original)) continue;
      const key = [fix.elapsedSeconds, fix.coordinates?.lat, fix.coordinates?.lon, rawHeight(original)].join(":");
      let choice = choices.get(key);
      if (!choice) {
        choice = { indices: [], weight: 0, low: original, high: original };
        choices.set(key, choice);
        const value = rawHeight(original);
        for (const alternate of alternatives) {
          const raw = rawHeight(alternate);
          if (raw === null || raw === value) continue;
          const measured = heightAt(alternate);
          if (measured === null || (source !== "gnss_pr" && reachesPressureCeiling(raw, track.heights))) {
            choice.unusable ??= alternate;
            continue;
          }
          if (measured < (heightAt(choice.low) ?? Infinity)) choice.low = alternate;
          if (measured > (heightAt(choice.high) ?? -Infinity)) choice.high = alternate;
        }
      }
      choice.indices.push(fix.fixIndex);
      choice.weight += sign * fraction;
    }
  }

  // The loss is linear in the measured endpoint heights. Reuse a single choice for a fix
  // contributing to both crossings, and evaluate the two extreme losses.
  const seen = new Set<string>();
  for (const mode of ["low", "high", "unusable"] as const) {
    const replacements = new Map<number, PositionFix>();
    for (const { indices, weight, low, high, unusable } of choices.values()) {
      const selected = mode === "unusable" ? unusable : weight === 0 ? undefined : (mode === "low") === (weight > 0) ? low : high;
      if (selected && track.delayed.elapsedByIndex.has(selected.index)) {
        for (const index of indices) replacements.set(index, selected);
      }
    }
    if (replacements.size === 0) continue;
    const key = [...replacements.values()].map(({ index }) => index).join(":");
    if (seen.has(key)) continue;
    seen.add(key);
    function replace(endpoint: Endpoint): Endpoint {
      const { evidence } = endpoint;
      if (evidence.kind !== "interpolated") return endpoint;
      const before = evidence.fraction < 1 ? replacements.get(evidence.before.fixIndex) : undefined;
      const after = evidence.fraction > 0 ? replacements.get(evidence.after.fixIndex) : undefined;
      if (!before && !after) return endpoint;
      const first = before ?? positionAt(evidence.before.fixIndex);
      const last = after ?? positionAt(evidence.after.fixIndex);
      if (!isPositionFix(first) || !isPositionFix(last)) return endpoint;
      const crossing = interpolatedEvidence(first, last, evidence.fraction, track.heights, evidence.coordinates);
      return { ...endpoint, evidence: { ...crossing, representativeFix: evidence.representativeFix } };
    }
    result.push({ a: replace(pair.a), b: replace(pair.b) });
  }
  return result;
}

function orderedSubsets(indices: readonly number[]): number[][] {
  return indices.flatMap((index) => [[index], ...orderedSubsets(indices.filter((other) => other !== index))
    .map((tail) => [index, ...tail])]);
}

// The ranked finish set limits geometries requiring a differently oriented sector or start line
// for each fix. All straight distances from release and all supported fixed-line crossings are checked.
const shortlistedFinishesPerGeometry = 3;

export function declaredDistances(
  track: DistanceTrack, route: readonly Waypoint[] | undefined, sources: readonly HeightSource[],
  requested?: Partial<Readonly<Record<DistanceClaim, number>>>,
) {
  const variants: DistanceVariant[] = [];
  const attempts: DistanceAttempt[] = [];
  const start = route?.[0];
  const finish = route?.at(-1);
  if (!route || !start || !finish) return { variants, attempts };
  const coordinatesEqual = distanceWgs84M(start.coordinates, finish.coordinates) === 0;
  const orders = route.length <= 5 ? orderedSubsets(route.slice(1, -1).map((_, index) => index + 1)) : [];
  const zoneCache = new Map<string, TurnObservation>();
  const cylinderCache = new Map<Waypoint, TurnObservation>();
  const projection = cachedProjection();
  const delayedPositions = new Map([...track.delayed.positionGroups.values()].flatMap(({ positions }) =>
    positions.map((fix) => [fix.index, fix] as const)));
  const positionAt = (index: number) => delayedPositions.get(index) ?? track.source[index]!;

  function cylinderCompletion(turns: readonly Waypoint[]) {
    let time = track.release.evidence.elapsedSeconds;
    for (const turn of turns) {
      let observation = cylinderCache.get(turn);
      if (!observation) {
        observation = observeTurnpoint(track.positions, { center: turn.coordinates, forwardAzimuthDeg: 0, sectorAvailable: false },
          track.gapTimes, projection, track.coveredDuplicateEnds, track.delayed.positionConflicts);
        cylinderCache.set(turn, observation);
      }
      const next = turnProof(observation, time, Infinity, "cylinder");
      if (!next) return Infinity;
      time = next.time;
    }
    return time;
  }

  function observations(frames: NonNullable<ReturnType<typeof distanceCourseFrames>>) {
    return frames.turns.map((frame) => {
      const key = [frame.center.lat, frame.center.lon, frame.forwardAzimuthDeg, frame.sectorAvailable].join(":");
      const existing = zoneCache.get(key);
      if (existing) return existing;
      const next = observeTurnpoint(track.positions, frame, track.gapTimes, projection, track.coveredDuplicateEnds,
        track.delayed.positionConflicts);
      // Most series share only the earlier turnpoint orientations.
      if (zoneCache.size >= 12) zoneCache.delete(zoneCache.keys().next().value!);
      zoneCache.set(key, next);
      return next;
    });
  }

  function search(type: DistanceType, indices: readonly number[], startKind: StartKind, finishKind: FinishKind) {
    const origin = startKind === "release" ? track.release.fix.coordinates : start!.coordinates;
    const turns = indices.map((index) => route![index]!);
    const lastTurn = turns.at(-1)?.coordinates ?? origin;
    const prefix = [origin, ...turns.map(({ coordinates }) => coordinates)];
    const prefixM = prefix.slice(1).reduce((sum, point, index) => sum + distanceWgs84M(prefix[index]!, point), 0);
    const bestBySource = new Map<HeightSource, DistanceVariant>();
    const measuredBySource = new Map<HeightSource, DistanceVariant>();
    const byCrossing = new Map<string, DistanceVariant>();
    const requestedBySource = new Map<DistanceClaim, DistanceVariant>();
    const requests = (Object.entries(requested ?? {}) as [DistanceClaim, number][]).map(([claim, index]) => ({
      claim, index, heightSource: claim === "gold_distance" ? sources.at(-1)! : sources[0]!, stats: newSearchStats(),
    }));
    const automaticStats = new Map(sources.map((source) => [source, newSearchStats()]));
    const automaticFinishes = new Map<TrackPoint | null, Set<HeightSource>>();
    function includeFinish(point: TrackPoint | null, eligibleSources: readonly HeightSource[]) {
      const current = automaticFinishes.get(point) ?? new Set<HeightSource>();
      eligibleSources.forEach((source) => current.add(source));
      automaticFinishes.set(point, current);
    }
    if (finishKind === "line") includeFinish(null, sources);
    if (finishKind === "fix") {
      const afterCylinders = cylinderCompletion(turns);
      // Rank by course distance and, when starting at release, also by the actual height deduction.
      const rankings = track.fixes.map((point) => ({
        point,
        courseM: prefixM + distanceWgs84M(lastTurn, point.fix.coordinates),
      }));
      const longest = [...rankings].sort((a, b) => b.courseM - a.courseM).slice(0, shortlistedFinishesPerGeometry);
      const longestAfterTurns = rankings.filter(({ point }) => point.evidence.elapsedSeconds > afterCylinders)
        .sort((a, b) => b.courseM - a.courseM).slice(0, shortlistedFinishesPerGeometry);
      [...longest, ...longestAfterTurns].forEach(({ point }) => includeFinish(point, sources));
      if (startKind === "release") for (const source of sources) {
        const startM = height(track.release.evidence, source);
        if (startM === null) continue;
        const byScore = rankings.flatMap(({ point, courseM }) => {
          const finishM = height(point.evidence, source);
          if (finishM === null || track.issue(track.release.evidence, point.evidence, source) !== null) return [];
          const official = distanceScore(courseM, 0, startM - finishM, source).officialM;
          return official === null ? [] : [{ point, official }];
        }).sort((a, b) => b.official - a.official);
        for (const ranked of [byScore, byScore.filter(({ point }) => point.evidence.elapsedSeconds > afterCylinders)]) {
          ranked.slice(0, shortlistedFinishesPerGeometry).forEach(({ point }) => includeFinish(point, [source]));
        }
      }
      for (const { index } of requests) {
        const match = track.fixes.find(({ fix }) => fix.index === index);
        if (match && !automaticFinishes.has(match)) includeFinish(match, []);
      }
    }
    for (const [end, eligibleSources] of automaticFinishes) {
      const requesters = requests.filter(({ index }) => end?.fix.index === index);
      const metrics = [...[...eligibleSources].map((source) => automaticStats.get(source)!), ...requesters.map(({ stats }) => stats)];
      for (const stats of metrics) stats.testedFinishGeometries++;
      const waypoints = [...prefix, end?.fix.coordinates ?? finish!.coordinates];
      const frames = distanceCourseFrames(waypoints);
      const options = startAndFinishSettings(track, frames, startKind, end, projection);
      if (!frames || !options) {
        for (const stats of metrics) {
          stats.issue = "Nepodporovaná geometrie s ramenem nulové délky.";
          stats.unprovenFinishGeometries++;
        }
        continue;
      }
      let hasSequence = false;
      if (options.starts.length && options.finishes.length) {
        const courseM = type === "triangle" && turns.length === 3
          ? distanceWgs84M(turns[0]!.coordinates, turns[1]!.coordinates) +
            distanceWgs84M(turns[1]!.coordinates, turns[2]!.coordinates) +
            distanceWgs84M(turns[2]!.coordinates, turns[0]!.coordinates)
          : frames.legsM.reduce((sum, leg) => sum + leg, 0);
        const observed = observations(frames);
        for (const starts of options.starts) {
          for (const finishes of options.finishes) {
            const pairs = starts.flatMap((a) => finishes.flatMap((b) => matchesCrossingChoices(a, b) ? [{ a, b }] : []));
            const allChoicesPaired = new Set(pairs.map(({ a }) => a)).size === starts.length &&
              new Set(pairs.map(({ b }) => b)).size === finishes.length;
            const combinations = pairs.length + Number(!allChoicesPaired);
            const sequences = pairs.flatMap(({ a, b }) => {
              // In the local comparison the following fix establishes direction.
              // The interpolated crossing is the start of that interpretation.
              const startTime = a.comparedTimes && a.adjacentAgreement === undefined ? Math.max(a.evidence.elapsedSeconds,
                a.directionAfter?.elapsedSeconds ?? -Infinity) : a.evidence.elapsedSeconds;
              const finishTime = b.evidence.elapsedSeconds;
              if (startTime >= finishTime || (a.directionAfter?.elapsedSeconds ?? -Infinity) > finishTime) return [];
              const startPath = a.adjacentAgreement;
              const finishPath = b.adjacentAgreement;
              const paths = [startPath, finishPath].filter((path, index): path is AdjacentCrossingPath => path !== undefined &&
                (index === 0 || path.elapsedSeconds !== startPath?.elapsedSeconds));
              const localTracks = paths.map(({ fixIndices, elapsedSeconds }) => {
                const positions = fixIndices.map(positionAt).filter(isPositionFix);
                // Both intervals were checked before the tape was allowed to use this path.
                const covered = new Set(fixIndices.slice(1));
                const conflicts = new Set(track.delayed.positionConflicts);
                if (!track.delayed.uncertainPositionTimes.has(elapsedSeconds)) conflicts.delete(elapsedSeconds);
                return { positions, covered, conflicts };
              });
              const proof = leastCylinderProofs(observed, startTime, finishTime, ({ frame }) =>
                localTracks.map(({ positions, covered, conflicts }) => observeTurnpoint(positions, frame, track.gapTimes, projection, covered, conflicts)));
              return proof ? [{ a, b, cylinders: proof.filter(({ kind }) => kind === "cylinder").length,
                points: proof.map((hit, index) => ({ name: "OB " + indices[index] + " · " + turns[index]!.name +
                  " · " + (hit.kind === "sector" ? "sektor" : "válec"), evidence: turnEvidence(observed[index]!, hit, track.heights) })),
              }] : [];
            });
            if (combinations > 0 && sequences.length === combinations &&
                sequences.every(({ a, b }) => (!a.reviewId || a.comparedTimes) && (!b.reviewId || b.comparedTimes))) {
              hasSequence = true;
              for (const stats of metrics) stats.provenSequences++;
            }
            for (const source of sources) {
              const selectedRequests = requesters.filter(({ heightSource }) => source === heightSource);
              if (!eligibleSources.has(source) && !selectedRequests.length) continue;
              const candidates = sequences.flatMap(({ a, b, points, cylinders }) => delayedHeightPairs(track, source, { a, b }, positionAt)
                .map((pair) => candidate(track, source, type, startKind, finishKind, waypoints, indices, pair.a, pair.b,
                  courseM, points, cylinders, null, { a, b })));
              const hasDelayedCrossing = delayedPositions.size > 0 && [...starts, ...finishes].some(({ evidence, directionAfter }) =>
                (evidence.kind === "interpolated" && (delayedPositions.has(evidence.before.fixIndex) || delayedPositions.has(evidence.after.fixIndex))) ||
                (directionAfter != null && delayedPositions.has(directionAfter.fixIndex)));
              const compared = compareCrossingOptions(candidates, starts, finishes, combinations - sequences.length,
                candidates.length > sequences.length || hasDelayedCrossing);
              if (!compared) continue;
              const unresolvedPressure = source !== "gnss_pr" && track.delayed.unlocatedPressures.size > 0 &&
                [...starts, ...finishes].flatMap(crossingHeightAnchors).some(({ fix }) => track.delayed.unlocatedPressures.has(fix.elapsedSeconds));
              const option = !compared.issue && unresolvedPressure
                ? { ...compared, issue: "Opožděná tlaková výška v důkazu průletu nemá přiřazenou polohu." } : compared;
              for (const { claim } of selectedRequests) {
                const current = requestedBySource.get(claim);
                if (!current || compareDistance(option, current) < 0) {
                  requestedBySource.set(claim, { ...option, id: option.id + ":" + claim, requestedFor: claim });
                }
              }
              if (!eligibleSources.has(source)) continue;
              const best = bestBySource.get(source);
              if (!best || compareDistance(option, best) < 0) bestBySource.set(source, option);
              const measured = measuredBySource.get(source);
              if (!measured || compareMeasuredDistance(option, measured) < 0) measuredBySource.set(source, option);
              for (const [name, endpoint] of [["start", starts[0]!], ["finish", finishes[0]!]] as const) {
                const group = endpoint.adjacentAgreement ? "adjacent:" + endpoint.adjacentAgreement.elapsedSeconds
                  : endpoint.comparedTimes?.join(":") ?? endpoint.reviewId ?? endpoint.evidence.elapsedSeconds;
                const key = name + ":" + source + ":" + group;
                const existing = byCrossing.get(key);
                if (!existing || compareDistance(option, existing) < 0) byCrossing.set(key, option);
              }
            }
          }
        }
      }
      if (!hasSequence) for (const stats of metrics) stats.unprovenFinishGeometries++;
    }
    const retained = new Map([...bestBySource.values(), ...measuredBySource.values(), ...byCrossing.values(), ...requestedBySource.values()]
      .map((variant) => [variant.id, variant]));
    variants.push(...retained.values());
    const entries = [
      ...[...automaticStats].map(([heightSource, stats]) => ({ heightSource, stats, requestedFor: null })),
      ...requests.filter(({ stats }) => stats.testedFinishGeometries > 0)
        .map(({ heightSource, stats, claim }) => ({ heightSource, stats, requestedFor: claim })),
    ];
    for (const { requestedFor, heightSource, stats } of entries) {
      attempts.push({ type, startKind, finishKind, turnpointOrder: indices, requestedFor, heightSource, ...stats,
        issue: stats.provenSequences === 0 ? stats.issue ?? "V prohledaných datech chybí povolená posloupnost průletů." : null });
    }
  }

  if (route.length === 2 && !coordinatesEqual) search("goal", [], "line", "line");
  if (coordinatesEqual && route.length >= 3 && route.length <= 5) {
    search(route.length === 3 ? "out_and_return" : "triangle", route.slice(1, -1).map((_, i) => i + 1), "line", "line");
  }
  for (const order of orders) {
    for (const startKind of ["line", "release"] as const) search("three_turnpoint", order, startKind, "line");
  }
  search("straight", [], "line", "fix");
  for (const order of orders) {
    // Dynamic finish geometry is checked for each declared order. Subsets remain available with a declared finish.
    if (order.length !== route.length - 2) continue;
    for (const startKind of ["line", "release"] as const) search("three_turnpoint", order, startKind, "fix");
  }
  return { variants, attempts };
}
