import { ConfirmedCalibration } from "./calibration.js";
import { sha256Hex } from "./sha256.js";

export type DocumentMethod = "pdf_text" | "ocr";
export type Rect = readonly [x: number, y: number, width: number, height: number];
export interface CellOrigin {
  readonly method: DocumentMethod | "verified_json";
  readonly page: number | null;
  readonly rotation: number | null;
  readonly rect: Rect | null;
  readonly text: string;
  readonly confidence?: number;
}

export interface DraftCell {
  readonly value: string;
  readonly origin: CellOrigin | null;
  readonly previous: readonly string[];
}

export type ColumnRole = "indicated" | "etalon" | "correction" | "error" | "up" | "down" | "reference";
export type Unit = "m" | "ft" | "";
export type SourceUnit = Exclude<Unit, ""> | "hPa";
export interface DraftColumn {
  readonly name: string;
  readonly role: ColumnRole;
  readonly unit: Unit;
  readonly sourceUnit?: SourceUnit;
}
export interface SourceDocument {
  readonly name: string;
  readonly type: string;
  readonly sha256: string;
}
interface ExcludedRow {
  readonly index: number;
  readonly columns: readonly DraftColumn[];
  readonly cells: readonly DraftCell[];
}
export interface CalibrationDraft {
  readonly id: string;
  readonly revision: number;
  readonly source: SourceDocument | null;
  readonly manufacturer: string;
  readonly model: string;
  readonly deviceId: string;
  readonly serial: string;
  readonly date: string;
  readonly identitySource: string;
  readonly mappingSource: string;
  readonly method: "manual" | DocumentMethod | "verified_json" | "mixed";
  readonly columns: readonly DraftColumn[];
  readonly rows: readonly (readonly DraftCell[])[];
  readonly excludedRows: readonly ExcludedRow[];
}

export interface CalibrationRecord extends CalibrationDraft {
  readonly schemaVersion: 2;
  readonly status: "confirmed";
  readonly source: SourceDocument;
  readonly confirmedBy: string;
  readonly confirmedAt: string;
  readonly metres: readonly { readonly indicated: number; readonly etalon: number }[];
  readonly calibrationSha256: string;
}

export const columnRoles: readonly ColumnRole[] = [
  "indicated", "etalon", "correction", "error", "up", "down", "reference",
];

export function requiresAltitude(role: ColumnRole) {
  return role === "indicated" || role === "etalon" || role === "correction" || role === "error";
}

export const emptyCell = (value = ""): DraftCell => ({ value, origin: null, previous: [] });

export function newDraft(id: string, source: SourceDocument | null = null): CalibrationDraft {
  return {
    id, revision: 1, source,
    manufacturer: "", model: "", deviceId: "", serial: "", date: "", identitySource: "", mappingSource: "",
    method: "manual",
    columns: [
      { name: "Indikace", role: "indicated", unit: "" },
      { name: "Etalon ISA", role: "etalon", unit: "" },
    ],
    rows: Array.from({ length: 2 }, () => [emptyCell(), emptyCell()]),
    excludedRows: [],
  };
}

export function editCell(cell: DraftCell, value: string): DraftCell {
  return value === cell.value ? cell : { ...cell, value, previous: [...cell.previous, cell.value] };
}

export function parseAltitude(value: string, unit: Unit) {
  const match = /^([+-]?\d+(?:[.,]\d+)?)\s*(m|ft)?$/i.exec(value.trim().replace(/^[−–]/, "-"));
  if (!match || unit === "" || (match[2] && match[2].toLowerCase() !== unit)) {
    throw new Error("Vyžaduje se číselná výška v potvrzené jednotce m nebo ft.");
  }
  const text = match[1]!;
  const factor = unit === "ft" ? 0.3048 : 1;
  const metres = Number(text.replace(",", ".")) * factor;
  if (!Number.isFinite(metres)) throw new Error("Výška musí být konečné číslo.");
  return { metres, resolutionM: factor / 10 ** (text.split(/[.,]/)[1]?.length ?? 0) };
}

export function calibrationFromDraft(draft: CalibrationDraft, sourceSha256: string, calibrationSha256?: string) {
  const roleIndex = (role: ColumnRole) => draft.columns.findIndex((column) => column.role === role);
  const indicated = roleIndex("indicated");
  const etalon = roleIndex("etalon");
  const correction = roleIndex("correction");
  const error = roleIndex("error");
  if (indicated < 0 || etalon < 0 || [indicated, etalon, correction, error].some((index) =>
    index >= 0 && draft.columns.filter(({ role }) => role === draft.columns[index]!.role).length !== 1)) {
    throw new Error("Přiřaďte právě jeden sloupec indikace a etalonu a nejvýše jeden sloupec korekce a chyby.");
  }
  if (!draft.mappingSource.trim() && draft.columns.some(({ name, role }) =>
    role === "up" || role === "down" || /^(?:up|down)$/i.test(name.trim()))) {
    throw new Error("U větví UP/DOWN doložte výslednou tabulku nebo způsob sloučení uvedený v podkladu.");
  }
  for (const { name, role, unit, sourceUnit } of draft.columns) {
    if (!requiresAltitude(role) || sourceUnit === undefined) continue;
    if (sourceUnit === "hPa") throw new Error("Sloupec " + name + " obsahuje tlak v hPa. Vyberte doložený sloupec výšky.");
    if (sourceUnit !== unit) throw new Error("Jednotka sloupce " + name + " musí odpovídat jednotce v záhlaví.");
  }
  const parsed = draft.rows.map((row, rowIndex) => {
    const read = (index: number) => parseAltitude(row[index]?.value ?? "", draft.columns[index]!.unit);
    try {
      const a = read(indicated);
      const b = read(etalon);
      const difference = b.metres - a.metres;
      for (const [index, sign] of [[correction, 1], [error, -1]] as const) {
        if (index < 0) continue;
        const check = read(index);
        const tolerance = check.resolutionM / 2 + 1e-9;
        if (Math.abs(difference - sign * check.metres) > tolerance) {
          throw new Error("Kontrolní sloupec nesouhlasí se znaménkem nebo hodnotou etalon − indikace.");
        }
      }
      return { indicated: a.metres, etalon: b.metres };
    } catch (cause) {
      throw new Error("Řádek " + (rowIndex + 1) + " · " + (cause instanceof Error ? cause.message : String(cause)));
    }
  });
  return ConfirmedCalibration.fromNumbers({
    ref: { id: draft.id, revision: draft.revision, sourceSha256, calibrationSha256 },
    recorder: { manufacturer: draft.manufacturer, model: draft.model, deviceId: draft.deviceId },
    serial: draft.serial, date: draft.date, unit: "m", rows: parsed,
  });
}

export function calibrationRef(record: CalibrationRecord) {
  return { id: record.id, revision: record.revision, sourceSha256: record.source.sha256,
    calibrationSha256: record.calibrationSha256 };
}

export function calibrationFromRecord(record: CalibrationRecord) {
  return calibrationFromDraft(record, record.source.sha256, record.calibrationSha256);
}

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const string = (value: unknown): value is string => typeof value === "string";
const dateTime = (value: unknown): value is string => string(value) && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
const hash = (value: unknown): value is string => string(value) && /^[a-f0-9]{64}$/.test(value);

function validOrigin(value: unknown): boolean {
  return value === null || (object(value) && string(value.method) && ["pdf_text", "ocr", "verified_json"].includes(value.method) &&
    string(value.text) && (value.page === null || typeof value.page === "number" &&
      Number.isSafeInteger(value.page) && value.page > 0) &&
    (value.rotation === null || typeof value.rotation === "number" && [0, 90, 180, 270].includes(value.rotation)) &&
    (value.rect === null || Array.isArray(value.rect) && value.rect.length === 4 &&
      value.rect.every((part) => typeof part === "number" && part >= 0 && part <= 1)) &&
    (value.confidence === undefined || typeof value.confidence === "number" &&
      value.confidence >= 0 && value.confidence <= 100));
}

function validColumns(value: unknown): value is unknown[] {
  return Array.isArray(value) && value.every((column) => object(column) && string(column.name) &&
    columnRoles.includes(column.role as ColumnRole) && string(column.unit) && ["", "m", "ft"].includes(column.unit) &&
    (column.sourceUnit === undefined || column.sourceUnit === "m" || column.sourceUnit === "ft" || column.sourceUnit === "hPa"));
}

function validRow(value: unknown, width: number): boolean {
  return Array.isArray(value) && value.length === width &&
    value.every((cell) => object(cell) && string(cell.value) && validOrigin(cell.origin) &&
      Array.isArray(cell.previous) && cell.previous.every(string));
}

async function calibrationDigest(record: Omit<CalibrationRecord, "calibrationSha256">) {
  const canonical = JSON.stringify(record, (_key, value: unknown) =>
    object(value) ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]])) : value);
  return sha256Hex(new TextEncoder().encode(canonical));
}

export async function sealCalibrationRecord(record: Omit<CalibrationRecord, "calibrationSha256">): Promise<CalibrationRecord> {
  return { ...record, calibrationSha256: await calibrationDigest(record) };
}

export async function readCalibrationRecord(value: unknown): Promise<CalibrationRecord> {
  if (!object(value) || value.schemaVersion !== 2 || value.status !== "confirmed" ||
      !string(value.id) || value.id.trim() !== value.id || !value.id ||
      typeof value.revision !== "number" || !Number.isSafeInteger(value.revision) || value.revision < 1 ||
      !object(value.source) || !hash(value.source.sha256) || !string(value.source.name) ||
      !value.source.name || !string(value.source.type) || !hash(value.calibrationSha256) ||
      !string(value.confirmedBy) || !value.confirmedBy.trim() || !dateTime(value.confirmedAt) ||
      ![value.manufacturer, value.model, value.deviceId, value.serial, value.date, value.identitySource,
        value.mappingSource].every(string) ||
      !string(value.method) || !["manual", "ocr", "pdf_text", "verified_json", "mixed"].includes(value.method) ||
      !validColumns(value.columns) || !Array.isArray(value.rows) ||
      !value.rows.every((row) => validRow(row, (value.columns as unknown[]).length)) ||
      !Array.isArray(value.excludedRows) || !value.excludedRows.every((row) =>
        object(row) && typeof row.index === "number" && Number.isSafeInteger(row.index) && row.index >= 0 &&
        validColumns(row.columns) && validRow(row.cells, row.columns.length)) ||
      !Array.isArray(value.metres)) {
    throw new Error("Záloha kalibrace neodpovídá schématu potvrzeného přepisu.");
  }
  const record = value as unknown as CalibrationRecord;
  const { rows } = calibrationFromDraft(record, record.source.sha256);
  if (value.metres.length !== rows.length || !value.metres.every((row, index) => object(row) &&
    row.indicated === rows[index]!.indicated && row.etalon === rows[index]!.etalon)) {
    throw new Error("Kalibrace v metrech se neshoduje s uloženým přepisem.");
  }
  const { calibrationSha256, ...payload } = record;
  if (await calibrationDigest(payload) !== calibrationSha256) {
    throw new Error("SHA-256 potvrzeného přepisu se neshoduje s obsahem zálohy.");
  }
  return record;
}

export function draftFromVerifiedJson(value: unknown, id: string): CalibrationDraft {
  const calibration = ConfirmedCalibration.fromVerifiedJson(value, { id, revision: 1 });
  const json = value as Record<string, unknown>;
  const sourcePath = string(json.source) ? json.source.split(/[\\/]/).at(-1) : null;
  const source = { name: sourcePath || "Kalibrační doklad", type: "", sha256: calibration.ref.sourceSha256 };
  const base = newDraft(id, source);
  const hasCorrection = calibration.rows.some((row) => row.correction !== undefined);
  const completeCorrection = calibration.rows.every((row) => row.correction !== undefined);
  const sourcePage = typeof json.source_page === "number" && Number.isSafeInteger(json.source_page) && json.source_page > 0
    ? json.source_page : null;
  return {
    ...base, ...calibration.recorder, date: calibration.date, serial: calibration.serial,
    identitySource: [json.manufacturer, json.model, json.igc_device_id, json.serial, json.date].filter(string).join(" · "),
    method: "verified_json",
    columns: [...base.columns.map((column) => ({ ...column, unit: "m" as const })), ...(hasCorrection
      ? [{ name: "Korekce", role: completeCorrection ? "correction" : "reference", unit: "m" } as const] : [])],
    rows: calibration.rows.map((row) => [row.indicated, row.etalon, ...(hasCorrection ? [row.correction] : [])]
      .map((number) => number === undefined ? emptyCell()
        : ({ value: String(number), previous: [], origin: { method: "verified_json", rect: null,
          page: sourcePage, rotation: null, text: String(number) } }))),
  };
}
