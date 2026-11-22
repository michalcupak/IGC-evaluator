import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { ConfirmedCalibration } from "./calibration.js";
import { routeDistancesWgs84 } from "./geodesy.js";
import { hasUsablePosition, importIgc, type ImportedIgc } from "./igc.js";
import { pressureHeights, type HeightSelection } from "./pressure.js";
import { sha256Hex } from "./sha256.js";

const referenceIgc = new URL("../references/flight/559vfap1.igc", import.meta.url);
const referenceFixture = new URL("../fixtures/expected-559vfap1.json", import.meta.url);

interface ReferenceFixture {
  sources: { igc_sha256: string };
  reference_selections: { events: { event: string; time: string }[] };
}

async function referenceSelections(flight: ImportedIgc, heights: ReturnType<typeof pressureHeights>) {
  const fixture: ReferenceFixture = JSON.parse(await readFile(referenceFixture, "utf8"));
  if (flight.sha256 !== fixture.sources.igc_sha256) return undefined;
  return fixture.reference_selections.events.map(({ event, time }) => {
    const fix = flight.fixes.find((candidate) => candidate.time?.clockUtc === time);
    const pressureM = fix?.pressureM ?? null;
    return {
      event,
      selectionSource: "manual_reference",
      timeUtc: time,
      fixIndex: fix?.index ?? null,
      lineNumber: fix?.lineNumber ?? null,
      pressureM,
      gnssM: fix?.gnssM ?? null,
      ...heights.at(pressureM),
    };
  });
}

export async function runInspectionCommand(args: string[]): Promise<string> {
  const { values } = parseArgs({
    args,
    options: {
      igc: { type: "string" },
      mode: { type: "string", default: "pressure_raw" },
      calibration: { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    return "Použití: npm start -- [--igc CESTA] [--mode pressure_raw|pressure_calibrated] [--calibration JSON]";
  }
  if (values.mode !== "pressure_raw" && values.mode !== "pressure_calibrated") {
    throw new Error("Zvolte režim pressure_raw nebo pressure_calibrated.");
  }
  let selection: HeightSelection = { heightCorrectionMode: "pressure_raw" };
  if (values.mode === "pressure_calibrated") {
    if (!values.calibration) {
      throw new Error("Pro pressure_calibrated zadejte ověřený přepis pomocí --calibration JSON.");
    }
    const jsonBytes = await readFile(values.calibration);
    const id = "json-" + await sha256Hex(jsonBytes);
    selection = {
      heightCorrectionMode: "pressure_calibrated",
      calibration: ConfirmedCalibration.fromVerifiedJson(JSON.parse(jsonBytes.toString("utf8")), { id, revision: 1 }),
    };
  }

  const flight = await importIgc(await readFile(values.igc ?? referenceIgc, { flag: "r" }));
  const heights = pressureHeights(flight.recorder, selection);
  const declaredRoute = flight.originalDeclaration?.route.map(({ role, name, coordinates }) =>
    ({ role, name, ...coordinates }),
  ) ?? null;
  const intervalCountsSeconds: Record<number, number> = {};
  for (const fix of flight.fixes) {
    const interval = fix.time?.intervalSeconds;
    if (interval != null) intervalCountsSeconds[interval] = (intervalCountsSeconds[interval] ?? 0) + 1;
  }
  const diagnosticCounts: Record<string, number> = {};
  for (const { code } of flight.diagnostics) diagnosticCounts[code] = (diagnosticCounts[code] ?? 0) + 1;
  const output = {
    sha256: flight.sha256,
    flightDate: flight.flightDate,
    recorder: flight.recorder,
    gliderId: flight.gliderId,
    lineCount: flight.lineCount,
    bFixCount: flight.fixes.length,
    validPositionFixCount: flight.fixes.filter(hasUsablePosition).length,
    vFixCount: flight.fixes.filter(({ quality }) => quality === "V").length,
    intervalCountsSeconds,
    diagnosticCounts,
    gSignatureValidation: flight.signature.validation,
    declaredRoute,
    declaredDistancesWgs84: declaredRoute ? routeDistancesWgs84(declaredRoute) : null,
    ...heights.settings,
    referenceSelections: values.igc === undefined ? await referenceSelections(flight, heights) : undefined,
  };
  return JSON.stringify(output, null, 2);
}
