import type { EvaluationSnapshot } from "../../src/evaluation.js";
import type { PerformancePreview } from "../../src/performance-preview.js";
import type { FixEvidence, FlightEvent } from "./flight-events.js";

type Course = EvaluationSnapshot["claims"][number]["course"];

function coursePoints(course: Course | undefined, selections: EvaluationSnapshot["selections"]["course"], provisional: boolean) {
  if (!course || !("route" in course) || !course.route) return [];
  const route = course.route;
  const name = (index: number) => route[index]?.name;
  const points: FlightEvent[] = [];
  const picked = course.selected;
  const start = picked?.start ?? ("startCandidates" in course ? course.startCandidates?.find((candidate) =>
    (selections.startId === null || candidate.id === selections.startId) &&
    (candidate.eligibility === "eligible" || candidate.eligibility === "no_complete_route")) : undefined);
  if (start) points.push({ name: "VBT · " + (name(0) ?? "Start"), shortName: "VBT", evidence: start.evidence,
    state: provisional ? "Návrh" : start.status === "manual_override" ? "Ruční volba" : "Kandidát", provisional });

  if (picked) {
    for (const turn of picked.turnpoints) {
      if (!turn.selected) continue;
      const zone = turn.selectedZone === "sector" ? "Sektor" : "Cylindr";
      points.push({ name: "OB " + turn.declarationIndex + " · " + turn.waypoint.name, shortName: "OB " + turn.declarationIndex,
        evidence: turn.selected, state: provisional ? "Návrh · " + zone : zone, provisional });
    }
  } else if ("incompleteObservations" in course) {
    course.incompleteObservations?.forEach(({ firstCylinderEntry, firstSectorEntry }, index) => {
      const cylinderFirst = firstCylinderEntry &&
        (!firstSectorEntry || firstCylinderEntry.elapsedSeconds < firstSectorEntry.elapsedSeconds);
      const reached = cylinderFirst ? firstCylinderEntry : firstSectorEntry;
      const declaredIndex = ("turnpointOrder" in course ? course.turnpointOrder?.[index] : undefined) ?? index + 1;
      const zone = cylinderFirst ? "Cylindr" : "Sektor";
      if (reached) points.push({ name: "OB " + declaredIndex + " · " + (name(index + 1) ?? "Otočný bod"),
        shortName: "OB " + declaredIndex, evidence: reached, state: (provisional ? "Návrh · " : "Pozorování · ") + zone, provisional });
    });
  }

  const finish = picked?.finish ?? ("finishCandidates" in course ? course.finishCandidates?.find((candidate) =>
    (selections.finishId === null || candidate.id === selections.finishId) &&
    (candidate.eligibility === "eligible" || candidate.eligibility === "before_required_turnpoints")) : undefined);
  if (finish) points.push({
    name: (picked ? "KBT · " : "Průlet cílovou páskou · ") + (route.at(-1)?.name ?? "Cíl"),
    shortName: picked ? "KBT" : "Cílová páska", evidence: finish.evidence,
    state: provisional ? "Návrh" : !picked ? "Trať nedoložena" : finish.status === "manual_override" ? "Ruční volba" : "Kandidát",
    provisional,
  });
  return points;
}

export function flightEventPoints(result: EvaluationSnapshot, preview: PerformancePreview | null, manual: readonly FlightEvent[]) {
  const provisional = !!preview?.assumptions.some(({ kind }) => kind !== "rollStart");
  const stats = provisional ? preview!.statistics : result.statistics;
  const crossings = coursePoints(provisional ? preview!.course : result.claims[0]?.course, result.selections.course, provisional);
  const points: FlightEvent[] = [...manual.slice(0, 2), ...crossings, ...manual.slice(2)];
  const state = provisional ? "Návrh · statistika" : "Statistika";
  if (stats.gain?.selected) points.push(
    { name: "Převýšení · dolní bod", shortName: "Převýšení min", evidence: stats.gain.selected.low, state, provisional },
    { name: "Převýšení · horní bod", shortName: "Převýšení max", evidence: stats.gain.selected.high, state, provisional },
  );
  if (stats.farthest?.candidates[0]) points.push({ name: "Nejvzdálenější bod", shortName: "Max. vzdálenost",
    evidence: stats.farthest.candidates[0], state, provisional });

  const endurance = (preview?.results ?? result.performances)?.claims.find(({ id }) => id === "silver_duration");
  const recorded = (candidate: FixEvidence) => points.some(({ evidence }) => evidence?.kind === "recorded" &&
    candidate.kind === "recorded" && evidence.fixIndex === candidate.fixIndex);
  endurance?.points.forEach(({ name, evidence }) => {
    if (!recorded(evidence)) points.push({ name, evidence, state, provisional });
  });
  return { points, stats, provisional };
}
