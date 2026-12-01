import { useState } from "react";
import type { EvaluationSelections, EvaluationSnapshot } from "../../src/evaluation.js";
import { administrationFields, type ExcelInputs, type GroundEvent } from "../../src/excel-fields.js";
import { ExcelCourse } from "./excel-course.js";
import type { FixEvidence } from "./flight-events.js";
import type { FlightData } from "./flight-worker.js";

function fixIndex(value: string) {
  return value === "" ? null : Number(value);
}

export function ExcelPanel({ flight, result, archiveViewId, inputs, legacyTakeoff, changed, busy, error, notice, exports,
  onCourseChange, onInspectCrossing, onExport }:
  { flight: FlightData; result: EvaluationSnapshot; archiveViewId: string | null; inputs: ExcelInputs; legacyTakeoff: number | null;
    changed: (inputs: ExcelInputs) => void; busy: boolean; onCourseChange: (selections: EvaluationSelections) => void;
    onInspectCrossing: (evidence: FixEvidence) => void;
    error: string; notice: string; exports: number; onExport: () => void }) {
  const groundEvents: readonly [GroundEvent, string][] = [["takeoff", "Vzlet"], ["landing", "Přistání"]];
  const confirmed = { takeoff: String(inputs.takeoff ?? ""), landing: String(inputs.landing ?? "") };
  const selection = (archiveViewId ?? "") + ":" + confirmed.takeoff + "/" + confirmed.landing;
  const [edit, setEdit] = useState<{ selection: string; values: Record<GroundEvent, string> } | null>(null);
  if (edit && edit.selection !== selection) setEdit(null);
  const values = edit?.selection === selection ? edit.values : confirmed;
  const pending = values.takeoff !== confirmed.takeoff || values.landing !== confirmed.landing;
  return <section className="panel excel-panel" id="excel-export" aria-labelledby="excel-title">
    <header className="panel-head">
      <h2 id="excel-title">Export do Excelu</h2><small>Šablona v4-3</small>
    </header>
    <div className="panel-body">
      <p>Šablona používá variantu Diamantu na vzdálenost se dvěma OB a dvěma páskami.
        Pole Vzlet přebírá začátek rozjezdu. Rozjezd a přistání můžete vybrat v Událostech nebo zadat jejich indexy.</p>
      <ExcelCourse result={result} busy={busy} onChange={onCourseChange} onInspect={onInspectCrossing} />
      {legacyTakeoff !== null && <p className="form-note">Ve starším hodnocení byl pro Vzlet zvolen fix #{legacyTakeoff}.
        Pro nový export potvrďte nebo vyberte začátek rozjezdu.</p>}
      <form onSubmit={(event) => {
        event.preventDefault();
        if (busy || !pending) return;
        setEdit(null);
        changed({ ...inputs, takeoff: fixIndex(values.takeoff), landing: fixIndex(values.landing) });
      }}>
        <fieldset className="form-grid export-fixes" disabled={busy}>
          {groundEvents.map(([kind, label]) => {
            const index = fixIndex(values[kind]);
            const fix = index === null ? null : flight.fixes[index];
            return <label key={kind}>{label} · index fixu
              <input type="number" min={0} max={flight.fixes.length - 1} step={1} aria-label={"Index fixu · " + label}
                value={values[kind]} onChange={(event) =>
                  setEdit({ selection, values: { ...values, [kind]: event.currentTarget.value } })} />
              {fix?.time && <span>{fix.time.clockUtc} UTC · řádek {fix.lineNumber}</span>}
            </label>;
          })}
          <div className="actions">
            <button type="submit" className="button small" disabled={!pending}>Použít indexy</button>
          </div>
        </fieldset>
      </form>
      <details className="export-admin">
        <summary>Údaje pro formulář</summary>
        <fieldset className="form-grid" disabled={busy}>
          {administrationFields.map((field) => <label key={field.key}>{field.label}
            <input type={"date" in field ? "date" : "text"} value={inputs.administration[field.key] ?? ""}
              onChange={(event) => changed({ ...inputs,
                administration: { ...inputs.administration, [field.key]: event.target.value } })} />
          </label>)}
        </fieldset>
      </details>
      {error && <p className="message danger" role="alert">{error}</p>}
      {notice && <p className="message" role="status">{notice}</p>}
      <div className="actions">
        <button className="button primary" disabled={busy || pending} onClick={onExport}>Stáhnout XLSX</button>
        {exports > 0 && <small>Záznamy exportu v JSON hodnocení · {exports}</small>}
      </div>
    </div>
  </section>;
}
