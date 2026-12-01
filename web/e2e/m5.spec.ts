import type { Page } from "@playwright/test";
import { eventRow, expect, flightNavigation, openEventProposals, test } from "./fixtures.js";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { strFromU8, unzipSync } from "fflate";
import { calibrationFromDraft, draftFromVerifiedJson, sealCalibrationRecord } from "../../dist/calibration-record.js";

const reference = "references/flight/559vfap1.igc";
const otherFlight = "references/cases/diamant_300km/47jvfap1.igc";

async function upload(page: Page, name: string, input: string | { name: string; mimeType: string; buffer: Buffer }) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name, exact: true }).click();
  await (await chooser).setFiles(input);
}

async function download(page: Page, name: string) {
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name, exact: true }).click();
  const file = await pending;
  return { name: file.suggestedFilename(), bytes: await readFile((await file.path())!) };
}

async function points(page: Page, source: string, takeoff: string, landing: string) {
  await flightNavigation(page, "Výstupy").click();
  const rows = (await readFile(source, "latin1")).split(/\r?\n|\r/).filter((line) => line.startsWith("B"));
  for (const [label, time] of [["Vzlet", takeoff], ["Přistání", landing]]) {
    const index = rows.findIndex((row) => row.startsWith("B" + time));
    expect(index).toBeGreaterThanOrEqual(0);
    await page.getByLabel("Index fixu · " + label).fill(String(index));
  }
  await page.getByRole("button", { name: "Použít indexy" }).click();
}

async function confirmRelease(page: Page) {
  await openEventProposals(page, "Vypnutí");
  const logger = page.locator(".candidate").filter({ hasText: "Začátek bezmotorového letu z loggeru" });
  await logger.getByRole("button", { name: "Potvrdit", exact: true }).click();
  await expect(eventRow(page, "Vypnutí")).toContainText("Potvrzeno", { timeout: 12_000 });
}

test("M5 stáhne oba režimy z hodnocení a oddělí historii i dva různé lety", async ({ page }) => {
  const external: string[] = [];
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "onLine", { get: () => false });
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      private heldPreview: unknown;
      private heldOnce = false;
      override postMessage(message: unknown, transfer?: Transferable[]) {
        const request = message as { kind: string; result?: { revision: number } };
        if (request.kind === "preview" && request.result?.revision === 3 && !this.heldOnce) {
          this.heldOnce = true;
          this.heldPreview = message;
          return;
        }
        if (request.kind === "workbook" && this.heldPreview) {
          super.postMessage(this.heldPreview);
          this.heldPreview = undefined;
        }
        super.postMessage(message, transfer ?? []);
      }
    };
  });
  await page.context().route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.protocol.startsWith("http") && url.hostname !== "127.0.0.1") {
      external.push(url.href);
      return route.abort();
    }
    return route.continue();
  });
  await page.goto("/");
  await upload(page, "Vybrat IGC", reference);
  await expect(page.getByRole("heading", { name: "559vfap1.igc", exact: true })).toBeVisible();
  await confirmRelease(page);
  await points(page, reference, "085559", "152313");
  const report = page.getByRole("region", { name: "Hlášení výkonu", exact: true });
  const reportData = report.getByText("Údaje pro hlášení", { exact: true });
  const reportTakeoff = report.getByLabel("Nadmořská výška místa vzletu (m)");
  const reportLanding = report.getByLabel("Nadmořská výška místa přistání (m)");
  await reportData.click();
  await expect(reportTakeoff).toHaveValue("208");
  await expect(reportLanding).toHaveValue("215");
  await page.getByText("Údaje pro formulář", { exact: true }).click();
  await page.getByRole("region", { name: "Export do Excelu" }).getByLabel("Jméno a příjmení pilota", { exact: true }).fill("Testovací pilot");
  const previewProgress = page.getByText("Dopočítávám události…", { exact: true });
  await expect(previewProgress).toHaveCount(1);
  const raw = await download(page, "Stáhnout XLSX");
  await expect(previewProgress).toHaveCount(0);
  const rawArchive = await download(page, "Uložit hodnocení");
  const saved = JSON.parse(String(rawArchive.bytes));
  expect(saved.heightCorrectionMode).toBe("pressure_raw");
  expect(saved.excelExports).toHaveLength(1);
  expect(saved.selections.performances.rollStartFixIndex).toBe(saved.excelExports[0].inputs.takeoff);
  expect(saved.excelExports[0].workbookSha256).toBe(createHash("sha256").update(raw.bytes).digest("hex"));
  expect(saved.excelExports[0].calculation.correctedDistanceM).toBeCloseTo(510_080.77, 2);
  expect(saved.excelExports[0].exportMappingVersion).toBe("v4-3-5");

  const oldExport = { ...saved.excelExports[0], appVersion: "0.1.0", exportMappingVersion: "v4-3-4" };
  await upload(page, "Otevřít hodnocení", {
    name: rawArchive.name, mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ ...saved, excelExports: [oldExport] })),
  });
  await expect(page.getByText(/Uložená revize 3 z/)).toBeVisible();
  const fixture = JSON.parse(await readFile("fixtures/calibration-FAP-2023.json", "utf8"));
  const draft = draftFromVerifiedJson(fixture, "FAP-M5");
  const source = draft.source!;
  const metres = calibrationFromDraft(draft, source.sha256).rows.map(({ indicated, etalon }) => ({ indicated, etalon }));
  const custom = await sealCalibrationRecord({
    ...draft, source, metres, schemaVersion: 2, status: "confirmed",
    confirmedAt: "2026-11-23T12:00:00.000Z", confirmedBy: "Ověřovací přepis",
  });
  await page.getByRole("button", { name: "Kalibrace", exact: true }).click();
  await upload(page, "Načíst JSON", { name: "kalibrace.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(custom)) });
  await expect(page.getByText(/12 řádků.*originál chybí/)).toBeVisible();
  await page.getByRole("button", { name: "Hodnocení letu", exact: true }).click();
  await page.getByLabel("Potvrzená kalibrace", { exact: true }).selectOption(custom.calibrationSha256);
  await page.getByRole("checkbox", { name: "Použít kalibrační korekci výšek" }).click();
  await expect(page.getByText("Kalibrovaná tlaková výška", { exact: true })).toBeVisible();
  await flightNavigation(page, "Výstupy").click();
  if (!await reportTakeoff.isVisible()) await reportData.click();
  await expect(reportTakeoff).toHaveValue("209.677");
  await expect(reportLanding).toHaveValue("216.734");
  await expect(reportLanding).toHaveAccessibleDescription("Kalibrovaná tlaková výška z fixu");
  const calibrated = await download(page, "Stáhnout XLSX");
  const updated = JSON.parse(String((await download(page, "Uložit hodnocení")).bytes));
  expect(updated.excelExports).toHaveLength(2);
  expect(updated.excelExports[0]).toEqual(oldExport);
  expect(updated.excelExports[1].evaluationRevision).toBe(saved.revision + 1);
  expect(updated.excelExports[1].appliedCalibrationRef.calibrationSha256).toBe(custom.calibrationSha256);
  expect(updated.excelExports[1].workbookSha256).toBe(createHash("sha256").update(calibrated.bytes).digest("hex"));
  const calParts = unzipSync(calibrated.bytes);
  expect(strFromU8(calParts["xl/worksheets/sheet9.xml"])).toContain("Testovací pilot");
  expect(strFromU8(calParts["xl/worksheets/sheet2.xml"])).toContain("<f>Kalib.krivka!W18</f>");

  await upload(page, "Načíst jiný IGC", otherFlight);
  await expect(page.getByRole("heading", { name: "47jvfap1.igc", exact: true })).toBeVisible();
  await confirmRelease(page);
  // These two fix choices are test inputs for the second, smaller IGC.
  await points(page, otherFlight, "093549", "145745");
  const second = await download(page, "Stáhnout XLSX");
  const secondArchive = JSON.parse(String((await download(page, "Uložit hodnocení")).bytes));
  expect(secondArchive.excelExports).toHaveLength(1);
  expect(secondArchive.igc.sha256).not.toBe(saved.igc.sha256);
  const secondParts = unzipSync(second.bytes);
  expect(strFromU8(secondParts["xl/worksheets/sheet9.xml"])).not.toContain("Testovací pilot");
  expect(strFromU8(secondParts["xl/worksheets/sheet3.xml"])).toMatch(/<c r="C13" s="\d+"\/>/);
  expect(strFromU8(secondParts["xl/worksheets/sheet1.xml"])).not.toContain("20250509085902");
  expect(external).toEqual([]);
});

test("nedostupná šablona zadrží jen XLSX", async ({ page }) => {
  await page.context().route("**/excel-assets/template-v4-3.xlsx", (route) => route.abort());
  await page.goto("/");
  await upload(page, "Vybrat IGC", reference);
  await confirmRelease(page);
  await points(page, reference, "085559", "152313");
  await page.getByRole("button", { name: "Stáhnout XLSX" }).click();
  await expect(page.getByRole("alert")).toContainText("Přibalená šablona Excelu");
  const saved = JSON.parse(String((await download(page, "Uložit hodnocení")).bytes));
  expect(saved.claims[0].calculation.correctedDistanceM).toBeCloseTo(510_080.77, 2);
  expect(saved.excelExports).toBeUndefined();
});

test("neplatný exportní fix nezneplatní archiv hodnocení", async ({ page }) => {
  await page.goto("/");
  await upload(page, "Vybrat IGC", reference);
  await expect(page.getByRole("heading", { name: "559vfap1.igc", exact: true })).toBeVisible();
  await flightNavigation(page, "Výstupy").click();
  const takeoff = page.getByLabel("Index fixu · Vzlet", { exact: true });
  await takeoff.fill("-1");
  const archive = await download(page, "Uložit hodnocení");
  const saved = JSON.parse(String(archive.bytes));
  expect(saved.excelInputs?.takeoff ?? null).toBeNull();
  await upload(page, "Otevřít hodnocení", {
    name: archive.name, mimeType: "application/json", buffer: Buffer.from(JSON.stringify({
      ...saved, excelInputs: { takeoff: -1, landing: null, administration: {} },
    })),
  });
  await expect(page.getByText(/Uložená revize 1 z/)).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("index fixu vzletu nebo přistání od nuly");
  await flightNavigation(page, "Hodnocení letu").click();
  await expect(page.getByRole("heading", { name: "Barogram", exact: true })).toBeVisible();
  await flightNavigation(page, "Výstupy").click();
  await expect(takeoff).toHaveValue("");
  await takeoff.pressSequentially("123", { delay: 90 });
  await expect(takeoff).toHaveValue("123");
  await expect(page.getByRole("button", { name: "Stáhnout XLSX" })).toBeDisabled();
  await page.getByRole("button", { name: "Použít indexy" }).click();
  await expect(page.getByRole("dialog", { name: "Zpracování letu" })).toBeHidden({ timeout: 15_000 });
  await expect(page.getByRole("alert")).toHaveCount(0);
  const repaired = JSON.parse(String((await download(page, "Uložit hodnocení")).bytes));
  expect(repaired.excelInputs.takeoff).toBe(123);
  expect(repaired.id).toBe(saved.id);

  await upload(page, "Otevřít hodnocení", {
    name: archive.name, mimeType: "application/json", buffer: Buffer.from(JSON.stringify({
      ...saved, excelInputs: { takeoff: 2, landing: null, administration: {} },
    })),
  });
  await expect(takeoff).toHaveValue("");
  await expect(page.locator("#excel-export")).toContainText("Ve starším hodnocení byl pro Vzlet zvolen fix #2");
  await takeoff.fill("2");
  await takeoff.press("Enter");
  const confirmed = JSON.parse(String((await download(page, "Uložit hodnocení")).bytes));
  expect(confirmed.selections.performances.rollStartFixIndex).toBe(2);
});
