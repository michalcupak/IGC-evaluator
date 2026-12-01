import type { CalibrationRecord } from "../../src/calibration-record.js";
import type { EvaluationSnapshot } from "../../src/evaluation.js";
import type { EvaluationWorkbook } from "../../src/excel-evaluation.js";
import type { PerformancePreview } from "../../src/performance-preview.js";
import type { FlightReport } from "../../src/report-pdf.js";
import type { FlightData, Recalculation, Reply, ReportRequest, Request, Response, WorkbookRequest } from "./flight-worker.js";

export class FlightEngine {
  private readonly worker = new Worker(new URL("./flight-worker.ts", import.meta.url), { type: "module" });
  private id = 0;

  async import(file: File): Promise<FlightData> {
    const bytes = await file.arrayBuffer();
    return await this.request({ kind: "import", bytes }, [bytes]) as FlightData;
  }

  async evaluate(input: Recalculation): Promise<EvaluationSnapshot> {
    return await this.request({ kind: "evaluate", input }) as EvaluationSnapshot;
  }

  async preview(result: EvaluationSnapshot, calibration: CalibrationRecord | null): Promise<PerformancePreview | null> {
    return await this.request({ kind: "preview", result, calibration }) as PerformancePreview | null;
  }

  async workbook(input: WorkbookRequest): Promise<EvaluationWorkbook> {
    return await this.request({ kind: "workbook", input }) as EvaluationWorkbook;
  }

  async report(input: ReportRequest): Promise<FlightReport> {
    return await this.request({ kind: "report", input }) as FlightReport;
  }

  close() {
    this.worker.terminate();
  }

  private request(input: Request, transfer: Transferable[] = []) {
    const id = ++this.id;
    return new Promise<Response>((resolve, reject) => {
      const clean = () => {
        this.worker.removeEventListener("message", message);
        this.worker.removeEventListener("error", error);
      };
      const message = (event: MessageEvent<Reply>) => {
        if (event.data.id !== id) return;
        clean();
        if ("error" in event.data) reject(new Error(event.data.error));
        else resolve(event.data.data);
      };
      const error = () => {
        clean();
        reject(new Error("Výpočetní proces se nepodařilo spustit."));
      };
      this.worker.addEventListener("message", message);
      this.worker.addEventListener("error", error);
      this.worker.postMessage({ ...input, id }, transfer);
    });
  }
}
