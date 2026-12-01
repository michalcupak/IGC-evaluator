import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { evaluationTemplateSpec, templateFileName, validateRelease } from "./src/excel-workbook.js";

const root = fileURLToPath(new URL("./web/", import.meta.url));
const modules = fileURLToPath(new URL("./node_modules/", import.meta.url));
const app = JSON.parse(await readFile(new URL("./package.json", import.meta.url), "utf8")) as { version: string; appUpdatedAt: string };

async function prepareExcelAssets() {
  const template = await readFile(new URL("./references/excel/" + templateFileName, import.meta.url));
  const manifest = await validateRelease(template, { appVersion: app.version, ...evaluationTemplateSpec }, evaluationTemplateSpec);
  const target = join(root, "public", "excel-assets");
  await mkdir(target, { recursive: true });
  await Promise.all([
    writeFile(join(target, templateFileName), template),
    writeFile(join(target, "release.json"), JSON.stringify(manifest) + "\n"),
  ]);
}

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

export default defineConfig(async ({ command, isPreview }) => {
  if (!isPreview) {
    const excel = prepareExcelAssets();
    await Promise.all([prepareDocumentAssets(), command === "build" ? excel : excel.catch(() => undefined)]);
  }
  return {
    root,
    base: "/app/igc-evaluator/",
    define: { __IGC_APP_VERSION__: JSON.stringify(app.version), __IGC_APP_UPDATED_AT__: JSON.stringify(app.appUpdatedAt) },
    server: { host: "127.0.0.1", fs: { allow: [dirname(root.replace(/\/$/, ""))] } },
    build: { outDir: "../dist/web", emptyOutDir: true },
  };
});
