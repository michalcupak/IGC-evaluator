import { useEffect, useRef, useState, type PointerEvent } from "react";
import {
  calibrationFromDraft, columnRoles, draftFromVerifiedJson, editCell, emptyCell, newDraft, parseAltitude,
  readCalibrationRecord, requiresAltitude, sealCalibrationRecord,
  type CalibrationDraft, type CalibrationRecord, type ColumnRole, type DraftCell, type Rect, type Unit,
} from "../../src/calibration-record.js";
import { sha256Hex } from "../../src/sha256.js";
import { CalibrationCurve } from "./calibration-curve.js";
import { attachSource, readSource, saveCalibration } from "./calibration-storage.js";
import type { ReadableDocument, RenderedPage } from "./document-reader.js";
import { download, downloadJson, errorMessage } from "./files.js";
import { FileButton, FullscreenButton, useFullscreenPanel } from "./ui.js";

const roleLabels: Record<ColumnRole, string> = {
  indicated: "Indikace", etalon: "Etalon ISA", correction: "Korekce (+)", error: "Chyba (−)",
  up: "Větev UP", down: "Větev DOWN", reference: "Doplňkový sloupec",
};
const fields = [
  ["manufacturer", "Výrobce"], ["model", "Model"], ["deviceId", "IGC ID"], ["serial", "Sériové číslo"],
  ["date", "Datum kalibrace"], ["identitySource", "Původ identifikačních údajů"],
  ["mappingSource", "Podklad výsledné tabulky UP/DOWN"],
] as const;

const normalizeRect = (a: [number, number], b: [number, number]): Rect =>
  [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])];

export function calibrationLabel(record: CalibrationRecord) {
  return [record.manufacturer + " " + record.model, record.deviceId, record.date, "rev. " + record.revision].join(" · ");
}

export function CalibrationPanel({ records, changed }: { records: CalibrationRecord[]; changed: () => Promise<void> }) {
  const [draft, setDraft] = useState<CalibrationDraft | null>(null);
  const [sourceBlob, setSourceBlob] = useState<Blob>();
  const [page, setPage] = useState<RenderedPage | null>(null);
  const [selection, setSelection] = useState<Rect | null>(null);
  const [origin, setOrigin] = useState<Rect | null>(null);
  const [crop, setCrop] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [contrast, setContrast] = useState(false);
  const [working, setWorking] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [confirmedBy, setConfirmedBy] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [sourcePresence, setSourcePresence] = useState<Set<string>>(new Set());
  const [curveHash, setCurveHash] = useState<string>();
  const originalPanel = useFullscreenPanel();
  const curve = records.find(({ calibrationSha256 }) => calibrationSha256 === curveHash) ?? records[0];
  const documentRef = useRef<ReadableDocument | null>(null);
  const canvasHost = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const dragStart = useRef<[number, number] | null>(null);
  const running = useRef(false);

  useEffect(() => () => { documentRef.current?.close(); }, []);
  useEffect(() => {
    canvasHost.current?.replaceChildren(...(page ? [page.canvas] : []));
  }, [page]);
  useEffect(() => {
    if (!origin || !viewport.current || !canvasHost.current) return;
    const { clientWidth, clientHeight } = viewport.current;
    viewport.current.scrollTo({
      left: (origin[0] + origin[2] / 2) * canvasHost.current.clientWidth - clientWidth / 2,
      top: (origin[1] + origin[3] / 2) * canvasHost.current.clientHeight - clientHeight / 2,
    });
  }, [origin, zoom]);
  useEffect(() => {
    let active = true;
    void Promise.all(records.map(async (record) =>
      [record.source.sha256, Boolean(await readSource(record.source.sha256))] as const)).then((availability) => {
      if (active) setSourcePresence(new Set(availability.filter(([, exists]) => exists).map(([hash]) => hash)));
    }).catch((cause) => { if (active) setError(errorMessage(cause)); });
    return () => { active = false; };
  }, [records]);

  async function run(label: string, operation: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setWorking(label);
    setError("");
    setNotice("");
    try { await operation(); } catch (cause) { setError(errorMessage(cause)); }
    finally {
      setWorking("");
      running.current = false;
    }
  }

  function update(next: CalibrationDraft) {
    setDraft(next);
    setReviewed(false);
  }

  async function renderPage(number: number, rotation: number) {
    const document = documentRef.current;
    if (!document) return;
    const rendered = await document.render(number, rotation);
    setPage(rendered);
    setSelection(null);
    setOrigin(null);
    setCrop(false);
  }

  async function preview(blob?: Blob) {
    documentRef.current?.close();
    documentRef.current = null;
    setPage(null);
    setSelection(null);
    setOrigin(null);
    setSourceBlob(blob);
    if (!blob || blob.type === "application/json") return;
    const { openDocument } = await import("./document-reader.js");
    documentRef.current = await openDocument(blob);
    await renderPage(1, 0);
  }

  async function importDocument(file: File) {
    const source = { name: file.name, type: file.type, sha256: await sha256Hex(new Uint8Array(await file.arrayBuffer())) };
    const known = records.filter((record) => record.source.sha256 === source.sha256)
      .sort((a, b) => b.revision - a.revision)[0];
    if (known) {
      await attachSource(source.sha256, file);
      await changed();
      setNotice("Tento originál už má potvrzený přepis. Je dostupný v knihovně kalibrací.");
      return;
    }
    update(newDraft(crypto.randomUUID(), source));
    await preview(file);
  }

  async function importJson(file: File) {
    const data: unknown = JSON.parse(await file.text());
    if (typeof data === "object" && data !== null && "schemaVersion" in data) {
      const record = await readCalibrationRecord(data);
      await saveCalibration(record);
      await changed();
      setCurveHash(record.calibrationSha256);
      setNotice("Potvrzená revize byla obnovena. Dostupnost originálu je uvedena u přepisu.");
      return;
    }
    const proposal = draftFromVerifiedJson(data, crypto.randomUUID());
    update(proposal);
    await preview(await readSource(proposal.source!.sha256));
    setNotice("Ověřený číselný JSON je načtený. Před uložením potvrďte jeho identitu a hodnoty.");
  }

  async function editRevision(record: CalibrationRecord) {
    const { schemaVersion: _schema, status: _status, confirmedAt: _at, confirmedBy: _by,
      metres: _metres, calibrationSha256: _digest, ...base } = record;
    const last = Math.max(...records.filter((entry) => entry.id === record.id).map((entry) => entry.revision));
    update({ ...base, revision: last + 1 });
    await preview(await readSource(record.source.sha256));
  }

  async function readTable() {
    if (!draft || !page) return;
    const { extractTable } = await import("./document-reader.js");
    const result = await extractTable(page, selection, (ratio) => setWorking("Místní OCR · " + Math.round(ratio * 100) + " %"));
    if (!result.rows.length) {
      throw new Error("Číselnou tabulku se nepodařilo rozpoznat. Zkontrolujte orientaci, vyberte výřez tabulky nebo hodnoty zadejte ručně.");
    }
    const hasRows = draft.rows.some((row) => row.some((cell) => cell.value.trim() || cell.origin));
    if (!hasRows) {
      update({ ...draft, ...result.identityHint, columns: result.columns, rows: result.rows, method: result.method });
      setNotice("Návrh obsahuje " + result.rows.length + " řádků. Porovnejte všechny hodnoty a význam sloupců s originálem.");
      return;
    }
    if (draft.columns.length !== result.columns.length || draft.columns.some((before, index) => {
      const added = result.columns[index]!;
      const namesMatch = before.name.toLowerCase() === added.name.toLowerCase();
      return !namesMatch && added.role !== "reference" && before.role !== added.role;
    })) {
      throw new Error("Načtené sloupce neodpovídají tabulce v návrhu. Zvolte stejný výřez a pořadí sloupců nebo řádky doplňte ručně.");
    }
    if (draft.columns.some((before, index) => {
      const added = result.columns[index]!;
      const beforeUnit = before.sourceUnit || before.unit;
      const addedUnit = added.sourceUnit || added.unit;
      return (beforeUnit && addedUnit && beforeUnit !== addedUnit) ||
        (requiresAltitude(before.role) && addedUnit === "hPa");
    })) {
      throw new Error("Jednotky na stránce neodpovídají návrhu. Zkontrolujte jednotky v originálu a případný převod doložte v ručním přepisu.");
    }
    const rows = result.rows.filter((row) => !draft.rows.some((previous) =>
      row.every((cell, i) => JSON.stringify(cell.origin) === JSON.stringify(previous[i]?.origin))));
    if (rows.length === 0) {
      setNotice("Tyto řádky už v návrhu jsou.");
      return;
    }
    update({ ...draft,
      columns: draft.columns.map((column, i) => {
        const added = result.columns[i]!;
        const unit = requiresAltitude(column.role) && (!column.unit || !added.unit) ? "" : column.unit || added.unit;
        return { ...column, unit, sourceUnit: column.sourceUnit ?? added.sourceUnit };
      }),
      rows: [...draft.rows, ...rows],
      method: draft.method === result.method ? draft.method : "mixed",
    });
    setNotice("Přidáno " + rows.length + " řádků. Návrh obsahuje " + (draft.rows.length + rows.length) + " řádků.");
  }

  async function confirm() {
    if (!draft || !reviewed || !confirmedBy.trim()) return;
    let blob = sourceBlob;
    let source = draft.source;
    if (!source) {
      blob = new Blob([JSON.stringify(draft, null, 2)], { type: "application/json" });
      source = { name: "rucni-prepis.json", type: blob.type, sha256: await sha256Hex(new Uint8Array(await blob.arrayBuffer())) };
    }
    const { rows } = calibrationFromDraft(draft, source.sha256);
    const record = await sealCalibrationRecord({ ...draft, source, schemaVersion: 2, status: "confirmed",
      metres: rows.map(({ indicated, etalon }) => ({ indicated, etalon })),
      confirmedBy: confirmedBy.trim(), confirmedAt: new Date().toISOString() });
    await saveCalibration(await readCalibrationRecord(record), blob);
    await changed();
    setCurveHash(record.calibrationSha256);
    setDraft(null);
    await preview();
    setNotice("Přepis byl potvrzen a uložen do knihovny.");
  }

  function localPoint(event: PointerEvent<HTMLDivElement>): [number, number] {
    const bounds = event.currentTarget.getBoundingClientRect();
    const clamp = (value: number) => Math.max(0, Math.min(value, 1));
    return [clamp((event.clientX - bounds.left) / bounds.width), clamp((event.clientY - bounds.top) / bounds.height)];
  }

  const showOrigin = (cell: DraftCell) => {
    const location = cell.origin;
    if (!location?.rect || !location.page || location.rotation === null || !page) {
      setOrigin(null);
      return;
    }
    if (page.page === location.page && page.rotation === location.rotation) {
      setOrigin(location.rect);
    } else {
      void run("Zobrazuji zdroj hodnoty…", async () => {
        await renderPage(location.page!, location.rotation!);
        setOrigin(location.rect);
      });
    }
  };

  function uncertain(cell: DraftCell, column: number) {
    if (cell.origin?.method !== "ocr") return false;
    const field = draft?.columns[column];
    if (!field || !requiresAltitude(field.role)) return false;
    try { parseAltitude(cell.value, field.unit); } catch { return true; }
    return (cell.origin.confidence ?? 0) < 80 && cell.previous.length === 0;
  }

  function attach(record: CalibrationRecord, file: File) {
    return run("Ověřuji originál…", async () => {
      await attachSource(record.source.sha256, file);
      await changed();
      setNotice("Originál byl připojen po ověření SHA-256.");
    });
  }

  return <section className="calibration-workspace">
    <div className="workspace-heading">
      <div><h1>Kalibrace</h1><p>Kalibrační tabulky a jejich potvrzené revize.</p></div>
      <div className="actions">
        <FileButton accept=".pdf,.jpg,.jpeg,.png" primary disabled={!!working}
          onFile={([file]) => void run("Načítám náhled…", () => importDocument(file!))}>Načíst PDF nebo obrázek</FileButton>
        <FileButton accept=".json" disabled={!!working}
          onFile={([file]) => void run("Načítám JSON…", () => importJson(file!))}>Načíst JSON</FileButton>
        <button className="button" disabled={!!working} onClick={() => {
          update(newDraft(crypto.randomUUID()));
          setError("");
          void preview();
        }}>Ruční přepis</button>
      </div>
    </div>
    {error && <p className="message danger" role="alert">{error}</p>}
    {notice && <p className="message" role="status">{notice}</p>}
    {working && <p className="message" role="status">{working}</p>}
    {draft && <div className="calibration-grid">
      <section ref={originalPanel.ref} className={"panel calibration-original fullscreen-panel" + (originalPanel.fallback ? " is-expanded" : "")}>
        <header className="panel-head"><h2>Originál</h2><div className="actions compact">
          <small>{draft.source?.name ?? "Ruční zadání"}</small>{page && <FullscreenButton panel={originalPanel} />}
        </div></header>
        {page ? <>
          <div className="actions compact panel-tools">
            <button className="button small" disabled={!!working || page.page <= 1}
              onClick={() => void run("Načítám stránku…", () => renderPage(page.page - 1, page.rotation))}>‹</button>
            <span>Strana {page.page} / {documentRef.current?.pages}</span>
            <button className="button small" disabled={!!working || page.page >= (documentRef.current?.pages ?? 1)}
              onClick={() => void run("Načítám stránku…", () => renderPage(page.page + 1, page.rotation))}>›</button>
            <button className="button small" disabled={!!working}
              onClick={() => void run("Otáčím náhled…", () => renderPage(page.page, (page.rotation + 90) % 360))}>Otočit o 90°</button>
            <select aria-label="Zvětšení náhledu" value={zoom} onChange={(event) => setZoom(Number(event.target.value))}>
              <option value="1">100 %</option><option value="2">200 %</option><option value="3">300 %</option>
            </select>
            <label><input type="checkbox" checked={contrast} onChange={(event) => setContrast(event.target.checked)} /> Vyšší kontrast</label>
          </div>
          <div className="document-scroll" ref={viewport}>
          <div className={"document-shot" + (crop ? " cropping" : "") + (contrast ? " high-contrast" : "")}
            style={{ width: zoom * 100 + "%" }}
            onPointerDown={(event) => {
              if (!crop || working) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              dragStart.current = localPoint(event);
              setOrigin(null);
            }}
            onPointerMove={(event) => {
              if (dragStart.current) setSelection(normalizeRect(dragStart.current, localPoint(event)));
            }}
            onPointerCancel={() => { dragStart.current = null; setSelection(null); }}
            onPointerUp={(event) => {
              if (!dragStart.current) return;
              const rect = normalizeRect(dragStart.current, localPoint(event));
              setSelection(rect[2] > .005 && rect[3] > .005 ? rect : null);
              dragStart.current = null;
              setCrop(false);
            }}>
            <div ref={canvasHost} aria-label="Náhled kalibračního dokladu" />
            {[{ rect: selection, type: "crop-box" }, { rect: origin, type: "cell-box" }].map(({ rect, type }) => rect &&
              <span key={type} className={type}
                style={{ left: rect[0] * 100 + "%", top: rect[1] * 100 + "%", width: rect[2] * 100 + "%",
                  height: rect[3] * 100 + "%" }} />)}
          </div>
          </div>
          <div className="actions panel-tools">
            <button className="button primary" disabled={!!working}
              onClick={() => void run("Čtu kalibrační tabulku…", readTable)}>{selection ? "Přečíst výřez" : "Přečíst tabulku"}</button>
            <button className="button" disabled={!!working} aria-pressed={crop}
              onClick={() => { setCrop(!crop); setSelection(null); }}>Vybrat výřez tabulky</button>
            {selection && <button className="button small" disabled={!!working} onClick={() => setSelection(null)}>Zrušit výřez</button>}
          </div>
          {crop && <p className="hint panel-tools">Přetažením označte číselnou tabulku včetně záhlaví.</p>}
        </> : <div className="panel-body">
          <p>{draft.source ? "Originál tohoto přepisu není připojen." : "Hodnoty opište z doložené tabulky."}</p>
          {draft.source && <FileButton accept=".pdf,.jpg,.jpeg,.png,.json" disabled={!!working}
            onFile={([file]) => void run("Ověřuji originál…", async () => {
              await attachSource(draft.source!.sha256, file!);
              await changed();
              await preview(file);
            })}>Připojit originál</FileButton>}
        </div>}
        {sourceBlob && draft.source && <div className="panel-tools">
          <button className="button small" onClick={() => download(draft.source!.name, sourceBlob)}>Stáhnout originál</button>
        </div>}
      </section>

      <section className="panel">
        <header className="panel-head"><h2>Návrh přepisu</h2><small>Revize {draft.revision}</small></header>
        <fieldset disabled={!!working}>
          <div className="form-grid panel-body">
            {fields.map(([key, label]) => <label key={key}>{label}
              <input value={draft[key]} type={key === "date" ? "date" : "text"}
                onChange={(event) => update({ ...draft, [key]: event.target.value })} />
            </label>)}
          </div>
          <div className="table-wrap">
            <table className="editable-table">
              <thead><tr><th scope="col">Řádek</th>{draft.columns.map((column, i) => <th key={i} scope="col">
                <span>{column.name}</span>
                <select aria-label={"Význam sloupce " + (i + 1)} value={column.role}
                  onChange={(event) => update({ ...draft, columns: draft.columns.map((old, index) =>
                    i === index ? { ...old, role: event.target.value as ColumnRole } : old) })}>
                  {columnRoles.map((role) => <option key={role} value={role}>{roleLabels[role]}</option>)}
                </select>
                <select aria-label={"Jednotka sloupce " + (i + 1)} value={column.unit}
                  onChange={(event) => update({ ...draft, columns: draft.columns.map((old, index) =>
                    i === index ? { ...old, unit: event.target.value as Unit } : old) })}>
                  <option value="">Jednotka</option><option value="m">m</option><option value="ft">ft</option>
                </select>
              </th>)}<th scope="col"><span className="sr-only">Úpravy</span></th></tr></thead>
              <tbody>{draft.rows.map((row, r) => <tr key={r}>
                <th scope="row">{r + 1}</th>
                {row.map((cell, c) => <td key={c}><input aria-label={"Řádek " + (r + 1) + ", sloupec " + (c + 1)}
                  title={cell.origin ? [cell.origin.method === "ocr" ? "OCR" : "Zdroj",
                    cell.origin.page ? "str. " + cell.origin.page : "", cell.origin.text,
                    ...cell.previous.map((value) => "dříve: " + value)].filter(Boolean).join(" · ") : undefined}
                  className={uncertain(cell, c) ? "uncertain" : undefined}
                  value={cell.value} onFocus={() => showOrigin(cell)}
                  onChange={(event) => update({ ...draft, rows: draft.rows.map((old, i) => i === r
                    ? old.map((before, j) => j === c ? editCell(before, event.target.value) : before) : old) })} /></td>)}
                <td><button className="button small quiet" aria-label={"Smazat řádek " + (r + 1)}
                  onClick={() => update({ ...draft, rows: draft.rows.filter((_, i) => i !== r),
                    excludedRows: [...draft.excludedRows, { index: r, columns: draft.columns, cells: row }] })}>×</button></td>
              </tr>)}</tbody>
            </table>
          </div>
          <div className="actions panel-tools">
            <button className="button small" onClick={() =>
              update({ ...draft, rows: [...draft.rows, draft.columns.map(() => emptyCell())] })}>Přidat řádek</button>
            <button className="button small" onClick={() => update({ ...draft,
              columns: [...draft.columns, { name: "Sloupec " + (draft.columns.length + 1), role: "reference", unit: "" }],
              rows: draft.rows.map((row) => [...row, emptyCell()]) })}>Přidat sloupec</button>
            <button className="button small" disabled={draft.rows.length < 2}
              onClick={() => update({ ...draft, rows: [...draft.rows].reverse() })}>Obrátit pořadí řádků</button>
          </div>
          <div className="form-grid panel-body confirm">
            <label>Potvrdil(a)<input value={confirmedBy} onChange={(event) => {
              setConfirmedBy(event.target.value);
              setReviewed(false);
            }} /></label>
            <label className="check-label"><input type="checkbox" checked={reviewed} onChange={(event) => setReviewed(event.target.checked)} />
              Ověřil(a) jsem přístroj, datum, jednotky, význam sloupců a hodnoty.</label>
            <button className="button primary" disabled={!reviewed || !confirmedBy.trim()}
              onClick={() => void run("Ukládám potvrzený přepis…", confirm)}>Potvrdit a uložit</button>
          </div>
        </fieldset>
      </section>
    </div>}
    {curve && <CalibrationCurve label={calibrationLabel(curve)} rows={curve.metres} />}
    <section className="panel calibration-library">
      <header className="panel-head"><h2>Uložené kalibrace</h2><small>{records.length} revizí</small></header>
      {records.length === 0 && <p className="panel-body hint">Tady se zobrazí potvrzené přepisy.</p>}
      {records.map((record) => <div className="library-entry" key={record.calibrationSha256}>
        <div><strong>{calibrationLabel(record)}</strong>
          <p>{record.rows.length} řádků · {record.confirmedBy} · {sourcePresence.has(record.source.sha256)
            ? "originál přiložen" : "originál chybí"} · {record.calibrationSha256.slice(0, 8)}</p></div>
        <div className="actions">
          <button className="button small" onClick={() => {
            setCurveHash(record.calibrationSha256);
            document.getElementById("calibration-curve")?.scrollIntoView({ block: "nearest" });
          }}>Zobrazit křivku</button>
          <button className="button small" disabled={!!working}
            onClick={() => void run("Načítám revizi…", () => editRevision(record))}>Nová revize</button>
          <button className="button small" onClick={() =>
            downloadJson(record.deviceId + "-kalibrace-r" + record.revision + ".json", record)}>Záloha JSON</button>
          {sourcePresence.has(record.source.sha256) ? <button className="button small" onClick={() => void run("Načítám originál…", async () => {
            const blob = await readSource(record.source.sha256);
            if (!blob) throw new Error("Originál není dostupný.");
            download(record.source.name, blob);
          })}>Originál</button> : <FileButton accept=".pdf,.jpg,.jpeg,.png,.json"
            disabled={!!working} onFile={([file]) => void attach(record, file!)}>Připojit originál</FileButton>}
        </div>
      </div>)}
    </section>
  </section>;
}
