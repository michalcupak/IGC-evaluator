import { calibrationFromRecord, type CalibrationRecord } from "../../src/calibration-record.js";
import { evaluateDiamondFlight, evaluationCoreVersion,
  type EvaluationSelections, type EvaluationSnapshot, type PreviousEvaluation } from "../../src/evaluation.js";
import type { EvaluationWorkbook } from "../../src/excel-evaluation.js";
import type { ExcelInputs } from "../../src/excel-fields.js";
import { importIgc, type ImportedIgc } from "../../src/igc.js";
import { calculatePerformancePreview, type PerformancePreview } from "../../src/performance-preview.js";
import { pressureHeights } from "../../src/pressure.js";
import type { ReportDraft } from "../../src/report-model.js";
import type { FlightReport } from "../../src/report-pdf.js";
import { prefillReport } from "../../src/report-prefill.js";

export type FlightData = Pick<ImportedIgc, "fixes" | "recorder" | "gliderId" | "flightDate" | "sha256" |
  "originalDeclaration" | "diagnostics" | "headers" | "extensionDefinitions">;

export interface Recalculation {
  readonly id: string;
  readonly evaluationAsOf: string;
  readonly selections: EvaluationSelections;
  readonly calibration: CalibrationRecord | null;
  readonly previous?: PreviousEvaluation;
}

export interface WorkbookRequest {
  readonly evaluation: EvaluationSnapshot;
  readonly inputs: ExcelInputs;
  readonly calibration: CalibrationRecord | null;
  readonly exportedAt: string;
}

export interface ReportRequest {
  readonly result: EvaluationSnapshot;
  readonly draft: ReportDraft;
  readonly administration: ExcelInputs["administration"];
  readonly flightName: string;
  readonly exportedAt: string;
  readonly calibration: CalibrationRecord | null;
}

export type Request = { kind: "import"; bytes: ArrayBuffer } | { kind: "evaluate"; input: Recalculation }
  | { kind: "preview"; result: EvaluationSnapshot; calibration: CalibrationRecord | null }
  | { kind: "workbook"; input: WorkbookRequest } | { kind: "report"; input: ReportRequest };
export type Response = FlightData | EvaluationSnapshot | PerformancePreview | null | EvaluationWorkbook | FlightReport;
export type Reply = { id: number; data: Response } | { id: number; error: string };

let flight: ImportedIgc | undefined;
let lastEvaluation: EvaluationSnapshot | undefined;
const worker = self as unknown as {
  onmessage: ((event: MessageEvent<Request & { id: number }>) => void) | null;
  postMessage(data: Reply, transfer?: Transferable[]): void;
};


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
      lastEvaluation = undefined;
      worker.postMessage({ id: request.id, data: { fixes, recorder, gliderId, flightDate, sha256,
        originalDeclaration, diagnostics, headers, extensionDefinitions } });
      return;
    }
    if (!flight) throw new Error("Nejprve načtěte původní let.");
    if (request.kind === "preview") {
      const calibration = request.calibration ? calibrationFromRecord(request.calibration) : null;
      worker.postMessage({ id: request.id, data: calculatePerformancePreview(flight, request.result, calibration) });
      return;
    }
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
    if (request.kind === "report") {
      const { input } = request;
      if (input.result.igc.sha256 !== flight.sha256) throw new Error("Hodnocení patří k jinému IGC.");
      const [{ createFlightReport }, font] = await Promise.all([
        import("../../src/report-pdf.js"),
        fetch(import.meta.env.BASE_URL + "document-assets/standard_fonts/LiberationSans-Regular.ttf"),
      ]);
      if (!font.ok) throw new Error("Přibalené písmo pro hlášení není dostupné.");
      const { result } = input;
      let verified = lastEvaluation?.id === result.id && lastEvaluation.revision === result.revision &&
        lastEvaluation.evaluationAsOf === result.evaluationAsOf && lastEvaluation.coreVersion === result.coreVersion &&
        lastEvaluation.heightCorrectionMode === result.heightCorrectionMode &&
        JSON.stringify(lastEvaluation.appliedCalibrationRef) === JSON.stringify(result.appliedCalibrationRef) &&
        JSON.stringify(lastEvaluation.selections) === JSON.stringify(result.selections) ? lastEvaluation : undefined;
      const ref = (verified ?? result).appliedCalibrationRef;
      const source = input.calibration;
      const calibration = source && ref?.id === source.id && ref.revision === source.revision &&
        ref.sourceSha256 === source.source.sha256 && ref.calibrationSha256 === source.calibrationSha256
        ? calibrationFromRecord(source) : null;
      if (!verified) {
        if (result.coreVersion !== evaluationCoreVersion || (result.heightCorrectionMode === "pressure_calibrated" && !calibration))
          throw new Error("Pro nové PDF přepočítejte hodnocení v této verzi aplikace s dostupnou použitou kalibrací.");
        const replay = evaluateDiamondFlight(flight, { id: result.id, evaluationAsOf: result.evaluationAsOf,
          coreVersion: evaluationCoreVersion, selections: result.selections,
          heightSelection: calibration ? { heightCorrectionMode: "pressure_calibrated", calibration } : undefined });
        verified = { ...replay, revision: result.revision };
      }
      const calibratedHeights = calibration ? pressureHeights(flight.recorder, { heightCorrectionMode: "pressure_calibrated", calibration }) : undefined;
      const { fields, sources } = prefillReport(flight, verified, input.administration, input.draft.fields, calibratedHeights);
      const data = await createFlightReport({ ...input, draft: { ...input.draft, fields }, sources,
        result: verified, fontBytes: new Uint8Array(await font.arrayBuffer()),
        fixes: flight.fixes, calibratedHeights, appVersion: __IGC_APP_VERSION__ });
      worker.postMessage({ id: request.id, data }, [data.pdf.buffer]);
      return;
    }
    const { calibration, ...input } = request.input;
    const applied = calibration ? calibrationFromRecord(calibration) : null;
    const heightSelection = applied ? {
      heightCorrectionMode: "pressure_calibrated" as const,
      calibration: applied,
    } : undefined;
    const result = evaluateDiamondFlight(flight, { ...input, heightSelection, coreVersion: evaluationCoreVersion });
    lastEvaluation = result;
    worker.postMessage({ id: request.id, data: result });
  } catch (error) {
    worker.postMessage({ id: request.id, error: error instanceof Error ? error.message : String(error) });
  }
};
