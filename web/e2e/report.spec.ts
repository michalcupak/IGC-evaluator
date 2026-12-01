import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, flightNavigation, openEventProposals, test } from "./fixtures.js";

const app = JSON.parse(await readFile("package.json", "utf8")) as { version: string; appUpdatedAt: string };

test("verze v patičce otevírá přehled vydání a změn", async ({ page }) => {
  await page.goto("/");
  const footer = page.getByRole("contentinfo");
  const version = footer.getByRole("button", { name: "Verze v" + app.version, exact: true });
  const updated = footer.getByText(/^Aktualizováno/).locator("time");
  await expect(updated).toHaveAttribute("datetime", app.appUpdatedAt);
  const displayedDate = await updated.innerText();
  await version.click();
  const notes = page.getByRole("dialog", { name: "Přehled změn" });
  await expect(notes.getByRole("heading", { level: 3 })).toHaveText(["v" + app.version, "v0.3.0", "v0.2.0", "v0.1.0"]);
  await expect(notes.locator("time").first()).toHaveAttribute("datetime", app.appUpdatedAt);
  await expect(notes.locator("time")).toHaveText([displayedDate, "1. prosince 2026", "23. listopadu 2026", "22. listopadu 2026"]);
  await expect(notes.getByText(/Nabídka Vybraný důkaz/)).toBeVisible();
  await expect(notes.getByText(/PDF hlášení pro rozhodčího/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(notes).toBeHidden();
  await expect(version).toBeFocused();
  await version.click();
  await notes.getByRole("button", { name: "Zavřít" }).click();
  await expect(notes).toBeHidden();
});

test("více podmínek má společné PDF, náhled a obnovitelné hlášení", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto("/");
  await expect(flightNavigation(page, "Výstupy")).toBeDisabled();
  const chooseFlight = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Vybrat IGC", exact: true }).click();
  await (await chooseFlight).setFiles("references/flight/559vfap1.igc");
  await expect(page.getByRole("button", { name: "Uložit hodnocení", exact: true })).toBeEnabled();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(page.getByLabel("Tabulka událostí")).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
  const report = page.getByRole("region", { name: "Hlášení výkonu", exact: true });
  const pilot = report.getByLabel("Jméno a příjmení pilota");
  const takeoff = report.getByLabel("Datum a čas vzletu (UTC)", { exact: true });
  const landing = report.getByLabel("Datum a čas přistání (UTC)", { exact: true });
  await expect(page.locator(".flight-evidence-panel")).toHaveCSS("margin-top", "16px");
  await flightNavigation(page, "Výstupy").click();
  await report.getByText("Údaje pro hlášení", { exact: true }).click();
  await expect(pilot).toHaveValue("Vit Prokop");
  await expect(report.getByRole("group", { name: "Vzlet a vlek" })).toBeVisible();
  await expect(takeoff).toHaveValue("");
  await expect(landing).toHaveValue("");
  await pilot.fill("Jiří Černý");
  await flightNavigation(page, "Hodnocení letu").click();

  await openEventProposals(page, "Vypnutí");
  await page.locator(".candidate").filter({ hasText: "Začátek bezmotorového letu z loggeru" })
    .getByRole("button", { name: "Potvrdit", exact: true }).click();
  await expect(page.getByLabel("Tabulka událostí")).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
  for (const [event, note] of [["Začátek rozjezdu", "Po delším stání"], ["Přistání", "Začátek dojezdu"]]) {
    await openEventProposals(page, event!);
    await page.locator(".candidate").filter({ hasText: note! }).getByRole("button", { name: "Potvrdit", exact: true }).click();
    await expect(page.getByLabel("Tabulka událostí")).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
  }

  const performance = page.getByRole("region", { name: "Přehled výkonů" });
  for (const name of ["Stříbrné převýšení", "Diamant na vzdálenost"]) {
    const button = performance.getByRole("button", { name, exact: true });
    await button.click();
    const id = (await button.getAttribute("aria-controls"))!;
    await performance.locator(`[id="${id}"]`).getByRole("checkbox", { name: "Zahrnout do hlášení", exact: true }).check();
  }

  await expect(report).toBeHidden();
  await performance.getByRole("button", { name: "Otevřít hlášení", exact: true }).first().click();
  await expect(flightNavigation(page, "Výstupy")).toHaveAttribute("aria-current", "page");
  await expect(performance).toBeHidden();
  await expect(report.getByRole("heading", { name: "Stříbrné převýšení" })).toBeVisible();
  await expect(report.getByRole("heading", { name: "Diamant na vzdálenost" })).toBeVisible();
  const choices = report.getByLabel("Důkaz · Diamant na vzdálenost");
  await expect(choices.locator("option").filter({ hasText: /^Deklarace · 3TP · páska → OB1 → OB2 → páska · \d+(,\d+)? km$/ }).first()).toBeAttached();
  for (const label of await choices.locator("option").allTextContents()) expect(label).not.toMatch(/\d{4}-\d{2}-\d{2}|\d{2}:\d{2}|UTC/);
  await expect(takeoff).toHaveValue("2025-05-09T08:55:45");
  await expect(landing).toHaveValue("2025-05-09T15:23:09");
  await expect(report.getByLabel("Doba vleku")).toHaveValue("0:03:17");
  await expect(report.getByLabel("Nadmořská výška místa vzletu (m)")).toHaveValue("213");
  const landingElevation = report.getByLabel("Nadmořská výška místa přistání (m)");
  await expect(landingElevation).toHaveValue("212");
  await expect(landingElevation).toHaveAccessibleDescription("Původní tlaková výška z fixu");
  await expect(pilot).toHaveValue("Jiří Černý");
  const refill = report.getByRole("button", { name: "Doplnit z IGC, událostí a Excelu" });
  await landingElevation.clear();
  await refill.click();
  await expect(landingElevation).toHaveValue("212");
  await expect(pilot).toHaveValue("Jiří Černý");
  await takeoff.fill("2025-05-09T08:56");
  await expect(report.getByLabel("Doba vleku")).toHaveValue("0:03:02");
  await report.getByText(/Kontroly pro rozhodčího/).first().click();
  await report.getByLabel("Kontroloval(a)").first().fill("Zkušební rozhodčí");
  await report.getByLabel("Datum kontroly").first().fill("2026-11-25");
  await report.getByRole("button", { name: "Zapsat kontrolu" }).first().click();
  await report.getByText(/Soubory k předání/).click();
  const attach = page.waitForEvent("filechooser");
  await report.getByRole("button", { name: "Zařadit doklad" }).click();
  await (await attach).setFiles("references/flight/calibration-FAP-2023.pdf");
  await expect(report.getByText(/Kalibrační doklad · calibration-FAP-2023.pdf/)).toBeVisible();

  await report.getByRole("button", { name: "Připravit náhled PDF" }).click();
  const preview = report.getByTitle("Náhled PDF hlášení");
  await expect(preview).toHaveAttribute("src", /^blob:/, { timeout: 15_000 });
  const previewHash = await preview.evaluate(async (frame: HTMLIFrameElement) => {
    const bytes = await (await fetch(frame.src)).arrayBuffer();
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  });
  const download = page.waitForEvent("download");
  await report.getByRole("button", { name: "Stáhnout PDF" }).click();
  const written = await readFile((await (await download).path())!);
  expect(written.subarray(0, 5).toString()).toBe("%PDF-");
  expect(createHash("sha256").update(written).digest("hex")).toBe(previewHash);

  const save = page.waitForEvent("download");
  await page.getByRole("button", { name: "Uložit hodnocení", exact: true }).click();
  const archive = (await (await save).path())!;
  const record = JSON.parse(String(await readFile(archive)));
  expect(record.reportExports).toHaveLength(1);
  expect(record.reportExports[0].appVersion).toBe(app.version);
  expect(record.reportExports[0].pdfSha256).toBe(previewHash);
  expect(record.reportExports[0].draft.fields).toMatchObject({
    takeoffTime: "2025-05-09T08:56", landingTime: "2025-05-09T15:23:09", landingElevation: "212", towDuration: "0:03:02",
  });
  expect(record.reportExports[0].sources.landingElevation).toBe("pressure_raw");
  expect(record.reportDraft.fields).toEqual({ pilot: "Jiří Černý", takeoffTime: "2025-05-09T08:56" });
  expect(record.reportDraft.selections.map(({ claimId }: { claimId: string }) => claimId))
    .toEqual(["silver_height", "diamond_distance"]);
  await page.reload();
  const reload = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Vybrat IGC", exact: true }).click();
  await (await reload).setFiles("references/flight/559vfap1.igc");
  const open = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Otevřít hodnocení", exact: true }).click();
  await (await open).setFiles(archive);
  await flightNavigation(page, "Výstupy").click();
  await expect(report.getByRole("heading", { name: "Stříbrné převýšení" })).toBeVisible();
  await report.getByText("Údaje pro hlášení", { exact: true }).click();
  await expect(report.getByLabel("Jméno a příjmení pilota")).toHaveValue("Jiří Černý");
  await expect(takeoff).toHaveValue("2025-05-09T08:56");
  await expect(landingElevation).toHaveValue("212");
  await expect(report.getByText(/Kontroly pro rozhodčího · 1\//)).toBeVisible();
  await expect(preview).toHaveCount(0);
  await report.getByRole("button", { name: "Připravit náhled PDF" }).click();
  await expect(preview).toHaveAttribute("src", /^blob:/, { timeout: 15_000 });
  expect(pageErrors).toEqual([]);
});
