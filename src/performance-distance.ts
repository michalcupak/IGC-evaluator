import { cachedProjection, distanceCourseFrames, lineCrossings, observeTurnpoint, turnEvidence, turnProof,
  type TurnObservation, type TurnProof } from "./course-zones.js";
import type { PositionGapTimes } from "./flight-analysis.js";
import { recordedEvidence, type fixReference, type Heights, type PositionFix, type interpolatedEvidence } from "./flight-evidence.js";
import { distanceWgs84M, type Coordinates } from "./geodesy.js";
import type { ImportedIgc } from "./igc.js";
import { diamondProfile } from "./m3-rules.js";

export type PointEvidence = ReturnType<typeof recordedEvidence> | ReturnType<typeof interpolatedEvidence>;
export type HeightSource = Heights["settings"]["heightCorrectionMode"] | "gnss_pr";
export type DistanceType = "straight" | "goal" | "three_turnpoint" | "out_and_return" | "triangle";
type Endpoint = { evidence: PointEvidence; directionAfter?: ReturnType<typeof fixReference> | null };
export type PerformancePoint = Endpoint & { name: string };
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

function newSearchStats(): SearchStats {
  return { testedFinishGeometries: 0, unprovenFinishGeometries: 0, provenSequences: 0, issue: null };
}

export interface DistanceTrack {
  positions: readonly PositionFix[];
  fixes: readonly TrackPoint[];
  endElapsedSeconds: number;
  release: TrackPoint;
  heights: Heights;
  gapTimes: PositionGapTimes;
  coveredDuplicateEnds: ReadonlySet<number>;
  issue: (start: PointEvidence, finish: PointEvidence, source: HeightSource, directionAfter?: ReturnType<typeof fixReference> | null) => string | null;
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
): DistanceVariant {
  const a = height(start.evidence, source);
  const b = height(finish.evidence, source);
  const needsDeclaration = startKind === "line" || type !== "straight";
  const issue = (needsDeclaration ? track.declarationIssue : null) ?? track.issue(start.evidence, finish.evidence, source, finish.directionAfter) ??
    (a === null || b === null ? "Chybí použitelná výška startu nebo cíle." : null);
  return {
    id: [type, startKind, finishKind, turnpointOrder.join(","), source, start.evidence.elapsedSeconds, finish.evidence.elapsedSeconds].join(":"),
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
  const valid = (crossing: ReturnType<typeof lineCrossings>[number]) =>
    !crossing.needsReview && crossing.evidence.elapsedSeconds >= from &&
    crossing.evidence.elapsedSeconds <= lastTime && (crossing.directionAfter?.elapsedSeconds ?? -Infinity) <= lastTime;
  const starts: Endpoint[] = startKind === "release" ? [track.release]
    : lineCrossings(track.positions, route.start, "start", track.heights, track.gapTimes, projection, track.coveredDuplicateEnds)
      .filter(valid);
  const finishes: Endpoint[] = finish ? [finish]
    : lineCrossings(track.positions, route.finish, "finish", track.heights, track.gapTimes, projection, track.coveredDuplicateEnds)
      .filter(valid);
  return { starts, finishes };
}

function leastCylinderProofs(observations: readonly TurnObservation[], from: number, to: number) {
  // At each turn the future depends only on the arrival time and number of cylinder deductions.
  let arrivals: (readonly TurnProof[] | null)[] = [[]];
  for (const observation of observations) {
    const next: (readonly TurnProof[] | null)[] = Array.from({ length: arrivals.length + 1 }, () => null);
    for (const [count, proofs] of arrivals.entries()) {
      if (!proofs) continue;
      const previousTime = proofs.at(-1)?.time ?? from;
      for (const kind of ["sector", "cylinder"] as const) {
        const proof = turnProof(observation, previousTime, to, kind);
        const index = count + Number(kind === "cylinder");
        if (proof && proof.time < (next[index]?.at(-1)?.time ?? Infinity)) next[index] = [...proofs, proof];
      }
    }
    arrivals = next;
  }
  return arrivals.find((proofs) => proofs !== null) ?? null;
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

  function cylinderCompletion(turns: readonly Waypoint[]) {
    let time = track.release.evidence.elapsedSeconds;
    for (const turn of turns) {
      let observation = cylinderCache.get(turn);
      if (!observation) {
        observation = observeTurnpoint(track.positions, { center: turn.coordinates, forwardAzimuthDeg: 0, sectorAvailable: false },
          track.gapTimes, projection, track.coveredDuplicateEnds);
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
      const next = observeTurnpoint(track.positions, frame, track.gapTimes, projection, track.coveredDuplicateEnds);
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
        for (const a of options.starts) {
          for (const b of options.finishes) {
            if (a.evidence.elapsedSeconds >= b.evidence.elapsedSeconds ||
                (a.directionAfter?.elapsedSeconds ?? -Infinity) > b.evidence.elapsedSeconds) continue;
            const proof = leastCylinderProofs(observed, a.evidence.elapsedSeconds, b.evidence.elapsedSeconds);
            if (!proof) continue;
            hasSequence = true;
            for (const stats of metrics) stats.provenSequences++;
            const points = proof.map((hit, index) => ({ name: "OB " + indices[index] + " · " + turns[index]!.name +
              " · " + (hit.kind === "sector" ? "sektor" : "válec"), evidence: turnEvidence(observed[index]!, hit, track.heights) }));
            for (const source of sources) {
              const selectedRequests = requesters.filter(({ heightSource }) => source === heightSource);
              if (!eligibleSources.has(source) && !selectedRequests.length) continue;
              const option = candidate(track, source, type, startKind, finishKind, waypoints, indices, a, b,
                courseM, points, proof.filter(({ kind }) => kind === "cylinder").length);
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
              for (const key of ["start:" + source + ":" + a.evidence.elapsedSeconds,
                "finish:" + source + ":" + b.evidence.elapsedSeconds]) {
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
