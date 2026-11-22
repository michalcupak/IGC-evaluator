import { eventRows, igcLineCapacity, readBundledTemplate, writeWorkbook, type CellValue } from "./excel-template.js";
import { hasUsablePosition, readIgcLines, type ImportedIgc } from "./igc.js";
import { pressureHeights, type HeightSelection } from "./pressure.js";

interface InterpolatedCrossing {
  readonly beforeFixIndex: number;
  readonly afterFixIndex: number;
  readonly fraction: number;
}

export interface PrototypeEvent {
  readonly fixIndex: number;
  readonly crossing?: InterpolatedCrossing;
}

interface PrototypeInput {
  readonly flight: ImportedIgc;
  readonly events: ReadonlyMap<number, PrototypeEvent>;
  readonly heightSelection?: HeightSelection;
  readonly courseDistanceM: number;
}

const secondsPerDay = 86_400;
const lineRows = new Set([13, 38]);

function readEventFix(flight: ImportedIgc, index: number) {
  const fix = flight.fixes[index];
  if (!fix || !hasUsablePosition(fix) || fix.time?.timestampUtc == null || fix.coordinates === null || fix.pressureM === null) {
    throw new Error("Pro export chybí použitelný čas, poloha nebo tlaková výška fixu " + index + ".");
  }
  return {
    fixIndex: fix.index,
    lineNumber: fix.lineNumber,
    timeUtc: fix.time.clockUtc,
    timestampUtc: fix.time.timestampUtc,
    secondsOfDay: fix.time.secondsOfDay,
    pressureM: fix.pressureM,
    coordinates: fix.coordinates,
  };
}

function resolveEvent(
  flight: ImportedIgc,
  event: PrototypeEvent,
  row: number,
  heights: ReturnType<typeof pressureHeights>,
) {
  const representative = readEventFix(flight, event.fixIndex);
  const nominal = { representative, heightM: heights.at(representative.pressureM).heightM, crossing: null };
  if (!lineRows.has(row)) {
    if (event.crossing) throw new Error("Interpolace je v prototypu dostupná pro VBT a KBT.");
    return nominal;
  }

  if (!event.crossing) throw new Error("Pro VBT a KBT zadejte dvojici fixů a parametr interpolace.");
  const { beforeFixIndex, afterFixIndex, fraction } = event.crossing;
  const before = readEventFix(flight, beforeFixIndex);
  const after = readEventFix(flight, afterFixIndex);
  if (afterFixIndex !== beforeFixIndex + 1 || after.secondsOfDay <= before.secondsOfDay ||
      (event.fixIndex !== beforeFixIndex && event.fixIndex !== afterFixIndex) ||
      before.timestampUtc.slice(0, 10) !== after.timestampUtc.slice(0, 10)) {
    throw new Error("Průlet vyžaduje sousední časově uspořádané fixy téhož dne a reprezentativní fix z dvojice.");
  }
  const { heightM } = heights.between(before.pressureM, after.pressureM, fraction);
  const lat = before.coordinates.lat + fraction * (after.coordinates.lat - before.coordinates.lat);
  const lonDifference = (after.coordinates.lon - before.coordinates.lon + 540) % 360 - 180;
  const lon = (before.coordinates.lon + fraction * lonDifference + 540) % 360 - 180;
  return {
    representative, heightM,
    crossing: {
      before, after, fraction, coordinates: { lat, lon },
      secondsOfDay: before.secondsOfDay + fraction * (after.secondsOfDay - before.secondsOfDay),
    },
  };
}

function crossingClock(seconds: number): string {
  const rounded = Math.round(seconds * 100) * 10;
  return new Date(rounded).toISOString().slice(11, 22).replace(".", ",");
}

export async function exportPrototypeWorkbook({ flight, events, heightSelection, courseDistanceM }: PrototypeInput) {
  const igcLines = readIgcLines(flight.originalBytes);
  if (igcLines.length > igcLineCapacity) {
    throw new Error("IGC má " + igcLines.length + " řádků. Kapacita šablony v4-3 je 60 961 řádků.");
  }
  if ([...events.keys()].some((row) => row === 28 || row === 33 || !eventRows.some((allowed) => allowed === row))) {
    throw new Error("Prototyp Diamond Distance / 3TP očekává referenční variantu se dvěma OB.");
  }
  const keyCounts = new Map<string, number>();
  for (const line of igcLines) {
    // Excel's exact VLOOKUP is case-insensitive, including for nonstandard IGC lines.
    const key = line.slice(0, 7).toUpperCase();
    if (!/^B\d{6}$/.test(key)) continue;
    keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
  }
  if (keyCounts.has("B000000")) {
    throw new Error("Šablona v4-3 při záznamu B000000 zobrazí půlnoční fix u nevyužitých OB3 a OB4.");
  }

  const heights = pressureHeights(flight.recorder, heightSelection);
  const raw = heights.settings.heightCorrectionMode === "pressure_raw";
  const times = new Map<string, CellValue>();
  const rows = new Map<number, ReturnType<typeof resolveEvent>>();
  for (const row of eventRows) {
    const event = events.get(row);
    if (!event) {
      if (row !== 28 && row !== 33) throw new Error("Pro prototyp chybí událost v Casy!C" + row + ".");
      if (raw) times.set("L" + row, null);
      continue;
    }
    const resolved = resolveEvent(flight, event, row, heights);
    const { representative, heightM } = resolved;
    const key = "B" + representative.timeUtc.replaceAll(":", "");
    if (keyCounts.get(key) !== 1 || representative.timestampUtc.slice(0, 10) !== flight.flightDate) {
      throw new Error("Šablona v4-3 potřebuje jednoznačný klíč " + key + " v rámci dne letu.");
    }
    if (heightM === null) throw new Error("Výška v Casy!L" + row + " je mimo rozsah potvrzené kalibrace.");
    times.set("C" + row, representative.secondsOfDay / secondsPerDay);
    if (raw || resolved.crossing) times.set("L" + row, heightM);
    rows.set(row, resolved);
  }
  if (!Number.isFinite(courseDistanceM) || courseDistanceM < 0) throw new Error("Neplatná délka deklarovaných ramen.");

  const pairs = heightSelection?.heightCorrectionMode === "pressure_calibrated"
    ? heightSelection.calibration.rows.slice(0, 10) : [];
  if (!raw) {
    // The named range H4:K12 describes the nine intervals of ten source rows.
    if (pairs.length !== 10) throw new Error("Prototyp v4-3 používá deset dvojic v pevném rozsahu kalibrace.");
    const first = pairs[0]!;
    const second = pairs[1]!;
    const high = pairs[9]!.indicated;
    for (const { representative, crossing } of rows.values()) {
      const fixes = crossing ? [crossing.before, crossing.after] : [representative];
      if (fixes.some(({ pressureM }) => pressureM < first.indicated || pressureM > high)) {
        throw new Error("Potřebné indikace překračují deset řádků kalibrace v šabloně v4-3.");
      }
      const firstIntervalFix = first.etalon !== 0 ? fixes.find(({ pressureM }) => pressureM < second.indicated) : undefined;
      if (firstIntervalFix) {
        throw new Error("Šablona v4-3 pro první úsek kalibrace používá pevný etalon 0 m. " +
          "Fix v " + firstIntervalFix.timeUtc + " UTC tento úsek potřebuje.");
      }
    }
  }
  const calibration = new Map<string, CellValue>();
  for (let index = 0; index < 10; index++) {
    calibration.set("A" + (index + 4), pairs[index]?.indicated ?? null);
    calibration.set("B" + (index + 4), null);
    calibration.set("C" + (index + 4), pairs[index]?.etalon ?? null);
  }

  const start = rows.get(13)!;
  const finish = rows.get(38)!;
  const zeroHeights = ([["VBT", start], ["KBT", finish]] as const)
    .filter(([, event]) => event.heightM === 0)
    .map(([label, event]) => label + " 0 m (fix " + event.representative.pressureM + " m QNE)");
  const zeroHeightNote = zeroHeights.length > 0 ? "Výška průletu " + zeroHeights.join(", ") + ". " : "";
  const releaseTime = rows.get(8)!.representative.timeUtc;
  const notes = "Prototyp M2. " + zeroHeightNote + (raw
    ? "Původní tlakové výšky bez korekce i pod „kor.“. "
    : "Kalibrované tlakové výšky. ") +
    "Časy patří fixům. Výšky VBT/KBT interpolovány v " +
    crossingClock(start.crossing!.secondsOfDay) + " a " + crossingClock(finish.crossing!.secondsOfDay) +
    " UTC. Vypnutí " + releaseTime + " je ruční volba. G-podpis neověřen.";
  const information = new Map<string, CellValue>([
    ["C2", null],
    ["C3", "Diamond Distance / 3TP – " + (raw ? "BEZ KALIBRAČNÍ KOREKCE" : "KALIBROVANÉ TLAKOVÉ VÝŠKY")],
    ["B28", raw ? null : "Zdroj kalibrace je evidovaný v JSON."],
    ["B29", "Zdroj IGC je evidovaný v JSON."],
    ["B30", null],
    ["B34", notes],
  ]);

  const { bytes, release } = await readBundledTemplate();
  const { workbook, replacedHeightFormulas } = writeWorkbook(bytes, {
    igcLines, raw, times, calibration, information,
    summary: new Map<string, CellValue>([["K8", courseDistanceM / 1000], ["K9", "—"]]),
  });
  const heightWrites = [...replacedHeightFormulas].map(([cell, originalFormula]) => ({
    cell: "Casy!" + cell,
    originalFormula,
    value: times.get(cell),
    source: rows.get(Number(cell.slice(1))) ?? null,
  }));
  return {
    workbook,
    report: {
      ...release, ...heights.settings, igcSha256: flight.sha256,
      status: "prototype",
      heightRepresentation: raw ? "raw_direct" : "calibration_formulas",
      claimType: "diamond_distance",
      variant: "3tp_two_turnpoints",
      recalculation: "required",
      gSignatureValidation: flight.signature.validation,
      calibrationPairIndexes: pairs.map((_, index) => index),
      events: Object.fromEntries(rows),
      heightWrites,
      courseDistanceM,
      correctedDistanceM: null,
      heightLossM: rows.get(13)!.heightM! - rows.get(38)!.heightM!,
      heightGainM: rows.get(53)!.heightM! - rows.get(48)!.heightM!,
    },
  };
}
