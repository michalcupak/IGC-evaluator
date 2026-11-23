import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { ConfirmedCalibration } from "./calibration.js";
import type { TurnpointOrder } from "./diamond-course.js";
import { evaluateDiamondFlight, type PreviousEvaluation, type ReleaseSelection } from "./evaluation.js";
import type { DistanceOrigin } from "./flight-analysis.js";
import { isPositionFix } from "./flight-evidence.js";
import { importIgc, type ImportedIgc } from "./igc.js";
import { ruleDocuments, type LocalRuleFiles, type ManualRulesCheck } from "./m3-rules.js";
import type { HeightSelection } from "./pressure.js";
import { sha256Hex } from "./sha256.js";

const referenceIgc = new URL("../references/flight/559vfap1.igc", import.meta.url);
const referenceFixture = new URL("../fixtures/expected-559vfap1.json", import.meta.url);
const coreVersion = "m3-1";

function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Očekáván objekt JSON.");
  }
  return value as Record<string, unknown>;
}

function validIndex(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function utcIso(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === (value.length === 20 ? value.replace("Z", ".000Z") : value);
}

function storedEvaluation(text: string, flight: ImportedIgc): PreviousEvaluation {
  const data = object(JSON.parse(text));
  if (data.schemaVersion !== 1 || typeof data.id !== "string" || data.id === "" ||
      !validIndex(data.revision) || data.revision === 0 || data.revision >= Number.MAX_SAFE_INTEGER ||
      !utcIso(data.evaluationAsOf) || !Array.isArray(data.history) ||
      !Array.isArray(data.claims) || typeof data.coreVersion !== "string") {
    throw new Error("Nepodporovaný formát uloženého hodnocení.");
  }
  if (object(data.igc).sha256 !== flight.sha256) throw new Error("SHA-256 hodnocení neodpovídá původnímu IGC.");
  const selections = object(data.selections);
  const course = object(selections.course);
  const order = course.turnpointOrder;
  const validId = (value: unknown) => value === null || typeof value === "string" && value !== "";
  if (!Array.isArray(order) || order.length !== 2 || !["1,2", "2,1"].includes(order.join(",")) ||
      order.some((value) => typeof value !== "number") ||
      !validId(course.startId) || !validId(course.finishId) ||
      (selections.endFixIndex !== null && !validIndex(selections.endFixIndex))) {
    throw new Error("Neplatná uložená volba trati.");
  }
  if (selections.release !== null) {
    const release = object(selections.release);
    if (!validIndex(release.fixIndex) || (release.status !== "confirmed" && release.status !== "manual_override") ||
        (release.source !== "user" && release.source !== "manual_reference") || typeof release.note !== "string") {
      throw new Error("Neplatná uložená volba vypnutí.");
    }
  }
  if (selections.distanceOrigin !== null) {
    const origin = object(selections.distanceOrigin);
    if (origin.kind !== "release" && origin.kind !== "declared_start" && !(origin.kind === "fix" && validIndex(origin.fixIndex))) {
      throw new Error("Neplatný uložený počátek měření vzdálenosti.");
    }
  }
  if (data.heightCorrectionMode === "pressure_calibrated") {
    const calibration = object(data.appliedCalibrationRef);
    if (typeof calibration.id !== "string" || !validIndex(calibration.revision) || calibration.revision === 0 ||
        typeof calibration.sourceSha256 !== "string" || !/^[0-9a-f]{64}$/.test(calibration.sourceSha256)) {
      throw new Error("Neplatná uložená revize kalibrace.");
    }
  } else if (data.heightCorrectionMode !== "pressure_raw" || data.appliedCalibrationRef !== null) {
    throw new Error("Neplatný uložený výškový režim.");
  }
  const rules = object(data.rules);
  if (rules.rulesCheckedAt !== null) {
    validateRulesCheck({ checkedAt: rules.rulesCheckedAt, source: rules.source, documents: rules.checkedDocuments });
  }
  return data as unknown as PreviousEvaluation;
}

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

function validateRulesCheck(value: unknown): ManualRulesCheck {
  const input = object(value);
  if (!utcIso(input.checkedAt) || typeof input.source !== "string" || !Array.isArray(input.documents) ||
      input.documents.length === 0) throw new Error("Záznam kontroly pravidel vyžaduje čas UTC, zdroj FAI a seznam dokumentů.");
  const url = new URL(input.source);
  if (url.protocol !== "https:" || (url.hostname !== "fai.org" && !url.hostname.endsWith(".fai.org"))) {
    throw new Error("Kontrola pravidel musí odkazovat na oficiální zdroj FAI.");
  }
  const documents = input.documents.map((entry: unknown) => {
    const data = object(entry);
    if (typeof data.id !== "string" || data.id === "" ||
        typeof data.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(data.sha256)) {
      throw new Error("Každý zkontrolovaný dokument vyžaduje identifikátor a SHA-256.");
    }
    return { id: data.id, sha256: data.sha256 };
  });
  if (new Set(documents.map(({ id }) => id)).size !== documents.length) throw new Error("Dokumenty kontroly se opakují.");
  return { checkedAt: input.checkedAt, source: input.source, documents };
}

const usage = [
  "Referenční let: npm run evaluate -- --reference --origin release --write output/m3.json",
  "Vlastní let: npm run evaluate -- --igc LET --release-fix INDEX [--end-fix INDEX]",
  "Volby: --confirm-release-fix INDEX --origin release|declared_start|fix:INDEX|none",
  "       --turnpoint-order 1,2|2,1 --start ID|auto --finish ID|auto",
  "       --mode pressure_raw|pressure_calibrated --calibration JSON --rules-check JSON",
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
    storedEvaluation(text, flight);
    return text.trimEnd();
  }
  if (values.previous && !values.write) throw new Error("Nová revize vyžaduje nový výstup pomocí --write.");
  const previous = values.previous ? storedEvaluation(await readFile(values.previous, "utf8"), flight) : undefined;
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

  const mode = values.mode ?? previous?.heightCorrectionMode ?? "pressure_raw";
  if (mode !== "pressure_raw" && mode !== "pressure_calibrated") throw new Error("Neznámý výškový režim.");
  let heightSelection: HeightSelection = { heightCorrectionMode: "pressure_raw" };
  if (mode === "pressure_calibrated") {
    if (!values.calibration) throw new Error("Přepočet pressure_calibrated vyžaduje potvrzený přepis --calibration JSON.");
    const bytes = await readFile(values.calibration);
    const id = "json-" + await sha256Hex(bytes);
    const oldRef = previous?.appliedCalibrationRef;
    const calibration = ConfirmedCalibration.fromVerifiedJson(JSON.parse(bytes.toString("utf8")),
      oldRef?.id === id ? oldRef : { id, revision: 1 });
    heightSelection = { heightCorrectionMode: "pressure_calibrated", calibration };
  }
  const [localRuleFiles, rulesCheck] = await Promise.all([
    localRules(),
    values["rules-check"] ? readFile(values["rules-check"], "utf8").then((text) => validateRulesCheck(JSON.parse(text))) : undefined,
  ]);
  const result = evaluateDiamondFlight(flight, {
    id: previous?.id ?? randomUUID(), evaluationAsOf: new Date().toISOString(), coreVersion, previous,
    selections: { release, endFixIndex, distanceOrigin, course: { turnpointOrder, startId, finishId } },
    heightSelection, localRuleFiles, rulesCheck,
  });
  const json = JSON.stringify(result, null, 2);
  if (values.write) {
    await mkdir(dirname(values.write), { recursive: true });
    await writeFile(values.write, json + "\n", { flag: "wx" });
  }
  return json;
}
