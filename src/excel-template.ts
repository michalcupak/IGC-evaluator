import { readFile } from "node:fs/promises";
import { templateFileName, validateRelease } from "./excel-workbook.js";

export * from "./excel-workbook.js";

export async function readBundledTemplate() {
  const directory = new URL("./assets/", import.meta.url);
  let bytes: Buffer<ArrayBuffer>;
  let manifest: unknown;
  try {
    bytes = await readFile(new URL(templateFileName, directory));
    manifest = JSON.parse(await readFile(new URL("release.json", directory), "utf8"));
  } catch (cause) {
    throw new Error("Přibalená šablona nebo manifest vydání jsou nedostupné. Sestavte aplikaci znovu.", { cause });
  }
  return { bytes, release: await validateRelease(bytes, manifest) };
}
