import { igcLineCapacity } from "./excel-workbook.js";
import { isPositionFix } from "./flight-evidence.js";
import { readIgcLines, type ImportedIgc } from "./igc.js";

export const secondsPerDay = 86_400;

export function readEventFix(flight: ImportedIgc, index: number) {
  const fix = flight.fixes[index];
  if (!fix || !isPositionFix(fix) || fix.time.timestampUtc === null || fix.pressureM === null) {
    throw new Error("Pro export chybí použitelný čas, poloha nebo tlaková výška fixu " + index + ".");
  }
  return {
    fixIndex: fix.index,
    lineNumber: fix.lineNumber,
    timeUtc: fix.time.clockUtc,
    timestampUtc: fix.time.timestampUtc,
    secondsOfDay: fix.time.secondsOfDay,
    elapsedSeconds: fix.time.elapsedSeconds,
    pressureM: fix.pressureM,
    coordinates: fix.coordinates,
  };
}

export function readLookupSource(flight: ImportedIgc) {
  const igcLines = readIgcLines(flight.originalBytes);
  if (igcLines.length > igcLineCapacity) {
    throw new Error("IGC má " + igcLines.length + " řádků. Kapacita šablony v4-3 je 60 961 řádků.");
  }
  const keyCounts = new Map<string, number>();
  for (const line of igcLines) {
    // Excel's exact VLOOKUP ignores case, including in nonstandard IGC lines.
    const key = line.slice(0, 7).toUpperCase();
    if (/^B\d{6}$/.test(key)) keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
  }
  if (keyCounts.has("B000000")) {
    throw new Error("Šablona v4-3 při záznamu B000000 zobrazí půlnoční fix u nevyužitých OB3 a OB4.");
  }
  return { igcLines, keyCounts };
}

export function checkLookupFix(
  representative: ReturnType<typeof readEventFix>, flightDate: string | null, keyCounts: ReadonlyMap<string, number>,
) {
  const key = "B" + representative.timeUtc.replaceAll(":", "");
  if (keyCounts.get(key) !== 1 || representative.timestampUtc.slice(0, 10) !== flightDate) {
    throw new Error("Šablona v4-3 potřebuje jednoznačný klíč " + key + " v rámci dne letu.");
  }
}
