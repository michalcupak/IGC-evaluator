import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { CalibrationRef } from "../../src/calibration.js";
import { calibrationFromRecord, calibrationRef, type CalibrationRecord } from "../../src/calibration-record.js";
import { readEvaluationArchive } from "../../src/evaluation-archive.js";
import { eventIndex, withEvent, type EventKind } from "../../src/evaluation-events.js";
import { evaluationCoreVersion, type EvaluationSelections, type EvaluationSnapshot } from "../../src/evaluation.js";
import type { ExcelExportRecord } from "../../src/excel-evaluation.js";
import { readExcelInputs, type ExcelInputs } from "../../src/excel-fields.js";
import { isPositionFix } from "../../src/flight-evidence.js";
import type { PerformancePreview } from "../../src/performance-preview.js";
import { pressureHeights } from "../../src/pressure.js";
import { emptyReport, readReportDraft, reportProof, type ReportAttachment, type ReportClaim, type ReportDraft,
  type ReportExport } from "../../src/report-model.js";
import { prefillReport } from "../../src/report-prefill.js";
import { sha256Hex } from "../../src/sha256.js";
import { CalibrationPanel, calibrationLabel } from "./calibration-panel.js";
import { readCalibrations } from "./calibration-storage.js";
import { ExcelPanel } from "./excel-panel.js";
import { download, downloadJson, errorMessage } from "./files.js";
import { FlightEngine } from "./flight-engine.js";
import type { FixEvidence } from "./flight-events.js";
import { FlightView, type FlightViewHandle, type MapLayers } from "./flight-view.js";
import type { FlightData } from "./flight-worker.js";
import { ProcessingDialog } from "./progress.js";
import { ReleaseNotes } from "./release-notes.js";
import { ReportPanel } from "./report-panel.js";
import { FileButton } from "./ui.js";
import "./styles.css";

type Snapshot = EvaluationSnapshot & {
  readonly availableCalibrationRef?: CalibrationRef | null;
  readonly excelInputs?: ExcelInputs;
  readonly excelExports?: readonly ExcelExportRecord[];
  readonly reportDraft?: ReportDraft;
  readonly reportExports?: readonly ReportExport[];
};
type Session = { readonly flight: FlightData; readonly name: string; readonly result: Snapshot;
  readonly preview: PerformancePreview | null | undefined; readonly archiveViewId: string | null };

type View = "flight" | "outputs" | "calibration";
const keyFor = (record: CalibrationRecord) => record.calibrationSha256;
const emptyExcelInputs = readExcelInputs(undefined);

function sameRevision(ref: CalibrationRef | null | undefined, record: CalibrationRecord) {
  return ref?.id === record.id && ref.revision === record.revision && ref.sourceSha256 === record.source.sha256 &&
    ref.calibrationSha256 === record.calibrationSha256;
}

function CalibrationControls({ records, session, disabled, selected, onSelect, onToggle, showLibrary }:
  { records: CalibrationRecord[]; session: Session; disabled: boolean; selected?: CalibrationRecord;
    onSelect: (record?: CalibrationRecord) => void; onToggle: (on: boolean) => void; showLibrary: () => void }) {
  const eligible = records.filter((record) => calibrationFromRecord(record).matches(session.flight.recorder));
  const applied = session.result.appliedCalibrationRef;
  const missing = applied && !eligible.some((record) => sameRevision(applied, record));
  const checked = session.result.heightCorrectionMode === "pressure_calibrated";
  return <section className="mode-bar" aria-label="Výškový režim">
    <div className="mode-text">
      <label className="switch-label">
        <input type="checkbox" checked={checked} disabled={disabled || (!checked && !selected)}
          onChange={(event) => onToggle(event.target.checked)} />
        <span>Použít kalibrační korekci výšek</span>
      </label>
      <small>{checked ? "Kalibrovaná tlaková výška" : "Původní tlaková výška"}</small>
    </div>
    <div className="actions">
      <label>
        <span className="sr-only">Potvrzená kalibrace</span>
        <select aria-label="Potvrzená kalibrace" value={selected ? keyFor(selected) : ""} disabled={disabled}
          onChange={(event) => onSelect(eligible.find((record) => keyFor(record) === event.target.value))}>
          <option value="" disabled={checked}>{eligible.length ? "Vyberte potvrzenou kalibraci" : "Bez potvrzené kalibrace pro logger"}</option>
          {eligible.map((record) => <option key={keyFor(record)} value={keyFor(record)}>{calibrationLabel(record)}
            {eligible.some((item) => item !== record && calibrationLabel(item) === calibrationLabel(record))
              ? " · " + record.calibrationSha256.slice(0, 8) : ""}</option>)}
        </select>
      </label>
      <button className="button small" onClick={showLibrary}>Knihovna kalibrací</button>
    </div>
    {missing && <p className="message" role="status">Použitá revize kalibrace chybí v knihovně. Uložený výsledek lze prohlížet.
      Pro přepočet obnovte stejnou revizi nebo výslovně zvolte jinou kalibraci či vypněte korekci.</p>}
  </section>;
}

class ArchiveErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? <p role="alert" className="message danger">Uložený výsledek obsahuje neúplná data pro zobrazení.</p>
      : this.props.children;
  }
}

function App() {
  const [view, setView] = useState<View>("flight");
  const [mapLayers, setMapLayers] = useState<MapLayers>({ basemap: true, terrainEnabled: true, waypointLabels: true });
  const [session, setSession] = useState<Session | null>(null);
  const [records, setRecords] = useState<CalibrationRecord[]>([]);
  const [available, setAvailable] = useState<CalibrationRef | null>(null);
  const [work, setWork] = useState("");
  const [error, setError] = useState("");
  const [excelStatus, setExcelStatus] = useState<{ error: string; notice: string }>({ error: "", notice: "" });
  const [reportPreview, setReportPreview] = useState<{ draft: ReportDraft; blob: Blob; record: ReportExport } | null>(null);
  const [dragging, setDragging] = useState(false);
  const engine = useRef<FlightEngine | null>(null);
  const flightView = useRef<FlightViewHandle>(null);
  const working = useRef(false);

  async function refreshRecords() {
    const entries = await readCalibrations();
    setRecords(entries.sort((a, b) => a.deviceId.localeCompare(b.deviceId) ||
      b.date.localeCompare(a.date) || b.revision - a.revision));
  }
  useEffect(() => {
    void refreshRecords().catch((cause) => setError(errorMessage(cause)));
    return () => { engine.current?.close(); };
  }, []);

  async function run(label: string, operation: () => Promise<void>) {
    if (working.current) return false;
    working.current = true;
    setWork(label);
    setError("");
    try { await operation(); return true; }
    catch (cause) { setError(errorMessage(cause)); return false; }
    finally { working.current = false; setWork(""); }
  }

  const applied = session?.result.appliedCalibrationRef;
  const selected = records.find((record) => sameRevision(applied ?? available, record));
  const appliedRecord = records.find((record) => sameRevision(applied, record));
  const chartCalibration = useMemo(() => {
    if (!appliedRecord || !session) return null;
    const calibration = calibrationFromRecord(appliedRecord);
    return calibration.matches(session.flight.recorder) ? calibration : null;
  }, [session, appliedRecord]);

  function publishFlight(source: FlightEngine | null, next: Omit<Session, "preview">, calibration: CalibrationRecord | null) {
    const { result, archiveViewId } = next;
    const canPreview = result.coreVersion === evaluationCoreVersion &&
      (result.heightCorrectionMode === "pressure_raw" || calibration !== null);
    setSession({ ...next, preview: source && canPreview ? undefined : null });
    if (!source || !canPreview) return;
    function replacePreview(preview: PerformancePreview | null) {
      if (engine.current === source) {
        setSession((current) => current?.result.id === result.id && current.result.revision === result.revision &&
          current.archiveViewId === archiveViewId ? { ...current, preview } : current);
      }
    }
    void source.preview(result, calibration).then(replacePreview, () => replacePreview(null));
  }

  async function startFlight(file: File) {
    await run("Načítám a analyzuji IGC…", async () => {
      const next = new FlightEngine();
      try {
        const flight = await next.import(file);
        const selections: EvaluationSelections = {
          release: null, endFixIndex: null, distanceOrigin: null,
          course: { turnpointOrder: [1, 2], startId: null, finishId: null },
        };
        const result = await next.evaluate({ id: crypto.randomUUID(), evaluationAsOf: new Date().toISOString(),
          calibration: null, selections });
        engine.current?.close();
        engine.current = next;
        publishFlight(next, { name: file.name, flight, result, archiveViewId: null }, null);
        setAvailable(null);
        setExcelStatus({ error: "", notice: "" });
        setReportPreview(null);
        setView("flight");
      } catch (cause) {
        next.close();
        throw cause;
      }
    });
  }

  async function evaluate(
    selections: EvaluationSelections, calibration: CalibrationRecord | null,
    inputs = session?.result.excelInputs,
  ) {
    if (!session || !engine.current) return;
    const previous = session.result;
    let nextSelections = selections;
    const earlierLanding = inputs?.landing == null ? null : session.flight.fixes[inputs.landing];
    if (selections.performances?.landingFixIndex === undefined && earlierLanding && isPositionFix(earlierLanding)) {
      nextSelections = withEvent(nextSelections, "landing", earlierLanding.index);
    }
    const source = engine.current;
    const result = await source.evaluate({ id: previous.id, previous,
      calibration, selections: nextSelections, evaluationAsOf: new Date().toISOString() });
    publishFlight(source, { ...session, result: { ...result, excelInputs: inputs, excelExports: previous.excelExports,
      reportDraft: previous.reportDraft, reportExports: previous.reportExports },
      archiveViewId: null }, calibration);
    setExcelStatus({ error: "", notice: "" });
    setReportPreview(null);
  }

  function requireApplied() {
    if (session?.result.heightCorrectionMode === "pressure_calibrated" && (!appliedRecord || !chartCalibration)) {
      throw new Error("Přepočet vyžaduje použitou revizi kalibrace. Obnovte ji z knihovny nebo zvolte jiný výškový režim.");
    }
    return appliedRecord ?? null;
  }

  function changeSelections(selections: EvaluationSelections) {
    void run("Přepočítávám let…", () => evaluate(selections, requireApplied()));
  }

  async function changeEvent(kind: EventKind, index: number | null, status: "confirmed" | "manual_override") {
    if (!session) return false;
    const selections = withEvent(session.result.selections, kind, index, status);
    const inputs = kind === "rollStart" ? { ...excelInputs, takeoff: index }
      : kind === "landing" ? { ...excelInputs, takeoff: legacyTakeoff ?? excelInputs.takeoff, landing: index } : session.result.excelInputs;
    return run("Přepočítávám let…", () => evaluate(selections, requireApplied(), inputs));
  }

  function changeCalibration(record?: CalibrationRecord) {
    const ref = record ? calibrationRef(record) : null;
    if (session?.result.heightCorrectionMode === "pressure_calibrated" && record) {
      void run("Přepočítávám s vybranou kalibrací…", async () => {
        await evaluate(session.result.selections, record);
        setAvailable(ref);
      });
    } else {
      setAvailable(ref);
    }
  }

  function toggleCalibration(enabled: boolean) {
    if (!session) return;
    void run("Přepočítávám výškové závislosti…", async () => {
      if (enabled && !selected) throw new Error("Vyberte potvrzenou kalibraci tohoto přístroje.");
      await evaluate(session.result.selections, enabled ? selected! : null);
      if (!enabled && applied) setAvailable(applied);
    });
  }

  async function openArchive(file: File) {
    if (!session) return;
    await run("Otevírám uložené hodnocení…", async () => {
      const result: Snapshot = readEvaluationArchive(await file.text(), session.flight.sha256);
      readReportDraft(result.reportDraft);
      if (result.reportExports !== undefined && (!Array.isArray(result.reportExports) || result.reportExports.some((entry) =>
        !entry || entry.evaluationId !== result.id || entry.igcSha256 !== result.igc.sha256 ||
        !Number.isSafeInteger(entry.evaluationRevision) || entry.evaluationRevision < 1 ||
        entry.evaluationRevision > result.revision || typeof entry.pdfSha256 !== "string" || !/^[0-9a-f]{64}$/.test(entry.pdfSha256)))) {
        throw new Error("Neplatná uložená historie PDF hlášení.");
      }
      const calibration = records.find((record) => sameRevision(result.appliedCalibrationRef, record)) ?? null;
      const archiveViewId = crypto.randomUUID();
      publishFlight(engine.current, { ...session, result, archiveViewId }, calibration);
      setAvailable(result.availableCalibrationRef ?? result.appliedCalibrationRef);
      setExcelStatus({ error: "", notice: "" });
      setReportPreview(null);
    });
  }

  function save() {
    if (!session) return;
    const result = session.result;
    downloadJson(session.name.replace(/\.[^.]+$/, "") + "-hodnoceni-r" + result.revision + ".json",
      { ...result, availableCalibrationRef: result.appliedCalibrationRef ? null : available });
  }

  const savedExcelInputs = session?.result.excelInputs;
  const performanceLanding = session?.result.selections.performances?.landingFixIndex ?? null;
  const rollStart = session?.result.selections.performances?.rollStartFixIndex ?? null;
  const { inputs: excelInputs, legacyTakeoff, problem: excelInputProblem } = useMemo(() => {
    try {
      const inputs = readExcelInputs(savedExcelInputs);
      return { inputs: { ...inputs, takeoff: rollStart, landing: performanceLanding ?? inputs.landing },
        legacyTakeoff: rollStart === null ? inputs.takeoff : null, problem: "" };
    } catch (cause) {
      return { inputs: emptyExcelInputs, legacyTakeoff: null, problem: errorMessage(cause) };
    }
  }, [savedExcelInputs, performanceLanding, rollStart]);
  const savedExcelExports = session?.result.excelExports;
  const excelHistoryProblem = savedExcelExports !== undefined && !Array.isArray(savedExcelExports)
    ? "Seznam historických exportů v tomto archivu má neplatný formát." : "";

  function updateExcelInputs(inputs: ExcelInputs) {
    if (!session) return;
    let selections = session.result.selections;
    const releaseTime = session.result.release.selected?.evidence.elapsedSeconds;
    for (const [field, kind] of [["takeoff", "rollStart"], ["landing", "landing"]] as const) {
      if (inputs[field] === excelInputs[field]) continue;
      const index = inputs[field];
      if (index !== null) {
        const fix = session.flight.fixes[index];
        const error = !fix || !isPositionFix(fix)
          ? (kind === "rollStart" ? "Začátek rozjezdu" : "Přistání") + " vyžaduje časovaný fix s platnou polohou."
          : releaseTime != null && kind === "rollStart" && fix.time.elapsedSeconds >= releaseTime
            ? "Začátek rozjezdu musí předcházet vypnutí."
            : releaseTime != null && kind === "landing" && fix.time.elapsedSeconds <= releaseTime
              ? "Přistání musí následovat po vypnutí." : "";
        if (error) { setExcelStatus({ error, notice: "" }); return; }
      }
      if (index !== eventIndex(selections, kind)) selections = withEvent(selections, kind, index);
    }
    const savedInputs = { ...inputs, takeoff: inputs.takeoff ?? legacyTakeoff };
    if (selections !== session.result.selections) {
      void run("Přepočítávám výkon podle událostí…", () => evaluate(selections, requireApplied(), savedInputs));
      return;
    }
    setSession((current) => current && { ...current, result: { ...current.result, excelInputs: savedInputs } });
    setExcelStatus({ error: "", notice: "" });
  }

  function exportExcel() {
    if (!session || !engine.current) return;
    const flightEngine = engine.current;
    void run("Připravuji sešit Excelu…", async () => {
      try {
        setExcelStatus({ error: "", notice: "" });
        if (excelInputProblem || excelHistoryProblem) throw new Error(excelInputProblem || excelHistoryProblem);
        const { workbook, record } = await flightEngine.workbook({
          evaluation: session.result, inputs: excelInputs, calibration: requireApplied(), exportedAt: new Date().toISOString(),
        });
        const name = session.name.replace(/\.[^.]+$/, "") + "-r" + session.result.revision + ".xlsx";
        setSession((current) => current && {
          ...current, result: { ...current.result, excelInputs: record.inputs,
            excelExports: [...(current.result.excelExports ?? []), record] },
        });
        download(name, new Blob([workbook], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
        setExcelStatus({ error: "", notice: "Sešit je připravený. Záznam exportu uchováte uložením JSON hodnocení." });
      } catch (cause) {
        setExcelStatus({ error: errorMessage(cause), notice: "" });
      }
    });
  }

  const draft = session?.result.reportDraft ?? emptyReport;
  const reportPrefill = useMemo(() => {
    if (!session) return null;
    const heights = chartCalibration ? pressureHeights(session.flight.recorder,
      { heightCorrectionMode: "pressure_calibrated", calibration: chartCalibration }) : undefined;
    return prefillReport(session.flight, session.result, excelInputs.administration, draft.fields, heights);
  }, [session, excelInputs.administration, draft.fields, chartCalibration]);
  const activePdf = reportPreview && session?.result.reportDraft === reportPreview.draft &&
    session.result.revision === reportPreview.record.evaluationRevision &&
    JSON.stringify(reportPrefill?.fields) === JSON.stringify(reportPreview.record.draft.fields) ? reportPreview : null;

  function updateReportDraft(next: ReportDraft) {
    setSession((current) => current && { ...current, result: { ...current.result, reportDraft: next } });
    setReportPreview(null);
  }

  function selectReportProof(claimId: ReportClaim["id"], choice: string | null) {
    if (!session) return;
    const existing = draft.selections.find((item) => item.claimId === claimId);
    if (choice === null) {
      updateReportDraft({ ...draft, selections: draft.selections.filter((item) => item !== existing) });
      return;
    }
    const claim = session.result.performances?.claims.find(({ id }) => id === claimId);
    const proof = claim && reportProof(session.result, claim, choice);
    if (!proof || (existing?.choice === choice && existing.fingerprint === proof.fingerprint)) return;
    const selection = { claimId, choice, fingerprint: proof.fingerprint, checks: {} };
    updateReportDraft({ ...draft, selections: existing
      ? draft.selections.map((item) => item === existing ? selection : item) : [...draft.selections, selection] });
  }

  function attachReportFile(file: File, role: ReportAttachment["role"]) {
    void run("Eviduji doklad k hlášení…", async () => {
      const sha256 = await sha256Hex(new Uint8Array(await file.arrayBuffer()));
      if (draft.attachments.some((item) => item.role === role && item.sha256 === sha256)) return;
      updateReportDraft({ ...draft, attachments: [...draft.attachments, { name: file.name, role, sha256 }] });
    });
  }

  function prepareReport() {
    const source = engine.current;
    if (!session || !source) return;
    void run("Připravuji PDF hlášení…", async () => {
      const { pdf, record } = await source.report({ result: session.result, draft, administration: excelInputs.administration, flightName: session.name,
        exportedAt: new Date().toISOString(), calibration: chartCalibration ? appliedRecord ?? null : null });
      setReportPreview({ draft, blob: new Blob([pdf], { type: "application/pdf" }), record });
    });
  }

  function downloadReport() {
    if (!session || !activePdf) return;
    const { record, blob } = activePdf;
    const history = session.result.reportExports ?? [];
    if (!history.some(({ pdfSha256 }) => pdfSha256 === record.pdfSha256)) {
      setSession({ ...session, result: { ...session.result, reportExports: [...history, record] } });
    }
    download(session.name.replace(/\.[^.]+$/, "") + "-hlaseni-r" + record.evaluationRevision + ".pdf", blob);
  }

  function showSection(view: View, section: string) {
    setView(view);
    requestAnimationFrame(() => {
      const target = document.getElementById(section);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView();
    });
  }

  function inspectExcelCrossing(evidence: FixEvidence) {
    flightView.current?.inspectCrossing(evidence);
    showSection("flight", "flight-map");
  }

  return <>
    <header className="shell-header">
      <div className="shell">
        <div className="brand"><span className="brand-mark" aria-hidden="true">↗</span><span>IGC Evaluator</span></div>
        <nav aria-label="Hlavní navigace">
          <button aria-current={view === "flight" ? "page" : undefined} onClick={() => setView("flight")}>Hodnocení letu</button>
          <button aria-current={view === "outputs" ? "page" : undefined} disabled={!session}
            onClick={() => setView("outputs")}>Výstupy</button>
          <button aria-current={view === "calibration" ? "page" : undefined} onClick={() => setView("calibration")}>Kalibrace</button>
        </nav>
        <span className="local-status"><i /> Lokální zpracování</span>
      </div>
    </header>
    <main className={"shell" + (session && view === "flight" ? " flight-shell" : "")}>
      {error && <p className="message danger" role="alert">{error}</p>}
      <div hidden={view === "calibration"}>
        {session ? <div className="flight-workspace">
          <div className="workspace-heading">
            <div>
              <h1>{session.name}</h1>
              <p>{session.flight.flightDate ?? "Datum neznámé"} · {[session.flight.recorder.manufacturer,
                session.flight.recorder.model, session.flight.recorder.deviceId].filter(Boolean).join(" ") || "Logger neidentifikován"}
                {" · " + new Intl.NumberFormat("cs").format(session.flight.fixes.length) + " fixů"}</p>
            </div>
            <div className="actions">
              <FileButton accept=".igc" disabled={!!work} onFile={([file]) => void startFlight(file!)}>Načíst jiný IGC</FileButton>
              <FileButton accept=".json" disabled={!!work} onFile={([file]) => void openArchive(file!)}>Otevřít hodnocení</FileButton>
              <button className="button primary" disabled={!!work} onClick={save}>Uložit hodnocení</button>
              {view === "outputs" && <a className="button" href="#excel-export">Přejít na Excel</a>}
            </div>
          </div>
          {session.archiveViewId !== null && <p className="message">Uložená revize {session.result.revision} z {session.result.evaluationAsOf}.
            Změnou výběru nebo výškového režimu vznikne nová revize.</p>}
          <div hidden={view !== "flight"}>
            <CalibrationControls records={records} session={session} disabled={!!work} selected={selected}
              onSelect={changeCalibration} onToggle={toggleCalibration} showLibrary={() => setView("calibration")} />
            <ArchiveErrorBoundary key={session.archiveViewId ?? session.result.id}>
              <FlightView ref={flightView} flight={session.flight} result={session.result} preview={session.preview ?? null}
                previewPending={session.preview === undefined} calibration={chartCalibration}
                archived={session.archiveViewId !== null} busy={!!work} mapLayers={mapLayers} onMapLayers={setMapLayers}
                onChange={changeSelections} onEvent={changeEvent} reportSelections={draft.selections}
                onReportSelection={selectReportProof} onOpenReport={() => showSection("outputs", "flight-report")} />
            </ArchiveErrorBoundary>
          </div>
          <div hidden={view !== "outputs"}>
            {reportPrefill && <ReportPanel key={"report-" + (session.archiveViewId ?? session.result.id)} result={session.result}
              declaration={session.flight.originalDeclaration} draft={draft} prefill={reportPrefill}
              busy={!!work} onDraft={updateReportDraft} onSelect={selectReportProof}
              onAttach={attachReportFile} onPrepare={prepareReport} pdf={activePdf?.blob ?? null} onDownload={downloadReport} />}
            <ExcelPanel key={"excel-" + session.result.id}
              flight={session.flight} result={session.result} archiveViewId={session.archiveViewId}
              inputs={excelInputs} legacyTakeoff={legacyTakeoff}
              changed={updateExcelInputs} busy={!!work} error={excelStatus.error || excelInputProblem || excelHistoryProblem}
              notice={excelStatus.notice} exports={Array.isArray(savedExcelExports) ? savedExcelExports.length : 0}
              onCourseChange={changeSelections} onInspectCrossing={inspectExcelCrossing} onExport={exportExcel} />
          </div>
        </div> : <div className="landing">
          <div className="landing-heading">
            <h1>Hodnocení letu</h1>
            <p>Projděte letovou stopu, ověřte zájmové body a uložte samostatné hodnocení.</p>
          </div>
          <section className={"upload-panel" + (dragging ? " drag-active" : "")}
            onDragOver={(event) => { event.preventDefault(); if (!work) setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              const file = event.dataTransfer.files[0];
              if (file && !work) void startFlight(file);
            }}>
            <div className="igc-emblem" aria-hidden="true">↑</div>
            <h2>Načtěte soubor IGC</h2>
            <p>Přetáhněte letový záznam sem nebo ho vyberte ze svého zařízení.</p>
            <FileButton accept=".igc" primary disabled={!!work} onFile={([file]) => void startFlight(file!)}>Vybrat IGC</FileButton>
          </section>
          <div className="landing-notes">
            <p><strong>Kontrola trati</strong><br />Opřete výběr vypnutí a průletů o mapu, barogram a původní fixy.</p>
            <p><strong>Kalibrace podle potřeby</strong><br />Let lze vyhodnotit z původních tlakových výšek. Korekci zapnete výslovně.</p>
            <p><strong>Uložené hodnocení</strong><br />Pro obnovu načtěte původní IGC a pak otevřete JSON hodnocení.</p>
          </div>
        </div>}
      </div>
      <div hidden={view !== "calibration"}><CalibrationPanel records={records} changed={refreshRecords} /></div>
    </main>
    {work && <ProcessingDialog label={work} />}
    <footer className="app-footer">
      <div className="footer-group"><strong>IGC Evaluator</strong><span>Michal Cupák · Sportovní komise AEČR</span></div>
      <div className="footer-group"><span>Výpočty WGS84 · časy v UTC</span><ReleaseNotes /></div>
    </footer>
  </>;
}

const root = document.getElementById("root");
if (!root) throw new Error("Chybí kořen aplikace.");
createRoot(root).render(<App />);
