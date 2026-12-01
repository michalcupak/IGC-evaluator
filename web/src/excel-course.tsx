import type { EvaluationSelections, EvaluationSnapshot } from "../../src/evaluation.js";
import { eligibilityLabels } from "./flight-event-points.js";
import { evidenceTime, type FixEvidence } from "./flight-events.js";
import { fmt, km } from "./ui.js";

const calculationStatuses: Record<EvaluationSnapshot["claims"][number]["calculationStatus"], string> = {
  altitude_scope_unsupported: "Výška mimo rozsah profilu",
  height_time_ambiguity: "Rozporné výšky ve stejném čase",
  unavailable: "Výpočet čeká na údaje",
  time_ambiguity: "Čas záznamu vyžaduje kontrolu",
  raw_analysis_only: "Analýza z původních výšek",
  local_rules_only: "Podmíněný výsledek podle lokální sady",
  conditional: "Podmíněný výsledek",
};

export function ExcelCourse({ result, busy, onChange, onInspect }: {
  result: EvaluationSnapshot; busy: boolean;
  onChange: (selections: EvaluationSelections) => void; onInspect: (evidence: FixEvidence) => void;
}) {
  const { selections } = result;
  const claim = result.claims[0];
  const course = claim?.course;
  return <details>
    <summary>Trať pro Excel</summary>
    <div className="form-grid excel-course-settings">
      <label>Pořadí otočných bodů
        <select disabled={busy} value={selections.course.turnpointOrder.join(",")}
          onChange={(event) => onChange({ ...selections, course: { startId: null, finishId: null,
            turnpointOrder: event.target.value === "2,1" ? [2, 1] : [1, 2] } })}>
          <option value="1,2">OB 1 → OB 2</option><option value="2,1">OB 2 → OB 1</option>
        </select>
      </label>
      <div className="form-note">Trať 3TP <strong>{course?.courseM != null ? km.format(course.courseM / 1000) + " km" : "—"}</strong>
        {claim?.calculation && <small> · Srážka za zóny {fmt(claim.calculation.zoneDeductionM / 1000, "km")}
          {" · výšková " + fmt(claim.calculation.heightLossDeductionM / 1000, "km")}</small>}</div>
      <div className="form-note">Započtená vzdálenost <strong>{claim?.calculation?.correctedDistanceM != null
        ? km.format(claim.calculation.correctedDistanceM / 1000) + " km" : "—"}</strong>
        <small>{" · " + (claim ? calculationStatuses[claim.calculationStatus] : "Profil nedostupný")}</small></div>
      {course && "startCandidates" in course && (["start", "finish"] as const).map((kind) => {
        const candidates = ((kind === "start" ? course.startCandidates : course.finishCandidates) ?? [])
          .filter(({ eligibility }) => eligibility !== "equivalent_crossing");
        const field = kind === "start" ? "startId" : "finishId";
        const label = kind === "start" ? "Startovní páska" : "Cílová páska";
        const choose = (id: string | null) => onChange({ ...selections, course: { ...selections.course, [field]: id } });
        return <div className="crossings" key={kind}>
          <details><summary>{label} · {candidates.length} průletů</summary>
            <button className="button small" disabled={busy || selections.course[field] === null} onClick={() => choose(null)}>Automatická volba</button>
            {candidates.map((candidate) => <div className="candidate" key={candidate.id}>
              <button className="table-button" onClick={() => onInspect(candidate.evidence)}>
                <strong className="numeric">{evidenceTime(candidate.evidence)}</strong> {eligibilityLabels[candidate.eligibility]}</button>
              <button className="button small" disabled={busy || candidate.eligibility !== "eligible" ||
                selections.course[field] === candidate.id} onClick={() => choose(candidate.id)}>Použít</button>
            </div>)}
          </details>
        </div>;
      })}
    </div>
  </details>;
}
