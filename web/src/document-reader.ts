import { getDocument, GlobalWorkerOptions } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { suggestTable, type TextToken } from "../../src/calibration-table.js";
import type { Rect } from "../../src/calibration-record.js";

GlobalWorkerOptions.workerSrc = workerUrl;
const directory = import.meta.env.BASE_URL + "document-assets/";
const maxSide = 3600;

export type RenderedPage = {
  canvas: HTMLCanvasElement;
  page: number;
  rotation: number;
  tokens: readonly TextToken[];
};

export interface ReadableDocument {
  readonly pages: number;
  render(page: number, rotation: number): Promise<RenderedPage>;
  close(): void;
}

function canvasAt(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(width));
  canvas.height = Math.max(1, Math.ceil(height));
  return canvas;
}

export async function openDocument(blob: Blob): Promise<ReadableDocument> {
  const bytes = await blob.arrayBuffer();
  const signature = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 8));
  const pdf = new TextDecoder().decode(signature).startsWith("%PDF-");
  if (pdf) {
    const loading = getDocument({
      data: new Uint8Array(bytes),
      cMapUrl: directory + "cmaps/", cMapPacked: true,
      standardFontDataUrl: directory + "standard_fonts/", wasmUrl: directory + "wasm/",
      enableXfa: false,
    });
    try {
      const doc = await loading.promise;
      return {
        pages: doc.numPages,
        async render(page, rotation) {
          const selected = await doc.getPage(page);
          const angle = (selected.rotate + rotation) % 360;
          const base = selected.getViewport({ scale: 1, rotation: angle });
          const scale = maxSide / Math.max(base.width, base.height);
          const viewport = selected.getViewport({ scale, rotation: angle });
          const canvas = canvasAt(viewport.width, viewport.height);
          const [content] = await Promise.all([
            selected.getTextContent(),
            selected.render({ canvas, viewport }).promise,
          ]);
          const tokens = content.items.flatMap((item): TextToken[] => {
            if (!("str" in item) || !item.str.trim()) return [];
            const x = item.transform[4] as number;
            const y = item.transform[5] as number;
            const p = viewport.convertToViewportPoint(x, y);
            const q = viewport.convertToViewportPoint(x + item.width, y + item.height);
            const left = Math.min(p[0]!, q[0]!) / canvas.width;
            const top = Math.min(p[1]!, q[1]!) / canvas.height;
            const width = Math.abs(p[0]! - q[0]!) / canvas.width;
            const height = Math.abs(p[1]! - q[1]!) / canvas.height;
            const fragments = [...item.str.matchAll(/\S+/g)];
            return fragments.map(({ 0: text, index }) => ({
              text, rect: [left + index / item.str.length * width, top, text.length / item.str.length * width, height],
            }));
          });
          return { canvas, page, rotation, tokens };
        },
        close: () => { void loading.destroy(); },
      };
    } catch (error) {
      await loading.destroy();
      throw error;
    }
  }

  const png = signature[0] === 0x89 && signature[1] === 0x50;
  const jpg = signature[0] === 0xff && signature[1] === 0xd8;
  if (!png && !jpg) throw new Error("Vyberte soubor PDF, JPG nebo PNG.");
  const bitmap = await createImageBitmap(new Blob([bytes], { type: png ? "image/png" : "image/jpeg" }));
  return {
    pages: 1,
    async render(page, rotation) {
      const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
      const width = bitmap.width * scale;
      const height = bitmap.height * scale;
      const sideways = rotation === 90 || rotation === 270;
      const canvas = canvasAt(sideways ? height : width, sideways ? width : height);
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(rotation * Math.PI / 180);
      ctx.drawImage(bitmap, -width / 2, -height / 2, width, height);
      return { canvas, page, rotation, tokens: [] };
    },
    close: () => bitmap.close(),
  };
}

function inside(rect: Rect, selection: Rect) {
  const x = rect[0] + rect[2] / 2;
  const y = rect[1] + rect[3] / 2;
  return x >= selection[0] && x <= selection[0] + selection[2] &&
    y >= selection[1] && y <= selection[1] + selection[3];
}

export async function extractTable(page: RenderedPage, selection: Rect | null, progress: (progress: number) => void) {
  const { canvas, page: pageNumber, rotation } = page;
  const sourceLocation = { page: pageNumber, rotation, cropped: selection !== null };
  const fromText = suggestTable(selection ? page.tokens.filter(({ rect }) => inside(rect, selection)) : page.tokens,
    { ...sourceLocation, method: "pdf_text" });
  if (fromText.rows.length) return { ...fromText, method: "pdf_text" as const };

  const { createWorker, OEM, PSM } = await import("tesseract.js");
  const assetUrl = new URL(directory + "ocr/", window.location.href).href;
  let rejectWorker: (reason: Error) => void = () => {};
  const workerError = new Promise<never>((_, reject) => { rejectWorker = reject; });
  const worker = await Promise.race([
    createWorker("eng", OEM.LSTM_ONLY, {
      workerPath: assetUrl + "worker.min.js", workerBlobURL: false,
      corePath: assetUrl, langPath: assetUrl.slice(0, -1),
      logger: (event) => { if (event.status === "recognizing text") progress(event.progress); },
      errorHandler: (error) => rejectWorker(new Error(String(error))),
    }),
    workerError,
  ]);
  try {
    const [x, y, width, height] = selection ?? [0, 0, 1, 1];
    const sample = canvasAt(width * canvas.width, height * canvas.height);
    sample.getContext("2d")!.drawImage(canvas, x * canvas.width, y * canvas.height,
      width * canvas.width, height * canvas.height, 0, 0, sample.width, sample.height);
    await Promise.race([worker.setParameters({
      tessedit_pageseg_mode: selection ? PSM.SINGLE_BLOCK : PSM.SPARSE_TEXT,
      preserve_interword_spaces: "1",
    }), workerError]);
    const { data } = await Promise.race([worker.recognize(sample, {}, { blocks: true }), workerError]);
    const words = (data.blocks ?? []).flatMap((block) => block.paragraphs.flatMap((paragraph) =>
      paragraph.lines.flatMap((line) => line.words.map(({ text, confidence, bbox }): TextToken => ({
        text, confidence,
        rect: [x + bbox.x0 / sample.width * width, y + bbox.y0 / sample.height * height,
          (bbox.x1 - bbox.x0) / sample.width * width, (bbox.y1 - bbox.y0) / sample.height * height],
      })))));
    const found = suggestTable(words, { ...sourceLocation, method: "ocr" });
    return { ...found, identityHint: found.identityHint ?? fromText.identityHint, method: "ocr" as const };
  } finally {
    await worker.terminate();
  }
}
