import type { EvaluationSnapshot } from "./evaluation.js";
import type { ManualRulesCheck } from "./m3-rules.js";

function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Očekáván objekt JSON.");
  }
  return value as Record<string, unknown>;
}

export function validIndex(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function utcIso(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === (value.length === 20 ? value.replace("Z", ".000Z") : value);
}

export function readEvaluationArchive(text: string, igcSha256: string): EvaluationSnapshot {
  const data = object(JSON.parse(text));
  if (data.schemaVersion !== 1 || typeof data.id !== "string" || data.id === "" ||
      !validIndex(data.revision) || data.revision === 0 || data.revision >= Number.MAX_SAFE_INTEGER ||
      !utcIso(data.evaluationAsOf) || !Array.isArray(data.history) ||
      !Array.isArray(data.claims) || typeof data.coreVersion !== "string") {
    throw new Error("Nepodporovaný formát uloženého hodnocení.");
  }
  if (object(data.igc).sha256 !== igcSha256) throw new Error("SHA-256 hodnocení neodpovídá původnímu IGC.");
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
        typeof calibration.sourceSha256 !== "string" || !/^[0-9a-f]{64}$/.test(calibration.sourceSha256) ||
        (calibration.calibrationSha256 !== undefined &&
          (typeof calibration.calibrationSha256 !== "string" || !/^[0-9a-f]{64}$/.test(calibration.calibrationSha256)))) {
      throw new Error("Neplatná uložená revize kalibrace.");
    }
  } else if (data.heightCorrectionMode !== "pressure_raw" || data.appliedCalibrationRef !== null) {
    throw new Error("Neplatný uložený výškový režim.");
  }
  const rules = object(data.rules);
  if (rules.rulesCheckedAt !== null) {
    validateRulesCheck({ checkedAt: rules.rulesCheckedAt, source: rules.source, documents: rules.checkedDocuments });
  }
  return data as unknown as EvaluationSnapshot;
}

export function validateRulesCheck(value: unknown): ManualRulesCheck {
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
