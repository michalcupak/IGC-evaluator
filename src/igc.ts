import type { Coordinates } from "./geodesy.js";
import { sha256Hex } from "./sha256.js";

export interface IgcRecord {
  readonly lineNumber: number;
  readonly raw: string;
}

export interface RecorderIdentity {
  readonly manufacturer: string | null;
  readonly model: string | null;
  readonly deviceId: string | null;
}

interface Recorder extends RecorderIdentity {
  readonly manufacturerCode: string | null;
  readonly firmware: string | null;
}

interface Diagnostic {
  readonly lineNumber: number | null;
  readonly code: string;
  readonly detail?: string | number;
}

interface FixTime {
  readonly clockUtc: string;
  readonly secondsOfDay: number;
  readonly elapsedSeconds: number | null;
  readonly timestampUtc: string | null;
  readonly intervalSeconds: number | null;
  readonly possibleEarlierElapsedSeconds?: readonly number[];
}

interface ExtensionField {
  readonly start: number;
  readonly end: number;
  readonly code: string;
}

interface ExtensionDefinition extends IgcRecord {
  readonly recordType: "B" | "K";
  readonly fields: readonly ExtensionField[] | null;
}

export interface IgcFix extends IgcRecord {
  /** Index mezi všemi B-záznamy, včetně vadných, od nuly. */
  readonly index: number;
  readonly time: FixTime | null;
  readonly quality: "A" | "V" | null;
  /** Souřadnice zapsané v záznamu se zachovají i pro příznak V. */
  readonly coordinates: Coordinates | null;
  readonly pressureM: number | null;
  readonly gnssM: number | null;
  readonly extensions: Readonly<Record<string, string | null>>;
}

interface DeclarationPoint extends IgcRecord {
  readonly role: "takeoff" | "start" | "turnpoint" | "finish" | "landing";
  readonly name: string;
  readonly coordinates: Coordinates | null;
}

interface CompleteDeclaration {
  readonly header: IgcRecord;
  readonly createdAtUtc: string;
  readonly plannedFlightDate: string | null;
  readonly taskNumber: string;
  readonly turnpointCount: number;
  readonly points: readonly DeclarationPoint[];
  readonly route: readonly (DeclarationPoint & { readonly coordinates: Coordinates })[];
}

export interface ImportedIgc {
  /** Každé čtení vrací kopii původních bajtů. */
  readonly originalBytes: Uint8Array;
  readonly sha256: string;
  readonly lineCount: number;
  readonly flightDate: string | null;
  readonly aRecord: IgcRecord | null;
  readonly recorder: Recorder;
  readonly gliderId: string | null;
  readonly headers: readonly IgcRecord[];
  readonly fixes: readonly IgcFix[];
  readonly declarationRecords: readonly IgcRecord[];
  readonly originalDeclaration: CompleteDeclaration | null;
  readonly extensionDefinitions: readonly ExtensionDefinition[];
  readonly comments: readonly IgcRecord[];
  readonly otherRecords: readonly IgcRecord[];
  readonly signature: { readonly records: readonly IgcRecord[]; readonly validation: "not_performed" };
  readonly diagnostics: readonly Diagnostic[];
}

const SECONDS_PER_DAY = 86_400;
const HALF_DAY_SECONDS = SECONDS_PER_DAY / 2;
const LONG_FIX_INTERVAL_SECONDS = 60;
const B_RECORD_BASE_LENGTH = 35;

function utcDateMs(field: string): number | null {
  if (!/^\d{6}$/.test(field)) return null;
  const day = Number(field.slice(0, 2));
  const month = Number(field.slice(2, 4));
  const shortYear = Number(field.slice(4));
  const year = (shortYear >= 80 ? 1900 : 2000) + shortYear;
  const timestamp = Date.UTC(year, month - 1, day);
  const date = new Date(timestamp);
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? timestamp : null;
}

function clockSeconds(field: string): number | null {
  if (!/^\d{6}$/.test(field)) return null;
  const hours = Number(field.slice(0, 2));
  const minutes = Number(field.slice(2, 4));
  const seconds = Number(field.slice(4));
  return hours < 24 && minutes < 60 && seconds < 60 ? hours * 3600 + minutes * 60 + seconds : null;
}

export function recordedFixClockSeconds(fix: IgcRecord): number | null {
  return fix.raw[0] === "B" && fix.raw.length >= B_RECORD_BASE_LENGTH ? clockSeconds(fix.raw.slice(1, 7)) : null;
}

function coordinate(field: string, longitude: boolean): number | null {
  const match = longitude ? /^(\d{3})(\d{5})([EW])$/.exec(field) : /^(\d{2})(\d{5})([NS])$/.exec(field);
  if (!match) return null;
  const degrees = Number(match[1]);
  const thousandthsOfMinute = Number(match[2]);
  const maxDegrees = longitude ? 180 : 90;
  if (thousandthsOfMinute >= 60_000 || degrees > maxDegrees ||
      (degrees === maxDegrees && thousandthsOfMinute !== 0)) return null;
  const decimal = degrees + thousandthsOfMinute / 60_000;
  return match[3] === "S" || match[3] === "W" ? -decimal : decimal;
}

function coordinatesOf(field: string): Coordinates | null {
  const lat = coordinate(field.slice(0, 8), false);
  const lon = coordinate(field.slice(8, 17), true);
  return lat === null || lon === null ? null : { lat, lon };
}

function altitude(field: string): number | null {
  return /^\d{5}$|^-\d{4}$/.test(field) ? Number(field) : null;
}

function parseDeclaration(records: readonly IgcRecord[], diagnostics: Diagnostic[]): CompleteDeclaration | null {
  const [header, ...pointRecords] = records;
  if (!header) return null;
  const headers = records.filter(({ raw }) => /^C\d{24}/.test(raw));
  if (headers.length > 1) {
    diagnostics.push({ lineNumber: headers[1]!.lineNumber, code: "ambiguous_c_declaration" });
    return null;
  }
  const match = /^C(\d{6})(\d{6})(\d{6})(\d{4})(\d{2})/.exec(header.raw);
  if (!match) {
    diagnostics.push({ lineNumber: header.lineNumber, code: "invalid_c_declaration_header" });
    return null;
  }
  const dateMs = utcDateMs(match[1]!);
  const seconds = clockSeconds(match[2]!);
  const plannedMs = utcDateMs(match[3]!);
  const turnpointCount = Number(match[5]);
  if (dateMs === null || seconds === null || (match[3] !== "000000" && plannedMs === null) ||
      pointRecords.length !== turnpointCount + 4) {
    diagnostics.push({ lineNumber: header.lineNumber, code: "invalid_c_declaration", detail: pointRecords.length });
    return null;
  }

  const roles = ["takeoff", "start", ...Array<"turnpoint">(turnpointCount).fill("turnpoint"),
    "finish", "landing"] as const;
  const points = pointRecords.map((record, index): DeclarationPoint => {
    const role = roles[index]!;
    const field = record.raw.slice(1, 18);
    const name = record.raw.slice(18).trim();
    const coordinates = coordinatesOf(field);
    const emptyGroundPoint = (role === "takeoff" || role === "landing") &&
      field === "0000000N00000000E" && name === "";
    if (coordinates === null) {
      diagnostics.push({ lineNumber: record.lineNumber, code: "invalid_c_declaration_point" });
    }
    return { ...record, role, name, coordinates: emptyGroundPoint ? null : coordinates };
  });
  const route = points.slice(1, -1).filter(
    (point): point is DeclarationPoint & { coordinates: Coordinates } => point.coordinates !== null,
  );
  if (route.length !== turnpointCount + 2) return null;
  return {
    header,
    createdAtUtc: new Date(dateMs + seconds * 1000).toISOString(),
    plannedFlightDate: plannedMs === null ? null : new Date(plannedMs).toISOString().slice(0, 10),
    taskNumber: match[4]!,
    turnpointCount,
    points,
    route,
  };
}

function parseExtensionDefinition(record: IgcRecord, recordType: "B" | "K"): ExtensionDefinition {
  const definition = { ...record, recordType };
  const body = record.raw.slice(1).trimEnd();
  if (!/^\d{2}(?:\d{4}[A-Z0-9]{3})*$/.test(body) || body.length !== 2 + Number(body.slice(0, 2)) * 7) {
    return { ...definition, fields: null };
  }
  const fields: ExtensionField[] = [];
  const codes = new Set<string>();
  let previousEnd = recordType === "B" ? B_RECORD_BASE_LENGTH : 7;
  for (let offset = 2; offset < body.length; offset += 7) {
    const start = Number(body.slice(offset, offset + 2));
    const end = Number(body.slice(offset + 2, offset + 4));
    const code = body.slice(offset + 4, offset + 7);
    if (start <= previousEnd || end < start || codes.has(code)) return { ...definition, fields: null };
    codes.add(code);
    fields.push({ start, end, code });
    previousEnd = end;
  }
  return { ...definition, fields };
}

function parseFlightDate(headers: readonly IgcRecord[], diagnostics: Diagnostic[]): number | null {
  let dateMs: number | null = null;
  for (const { raw, lineNumber } of headers) {
    if (raw.slice(2, 5) !== "DTE") continue;
    const field = /^(?:DATE:)?(\d{6})(?:,\d+)?$/.exec(raw.slice(5).trim())?.[1];
    const candidate = field === undefined ? null : utcDateMs(field);
    if (candidate === null) diagnostics.push({ lineNumber, code: "invalid_flight_date" });
    else if (dateMs === null) dateMs = candidate;
    else if (dateMs !== candidate) diagnostics.push({ lineNumber, code: "conflicting_flight_date" });
  }
  if (dateMs === null) diagnostics.push({ lineNumber: null, code: "missing_flight_date" });
  return dateMs;
}

function parseRecorder(aRecord: IgcRecord | null, headers: readonly IgcRecord[]): Recorder {
  const a = /^A([A-Z0-9]{3})([A-Z0-9]{3})/.exec(aRecord?.raw ?? "");
  const [manufacturer, model] = (headerValue(headers, "FTY") ?? "").split(",", 2);
  return {
    manufacturerCode: a?.[1] ?? null,
    deviceId: a?.[2] ?? null,
    manufacturer: manufacturer?.trim() || null,
    model: model?.trim() || null,
    firmware: headerValue(headers, "RFW"),
  };
}

export function headerValue(headers: readonly IgcRecord[], code: string): string | null {
  const line = headers.find(({ raw }) => raw.slice(2, 5) === code)?.raw;
  if (!line) return null;
  const separator = line.indexOf(":", 5);
  return line.slice(separator < 0 ? 5 : separator + 1).trim() || null;
}

function readFixPositionAndPressure(raw: string): Pick<IgcFix, "quality" | "coordinates" | "pressureM"> {
  const flag = raw[24];
  const quality = flag === "A" || flag === "V" ? flag : null;
  const coordinates = coordinatesOf(raw.slice(7, 24));
  const pressureM = altitude(raw.slice(25, 30));
  return { quality, coordinates, pressureM };
}

function hasPositionOrPressure({ quality, coordinates, pressureM }: ReturnType<typeof readFixPositionAndPressure>): boolean {
  return hasValidPosition(quality, coordinates) || pressureM !== null;
}

function findSameDayContinuation(
  records: readonly IgcRecord[],
  afterLineNumber: number,
  previousClock: number,
  lastClockBeforeRollover: number,
  firstCandidateClock: number,
): number | null {
  let eveningClock: number | null = firstCandidateClock;
  let morningClock: number | null = null;
  let eveningStep: number | null = null;
  let morningStep: number | null = null;
  for (let index = afterLineNumber; index < records.length; index++) {
    const { raw, lineNumber } = records[index]!;
    if (raw[0] !== "B" || raw.length < B_RECORD_BASE_LENGTH) continue;
    const clock = clockSeconds(raw.slice(1, 7));
    if (clock === null || !hasPositionOrPressure(readFixPositionAndPressure(raw))) continue;
    const interval = clock - previousClock;
    if (interval > HALF_DAY_SECONDS) {
      eveningStep = advancingStep(eveningClock, clock, eveningStep);
      eveningClock = clock;
      morningClock = null;
      morningStep = null;
      continue;
    }
    // A later evening can establish its own midnight through a continuous sequence.
    if (firstCandidateClock <= lastClockBeforeRollover && eveningClock !== null && eveningClock > lastClockBeforeRollover &&
        followsClockCadence(SECONDS_PER_DAY - eveningClock + clock, eveningStep)) return null;
    eveningClock = null;
    eveningStep = null;
    if (interval >= 0) {
      // An earlier morning run that continues to this clock is evidence of a second day.
      if (morningClock !== null && followsClockCadence(clock - morningClock, morningStep)) return null;
      if (interval > 0) return lineNumber;
    }
    morningStep = advancingStep(morningClock, clock, morningStep);
    morningClock = clock;
  }
  return null;
}

function advancingStep(previous: number | null, clock: number, cadence: number | null) {
  if (previous === null) return null;
  const step = clock - previous;
  if (step === 0) return cadence;
  return step > 0 && step <= LONG_FIX_INTERVAL_SECONDS ? step : null;
}

function followsClockCadence(step: number, cadence: number | null) {
  return cadence !== null && step > 0 && step <= LONG_FIX_INTERVAL_SECONDS &&
    step >= cadence - 2 && step <= Math.max(cadence + 2, 2 * cadence);
}

function fixClock(records: readonly IgcRecord[], dateMs: number | null, diagnostics: Diagnostic[]) {
  let first: number | null = null;
  let previous: number | null = null;
  let dayOffset = 0;
  let lastClockBeforeRollover: number | null = null;
  let continuationLine: number | null = null;
  const ambiguousDayAnchors: number[] = [];
  function earlierDays(nominal: number) {
    if (first === null || ambiguousDayAnchors.length === 0) return {};
    const latest = ambiguousDayAnchors.length - 1;
    const earliest = nominal - ambiguousDayAnchors.length * SECONDS_PER_DAY;
    if (earliest > ambiguousDayAnchors[latest]!) return {};
    const candidates: number[] = [];
    // A shift of k days can overlap the latest prefix before k ambiguous jumps.
    // Each additional possible shift keeps that earlier prefix as its own bound.
    for (let i = latest, earlier = nominal - SECONDS_PER_DAY; i >= 0 && earlier >= first; i--, earlier -= SECONDS_PER_DAY) {
      if (earlier <= ambiguousDayAnchors[i]!) candidates.push(earlier - first);
    }
    return candidates.length ? { possibleEarlierElapsedSeconds: candidates } : {};
  }
  return ({ raw, lineNumber }: IgcRecord, useForTimeline: boolean): FixTime | null => {
    if (raw.length < B_RECORD_BASE_LENGTH) {
      diagnostics.push({ lineNumber, code: "truncated_b_record" });
      return null;
    }
    const clock = raw.slice(1, 7);
    const secondsOfDay = clockSeconds(clock);
    if (secondsOfDay === null) {
      diagnostics.push({ lineNumber, code: "invalid_fix_time" });
      return null;
    }
    if (!useForTimeline) {
      diagnostics.push({ lineNumber, code: "fix_without_position_or_pressure" });
      return null;
    }
    const clockUtc = [clock.slice(0, 2), clock.slice(2, 4), clock.slice(4)].join(":");
    let seconds = dayOffset + secondsOfDay;
    if (previous !== null) {
      const difference = seconds - previous;
      let outOfOrder = difference < 0 && difference >= -HALF_DAY_SECONDS;
      if (lastClockBeforeRollover !== null && difference > HALF_DAY_SECONDS) {
        diagnostics.push({ lineNumber, code: "ambiguous_fix_day", detail: difference });
        if (continuationLine === null || lineNumber >= continuationLine) {
          continuationLine = findSameDayContinuation(
            records, lineNumber, previous - dayOffset, lastClockBeforeRollover, secondsOfDay,
          );
        }
        outOfOrder = continuationLine !== null;
        if (!outOfOrder) ambiguousDayAnchors.push(previous);
      }
      if (outOfOrder) {
        diagnostics.push({ lineNumber, code: "out_of_order_fix_time" });
        const nominal = difference > HALF_DAY_SECONDS ? seconds - SECONDS_PER_DAY : seconds;
        return { clockUtc, secondsOfDay, elapsedSeconds: null, timestampUtc: null, intervalSeconds: null, ...earlierDays(nominal) };
      }
      if (difference < 0) {
        lastClockBeforeRollover = previous - dayOffset;
        continuationLine = null;
        dayOffset += SECONDS_PER_DAY;
        seconds += SECONDS_PER_DAY;
        diagnostics.push({ lineNumber, code: "utc_day_rollover" });
      }
    }
    const intervalSeconds = previous === null ? null : seconds - previous;
    if (intervalSeconds === 0) diagnostics.push({ lineNumber, code: "duplicate_fix_time" });
    if (intervalSeconds !== null && intervalSeconds > 1) {
      const code = intervalSeconds > LONG_FIX_INTERVAL_SECONDS ? "long_fix_interval" : "fix_interval_gt_one_second";
      diagnostics.push({ lineNumber, code, detail: intervalSeconds });
    }
    first ??= seconds;
    previous = seconds;
    return {
      clockUtc,
      secondsOfDay,
      elapsedSeconds: seconds - first,
      timestampUtc: dateMs === null ? null : new Date(dateMs + seconds * 1000).toISOString(),
      intervalSeconds,
      ...earlierDays(seconds),
    };
  };
}

function parseFix(
  record: IgcRecord,
  index: number,
  timeFor: ReturnType<typeof fixClock>,
  fields: readonly ExtensionField[],
  diagnostics: Diagnostic[],
): IgcFix {
  const { raw, lineNumber } = record;
  const positionAndPressure = readFixPositionAndPressure(raw);
  const { quality, coordinates, pressureM } = positionAndPressure;
  const gnssM = altitude(raw.slice(30, B_RECORD_BASE_LENGTH));
  const time = timeFor(record, hasPositionOrPressure(positionAndPressure));
  if (quality === null) diagnostics.push({ lineNumber, code: "invalid_fix_quality" });
  if (quality === "V") diagnostics.push({ lineNumber, code: "no_valid_gnss_fix" });
  if (coordinates === null) diagnostics.push({ lineNumber, code: "invalid_fix_coordinates" });
  if (pressureM === null) diagnostics.push({ lineNumber, code: "missing_or_invalid_pressure_height" });
  if (gnssM === null) diagnostics.push({ lineNumber, code: "missing_or_invalid_gnss_height" });
  if (fields.some(({ end }) => end > raw.length)) diagnostics.push({ lineNumber, code: "truncated_b_extensions" });
  const extensions = Object.fromEntries(fields.map(({ start, end, code }) =>
    [code, end <= raw.length ? raw.slice(start - 1, end).trim() || null : null],
  ));
  return { ...record, index, time, quality, coordinates, pressureM, gnssM, extensions };
}

function hasValidPosition(quality: IgcFix["quality"], coordinates: Coordinates | null): boolean {
  return quality === "A" && coordinates !== null;
}

export function hasUsablePosition(fix: IgcFix): boolean {
  return hasValidPosition(fix.quality, fix.coordinates) && fix.time?.elapsedSeconds != null;
}

export function readIgcLines(bytes: Uint8Array): string[] {
  const lines = new TextDecoder("windows-1252", { ignoreBOM: true }).decode(bytes).split(/\r\n|\n|\r/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

export async function importIgc(bytes: Uint8Array): Promise<ImportedIgc> {
  const originalBytes = Uint8Array.from(bytes);
  const sha256 = await sha256Hex(originalBytes);
  const lines = readIgcLines(originalBytes);
  const records = lines.map((raw, index): IgcRecord => ({ raw, lineNumber: index + 1 }));
  const diagnostics: Diagnostic[] = [];
  const headers = records.filter(({ raw }) => raw.startsWith("H"));
  const aRecord = records.find(({ raw }) => raw.startsWith("A")) ?? null;
  const dateMs = parseFlightDate(headers, diagnostics);
  const timeFor = fixClock(records, dateMs, diagnostics);

  const fixes: IgcFix[] = [];
  const declarationRecords: IgcRecord[] = [];
  const extensionDefinitions: ExtensionDefinition[] = [];
  const comments: IgcRecord[] = [];
  const otherRecords: IgcRecord[] = [];
  const signatureRecords: IgcRecord[] = [];
  let bFields: readonly ExtensionField[] = [];
  for (const record of records) {
    const type = record.raw[0];
    if (type === "H" || record === aRecord) continue;
    if (type === "B") {
      fixes.push(parseFix(record, fixes.length, timeFor, bFields, diagnostics));
    } else if (type === "C" && fixes.length === 0) {
      declarationRecords.push(record);
    } else if (type === "I" || type === "J") {
      const definition = parseExtensionDefinition(record, type === "I" ? "B" : "K");
      extensionDefinitions.push(definition);
      if (definition.fields === null) diagnostics.push({ lineNumber: record.lineNumber, code: "invalid_extension_definition" });
      if (type === "I") bFields = definition.fields ?? [];
    } else if (type === "L") {
      comments.push(record);
    } else if (type === "G") {
      signatureRecords.push(record);
    } else {
      if (type === "C") diagnostics.push({ lineNumber: record.lineNumber, code: "c_record_after_first_fix" });
      otherRecords.push(record);
    }
  }

  return {
    get originalBytes() { return originalBytes.slice(); },
    sha256,
    lineCount: lines.length,
    flightDate: dateMs === null ? null : new Date(dateMs).toISOString().slice(0, 10),
    aRecord,
    recorder: parseRecorder(aRecord, headers),
    gliderId: headerValue(headers, "GID"),
    headers,
    fixes,
    declarationRecords,
    originalDeclaration: parseDeclaration(declarationRecords, diagnostics),
    extensionDefinitions,
    comments,
    otherRecords,
    signature: { records: signatureRecords, validation: "not_performed" },
    diagnostics,
  };
}
