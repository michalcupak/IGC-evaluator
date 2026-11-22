import { mkdir, open, readFile, rmdir, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ConfirmedCalibration } from "./calibration.js";
import { exportPrototypeWorkbook, type PrototypeEvent } from "./excel-export.js";
import { routeDistancesWgs84 } from "./geodesy.js";
import { importIgc } from "./igc.js";
import { sha256Hex } from "./sha256.js";

interface ReferenceCrossing {
  before_fix: string;
  after_fix: string;
  fraction: number;
}

interface Reference {
  sources: { igc_sha256: string };
  reference_selections: { events: { time: string; time_cell: string }[] };
  independently_detected: {
    start_crossing_after_reference_release: ReferenceCrossing;
    first_finish_crossing_after_both_turnpoints: ReferenceCrossing;
  };
}

async function run() {
  const { values } = parseArgs({
    options: {
      mode: { type: "string", default: "pressure_raw" },
      "out-dir": { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log("npm run export:prototype -- --mode pressure_raw|pressure_calibrated --out-dir output/m2");
    return;
  }
  if (values.mode !== "pressure_raw" && values.mode !== "pressure_calibrated") {
    throw new Error("Zvolte režim pressure_raw nebo pressure_calibrated.");
  }
  if (!values["out-dir"]) throw new Error("Zadejte novou složku výstupu pomocí --out-dir.");

  const referencePath = new URL("../fixtures/expected-559vfap1.json", import.meta.url);
  const reference: Reference = JSON.parse(await readFile(referencePath, "utf8"));
  const flight = await importIgc(await readFile(new URL("../references/flight/559vfap1.igc", import.meta.url)));
  if (flight.sha256 !== reference.sources.igc_sha256 || !flight.originalDeclaration) {
    throw new Error("Původní IGC prototypu neodpovídá referenci.");
  }
  const findFix = (time: string) => {
    const fix = flight.fixes.find((candidate) => candidate.time?.clockUtc === time);
    if (!fix) throw new Error("Chybí referenční fix v " + time + " UTC.");
    return fix.index;
  };
  const crossings = new Map([
    [13, reference.independently_detected.start_crossing_after_reference_release],
    [38, reference.independently_detected.first_finish_crossing_after_both_turnpoints],
  ]);
  const events = new Map<number, PrototypeEvent>();
  for (const { time, time_cell } of reference.reference_selections.events) {
    const row = Number(/^Casy!C(\d+)$/.exec(time_cell)?.[1]);
    const fixIndex = findFix(time);
    const crossing = crossings.get(row);
    events.set(row, crossing ? {
      fixIndex,
      crossing: {
        beforeFixIndex: findFix(crossing.before_fix),
        afterFixIndex: findFix(crossing.after_fix),
        fraction: crossing.fraction,
      },
    } : { fixIndex });
  }
  const courseDistanceM = routeDistancesWgs84(flight.originalDeclaration.route.map((point) => point.coordinates)).totalM;
  const calibrationPath = new URL("../fixtures/calibration-FAP-2023.json", import.meta.url);
  let calibration: ConfirmedCalibration | undefined;
  if (values.mode === "pressure_calibrated") {
    const bytes = await readFile(calibrationPath);
    const id = "json-" + await sha256Hex(bytes);
    calibration = ConfirmedCalibration.fromVerifiedJson(JSON.parse(bytes.toString("utf8")), { id, revision: 1 });
  }
  const { workbook, report } = await exportPrototypeWorkbook({
    flight, events, courseDistanceM,
    heightSelection: calibration ? { heightCorrectionMode: "pressure_calibrated", calibration } : undefined,
  });

  const directory = resolve(values["out-dir"]);
  const workbookPath = join(directory, "prototyp-v4-3.xlsx");
  const reportPath = join(directory, "export.json");
  await mkdir(dirname(directory), { recursive: true });
  await mkdir(directory);
  const createdFiles: string[] = [];
  try {
    for (const [path, contents] of [
      [workbookPath, workbook],
      [reportPath, JSON.stringify(report, null, 2) + "\n"],
    ] as const) {
      const file = await open(path, "wx");
      createdFiles.push(path);
      try {
        await file.writeFile(contents);
      } finally {
        await file.close();
      }
    }
  } catch (error) {
    await Promise.allSettled(createdFiles.map((path) => unlink(path)));
    await rmdir(directory).catch(() => undefined);
    throw error;
  }
  console.log(workbookPath + "\n" + reportPath);
}

run().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
