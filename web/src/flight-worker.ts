import { calibrationFromRecord, type CalibrationRecord } from "../../src/calibration-record.js";
import { evaluateDiamondFlight, type EvaluationSelections, type EvaluationSnapshot, type PreviousEvaluation } from "../../src/evaluation.js";
import type { EvaluationWorkbook } from "../../src/excel-evaluation.js";
import type { ExcelInputs } from "../../src/excel-fields.js";
import { importIgc, type ImportedIgc } from "../../src/igc.js";
import type { LocalRuleFiles, ManualRulesCheck } from "../../src/m3-rules.js";

export type FlightData = Pick<ImportedIgc, "fixes" | "recorder" | "gliderId" | "flightDate" | "sha256" |
  "originalDeclaration" | "diagnostics" | "headers" | "extensionDefinitions">;

export interface Recalculation {
  readonly id: string;
  readonly evaluationAsOf: string;
  readonly selections: EvaluationSelections;
  readonly calibration: CalibrationRecord | null;
  readonly localRuleFiles: LocalRuleFiles;
  readonly rulesCheck?: ManualRulesCheck;
  readonly previous?: PreviousEvaluation;
}

export interface WorkbookRequest {
  readonly evaluation: EvaluationSnapshot;
  readonly inputs: ExcelInputs;
  readonly calibration: CalibrationRecord | null;
  readonly exportedAt: string;
}

export type Request = { kind: "import"; bytes: ArrayBuffer } | { kind: "evaluate"; input: Recalculation }
  | { kind: "workbook"; input: WorkbookRequest };
export type Response = FlightData | EvaluationSnapshot | EvaluationWorkbook;
export type Reply = { id: number; data: Response } | { id: number; error: string };

let flight: ImportedIgc | undefined;
const worker = self as unknown as {
  onmessage: ((event: MessageEvent<Request & { id: number }>) => void) | null;
  postMessage(data: Reply, transfer?: Transferable[]): void;
};

declare const __IGC_APP_VERSION__: string;

async function bundledExcel() {
  const base = import.meta.env.BASE_URL + "excel-assets/";
  try {
    const [xlsx, release] = await Promise.all([fetch(base + "template-v4-3.xlsx"), fetch(base + "release.json")]);
    if (!xlsx.ok || !release.ok) throw new Error("Přibalené soubory se nepodařilo načíst.");
    const manifest: unknown = await release.json();
    if (manifest === null || typeof manifest !== "object" ||
        !("appVersion" in manifest) || manifest.appVersion !== __IGC_APP_VERSION__) {
      throw new Error("Manifest XLSX nepatří k tomuto sestavení.");
    }
    return { template: new Uint8Array(await xlsx.arrayBuffer()), manifest };
  } catch (cause) {
    throw new Error("Přibalená šablona Excelu nebo její manifest nejsou dostupné pro toto sestavení.", { cause });
  }
}

worker.onmessage = async ({ data: request }) => {
  try {
    if (request.kind === "import") {
      const imported = await importIgc(new Uint8Array(request.bytes));
      if (!imported.fixes.length) throw new Error("Soubor IGC neobsahuje žádný záznam polohy B.");
      const { fixes, recorder, gliderId, flightDate, sha256, originalDeclaration, diagnostics,
        headers, extensionDefinitions } = imported;
      flight = imported;
      worker.postMessage({ id: request.id, data: { fixes, recorder, gliderId, flightDate, sha256,
        originalDeclaration, diagnostics, headers, extensionDefinitions } });
      return;
    }
    if (!flight) throw new Error("Nejprve načtěte původní let.");
    if (request.kind === "workbook") {
      const { calibration, ...input } = request.input;
      const [{ exportEvaluationWorkbook }, bundle] = await Promise.all([
        import("../../src/excel-evaluation.js"), bundledExcel(),
      ]);
      const data = await exportEvaluationWorkbook({
        ...input, ...bundle, flight, calibration: calibration ? calibrationFromRecord(calibration) : null,
      });
      worker.postMessage({ id: request.id, data }, [data.workbook.buffer]);
      return;
    }
    const { calibration, ...input } = request.input;
    const heightSelection = calibration ? {
      heightCorrectionMode: "pressure_calibrated" as const,
      calibration: calibrationFromRecord(calibration),
    } : undefined;
    worker.postMessage({ id: request.id, data: evaluateDiamondFlight(flight, { ...input, heightSelection,
      coreVersion: "m6-10" }) });
  } catch (error) {
    worker.postMessage({ id: request.id, error: error instanceof Error ? error.message : String(error) });
  }
};
