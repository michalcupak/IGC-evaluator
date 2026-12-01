import type { Page } from "@playwright/test";
import { blockMapServices, eventRow, expect, flightNavigation, openEventProposals, test } from "./fixtures.js";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { newDraft, emptyCell, sealCalibrationRecord } from "../../dist/calibration-record.js";

const flight = "references/flight/559vfap1.igc";
const scan = "references/flight/calibration-FAP-2023.pdf";

async function upload(page: Page, button: string, path: string | { name: string; mimeType: string; buffer: Buffer }) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: button, exact: true }).click();
  await (await chooser).setFiles(path);
}

async function save(page: Page, button: string) {
  const completed = page.waitForEvent("download");
  await page.getByRole("button", { name: button, exact: true }).click();
  const file = await completed;
  const path = await file.path();
  return { name: file.suggestedFilename(), bytes: await readFile(path!) };
}

test("referenční let lze projít a uloženou revizi zobrazit bez přepočtu", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await upload(page, "Vybrat IGC", flight);
  await expect(page.getByRole("heading", { name: "559vfap1.igc", exact: true })).toBeVisible();
  const correction = page.getByRole("checkbox", { name: "Použít kalibrační korekci výšek" });
  await expect(correction).not.toBeChecked();
  await expect(correction).toBeDisabled();

  await openEventProposals(page, "Vypnutí");
  const logger = page.locator(".candidate").filter({ hasText: "Začátek bezmotorového letu z loggeru" });
  const confirm = logger.getByRole("button", { name: "Potvrdit", exact: true });
  const proposalBox = (await logger.boundingBox())!;
  const confirmBox = (await confirm.boundingBox())!;
  expect(proposalBox.x + proposalBox.width - (confirmBox.x + confirmBox.width)).toBeCloseTo(10, 0);
  await logger.getByRole("button", { name: /08:59:02/ }).click();
  await expect(page.locator(".profile-readout")).toContainText("08:59:02");
  await expect(page.locator(".map-scale")).toHaveText(/1\s*:\s*20\s*000/);
  const proposals = page.locator(".event-proposals").filter({ has: logger });
  await proposals.getByText("Okolní fixy manévru", { exact: true }).first().click();
  await expect(proposals.getByRole("columnheader", { name: "Směr °" })).toBeVisible();
  await confirm.click();
  await expect(eventRow(page, "Vypnutí").getByRole("button", { name: /^Návrhy/ })).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".event-table")).toContainText("Potvrzeno");
  const identification = page.locator(".metric-strip > div").first();
  await expect(identification).toContainText("Vit Prokop");
  await expect(identification.locator("strong").filter({ hasText: "OK-7320" })).toBeVisible();
  await expect(identification).toContainText("· PD · VentusC/17m");
  await expect(page.getByRole("heading", { name: "Hodnocená trať", exact: true })).toHaveCount(0);
  await flightNavigation(page, "Výstupy").click();
  const excel = page.getByRole("region", { name: "Export do Excelu" });
  await excel.getByText("Trať pro Excel", { exact: true }).click();
  await expect(excel).toContainText("510,081 km");
  await excel.getByText(/^Startovní páska · \d+ průletů$/).click();
  await excel.getByRole("button", { name: /^09:04:14/ }).click();
  await expect(flightNavigation(page, "Hodnocení letu")).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".profile-readout")).toContainText("09:04:14.340 UTC");
  await page.locator(".event-table").getByRole("button", { name: /^Cílová páska/ }).click();
  await expect(page.locator(".profile-readout")).toContainText("15:15:05.435 UTC");
  await page.locator(".event-table").getByRole("button", { name: /^Startovní páska/ }).click();
  await expect(page.locator(".map-scale")).toHaveText(/1\s*:\s*20\s*000/);
  await expect(page.getByRole("slider", { name: "Časová osa celého letu" }))
    .toHaveAttribute("aria-description", /Výřez 08:56:44–09:11:44 UTC/);
  await expect(page.locator(".profile-point")).toContainText("Interpolovaný průlet");
  await expect(page.getByRole("button", { name: "Označit událost" })).toBeDisabled();
  await page.getByText("Původní B-záznamy", { exact: true }).click();
  await expect(page.locator(".profile-source code")).toHaveCount(2);
  await expect(page.locator(".profile-panel")).toContainText("Přiblížený úsek");
  await page.getByRole("button", { name: "Následující fix" }).click();
  await expect(page.locator(".profile-point")).toContainText("Zaznamenaný fix");

  const written = await save(page, "Uložit hodnocení");
  const raw = JSON.parse(String(written.bytes));
  expect(raw.heightCorrectionMode).toBe("pressure_raw");
  expect(raw.igc.sha256).toBe(createHash("sha256").update(await readFile(flight)).digest("hex"));
  expect(raw.claims[0].course.selected.start.evidence.kind).toBe("interpolated");
  await upload(page, "Otevřít hodnocení", {
    name: written.name, mimeType: "application/json", buffer: written.bytes,
  });
  await expect(page.getByText(/Uložená revize 2 z/)).toBeVisible();
  expect(await save(page, "Uložit hodnocení")).toEqual(written);
  expect(errors).toEqual([]);
});

test("interpolovaný průlet bez data letu má na ose čas UTC", async ({ page }) => {
  await page.goto("/");
  const original = await readFile(flight, "latin1");
  const undated = original.replace(/^HFDTE[^\r\n]*\r?\n/m, "");
  await upload(page, "Vybrat IGC", { name: "bez-data.igc", mimeType: "application/octet-stream", buffer: Buffer.from(undated, "latin1") });
  await page.getByRole("slider", { name: "Časová osa celého letu" }).press("ArrowRight");
  await page.getByRole("button", { name: "Označit událost" }).click();
  await page.getByRole("button", { name: "Nastavit vypnutí", exact: true }).click();
  await page.locator(".event-table").getByRole("button", { name: /^Startovní páska/ }).click();
  await expect(page.locator(".profile-source")).toContainText("Interpolovaný průlet");
  const clock = /\d{2}:\d{2}:\d{2}\.\d{3} UTC/;
  await expect(page.locator(".profile-readout")).toContainText(clock);
  await expect(page.getByRole("slider", { name: "Časová osa celého letu" }))
    .toHaveAttribute("aria-description", new RegExp("Vybraný čas " + clock.source + "$"));
});

test("FAP se čte lokálně a potvrzený přepis lze obnovit a použít", async ({ page, browser }) => {
  const remote: string[] = [];
  await page.context().route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.protocol.startsWith("http") && url.hostname !== "127.0.0.1") {
      remote.push(url.href);
      return route.abort();
    }
    return route.continue();
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Kalibrace", exact: true }).click();
  await upload(page, "Načíst PDF nebo obrázek", scan);
  await expect(page.getByLabel("Náhled kalibračního dokladu")).toBeVisible();
  const originalPanel = page.locator(".calibration-original");
  await originalPanel.getByRole("button", { name: "Celá obrazovka", exact: true }).click();
  await expect(originalPanel.getByRole("button", { name: "Ukončit celou obrazovku" })).toBeVisible();
  await originalPanel.getByRole("button", { name: "Ukončit celou obrazovku" }).click();
  await page.getByRole("button", { name: "Otočit o 90°", exact: true }).click();
  await page.getByRole("button", { name: "Přečíst tabulku", exact: true }).click();
  await expect(page.getByText(/Návrh obsahuje/)).toBeVisible({ timeout: 30_000 });
  const fixture = JSON.parse(await readFile("fixtures/calibration-FAP-2023.json", "utf8"));
  await expect(page.locator(".editable-table tbody tr")).toHaveCount(fixture.rows.length);
  const edits: { row: number; column: number; original: string }[] = [];
  for (const [index, row] of fixture.rows.entries()) {
    for (const [column, value] of [row.indicated, row.etalon, row.correction].entries()) {
      const cell = page.getByLabel("Řádek " + (index + 1) + ", sloupec " + (column + 1), { exact: true });
      const proposed = await cell.inputValue();
      if (!new RegExp("^" + value + "\\s*m?$").test(proposed)) {
        // Simulate checking this cell against the independently verified transcription.
        edits.push({ row: index, column, original: proposed });
        await cell.fill(String(value) + "m");
      }
    }
  }
  expect(edits.length).toBeLessThanOrEqual(6);
  await page.getByLabel("Výrobce", { exact: true }).fill(fixture.manufacturer);
  await page.getByLabel("Model", { exact: true }).fill(fixture.model);
  await page.getByLabel("IGC ID", { exact: true }).fill(fixture.igc_device_id);
  await page.getByLabel("Sériové číslo", { exact: true }).fill(fixture.serial);
  await page.getByLabel("Datum kalibrace", { exact: true }).fill(fixture.date);
  await page.getByLabel("Potvrdil(a)", { exact: true }).fill("Referenční ověření");
  await page.getByRole("checkbox", { name: /Ověřil\(a\) jsem/ }).check();
  await page.getByRole("button", { name: "Potvrdit a uložit" }).click();
  await expect(page.getByText("Přepis byl potvrzen a uložen do knihovny.")).toBeVisible();
  await expect(page.getByText(/12 řádků.*originál přiložen/)).toBeVisible();
  const curve = page.getByRole("region", { name: "Kalibrační křivka" });
  await expect(curve.getByRole("img")).toBeVisible();
  await curve.getByRole("button", { name: "Celá obrazovka", exact: true }).click();
  await expect(curve.getByRole("button", { name: "Ukončit celou obrazovku" })).toBeVisible();
  await curve.getByRole("button", { name: "Ukončit celou obrazovku" }).click();
  const backup = await save(page, "Záloha JSON");
  const original = await save(page, "Originál");
  expect(original.bytes).toEqual(await readFile(scan));
  const confirmed = JSON.parse(String(backup.bytes));
  expect(confirmed.source.sha256).toBe(fixture.source_sha256);
  expect(confirmed.metres).toEqual(fixture.rows.map(({ indicated, etalon }: { indicated: number; etalon: number }) => ({ indicated, etalon })));
  for (const edit of edits) {
    expect(confirmed.rows[edit.row][edit.column].previous).toContain(edit.original);
    expect(confirmed.rows[edit.row][edit.column].origin.method).toBe("ocr");
  }

  const restored = await browser.newPage({ baseURL: new URL(page.url()).origin });
  await blockMapServices(restored.context());
  try {
    await restored.goto("/");
    await restored.getByRole("button", { name: "Kalibrace", exact: true }).click();
    await upload(restored, "Načíst JSON", { name: backup.name, mimeType: "application/json", buffer: backup.bytes });
    await expect(restored.getByText(/12 řádků.*originál chybí/)).toBeVisible();
    await upload(restored, "Připojit originál", scan);
    await expect(restored.getByText(/12 řádků.*originál přiložen/)).toBeVisible();

    await restored.getByRole("button", { name: "Hodnocení letu", exact: true }).click();
    await upload(restored, "Vybrat IGC", flight);
    const correction = restored.getByRole("checkbox", { name: "Použít kalibrační korekci výšek" });
    await expect(correction).not.toBeChecked();
    const choice = restored.getByLabel("Potvrzená kalibrace", { exact: true });
    await choice.selectOption({ label: "LXNAV LX9050PF · FAP · 2023-02-17 · rev. 1" });
    await expect(correction).not.toBeChecked();
    const raw = JSON.parse(String((await save(restored, "Uložit hodnocení")).bytes));
    await correction.click();
    await expect(restored.getByText("Kalibrovaná tlaková výška", { exact: true })).toBeVisible();
    const calibrated = await save(restored, "Uložit hodnocení");
    const snapshot = JSON.parse(String(calibrated.bytes));
    expect(raw.appliedCalibrationRef).toBeNull();
    expect(raw.availableCalibrationRef).toEqual(snapshot.appliedCalibrationRef);
    expect(snapshot.heightCorrectionMode).toBe("pressure_calibrated");
    expect(snapshot.statistics.heights.maximum[0].pressureCalibratedM).not.toBeNull();
    await correction.click();
    await expect(correction).not.toBeChecked();
    await upload(restored, "Otevřít hodnocení", {
      name: calibrated.name, mimeType: "application/json", buffer: calibrated.bytes,
    });
    await expect(correction).toBeChecked();
  } finally {
    await restored.close();
  }
  expect(remote).toEqual([]);
});

test("textová vrstva PDF a náhledy JPG a PNG se zpracují ze souboru", async ({ page, browser }) => {
  const document = await browser.newPage();
  let pdf: Buffer;
  let png: Buffer;
  try {
    await document.setContent(
      '<table style="border-collapse:collapse;font:24px sans-serif">' +
      '<thead><tr><th style="width:170px">Indicated</th><th style="width:170px">Etalon</th></tr></thead>' +
      '<tbody><tr><td>10m</td><td>12m</td></tr><tr><td>498m</td><td>500m</td></tr></tbody></table>' +
      '<table style="break-before:page;border-collapse:collapse;font:24px sans-serif">' +
      '<thead><tr><th style="width:170px">Indicated</th><th style="width:170px">Etalon</th></tr></thead>' +
      '<tbody><tr><td>800m</td><td>802m</td></tr></tbody></table>' +
      '<table style="break-before:page;border-collapse:collapse;font:24px sans-serif">' +
      '<thead><tr><th style="width:170px">Indicated (ft)</th><th style="width:170px">Etalon (ft)</th></tr></thead>' +
      '<tbody><tr><td>4000</td><td>4100</td></tr></tbody></table>',
    );
    pdf = await document.pdf();
    png = await document.locator("table").first().screenshot({ type: "png" });
  } finally {
    await document.close();
  }
  await page.goto("/");
  await page.getByRole("button", { name: "Kalibrace", exact: true }).click();
  await upload(page, "Načíst PDF nebo obrázek", { name: "textova-tabulka.pdf", mimeType: "application/pdf", buffer: pdf });
  await page.getByRole("button", { name: "Přečíst tabulku", exact: true }).click();
  await expect(page.getByText(/Návrh obsahuje 2 řádků/)).toBeVisible();
  const first = page.getByLabel("Řádek 1, sloupec 1");
  await expect(first).toHaveValue("10m");
  await expect(first).toHaveAttribute("title", "Zdroj · str. 1 · 10m");
  await page.getByRole("button", { name: "›", exact: true }).click();
  await expect(page.getByText("Strana 2 / 3")).toBeVisible();
  await page.getByRole("button", { name: "Přečíst tabulku", exact: true }).click();
  await expect(page.locator(".editable-table tbody tr")).toHaveCount(3);
  await expect(first).toHaveValue("10m");
  await expect(page.getByLabel("Řádek 3, sloupec 1")).toHaveAttribute("title", "Zdroj · str. 2 · 800m");
  await page.getByRole("button", { name: "›", exact: true }).click();
  await expect(page.getByText("Strana 3 / 3")).toBeVisible();
  await page.getByRole("button", { name: "Přečíst tabulku", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Jednotky na stránce neodpovídají návrhu.");
  await expect(page.locator(".editable-table tbody tr")).toHaveCount(3);
  await upload(page, "Načíst PDF nebo obrázek", "references/cases/stribro_50km_1000m/kalibracni_krivka_31D_2021.jpg");
  await expect(page.getByLabel("Náhled kalibračního dokladu")).toBeVisible();
  await upload(page, "Načíst PDF nebo obrázek", { name: "tabulka.png", mimeType: "image/png", buffer: png });
  await expect(page.getByLabel("Náhled kalibračního dokladu")).toBeVisible();
  await page.getByRole("button", { name: "Vybrat výřez tabulky" }).click();
  await expect(page.getByText(/Přetažením označte/)).toBeVisible();
});

test("archivy se stejným číslem revize zachovají vlastní kalibraci a důkazy", async ({ page, browser, baseURL }) => {
  const metres = [{ indicated: 0, etalon: 0 }, { indicated: 12_000, etalon: 12_000 }];
  const source = { name: "rucni-doklad.txt", type: "text/plain",
    sha256: createHash("sha256").update("Testovací ruční doklad").digest("hex") };
  const draft = newDraft("spolecny-zaklad", source);
  const base = await sealCalibrationRecord({
    ...draft, source, schemaVersion: 2, status: "confirmed", confirmedBy: "Test",
    confirmedAt: "2026-11-22T12:00:00.000Z",
    manufacturer: "LXNAV", model: "LX9050PF", deviceId: "FAP", serial: "19825", date: "2023-02-17",
    columns: draft.columns.map((column: (typeof draft.columns)[number]) => ({ ...column, unit: "m" })),
    rows: metres.map(({ indicated, etalon }) => [emptyCell(String(indicated)), emptyCell(String(etalon))]),
    metres,
  });
  const other = await browser.newPage({ baseURL });
  await blockMapServices(other.context());
  try {
    for (const [workspace, difference] of [[page, 100], [other, 500]] as const) {
      await workspace.goto("/");
      await workspace.getByRole("button", { name: "Kalibrace", exact: true }).click();
      await upload(workspace, "Načíst JSON", {
        name: "kalibrace.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(base)),
      });
      await workspace.getByRole("button", { name: "Nová revize", exact: true }).click();
      await workspace.getByLabel("Řádek 1, sloupec 2", { exact: true }).fill(String(difference));
      await workspace.getByLabel("Řádek 2, sloupec 2", { exact: true }).fill(String(12_000 + difference));
      await workspace.getByLabel("Potvrdil(a)").fill("Test");
      await workspace.getByRole("checkbox", { name: /Ověřil\(a\) jsem/ }).check();
      await workspace.getByRole("button", { name: "Potvrdit a uložit" }).click();
      await expect(workspace.getByText("Přepis byl potvrzen a uložen do knihovny.")).toBeVisible();
    }
    const firstRev2 = page.locator(".library-entry").filter({ hasText: "rev. 2" });
    const savedCalibration = page.waitForEvent("download");
    await firstRev2.getByRole("button", { name: "Záloha JSON" }).click();
    const calibrationFile = await savedCalibration;
    const calibrationBytes = await readFile((await calibrationFile.path())!);
    for (const workspace of [page, other]) {
      await workspace.getByRole("button", { name: "Hodnocení letu", exact: true }).click();
      await upload(workspace, "Vybrat IGC", flight);
      await expect(workspace.getByRole("heading", { name: "559vfap1.igc", exact: true })).toBeVisible();
    }
    const sharedEvaluation = await save(page, "Uložit hodnocení");
    await upload(other, "Otevřít hodnocení", {
      name: sharedEvaluation.name, mimeType: "application/json", buffer: sharedEvaluation.bytes,
    });
    await expect(other.getByText(/Uložená revize 1 z/)).toBeVisible();
    await other.getByLabel("Potvrzená kalibrace", { exact: true }).selectOption({ label: "LXNAV LX9050PF · FAP · 2023-02-17 · rev. 2" });
    await other.getByRole("checkbox", { name: /Použít kalibrační korekci/ }).click();
    await expect(other.getByText("Kalibrovaná tlaková výška", { exact: true })).toBeVisible();
    const otherEvaluation = await save(other, "Uložit hodnocení");
    const otherArchived = JSON.parse(String(otherEvaluation.bytes));

    await page.getByLabel("Potvrzená kalibrace", { exact: true }).selectOption({ label: "LXNAV LX9050PF · FAP · 2023-02-17 · rev. 2" });
    await page.getByRole("checkbox", { name: /Použít kalibrační korekci/ }).click();
    await expect(page.getByText("Kalibrovaná tlaková výška", { exact: true })).toBeVisible();
    const written = await save(page, "Uložit hodnocení");
    const archived = JSON.parse(String(written.bytes));
    expect(otherArchived.id).toBe(archived.id);
    expect(otherArchived.revision).toBe(archived.revision);
    expect(archived.appliedCalibrationRef.calibrationSha256).toBe(JSON.parse(String(calibrationBytes)).calibrationSha256);
    expect(otherArchived.appliedCalibrationRef.calibrationSha256).not.toBe(archived.appliedCalibrationRef.calibrationSha256);
    await upload(other, "Otevřít hodnocení", { name: written.name, mimeType: "application/json", buffer: written.bytes });
    const missing = other.getByText(/Použitá revize kalibrace chybí/);
    await expect(missing).toBeVisible();
    await other.getByRole("button", { name: "Konec úseku", exact: true }).click();
    const end = archived.eventProposals.end[0].evidence;
    const expected = new Intl.NumberFormat("cs", { maximumFractionDigits: 2 }).format(end.pressureRawM + 100);
    await expect(other.locator(".profile-readout div").filter({ hasText: "Kalibrovaná" })).toContainText(expected + " m");

    await other.getByRole("button", { name: "Kalibrace", exact: true }).click();
    await upload(other, "Načíst JSON", { name: calibrationFile.suggestedFilename(), mimeType: "application/json", buffer: calibrationBytes });
    await expect(other.locator(".library-entry").filter({ hasText: "rev. 2" })).toHaveCount(2);
    await other.getByRole("button", { name: "Hodnocení letu", exact: true }).click();
    await expect(missing).toHaveCount(0);
    const selectedHeight = other.locator(".profile-readout div").filter({ hasText: "Kalibrovaná" });
    await expect(selectedHeight).toContainText(expected + " m");
    await expect(other.locator(".profile-panel")).toContainText("Přiblížený úsek");

    await upload(other, "Otevřít hodnocení", {
      name: otherEvaluation.name, mimeType: "application/json", buffer: otherEvaluation.bytes,
    });
    await expect(other.getByLabel("Potvrzená kalibrace", { exact: true }))
      .toHaveValue(otherArchived.appliedCalibrationRef.calibrationSha256);
    await expect(selectedHeight).not.toContainText(expected + " m");
    await expect(other.locator(".profile-panel")).toContainText("Celý záznam");
    await other.getByRole("button", { name: "Konec úseku", exact: true }).click();
    const otherEnd = otherArchived.eventProposals.end[0].evidence.pressureCalibratedM;
    expect(otherEnd - end.pressureCalibratedM).toBeCloseTo(400);
    await expect(selectedHeight).toContainText(new Intl.NumberFormat("cs", { maximumFractionDigits: 2 }).format(otherEnd) + " m");
  } finally {
    await other.close();
  }
});
