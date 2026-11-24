import { eventRow, expect, openEventProposals, test } from "./fixtures.js";
import { readFile } from "node:fs/promises";

test("přehled výkonů propojuje fixy s barogramem a obnovuje volby z JSON", async ({ page }) => {
  await page.goto("/");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Vybrat IGC", exact: true }).click();
  await (await chooser).setFiles("references/flight/559vfap1.igc");
  const rules = page.locator(".used-rules");
  await expect(rules).toContainText(/Section 3.*1\. 10\. 2025.*Annex B.*31\. 3\. 2025.*Annex C.*14\. 10\. 2024/);
  await expect(page.getByText("Ověřit místní sadu pravidel", { exact: true })).toHaveCount(0);
  await page.getByText("Dokumenty a věcné kontroly", { exact: true }).click();
  await expect(page.getByText("SC3B-AL15 · Edition 3, amendments 1–15", { exact: true })).toBeVisible();
  const panel = page.getByRole("region", { name: "Přehled výkonů" });
  const silver = panel.getByRole("row").filter({ hasText: "Stříbrná vzdálenost" });
  const height = panel.getByRole("row").filter({ hasText: "Stříbrné převýšení" });
  await expect(silver).toContainText("Nerozhodnuto");
  await page.getByRole("button", { name: "Začátek rozjezdu zde", exact: true }).click();
  await expect(eventRow(page, "Začátek rozjezdu")).toContainText("Ruční volba");
  await expect(page.getByLabel("Index fixu · Vzlet")).toHaveValue("0");
  await openEventProposals(page, "Vypnutí");
  const logger = page.locator(".candidate").filter({ hasText: "Začátek bezmotorového letu z loggeru" });
  await logger.getByRole("button", { name: "Potvrdit", exact: true }).click();
  await expect(height).toContainText("Číselný limit dosažen ve výpočtu.");
  await logger.getByRole("button", { name: /08:59:02/ }).click();
  const releaseIndex = await page.getByRole("slider", { name: "Posun po fixech" }).inputValue();
  const rollInput = page.getByLabel("Index fixu · Vzlet");
  await rollInput.fill(releaseIndex);
  await page.getByRole("button", { name: "Použít indexy" }).click();
  await expect(page.getByRole("alert")).toContainText("Začátek rozjezdu musí předcházet vypnutí.");
  await expect(rollInput).toHaveValue("0");
  await height.getByText("Stříbrné převýšení", { exact: true }).click();
  await height.getByRole("button", { name: /Dolní bod převýšení/ }).click();
  await expect(page.locator(".profile-panel")).toContainText("Přiblížený úsek");
  await expect(page.locator(".fix-panel")).toContainText("Zaznamenaný fix");

  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Uložit hodnocení", exact: true }).click();
  const saved = await downloading;
  const buffer = await readFile((await saved.path())!);
  const json = JSON.parse(String(buffer));
  expect(json.rules.policy).toBe("implemented_editions");
  expect(json.rules.documents.map(({ id }: { id: string }) => id)).toEqual(["SC3-2025", "SC3B-AL15", "SC3C-2024a"]);
  expect(json.selections.performances.rollStartFixIndex).toBe(0);
  expect(json.performances.claims).toHaveLength(10);
  expect(json.performances.claims.find(({ id }: { id: string }) => id === "silver_height").points).toHaveLength(2);
  const reopening = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Otevřít hodnocení", exact: true }).click();
  await (await reopening).setFiles({ name: saved.suggestedFilename(), mimeType: "application/json", buffer });
  await expect(page.getByText(/Uložená revize 3 z/)).toBeVisible();
  await expect(eventRow(page, "Začátek rozjezdu")).toContainText("Ruční volba");
  await expect(page.getByLabel("Index fixu · Vzlet")).toHaveValue("0");
  await expect(page.locator("#excel-export")).toContainText("Diamantu na vzdálenost se dvěma OB");
  await page.getByLabel("Index fixu · Přistání").fill("1000");
  await page.getByRole("button", { name: "Použít indexy" }).click();
  await expect(page.locator(".event-table")).toContainText("Přistání");
  const revisedDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Uložit hodnocení", exact: true }).click();
  const revised = JSON.parse(String(await readFile((await (await revisedDownload).path())!)));
  const revisedHeight = revised.performances.claims.find(({ id }: { id: string }) => id === "silver_height");
  const originalHeight = json.performances.claims.find(({ id }: { id: string }) => id === "silver_height");
  expect(revisedHeight.actual).toBeLessThan(originalHeight.actual);
  expect(revisedHeight.searchCoverage.end).toBe("selected_landing");
});

test("archiv s neznámým stavem kalibrace se odmítne a zobrazený let zůstane otevřený", async ({ page }) => {
  await page.goto("/");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Vybrat IGC", exact: true }).click();
  await (await chooser).setFiles("references/flight/559vfap1.igc");
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Uložit hodnocení", exact: true }).click();
  const saved = await downloading;
  const json = JSON.parse(String(await readFile((await saved.path())!)));
  json.performances.claims[0].evidence.calibration.status = "__proto__";

  const reopening = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Otevřít hodnocení", exact: true }).click();
  await (await reopening).setFiles({
    name: "poskozene-hodnoceni.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(json)),
  });
  await expect(page.getByRole("alert")).toContainText("Neplatný uložený přehled výkonů.");
  await expect(page.getByRole("region", { name: "Přehled výkonů" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Barogram", exact: true })).toBeVisible();
});

test("časovaný tlakový fix lze vybrat jako konec úseku", async ({ page }) => {
  await page.goto("/");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Vybrat IGC", exact: true }).click();
  const track = ["ALXVFAP", "HFDTE090525", "HFFTYFRTYPE:LXNAV,LX9050PF",
    "B0800004900000N01600000EA0040000800",
    "B0800304900000N01600000EV00410     ",
    "B0801004900000N01600000EV00420     ",
    "B0801304900000N01600000EA0043000800"];
  await (await chooser).setFiles({ name: "tlakovy-konec.igc", mimeType: "application/octet-stream", buffer: Buffer.from(track.join("\r\n")) });
  await page.getByRole("button", { name: "Nastavit vypnutí", exact: true }).click();
  await expect(page.locator(".event-table")).toContainText("Vypnutí");
  const slider = page.getByRole("slider", { name: "Posun po fixech" });
  await slider.press("End");
  await slider.press("ArrowLeft");
  await expect(page.locator(".fix-heading")).toContainText("08:01:00");
  await expect(page.getByRole("button", { name: "Přistání zde", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Konec úseku zde", exact: true }).click();
  const end = page.locator(".event-table").getByRole("row").filter({ hasText: "Konec úseku" });
  await expect(end).toContainText("08:01:00");
  await expect(page.getByRole("row").filter({ hasText: "Stříbrná vytrvalost" })
    .getByRole("cell", { name: "0:01:00", exact: true })).toBeVisible();

  const landingInput = page.getByLabel("Index fixu · Přistání");
  const apply = page.getByRole("button", { name: "Použít indexy" });
  await landingInput.fill("3");
  await apply.click();
  await expect(eventRow(page, "Přistání")).toContainText("08:01:30");
  await landingInput.fill("2");
  await apply.click();
  await expect(page.getByRole("alert")).toContainText("Přistání vyžaduje časovaný fix s platnou polohou.");
  await expect(landingInput).toHaveValue("3");
  await expect(eventRow(page, "Přistání")).toContainText("08:01:30");
});
