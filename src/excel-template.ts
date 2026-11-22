import { readFile } from "node:fs/promises";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { sha256Hex } from "./sha256.js";

export const templateSpec = {
  templateId: "vyhodnocovacia-tabulka",
  templateVersion: "v4-3",
  templateSha256: "468aa43387907accafe3a3b16d633b162dd5cf90de27afcbf061d77e4d30e0cf",
  exportMappingVersion: "v4-3-4",
} as const;

export const templateFileName = "template-v4-3.xlsx";
export const igcLineCapacity = 60_961;
export const eventRows = [3, 8, 13, 18, 23, 28, 33, 38, 43, 48, 53] as const;

export type Release = Readonly<typeof templateSpec & { appVersion: string }>;
export type CellValue = number | string | null;

export async function validateRelease(bytes: Uint8Array<ArrayBuffer>, manifest: unknown): Promise<Release> {
  if (typeof manifest !== "object" || manifest === null || !("appVersion" in manifest) ||
      typeof manifest.appVersion !== "string" || manifest.appVersion === "" ||
      Object.entries(templateSpec).some(([key, value]) => Reflect.get(manifest, key) !== value)) {
    throw new Error("Manifest vydání neodpovídá šabloně v4-3 a podporovanému mapování.");
  }
  if (await sha256Hex(bytes) !== templateSpec.templateSha256) {
    throw new Error("SHA-256 přibalené šablony v4-3 neodpovídá manifestu vydání.");
  }
  return { appVersion: manifest.appVersion, ...templateSpec };
}

export async function readBundledTemplate() {
  const directory = new URL("./assets/", import.meta.url);
  let bytes: Buffer<ArrayBuffer>;
  let manifest: unknown;
  try {
    bytes = await readFile(new URL(templateFileName, directory));
    manifest = JSON.parse(await readFile(new URL("release.json", directory), "utf8"));
  } catch (cause) {
    throw new Error("Přibalená šablona nebo manifest vydání jsou nedostupné. Sestavte aplikaci znovu.", { cause });
  }
  return { bytes, release: await validateRelease(bytes, manifest) };
}

interface WorkbookWrites {
  readonly igcLines: readonly string[];
  readonly times: ReadonlyMap<string, CellValue>;
  readonly calibration: ReadonlyMap<string, CellValue>;
  readonly summary: ReadonlyMap<string, CellValue>;
  readonly information: ReadonlyMap<string, CellValue>;
  readonly raw: boolean;
}

function excelText(value: string): string {
  if (value.length > 32767) throw new Error("Text přesahuje kapacitu jedné buňky Excelu.");
  return value
    .replace(/_(?=x[0-9a-f]{4}_)/gi, "_x005F_")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, (char) =>
      "_x" + char.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0") + "_")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function withoutCellType(attributes: string): string {
  return attributes.replace(/ t="[^"]*"/, "");
}

function cellValue(attributes: string, value: CellValue): string {
  const base = "<c" + withoutCellType(attributes);
  if (value === null) return base + "/>";
  if (typeof value === "string") {
    return base + ' t="inlineStr"><is><t xml:space="preserve">' + excelText(value) + "</t></is></c>";
  }
  if (!Number.isFinite(value)) throw new Error("Export vyžaduje konečnou číselnou hodnotu.");
  return base + "><v>" + value + "</v></c>";
}

function replaceRequired(xml: string, pattern: RegExp, replacement: string): string {
  const changed = xml.replace(pattern, replacement);
  if (changed === xml) throw new Error("Přibalená šablona má neočekávanou strukturu OOXML.");
  return changed;
}

function fillIgcRows(xml: string, lines: readonly string[]): string {
  if (lines.length > igcLineCapacity) {
    throw new Error("IGC má " + lines.length + " řádků. Kapacita šablony v4-3 je 60 961 řádků.");
  }
  let written = 0;
  const result = xml.replace(/(<row r="(\d+)"[^>]*>)(.*?)<\/row>/gs, (row, start: string, number: string, cells: string) => {
    const line = lines[Number(number) - 1];
    if (line === undefined) return row;
    written++;
    const keyStart = '<c r="A' + number + '"';
    const cachedKeyStart = keyStart + ' t="str">';
    const emptyCache = "<v/></c>";
    const cacheStart = cells.indexOf(emptyCache);
    if (!cells.startsWith(cachedKeyStart) || cacheStart === -1) {
      throw new Error("Neočekávaný vzorec klíče v listu IGC.");
    }
    const keyCell = keyStart + ">" + cells.slice(cachedKeyStart.length, cacheStart) + "</c>";
    const otherCells = cells.slice(cacheStart + emptyCache.length);
    const address = ' r="B' + number + '"';
    if (number === "1") {
      const firstCell = '<c r="B1" s="21"/>';
      if (!otherCells.includes(firstCell)) throw new Error("V šabloně chybí stylovaná buňka IGC!B1.");
      return start + keyCell + otherCells.replace(firstCell, () => cellValue(address + ' s="21"', line)) + "</row>";
    }
    if (otherCells.includes(address)) throw new Error("Neočekávané buňky v listu IGC.");
    return start.replace(' spans="1:1"', ' spans="1:2"') +
      keyCell + cellValue(address, line) + otherCells + "</row>";
  });
  if (written !== lines.length) throw new Error("V šabloně chybí vstupní řádky IGC.");
  return result;
}

const calibrationAddresses = new Set(
  Array.from({ length: 10 }, (_, index) => ["A", "B", "C"].map((col) => col + (index + 4))).flat(),
);
const summaryAddresses = new Set(["K8", "K9"]);
const infoAddresses = new Set(["C2", "C3", "B28", "B29", "B30", "B31", "B34"]);
const printSummary = new Set([
  "A1", "H1", "D21", "L21", "U21", "D22", "L22", "U22", "D23", "L23", "U23", "U24", "U25", "T31", "T32", "T33", "A49",
]);
const tableResults = new Set(eventRows.flatMap((row) => ["C" + row, "D" + (row + 1), "D" + (row + 2), "D" + (row + 3)]));

function cacheDependsOnInputs(sheet: number, address: string, formula: string | undefined): boolean {
  switch (sheet) {
    case 3: return address !== "M30";
    case 4: return address !== "F17";
    case 5: return tableResults.has(address);
    case 6: return address.startsWith("C");
    case 7: return !address.startsWith("B");
    case 10: {
      const tableAddress = /^Tabulky!([CD]\d+)$/.exec(formula ?? "")?.[1] ?? "";
      return printSummary.has(address) || tableResults.has(tableAddress);
    }
    case 11: return ["A1", "H1", "G25", "G39"].includes(address);
    default: return true;
  }
}

function rewriteWorksheet(
  xml: string,
  sheet: number,
  writes: ReadonlyMap<string, CellValue> = new Map(),
  allowed: ReadonlySet<string> = new Set(),
) {
  const pending = new Map(writes);
  const previousFormulas = new Map<string, string>();
  let removedSharedStrings = 0;
  for (const address of pending.keys()) {
    if (!allowed.has(address)) throw new Error("Zápis mimo povolené buňky v4-3 u " + address + ".");
  }
  const content = xml.replace(/<c( [^>]*?)(?:\/>|>(.*?)<\/c>)/gs, (cell, attributes: string, body?: string) => {
    const address = /\br="([A-Z]+\d+)"/.exec(attributes)?.[1];
    const formula = body === undefined ? undefined : /<f(?:\s[^>]*)?>([^<]*)<\/f>/.exec(body)?.[1];
    if (address !== undefined && pending.has(address)) {
      if (formula !== undefined) previousFormulas.set(address, formula);
      if (/ t="s"/.test(attributes)) removedSharedStrings++;
      const value = pending.get(address)!;
      pending.delete(address);
      return cellValue(attributes, value);
    }
    // The template contains typed caches for its empty input. Remove values and their
    // result type, leaving the complete formula element (including shared formula data) intact.
    if (address && body !== undefined && /<f(?:\s|>)/.test(body) && /<v>[^<]+<\/v>/.test(body) &&
        cacheDependsOnInputs(sheet, address, formula)) {
      return "<c" + withoutCellType(attributes) + ">" + body.replace(/<v>[^<]+<\/v>/, "") + "</c>";
    }
    return cell;
  });
  if (pending.size > 0) throw new Error("V šabloně chybí buňky " + [...pending.keys()].join(", ") + ".");
  return { content, previousFormulas, removedSharedStrings };
}

export function writeWorkbook(template: Uint8Array, writes: WorkbookWrites) {
  const parts = unzipSync(template);
  const read = (path: string) => {
    const bytes = parts[path];
    if (!bytes) throw new Error("V šabloně chybí část " + path + ".");
    return strFromU8(bytes);
  };
  const write = (path: string, value: string) => { parts[path] = strToU8(value); };
  const timeCells = new Set(eventRows.flatMap((row) => ["C" + row, ...(writes.raw || row === 13 || row === 38 ? ["L" + row] : [])]));
  const sheets = new Map([
    [2, { values: writes.times, allowed: timeCells }],
    [3, { values: writes.calibration, allowed: calibrationAddresses }],
    [4, { values: writes.summary, allowed: summaryAddresses }],
    [9, { values: writes.information, allowed: infoAddresses }],
  ]);
  let removedSharedStrings = 0;
  const igcPath = "xl/worksheets/sheet1.xml";
  write(igcPath, fillIgcRows(read(igcPath), writes.igcLines));
  let replacedHeightFormulas = new Map<string, string>();
  for (let sheet = 2; sheet <= 11; sheet++) {
    const path = "xl/worksheets/sheet" + sheet + ".xml";
    const patch = sheets.get(sheet);
    const { content, previousFormulas, removedSharedStrings: removed } =
      rewriteWorksheet(read(path), sheet, patch?.values, patch?.allowed);
    write(path, content);
    removedSharedStrings += removed;
    if (sheet === 2) replacedHeightFormulas = previousFormulas;
  }

  const strings = "xl/sharedStrings.xml";
  if (removedSharedStrings > 0) {
    const xml = read(strings);
    const adjusted = xml.replace(/(<sst\b[^>]*\bcount=")(\d+)"/,
      (_, start: string, count: string) => start + (Number(count) - removedSharedStrings) + '"');
    if (adjusted === xml) throw new Error("V šabloně chybí počet použití sdílených textů.");
    write(strings, adjusted);
  }
  const chart = "xl/charts/chart1.xml";
  write(chart, replaceRequired(read(chart), /<c:numCache>.*?<\/c:numCache>/gs, ""));
  const workbook = "xl/workbook.xml";
  write(workbook, replaceRequired(read(workbook), /<calcPr ([^>]*)\/>/, '<calcPr $1 fullCalcOnLoad="1" forceFullCalc="1"/>'));
  const relations = "xl/_rels/workbook.xml.rels";
  write(relations, replaceRequired(read(relations), /<Relationship [^>]* Target="calcChain\.xml"\/>/, ""));
  const contentTypes = "[Content_Types].xml";
  write(contentTypes, replaceRequired(read(contentTypes), /<Override PartName="\/xl\/calcChain\.xml" [^>]*\/>/, ""));
  delete parts["xl/calcChain.xml"];
  return { workbook: zipSync(parts, { mtime: new Date(1980, 0, 1) }), replacedHeightFormulas };
}
