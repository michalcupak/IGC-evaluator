import type { EvaluationSnapshot } from "../../src/evaluation.js";
import type { Coordinates } from "../../src/geodesy.js";
import type { ImportedIgc } from "../../src/igc.js";
import { isDeclaredLineVariant } from "../../src/performance-distance.js";
import type { PerformancePreview } from "../../src/performance-preview.js";
import type { FixEvidence, FlightEvent } from "./flight-events.js";

type Course = EvaluationSnapshot["claims"][number]["course"];
type TapeCandidate = { evidence: FixEvidence; status: string; eligibility?: string };

export const eligibilityLabels: Record<string, string> = {
  before_release: "Před vypnutím", after_end: "Po konci úseku", eligible: "Použitelné", in_window: "V úseku",
  needs_position_review: "Rozporné polohy", needs_gap_review: "Mezera k posouzení", release_required: "Čeká na vypnutí",
  equivalent_crossing: "Alternativa téhož průletu",
  no_complete_route: "Bez navazující trati", before_required_turnpoints: "Před dosažením obou OB",
};

function tapeEvent(kind: "start" | "finish", point: { name: string; coordinates: Coordinates }, crossing: TapeCandidate | undefined,
  provisional: boolean): FlightEvent {
  const title = kind === "start" ? "Startovní páska" : "Cílová páska";
  const limitation = crossing?.eligibility && crossing.eligibility !== "eligible" ? eligibilityLabels[crossing.eligibility] : undefined;
  const state = !crossing ? "Průlet nedoložen" : limitation ??
    (provisional ? "Návrh" : crossing.status === "manual_override" ? "Ruční volba" : "Kandidát");
  return { name: point.name ? title + " · " + point.name : title, shortName: kind === "start" ? "VBT" : "KBT",
    evidence: crossing?.evidence ?? null, mapLocation: point.coordinates, state, provisional: !!crossing && provisional };
}

function coursePoints(course: Course | undefined, declaration: ImportedIgc["originalDeclaration"],
  selections: EvaluationSnapshot["selections"]["course"], provisional: boolean) {
  const route = (course && "route" in course ? course.route : undefined) ?? declaration?.route;
  if (!route || route.length < 2) return [];
  const name = (index: number) => route[index]?.name;
  const picked = course?.selected;
  const starts = course && "startCandidates" in course ? course.startCandidates?.filter(({ id }) =>
    selections.startId === null || id === selections.startId) ?? [] : [];
  const start = picked?.start ?? starts.find(({ eligibility }) => eligibility === "eligible" || eligibility === "no_complete_route") ?? starts[0];
  const points = [tapeEvent("start", route[0]!, start, provisional)];

  if (picked) {
    for (const turn of picked.turnpoints) {
      if (!turn.selected) continue;
      const zone = turn.selectedZone === "sector" ? "Sektor" : "Cylindr";
      points.push({ name: "OB " + turn.declarationIndex + " · " + turn.waypoint.name, shortName: "OB " + turn.declarationIndex,
        evidence: turn.selected, state: provisional ? "Návrh · " + zone : zone, provisional });
    }
  } else if (course && "incompleteObservations" in course) {
    course.incompleteObservations?.forEach(({ firstCylinderEntry, firstSectorEntry, firstCylinderFix, firstSectorFix }, index) => {
      const cylinderFirst = firstCylinderEntry &&
        (!firstSectorEntry || firstCylinderEntry.elapsedSeconds < firstSectorEntry.elapsedSeconds);
      const reached = cylinderFirst ? firstCylinderFix ?? firstCylinderEntry : firstSectorFix ?? firstSectorEntry;
      const declaredIndex = ("turnpointOrder" in course ? course.turnpointOrder?.[index] : undefined) ?? index + 1;
      const zone = cylinderFirst ? "Cylindr" : "Sektor";
      if (reached) points.push({ name: "OB " + declaredIndex + " · " + (name(index + 1) ?? "Otočný bod"),
        shortName: "OB " + declaredIndex, evidence: reached, state: (provisional ? "Návrh · " : "Pozorování · ") + zone, provisional });
    });
  }

  const finishes = course && "finishCandidates" in course ? course.finishCandidates?.filter(({ id }) =>
    selections.finishId === null || id === selections.finishId) ?? [] : [];
  const finish = picked?.finish ?? finishes.find(({ eligibility }) => eligibility === "eligible" || eligibility === "before_required_turnpoints") ?? finishes[0];
  points.push(tapeEvent("finish", route.at(-1)!, finish, provisional));
  return points;
}

export function flightEventPoints(result: EvaluationSnapshot, preview: PerformancePreview | null, manual: readonly FlightEvent[],
  declaration: ImportedIgc["originalDeclaration"]) {
  const provisional = !!preview?.assumptions.some(({ kind }) => kind !== "rollStart");
  const stats = provisional ? preview!.statistics : result.statistics;
  const course = provisional ? preview!.course : result.claims[0]?.course;
  const performances = preview?.results ?? result.performances;
  const crossings = coursePoints(course, declaration, result.selections.course, provisional);
  if (course?.selected === null && declaration && result.selections.course.startId === null && result.selections.course.finishId === null) {
    const route = declaration.route;
    const declared = performances?.claims.find(({ id }) => id === "diploma")?.variants.find((variant) =>
      isDeclaredLineVariant(variant, route) && variant.points.length >= 2);
    if (declared && crossings.length >= 2) {
      const state = declared.issue ? "Průlet k posouzení" : provisional ? "Návrh" : "Kandidát";
      crossings[0] = { ...crossings[0]!, evidence: declared.points[0]!.evidence, state, provisional };
      crossings[crossings.length - 1] = { ...crossings.at(-1)!, evidence: declared.points.at(-1)!.evidence, state, provisional };
    }
  }
  const points: FlightEvent[] = [...manual.slice(0, 2), ...crossings, ...manual.slice(2)];
  const state = provisional ? "Návrh · statistika" : "Statistika";
  if (stats.gain?.selected) points.push(
    { name: "Převýšení · dolní bod", shortName: "Převýšení min", evidence: stats.gain.selected.low, state, provisional },
    { name: "Převýšení · horní bod", shortName: "Převýšení max", evidence: stats.gain.selected.high, state, provisional },
  );
  if (stats.farthest?.candidates[0]) points.push({ name: "Nejvzdálenější bod", shortName: "Max. vzdálenost",
    evidence: stats.farthest.candidates[0], state, provisional });

  const endurance = performances?.claims.find(({ id }) => id === "silver_duration");
  const duration = endurance?.actual;
  const longer = duration == null ? undefined : endurance?.measurementAlternatives.find(({ value }) => value > duration);
  const recorded = (candidate: FixEvidence) => points.some(({ evidence }) => evidence?.kind === "recorded" &&
    candidate.kind === "recorded" && evidence.fixIndex === candidate.fixIndex);
  endurance?.points.forEach(({ name, evidence }) => {
    if (!recorded(evidence)) points.push({ name, evidence, state, provisional });
  });
  const longerEnd = longer?.points.at(-1)?.evidence;
  if (longerEnd && !recorded(longerEnd)) {
    points.push({ name: "Konec delšího úseku vytrvalosti", evidence: longerEnd, state: "Kontinuita k posouzení", provisional });
  }
  return { points, stats, provisional };
}
