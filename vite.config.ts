import { cp, mkdir, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const root = fileURLToPath(new URL("./web/", import.meta.url));
const modules = fileURLToPath(new URL("./node_modules/", import.meta.url));

async function prepareDocumentAssets() {
  const target = join(root, "public", "document-assets");
  const ocr = join(target, "ocr");
  await mkdir(ocr, { recursive: true });
  const ocrCore = join(modules, "tesseract.js-core");
  const pdfAssets = ["cmaps", "standard_fonts", "wasm"];
  await Promise.all([
    ...pdfAssets.map((name) => cp(join(modules, "pdfjs-dist", name), join(target, name), { recursive: true })),
    cp(join(modules, "tesseract.js", "dist", "worker.min.js"), join(ocr, "worker.min.js")),
    cp(join(modules, "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz"), join(ocr, "eng.traineddata.gz")),
    ...(await readdir(ocrCore)).filter((name) => /-lstm\.wasm(\.js)?$/.test(name))
      .map((name) => cp(join(ocrCore, name), join(ocr, name))),
  ]);
}

export default defineConfig(async () => {
  await prepareDocumentAssets();
  return {
    root,
    server: { host: "127.0.0.1", fs: { allow: [dirname(root.replace(/\/$/, ""))] } },
    build: { outDir: "../dist/web", emptyOutDir: true },
  };
});
