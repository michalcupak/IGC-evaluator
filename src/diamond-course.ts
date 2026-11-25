import {
  courseFrames, describeTurnpoint, distanceCourseFrames, lineCrossings, observeTurnpoint, turnProof,
  type TurnObservation, type TurnProof,
} from "./course-zones.js";
import type { PositionGapTimes } from "./flight-analysis.js";
import { coveredDuplicatePositionEnds, type Heights, type PositionFix, type TimedFix } from "./flight-evidence.js";
import type { ImportedIgc } from "./igc.js";
import { diamondProfile } from "./m3-rules.js";

export type TurnpointOrder = readonly [1 | 2, 1 | 2];

export interface CourseSelection {
  readonly turnpointOrder: TurnpointOrder;
  readonly startId: string | null;
  readonly finishId: string | null;
}

function pairInOrder(
  turns: readonly [TurnObservation, TurnObservation], start: number, finish: number,
  kinds?: readonly [TurnProof["kind"], TurnProof["kind"]],
) {
  const first = turnProof(turns[0], start, finish, kinds?.[0]);
  const second = first && turnProof(turns[1], first.time, finish, kinds?.[1]);
  return first && second ? [first, second] as const : null;
}

function preferSectors(turns: readonly [TurnObservation, TurnObservation], start: number, finish: number) {
  const both = pairInOrder(turns, start, finish, ["sector", "sector"]);
  if (both) return both;
  const first = pairInOrder(turns, start, finish, ["sector", "cylinder"]);
  const second = pairInOrder(turns, start, finish, ["cylinder", "sector"]);
  if (first && second) return first[0].time <= second[0].time ? first : second;
  return first ?? second ?? pairInOrder(turns, start, finish);
}

function observeIncompleteCourse(flight: ImportedIgc, positions: readonly PositionFix[], heights: Heights,
  route: NonNullable<ImportedIgc["originalDeclaration"]>["route"],
  release: PositionFix | null, end: TimedFix | null, gapTimes: PositionGapTimes,
) {
  if (!release) return [];
  const covered = coveredDuplicatePositionEnds(positions, flight.fixes);
  const until = end?.time.elapsedSeconds ?? positions.at(-1)?.time.elapsedSeconds ?? release.time.elapsedSeconds;
  return route.slice(1, -1).map(({ coordinates }, index) => {
    const local = distanceCourseFrames(route.slice(index, index + 3).map((point) => point.coordinates))?.turns[0];
    const frame = local ?? { center: coordinates, forwardAzimuthDeg: 0, sectorAvailable: false };
    return describeTurnpoint(observeTurnpoint(positions, frame, gapTimes, undefined, covered),
      release.time.elapsedSeconds, until, null, heights);
  });
}

export function searchDiamondCourse(
  flight: ImportedIgc, positions: readonly PositionFix[], heights: Heights, selection: CourseSelection,
  release: PositionFix | null, end: TimedFix | null, gapTimes: PositionGapTimes,
) {
  const original = flight.originalDeclaration?.route;
  const [firstIndex, secondIndex] = selection.turnpointOrder;
  if (!original) {
    return { status: "declaration_required", reason: "missing_or_unusable_declaration", selected: null, courseM: null } as const;
  }
  if (original.length !== 4) {
    return { status: "unsupported", reason: "requires_two_declared_turnpoints_and_lines", route: original,
      selected: null, courseM: null,
      incompleteObservations: observeIncompleteCourse(flight, positions, heights, original, release, end, gapTimes) } as const;
  }
  if ((firstIndex !== 1 && firstIndex !== 2) || (secondIndex !== 1 && secondIndex !== 2) || firstIndex === secondIndex) {
    throw new Error("Pořadí musí být 1,2 nebo 2,1 podle původní deklarace.");
  }
  const route = [original[0]!, original[firstIndex]!, original[secondIndex]!, original[3]!] as const;
  const frames = courseFrames([route[0].coordinates, route[1].coordinates, route[2].coordinates, route[3].coordinates]);
  if (!frames) return { status: "unsupported", reason: "degenerate_leg_or_sector", route, turnpointOrder: selection.turnpointOrder,
    selected: null, courseM: null,
    incompleteObservations: observeIncompleteCourse(flight, positions, heights, route, release, end, gapTimes) } as const;

  const coveredDuplicateEnds = coveredDuplicatePositionEnds(positions, flight.fixes);
  const starts = lineCrossings(positions, frames.start, "start", heights, gapTimes, undefined, coveredDuplicateEnds);
  const finishes = lineCrossings(positions, frames.finish, "finish", heights, gapTimes, undefined, coveredDuplicateEnds);
  const turns = [
    observeTurnpoint(positions, frames.turns[0], gapTimes, undefined, coveredDuplicateEnds),
    observeTurnpoint(positions, frames.turns[1], gapTimes, undefined, coveredDuplicateEnds),
  ] as const;
  const endTime = end?.time.elapsedSeconds ?? positions.at(-1)?.time.elapsedSeconds ?? 0;
  const startTime = release?.time.elapsedSeconds ?? null;
  type Crossing = typeof starts[number];
  function temporalStatus(crossing: Crossing) {
    if (crossing.reviewReasons.includes("conflicting_duplicate_position")) return "needs_position_review";
    if (crossing.needsReview) return "needs_gap_review";
    if (startTime === null) return "release_required";
    if (crossing.evidence.elapsedSeconds < startTime) return "before_release";
    if (crossing.evidence.elapsedSeconds > endTime ||
        (crossing.directionAfter?.elapsedSeconds ?? -Infinity) > endTime) return "after_end";
    return "in_window";
  }

  const usableFinishes = finishes.filter((crossing) => temporalStatus(crossing) === "in_window");
  const latestFinish = usableFinishes.at(-1)?.evidence.elapsedSeconds;
  const selectableFinishes = selection.finishId === null ? usableFinishes
    : usableFinishes.filter(({ id }) => id === selection.finishId);
  const latestSelection = selectableFinishes.at(-1)?.evidence.elapsedSeconds;
  const startOptions = starts.map((crossing) => {
    const status = temporalStatus(crossing);
    const pair = status === "in_window" && latestFinish !== undefined
      ? pairInOrder(turns, crossing.evidence.elapsedSeconds, latestFinish) : null;
    return { crossing, status, pair };
  });
  const startOption = startOptions.find(({ crossing, pair }) =>
    pair !== null && latestSelection !== undefined && pair[1].time < latestSelection &&
    (selection.startId === null || crossing.id === selection.startId));
  const chosenStart = startOption?.crossing ?? null;
  const afterTurns = startOption?.pair?.[1].time;
  const chosenFinish = afterTurns === undefined ? null
    : selectableFinishes.find(({ evidence }) => evidence.elapsedSeconds > afterTurns) ?? null;
  const earliestTurnCompletion = startOptions.reduce<number>((earliest, option) =>
    (selection.startId === null || selection.startId === option.crossing.id) && option.pair !== null
      ? Math.min(earliest, option.pair[1].time) : earliest, Infinity);
  // Show all potential finish options even when an explicit finish selection was supplied.
  const finishOptions = finishes.map((crossing) => {
    const status = temporalStatus(crossing);
    const baseline = afterTurns ?? earliestTurnCompletion;
    return {
      ...crossing,
      status: "candidate",
      eligibility: status !== "in_window" ? status
        : crossing.evidence.elapsedSeconds > baseline ? "eligible" : "before_required_turnpoints",
    } as const;
  });
  const startCandidates = startOptions.map(({ crossing, status, pair }) => ({
    ...crossing,
    status: "candidate",
    eligibility: status !== "in_window" ? status : pair ? "eligible" : "no_complete_route",
  } as const));

  const pair = chosenStart && chosenFinish &&
    preferSectors(turns, chosenStart.evidence.elapsedSeconds, chosenFinish.evidence.elapsedSeconds);
  const selected = chosenStart && chosenFinish && pair ? {
    start: { ...chosenStart, status: selection.startId === null ? "candidate" : "manual_override" },
    finish: { ...chosenFinish, status: selection.finishId === null ? "candidate" : "manual_override" },
    turnpoints: [
      { declarationIndex: firstIndex, order: 1, waypoint: route[1], status: "candidate",
        ...describeTurnpoint(turns[0], chosenStart.evidence.elapsedSeconds, pair[1].time, pair[0], heights) },
      { declarationIndex: secondIndex, order: 2, waypoint: route[2], status: "candidate",
        ...describeTurnpoint(turns[1], pair[0].time, chosenFinish.evidence.elapsedSeconds, pair[1], heights) },
    ],
    cylinderOnlyCount: pair.filter(({ kind }) => kind === "cylinder").length,
    durationSeconds: chosenFinish.evidence.elapsedSeconds - chosenStart.evidence.elapsedSeconds,
  } as const : null;
  const courseM = frames.legsM.reduce((sum, leg) => sum + leg, 0);
  return {
    status: selected ? "sequence_found" : startTime === null ? "release_required"
      : selection.startId !== null || selection.finishId !== null ? "selected_sequence_unavailable" : "sequence_unproven",
    route, turnpointOrder: selection.turnpointOrder, legsM: frames.legsM, courseM,
    startCandidates, finishCandidates: finishOptions, selected,
    incompleteObservations: !selected && startTime !== null ? turns.map((turn) =>
      describeTurnpoint(turn, startTime, endTime, null, heights)) : [],
    rules: diamondProfile.rules.course,
  } as const;
}
