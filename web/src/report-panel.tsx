import { useEffect, useState, type FormEvent } from "react";
import type { EvaluationSnapshot } from "../../src/evaluation.js";
import {
  currentReportProof, evidenceUtc, reportCheckApplicable, reportChecks, reportFieldProblem, reportFields, reportOptions,
  type ReportAttachment, type ReportCheck, type ReportCheckKey, type ReportClaim, type ReportDraft, type ReportField,
  type ReportSelection,
} from "../../src/report-model.js";
import { reportSourceLabels, type prefillReport } from "../../src/report-prefill.js";
import { FileButton } from "./ui.js";

type SelectionAction = (claimId: ReportClaim["id"], choice: string | null) => void;

function CheckForm({ selection, claim, onChange }: { selection: ReportSelection; claim: ReportClaim;
  onChange: (selection: ReportSelection) => void }) {
  const available = reportChecks.filter(([key]) => reportCheckApplicable(claim, key));
  const [key, setKey] = useState<ReportCheckKey>("signature");
  const saved = selection.checks[key];
  const [pending, setPending] = useState<ReportCheck | null>(null);
  const check = pending ?? saved ?? { status: "confirmed", by: "", date: "", note: "" };

  function update(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check.by.trim() || !check.date) return;
    onChange({ ...selection, checks: { ...selection.checks, [key]: { ...check, by: check.by.trim(), note: check.note.trim() } } });
    setPending(null);
  }

  return <details>
    <summary>Kontroly pro rozhodčího · {Object.keys(selection.checks).length}/{available.length}</summary>
    <form className="form-grid report-check-form" onSubmit={update}>
      <label>Kontrola<select value={key} onChange={(event) => {
        setKey(event.currentTarget.value as ReportCheckKey);
        setPending(null);
      }}>
        {available.map(([id, label]) => <option key={id} value={id}>{label}
          {selection.checks[id] ? " · zapsána" : " · otevřena"}</option>)}
      </select></label>
      <label>Výsledek kontroly<select value={check.status} onChange={(event) =>
        setPending({ ...check, status: event.currentTarget.value === "confirmed" ? "confirmed" : "concern" })}>
        <option value="confirmed">Ověřeno</option><option value="concern">Výhrada</option>
      </select></label>
      <label>Kontroloval(a)<input required value={check.by} onChange={(event) => setPending({ ...check, by: event.currentTarget.value })} /></label>
      <label>Datum kontroly<input required type="date" value={check.date} onChange={(event) => setPending({ ...check, date: event.currentTarget.value })} /></label>
      <label>Doklad nebo poznámka<input value={check.note} onChange={(event) => setPending({ ...check, note: event.currentTarget.value })} /></label>
      <div className="actions">
        <button className="button small" type="submit">Zapsat kontrolu</button>
        {saved && <button className="button small" type="button" onClick={() => {
          const checks = { ...selection.checks };
          delete checks[key];
          onChange({ ...selection, checks });
          setPending(null);
        }}>Otevřít kontrolu</button>}
      </div>
    </form>
  </details>;
}

function PdfPreview({ blob }: { blob: Blob }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const source = URL.createObjectURL(blob);
    setUrl(source);
    return () => URL.revokeObjectURL(source);
  }, [blob]);
  return url ? <iframe className="report-preview" title="Náhled PDF hlášení" src={url} /> : null;
}

const attachmentRoles = { calibration: "Kalibrační doklad", additional_igc: "Doplňkový IGC", other: "Další doklad" } as const;

const reportSections: readonly { title: string; rows: readonly (readonly ReportField[])[] }[] = [
  { title: "Pilot", rows: [["pilot", "birthDate", "pilotLicense"], ["address", "badge"]] },
  { title: "Kluzák a loggery", rows: [["glider", "logger", "secondLogger"]] },
  { title: "Vzlet a vlek", rows: [["takeoffPlace", "takeoffElevation", "takeoffTime"],
    ["launchMethod", "towDuration", "towAircraft", "towPilot"]] },
  { title: "Přistání", rows: [["landingPlace", "landingElevation", "landingTime"]] },
  { title: "Rozhodčí a vyhodnocení", rows: [["observer", "observerLicense", "observerContact", "evaluator"]] },
];
const compactFields: readonly ReportField[] = ["birthDate", "pilotLicense", "badge", "takeoffElevation", "landingElevation",
  "launchMethod", "towDuration", "observerLicense"];

function ReportAdministration({ result, draft, prefill, onDraft }: {
  result: EvaluationSnapshot; draft: ReportDraft; prefill: ReturnType<typeof prefillReport>;
  onDraft: (draft: ReportDraft) => void;
}) {
  const { fields, sources, suggestions } = prefill;
  const blanks = reportFields.filter(([key]) => suggestions[key] && draft.fields[key] !== undefined && !draft.fields[key]?.trim());
  const release = result.release?.selected?.evidence;
  return <details>
    <summary>Údaje pro hlášení</summary>
    <div className="report-fields">
      <div className="actions">
        <button type="button" className="button small" disabled={!blanks.length} title="Obnoví předvyplnění prázdných polí"
          onClick={() => {
            const overrides = { ...draft.fields };
            for (const [key] of blanks) delete overrides[key];
            onDraft({ ...draft, fields: overrides });
          }}>Doplnit z IGC, událostí a Excelu</button>
      </div>
      {reportSections.map(({ title, rows }) => <fieldset className="report-section" key={title}>
        <legend>{title}</legend>
        {rows.map((row) => <div className="report-field-row" key={row[0]}>
          {row.map((key) => {
            const [, label, type] = reportFields.find(([field]) => field === key)!;
            const source = sources[key];
            const point = key === "takeoffTime" ? result.performances?.rollStart :
              key === "landingTime" ? result.performances?.landing : null;
            const hint = source ? reportSourceLabels[source] : fields[key] === undefined && point && !point.timestampUtc
              ? evidenceUtc(point) : null;
            const id = "report-" + key;
            return <div key={key} className={"report-field" + (compactFields.includes(key) ? " compact" : "") +
              (type === "datetime-local" ? " date-time" : "")}>
              <label htmlFor={id}>{label}</label>
              <input id={id} type={type ?? "text"} step={type === "number" ? "any" : type === "datetime-local" ? 1 : undefined}
                aria-describedby={hint ? id + "-source" : undefined} value={fields[key] ?? ""}
                onChange={(event) => onDraft({ ...draft, fields: { ...draft.fields, [key]: event.currentTarget.value } })} />
              {hint && <small id={id + "-source"}>{hint}</small>}
            </div>;
          })}
        </div>)}
        {title === "Vzlet a vlek" && release && <p className="report-event-time">Vypnutí · {evidenceUtc(release)}</p>}
      </fieldset>)}
    </div>
  </details>;
}

export function ReportPanel({ result, declaration, draft, prefill, busy, onDraft, onSelect, onAttach, onPrepare, pdf, onDownload }:
  { result: EvaluationSnapshot; declaration: EvaluationSnapshot["originalDeclaration"]; draft: ReportDraft;
    prefill: ReturnType<typeof prefillReport>; busy: boolean;
    onDraft: (draft: ReportDraft) => void; onSelect: SelectionAction;
    onAttach: (file: File, role: ReportAttachment["role"]) => void;
    onPrepare: () => void; pdf: Blob | null; onDownload: () => void }) {
  const [role, setRole] = useState<ReportAttachment["role"]>("calibration");
  const claims = result.performances?.claims ?? [];
  const selected = draft.selections.map((selection) => ({
    selection, claim: claims.find(({ id }) => id === selection.claimId), proof: currentReportProof(result, selection),
  }));
  const stale = selected.some(({ proof }) => proof === null);
  const fieldProblem = reportFieldProblem(prefill.fields, result, selected.flatMap(({ proof }) => proof?.points ?? []));
  return <section className="panel detail-panel" id="flight-report" aria-labelledby="flight-report-title" tabIndex={-1}>
    <header className="panel-head"><h2 id="flight-report-title">Hlášení výkonu</h2><small>PDF pro rozhodčího</small></header>
    <div className="panel-body report-body">
      {selected.length === 0 && <p>V Přehledu výkonů vyberte podmínky, které chcete zahrnout do hlášení.</p>}
      <fieldset disabled={busy} className="report-controls">
        {selected.map(({ selection, claim, proof }) => <section key={selection.claimId} className="report-claim">
          <div className="actions">
            <h3>{claim?.name ?? selection.claimId}</h3>
            <button type="button" className="button small" onClick={() => onSelect(selection.claimId, null)}>Odebrat z hlášení</button>
          </div>
          {claim && <label>Vybraný důkaz<select aria-label={"Důkaz · " + claim.name} value={proof ? selection.choice : ""}
            onChange={(event) => onSelect(claim.id, event.currentTarget.value)}>
            {!proof && <option value="" disabled>Znovu zvolte důkaz</option>}
            {reportOptions(claim, declaration).map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select></label>}
          {proof && claim
            ? <><small>{proof.status}</small><CheckForm key={selection.fingerprint} selection={selection} claim={claim}
                onChange={(changed) => onDraft({ ...draft, selections: draft.selections.map((item) =>
                  item.claimId === changed.claimId ? changed : item) })} /></>
            : <p className="message">Po změně hodnocení potvrďte důkaz znovu.</p>}
        </section>)}
        <ReportAdministration result={result} draft={draft} prefill={prefill} onDraft={onDraft} />
        <details>
          <summary>Soubory k předání · {draft.attachments.length + 1}</summary>
          <p>Původní IGC se vypíše automaticky. Vybrané doklady předejte spolu s PDF.</p>
          <div className="actions report-attachment">
            <label>Druh dokladu<select value={role} onChange={(event) => setRole(event.currentTarget.value as typeof role)}>
              {Object.entries(attachmentRoles).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select></label>
            <FileButton accept={role === "additional_igc" ? ".igc" : role === "calibration" ? ".pdf,.jpg,.jpeg,.png,.json" : ""}
              disabled={busy} onFile={([file]) => { if (file) onAttach(file, role); }}>Zařadit doklad</FileButton>
          </div>
          {draft.attachments.length > 0 && <ul>
            {draft.attachments.map(({ role: type, name, sha256 }) => <li key={type + sha256}>
              {attachmentRoles[type]} · {name} <button type="button" className="button small" onClick={() => onDraft({
                ...draft, attachments: draft.attachments.filter((item) => item.sha256 !== sha256 || item.role !== type),
              })}>Odebrat</button>
            </li>)}
          </ul>}
        </details>
      </fieldset>
      {fieldProblem && <p className="message danger" role="alert">{fieldProblem}</p>}
      <div className="actions">
        <button type="button" className="button primary" disabled={busy || !selected.length || stale || Boolean(fieldProblem)}
          onClick={onPrepare}>Připravit náhled PDF</button>
        {pdf && <button type="button" className="button" disabled={busy} onClick={onDownload}>Stáhnout PDF</button>}
      </div>
      {pdf && <PdfPreview blob={pdf} />}
    </div>
  </section>;
}
