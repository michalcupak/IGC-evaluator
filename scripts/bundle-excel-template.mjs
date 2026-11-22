import { mkdir, readFile, writeFile } from "node:fs/promises";
import { templateFileName, templateSpec, validateRelease } from "../dist/excel-template.js";

const original = new URL("../references/excel/" + templateFileName, import.meta.url);
const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const template = await readFile(original);
const manifest = await validateRelease(template, { appVersion: packageJson.version, ...templateSpec });
const directory = new URL("../dist/assets/", import.meta.url);

await mkdir(directory, { recursive: true });
await writeFile(new URL(templateFileName, directory), template);
await writeFile(new URL("release.json", directory), JSON.stringify(manifest, null, 2) + "\n");
