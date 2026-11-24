import { administrationFields, type ExcelInputs, type GroundEvent } from "../../src/excel-fields.js";
import type { FlightData } from "./flight-worker.js";

export function ExcelPanel({ flight, inputs, changed, busy, error, notice, exports, onExport }:
  { flight: FlightData; inputs: ExcelInputs; changed: (inputs: ExcelInputs) => void; busy: boolean;
    error: string; notice: string; exports: number; onExport: () => void }) {
  const groundEvents: readonly [GroundEvent, string][] = [["takeoff", "Vzlet"], ["landing", "Přistání"]];
  return <section className="panel excel-panel" id="excel-export" aria-labelledby="excel-title">
    <header className="panel-head">
      <h2 id="excel-title">Export do Excelu</h2><small>Šablona v4-3</small>
    </header>
    <div className="panel-body">
      <p>Šablona používá variantu Diamantu na vzdálenost se dvěma OB z panelu Hodnocená trať.
        Vyberte skutečné fixy vzletu a přistání na barogramu nebo zadejte jejich indexy. Přistání také omezí prohledaný úsek v přehledu výkonů.</p>
      <fieldset className="form-grid export-fixes" disabled={busy}>
        {groundEvents.map(([kind, label]) => {
          const index = inputs[kind];
          const fix = index === null ? null : flight.fixes[index];
          return <label key={kind}>{label} · index fixu
            <input type="number" min={0} max={flight.fixes.length - 1} step={1} aria-label={"Index fixu · " + label}
              value={index ?? ""} onChange={(event) => {
                const input = event.currentTarget;
                if (input.validity.valid) changed({ ...inputs, [kind]: input.value === "" ? null : input.valueAsNumber });
              }} />
            {fix?.time && <span>{fix.time.clockUtc} UTC · řádek {fix.lineNumber}</span>}
          </label>;
        })}
      </fieldset>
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
        <button className="button primary" disabled={busy} onClick={onExport}>Stáhnout XLSX</button>
        {exports > 0 && <small>Záznamy exportu v JSON hodnocení · {exports}</small>}
      </div>
    </div>
  </section>;
}
