import { emptyCell, type ColumnRole, type DocumentMethod, type DraftCell, type DraftColumn,
  type Rect, type SourceUnit, type Unit } from "./calibration-record.js";

export interface TextToken {
  readonly text: string;
  readonly rect: Rect;
  readonly confidence?: number;
}

interface TableLocation {
  method: DocumentMethod;
  page: number;
  rotation: number;
  cropped: boolean;
}

const middleY = ({ rect }: TextToken) => rect[1] + rect[3] / 2;
const numberLike = /^[+\-−–]?\d+(?:[.,]\d+)?(?:\s*(m|ft))?$/i;
const ambiguousNumber = /^[+\-−–]?[0-9olizs?]+(?:[.,][0-9olizs?]+)?\s*(m|ft)$/i;
const roles = new Map<string, ColumnRole>([
  ["indicated", "indicated"], ["indikace", "indicated"], ["indikovaná", "indicated"],
  ["etalon", "etalon"], ["reference", "etalon"], ["standard", "etalon"],
  ["correction", "correction"], ["korekce", "correction"],
  ["error", "error"], ["chyba", "error"], ["up", "up"], ["down", "down"],
]);

const trailingUnit = /(?:\s+|\s*[[(]\s*)(m|ft|hpa)\s*[\])]?$/i;
const standaloneUnit = /^[[(]?\s*(m|ft|hpa)\s*[\])]?$/i;

function headings(line: readonly TextToken[]) {
  return line.flatMap((token, index) => {
    const text = token.text.trim();
    const inlineUnit = trailingUnit.exec(text);
    const role = roles.get((inlineUnit ? text.slice(0, inlineUnit.index) : text).trim().toLowerCase());
    if (!role) return [];
    const following = line[index + 1]?.text.trim();
    const separateUnit = !inlineUnit && following ? standaloneUnit.exec(following) : null;
    const unit = (inlineUnit?.[1] ?? separateUnit?.[1])?.toLowerCase();
    const sourceUnit: SourceUnit | undefined = unit === "hpa" ? "hPa" : unit === "m" || unit === "ft" ? unit : undefined;
    return [{ token, role, name: separateUnit ? text + " " + following : text, sourceUnit }];
  });
}

export function textLines(tokens: readonly TextToken[]) {
  const lines: TextToken[][] = [];
  for (const token of [...tokens].filter(({ text }) => text.trim()).sort((a, b) => middleY(a) - middleY(b))) {
    const line = lines.at(-1);
    const start = line?.[0];
    if (line && start && Math.abs(middleY(start) - middleY(token)) < Math.max(start.rect[3], token.rect[3]) * .6) {
      line.push(token);
    } else {
      lines.push([token]);
    }
  }
  return lines.map((line) => line.sort((a, b) => a.rect[0] - b.rect[0]));
}

function cell(tokens: readonly TextToken[], location: TableLocation): DraftCell {
  if (!tokens.length) return emptyCell();
  const x = Math.min(...tokens.map(({ rect }) => rect[0]));
  const y = Math.min(...tokens.map(({ rect }) => rect[1]));
  const right = Math.max(...tokens.map(({ rect }) => rect[0] + rect[2]));
  const bottom = Math.max(...tokens.map(({ rect }) => rect[1] + rect[3]));
  const text = tokens.map((token) => token.text.trim()).join(" ");
  const value = text.replace(/^([−–+-])\s+(?=\d)/, "$1");
  return {
    value, previous: [],
    origin: { method: location.method, page: location.page, rotation: location.rotation,
      rect: [x, y, right - x, bottom - y], text,
      confidence: location.method === "ocr" ? Math.min(...tokens.map((token) => token.confidence ?? 0)) : undefined },
  };
}

export function suggestTable(tokens: readonly TextToken[], location: TableLocation) {
  const lines = textLines(tokens);
  const headerIndex = lines.findIndex((line) => {
    const names = headings(line).map(({ role }) => role);
    return names.includes("etalon") && names.some((role) => role === "indicated" || role === "up" || role === "down");
  });
  const header = lines[headerIndex];
  const columnsInHeader = header ? headings(header) : [];
  const hintText = lines.map((line) => line.map(({ text }) => text).join(" ")).join("\n");
  const identity = hintText.match(/([A-Za-z][A-Za-z0-9 -]{1,20}),\s*([A-Za-z0-9-]+)\s+(\d{1,2})[./](\d{1,2})[./](\d{4})\s+SN\s*#?\s*([A-Z0-9]{3})\s*\(([\dA-Z-]+)\)/i);
  const identityHint = identity && {
    manufacturer: identity[1]!.trim(), model: identity[2]!, deviceId: identity[6]!, serial: identity[7]!,
    date: identity[5] + "-" + identity[4]!.padStart(2, "0") + "-" + identity[3]!.padStart(2, "0"),
    identitySource: identity[0],
  };
  const start = headerIndex + 1;
  const firstData = lines.slice(start).find((line) =>
    line.filter(({ text }) => numberLike.test(text.trim())).length >= 2);
  const anchors = header ? columnsInHeader.map(({ token }) => token)
    : location.cropped ? firstData?.filter(({ text }) => numberLike.test(text.trim())) : undefined;
  if (!anchors || anchors.length < 2) return { columns: [], rows: [], identityHint };

  const rows: DraftCell[][] = [];
  let previousLine = header?.[0];
  for (const line of lines.slice(start)) {
    const row = anchors.map((): TextToken[] => []);
    for (const token of line) {
      let closest = 0;
      let distance = Infinity;
      anchors.forEach((anchor, index) => {
        const dx = Math.min(Math.abs(anchor.rect[0] - token.rect[0]),
          Math.abs(anchor.rect[0] + anchor.rect[2] - token.rect[0] - token.rect[2]));
        if (dx < distance) {
          distance = dx;
          closest = index;
        }
      });
      const anchor = anchors[closest]!;
      const allowance = Math.max(anchor.rect[2], anchor.rect[3] * 2);
      if (distance <= allowance) row[closest]!.push(token);
    }
    const populated = row.filter((part) => part.length > 0);
    const numeric = populated.some((part) => part.some(({ text }) => /\d/.test(text)));
    const ambiguous = location.method === "ocr" && populated.filter((part) =>
      ambiguousNumber.test(part.map(({ text }) => text.trim()).join(" "))).length >= 2;
    if ((!numeric && !ambiguous) || (!rows.length && populated.length < 2)) continue;
    const first = populated[0]![0]!;
    if (previousLine && rows.length &&
        middleY(first) - middleY(previousLine) > Math.max(first.rect[3], previousLine.rect[3]) * 4) break;
    rows.push(row.map((part) => cell(part, location)));
    previousLine = first;
  }
  if (!rows.length) return { columns: [], rows: [], identityHint };
  const columns = anchors.map((_, index): DraftColumn => {
    const units = new Set(rows.flatMap((row) => {
      const suffix = numberLike.exec(row[index]!.value.trim())?.[1]?.toLowerCase();
      return suffix ? [suffix] : [];
    }));
    const heading = columnsInHeader[index];
    const sourceUnit = heading?.sourceUnit;
    const unit = sourceUnit === "hPa" ? "" : sourceUnit ?? (units.size === 1 ? units.values().next().value as Unit : "");
    return { name: heading?.name ?? "Sloupec " + (index + 1), role: heading?.role ?? "reference", unit,
      ...(sourceUnit ? { sourceUnit } : {}) };
  });

  return { columns, rows, identityHint };
}
