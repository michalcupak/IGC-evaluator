import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { ConfirmedCalibration } from "./calibration.js";
import { calibrationFromRecord, readCalibrationRecord } from "./calibration-record.js";
import { readEvaluationArchive, validateRulesCheck, validIndex } from "./evaluation-archive.js";
import type { TurnpointOrder } from "./diamond-course.js";
import { evaluateDiamondFlight, type ReleaseSelection } from "./evaluation.js";
import type { DistanceOrigin } from "./flight-analysis.js";
import { isPositionFix } from "./flight-evidence.js";
import { importIgc, type ImportedIgc } from "./igc.js";
import { ruleDocuments, type LocalRuleFiles } from "./m3-rules.js";
import type { PerformanceSelections } from "./performances.js";
import type { HeightSelection } from "./pressure.js";
import { sha256Hex } from "./sha256.js";

const referenceIgc = new URL("../references/flight/559vfap1.igc", import.meta.url);
const referenceFixture = new URL("../fixtures/expected-559vfap1.json", import.meta.url);
const coreVersion = "m6-10";

function indexArgument(text: string, flag: string) {
  const value = Number(text);
  if (!/^\d+$/.test(text) || !validIndex(value)) throw new Error(flag + " vyžaduje index fixu od nuly.");
  return value;
}

function originArgument(text: string): DistanceOrigin | null {
  if (text === "none") return null;
  if (text === "release" || text === "declared_start") return { kind: text };
  if (text.startsWith("fix:")) return { kind: "fix", fixIndex: indexArgument(text.slice(4), "--origin fix:") };
  throw new Error("--origin přijímá release, declared_start, fix:INDEX nebo none.");
}

async function referenceChoices(flight: ImportedIgc) {
  const data: {
    sources: { igc_sha256: string };
    reference_selections: { events: { event: string; time: string }[] };
  } = JSON.parse(await readFile(referenceFixture, "utf8"));
  if (data.sources.igc_sha256 !== flight.sha256) throw new Error("--reference patří pouze k originálu 559vfap1.");
  function find(event: string) {
    const row = data.reference_selections.events.find((entry) => entry.event === event);
    const matches = flight.fixes.filter((fix) => isPositionFix(fix) && fix.time.clockUtc === row?.time);
    if (matches.length !== 1) throw new Error("Nelze jednoznačně načíst referenční volbu " + event + ".");
    return matches[0]!.index;
  }
  return { release: find("release"), end: find("landing") };
}

async function localRules(): Promise<LocalRuleFiles> {
  const results = await Promise.all(ruleDocuments.map(async ({ id, file }) => {
    try {
      return [id, await sha256Hex(await readFile(new URL("../references/rules/" + file, import.meta.url)))] as const;
    } catch {
      return [id, undefined] as const;
    }
  }));
  return Object.fromEntries(results);
}

const usage = [
  "Referenční let: npm run evaluate -- --reference --origin release --write output/m3.json",
  "Vlastní let: npm run evaluate -- --igc LET --release-fix INDEX [--end-fix INDEX]",
  "Volby: --confirm-release-fix INDEX --origin release|declared_start|fix:INDEX|none",
  "       --turnpoint-order 1,2|2,1 --start ID|auto --finish ID|auto",
  "       --mode pressure_raw|pressure_calibrated --calibration JSON --rules-check JSON",
  "       --roll-fix INDEX|none --landing-fix INDEX|none --silver-gold-height pressure|gnss-pr",
  "       --performance-finish gold_distance|diamond_distance|diploma:INDEX|none (opakovatelná volba)",
  "Archiv: --open JSON. Nová revize: --previous JSON --write NOVY_JSON. V obou případech přiložte IGC.",
].join("\n");

export async function runEvaluationCommand(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      help: { type: "boolean" }, reference: { type: "boolean" }, igc: { type: "string" },
      "release-fix": { type: "string" }, "confirm-release-fix": { type: "string" },
      "end-fix": { type: "string" }, origin: { type: "string" }, "turnpoint-order": { type: "string" },
      start: { type: "string" }, finish: { type: "string" }, mode: { type: "string" },
      calibration: { type: "string" }, "rules-check": { type: "string" },
      "roll-fix": { type: "string" }, "landing-fix": { type: "string" }, "silver-gold-height": { type: "string" },
      "performance-finish": { type: "string", multiple: true },
      write: { type: "string" }, open: { type: "string" }, previous: { type: "string" },
    },
  });
  if (values.help) return usage;
  const path = values.igc ?? (values.reference ? referenceIgc : null);
  if (!path) throw new Error("Zadejte --igc nebo --reference. Podrobnosti uvádí --help.");
  const flight = await importIgc(await readFile(path));
  if (values.open) {
    if (Object.keys(values).some((key) => !["open", "igc", "reference"].includes(key))) {
      throw new Error("--open zobrazuje archiv. Pro změny použijte --previous.");
    }
    const text = await readFile(values.open, "utf8");
    readEvaluationArchive(text, flight.sha256);
    return text.trimEnd();
  }
  if (values.previous && !values.write) throw new Error("Nová revize vyžaduje nový výstup pomocí --write.");
  const previous = values.previous ? readEvaluationArchive(await readFile(values.previous, "utf8"), flight.sha256) : undefined;
  const reference = values.reference && !previous ? await referenceChoices(flight) : null;
  const releaseArgument = values["release-fix"];
  const confirmArgument = values["confirm-release-fix"];
  if (releaseArgument !== undefined && confirmArgument !== undefined) throw new Error("Zvolte jeden způsob určení vypnutí.");
  let release: ReleaseSelection | null = previous?.selections.release ?? (reference ? {
    fixIndex: reference.release, status: "manual_override", source: "manual_reference",
    note: "Ruční referenční volba z vyplněného sešitu v4-1.",
  } : null);
  if (releaseArgument !== undefined || confirmArgument !== undefined) {
    release = releaseArgument === "none" ? null : {
      fixIndex: indexArgument(confirmArgument ?? releaseArgument!, confirmArgument ? "--confirm-release-fix" : "--release-fix"),
      status: confirmArgument !== undefined ? "confirmed" : "manual_override",
      source: "user", note: confirmArgument !== undefined ? "Uživatel potvrdil kandidáta." : "Uživatel vybral fix.",
    };
  }
  const endArgument = values["end-fix"];
  const endFixIndex = endArgument === "none" ? null
    : endArgument !== undefined ? indexArgument(endArgument, "--end-fix")
    : previous?.selections.endFixIndex ?? reference?.end ?? null;
  const orderArgument = values["turnpoint-order"];
  if (orderArgument !== undefined && orderArgument !== "1,2" && orderArgument !== "2,1") {
    throw new Error("--turnpoint-order přijímá 1,2 nebo 2,1.");
  }
  const previousCourse = previous?.selections.course;
  const turnpointOrder: TurnpointOrder = orderArgument === undefined ? previousCourse?.turnpointOrder ?? [1, 2]
    : orderArgument === "2,1" ? [2, 1] : [1, 2];
  const unchangedOrder = previousCourse?.turnpointOrder[0] === turnpointOrder[0];
  const startId = values.start === "auto" ? null : values.start ?? (unchangedOrder ? previousCourse?.startId ?? null : null);
  const finishId = values.finish === "auto" ? null : values.finish ?? (unchangedOrder ? previousCourse?.finishId ?? null : null);
  const distanceOrigin = values.origin !== undefined ? originArgument(values.origin) : previous?.selections.distanceOrigin ?? null;
  const previousPerformance = previous?.selections.performances;
  const roll = values["roll-fix"];
  const landing = values["landing-fix"];
  const silverGold = values["silver-gold-height"];
  if (silverGold !== undefined && silverGold !== "pressure" && silverGold !== "gnss-pr") {
    throw new Error("--silver-gold-height přijímá pressure nebo gnss-pr (PR bez použitelné barometrické výšky).");
  }
  const finishFixIndices = { ...previousPerformance?.finishFixIndices };
  for (const option of values["performance-finish"] ?? []) {
    const [profile, fix, extra] = option.split(":");
    if ((profile !== "gold_distance" && profile !== "diamond_distance" && profile !== "diploma") || fix === undefined || extra !== undefined) {
      throw new Error("--performance-finish vyžaduje název nároku následovaný :INDEX nebo :none.");
    }
    if (fix === "none") delete finishFixIndices[profile];
    else finishFixIndices[profile] = indexArgument(fix, "--performance-finish");
  }
  const performances: PerformanceSelections | undefined =
    previousPerformance || roll !== undefined || landing !== undefined || silverGold !== undefined || values["performance-finish"] !== undefined ? {
      rollStartFixIndex: roll === "none" ? null : roll !== undefined ? indexArgument(roll, "--roll-fix")
        : previousPerformance?.rollStartFixIndex ?? null,
      gnssPositionRecorder: silverGold === undefined ? previousPerformance?.gnssPositionRecorder ?? false : silverGold === "gnss-pr",
      landingFixIndex: landing === "none" ? null : landing !== undefined ? indexArgument(landing, "--landing-fix")
        : previousPerformance?.landingFixIndex ?? null,
      finishFixIndices,
    } : undefined;

  const mode = values.mode ?? previous?.heightCorrectionMode ?? "pressure_raw";
  if (mode !== "pressure_raw" && mode !== "pressure_calibrated") throw new Error("Neznámý výškový režim.");
  let heightSelection: HeightSelection = { heightCorrectionMode: "pressure_raw" };
  if (mode === "pressure_calibrated") {
    if (!values.calibration) throw new Error("Přepočet pressure_calibrated vyžaduje potvrzený přepis --calibration JSON.");
    const bytes = await readFile(values.calibration);
    const id = "json-" + await sha256Hex(bytes);
    const oldRef = previous?.appliedCalibrationRef;
    const data: unknown = JSON.parse(bytes.toString("utf8"));
    const calibration = data && typeof data === "object" && "schemaVersion" in data
      ? calibrationFromRecord(await readCalibrationRecord(data))
      : ConfirmedCalibration.fromVerifiedJson(data, oldRef?.id === id ? oldRef : { id, revision: 1 });
    heightSelection = { heightCorrectionMode: "pressure_calibrated", calibration };
  }
  const [localRuleFiles, rulesCheck] = await Promise.all([
    localRules(),
    values["rules-check"] ? readFile(values["rules-check"], "utf8").then((text) => validateRulesCheck(JSON.parse(text))) : undefined,
  ]);
  const result = evaluateDiamondFlight(flight, {
    id: previous?.id ?? randomUUID(), evaluationAsOf: new Date().toISOString(), coreVersion, previous,
    selections: { release, endFixIndex, distanceOrigin, course: { turnpointOrder, startId, finishId },
      ...(performances ? { performances } : {}) },
    heightSelection, localRuleFiles, rulesCheck,
  });
  const json = JSON.stringify(result, null, 2);
  if (values.write) {
    await mkdir(dirname(values.write), { recursive: true });
    await writeFile(values.write, json + "\n", { flag: "wx" });
  }
  return json;
}
