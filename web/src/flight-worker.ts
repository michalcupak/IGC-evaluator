import { calibrationFromRecord, type CalibrationRecord } from "../../src/calibration-record.js";
import { evaluateDiamondFlight, type EvaluationSelections, type EvaluationSnapshot, type PreviousEvaluation } from "../../src/evaluation.js";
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

export type Request = { kind: "import"; bytes: ArrayBuffer } | { kind: "evaluate"; input: Recalculation };
export type Response = FlightData | EvaluationSnapshot;
export type Reply = { id: number; data: Response } | { id: number; error: string };

let flight: ImportedIgc | undefined;
const worker = self as unknown as {
  onmessage: ((event: MessageEvent<Request & { id: number }>) => void) | null;
  postMessage(data: Reply): void;
};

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
    const { calibration, ...input } = request.input;
    const heightSelection = calibration ? {
      heightCorrectionMode: "pressure_calibrated" as const,
      calibration: calibrationFromRecord(calibration),
    } : undefined;
    worker.postMessage({ id: request.id, data: evaluateDiamondFlight(flight, { ...input, heightSelection,
      coreVersion: "m3-1" }) });
  } catch (error) {
    worker.postMessage({ id: request.id, error: error instanceof Error ? error.message : String(error) });
  }
};
