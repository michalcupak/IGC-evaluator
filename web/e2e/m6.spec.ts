import { eventRow, expect, flightNavigation, openEventProposals, openMarkEvent, test } from "./fixtures.js";
import { readFile } from "node:fs/promises";

test("hlavní výpočet má překryv a dobíhající náhled vlastní stav karet", async ({ page }) => {
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      override postMessage(message: unknown, transfer?: Transferable[]) {
        const kind = (message as { kind: string }).kind;
        if (kind === "evaluate" || kind === "preview") {
          document.documentElement.setAttribute("data-held-" + kind, "");
          window.addEventListener("continue-" + kind, () => {
            document.documentElement.removeAttribute("data-held-" + kind);
            super.postMessage(message, transfer ?? []);
          }, { once: true });
        } else super.postMessage(message, transfer ?? []);
      }
    };
  });
  await page.goto("/");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Vybrat IGC", exact: true }).click();
  const source = ["ALXVFAP", "HFDTE090525", "B0800004900000N01600000EA0040000800",
    "B0800104900000N01600010EA0040500800", "B0800504900000N01600050EA0042000800",
    "B0801404900000N01600100EA0043000800"].join("\r\n");
  await (await chooser).setFiles({ name: "casova-osa.igc", mimeType: "application/octet-stream", buffer: Buffer.from(source) });
  const dialog = page.getByRole("dialog", { name: "Zpracování letu" });
  const continueWork = async (kind: "evaluate" | "preview") => {
    await expect(page.locator("html[data-held-" + kind + "]")).toHaveCount(1);
    await page.evaluate((name) => window.dispatchEvent(new Event("continue-" + name)), kind);
  };
  await expect(dialog).toContainText("Načítám a analyzuji IGC");
  expect(await dialog.evaluate((element) => getComputedStyle(element, "::backdrop").backdropFilter)).toBe("blur(4px)");
  await continueWork("evaluate");
  await expect(dialog).toHaveCount(0);
  const events = page.getByRole("region", { name: "Události", exact: true });
  const performances = page.getByRole("region", { name: "Přehled výkonů" });
  const overlay = events.locator(".panel-progress-overlay");
  await expect(overlay).toHaveText("Dopočítávám události…");
  const covered = await overlay.boundingBox();
  const eventsBox = (await events.boundingBox())!;
  expect(covered!.width).toBeCloseTo(eventsBox.width, 0);
  expect(covered!.height).toBeCloseTo(eventsBox.height - 1, 0);
  await expect(events.locator(".events-scroll")).toHaveAttribute("inert", "");
  await expect(performances.getByText("Dopočítávám předběžné výkony…")).toBeVisible();
  await expect(page.getByRole("button", { name: "Uložit hodnocení" })).toBeEnabled();
  await continueWork("preview");
  await expect(events.getByText("Dopočítávám události…")).toHaveCount(0);
  await expect(performances.getByText("Dopočítávám předběžné výkony…")).toHaveCount(0);

  const timeline = page.getByRole("slider", { name: "Časová osa celého letu" });
  await timeline.press("ArrowRight");
  await expect(timeline).toHaveAttribute("aria-description", /Vybraný čas 08:00:10 UTC/);
  await expect(timeline.locator(".timeline-fix")).toHaveAttribute("style", /left: 10%/);
  const mark = page.getByRole("button", { name: "Označit událost" });
  await mark.press("Enter");
  await expect(mark).toHaveAttribute("aria-expanded", "true");
  await mark.press("Escape");
  await expect(mark).toHaveAttribute("aria-expanded", "false");
  const previousRows = await events.locator(".event-table").innerText();
  await openMarkEvent(page);
  await page.getByRole("button", { name: "Nastavit vypnutí", exact: true }).click();
  await expect(dialog).toContainText("Přepočítávám let");
  await continueWork("evaluate");
  await expect(dialog).toHaveCount(0);
  await expect(events.getByText("Dopočítávám události…")).toBeVisible();
  expect(await events.locator(".event-table").innerText()).toEqual(previousRows);
  await expect(mark).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(timeline).toHaveAttribute("aria-valuetext", "08:00:50 UTC");
  await continueWork("preview");
  await expect(events.getByText("Dopočítávám události…")).toHaveCount(0);
  await expect(performances).toContainText("Předběžný výsledek");
});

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
  await expect(panel.getByRole("columnheader").nth(1)).toHaveText("Stav");
  await expect(panel.getByRole("status")).toContainText("Předběžný výsledek");
  await expect(panel.getByRole("status")).toContainText("Vypnutí 08:59:02 UTC");
  await expect(eventRow(page, "Přistání")).toHaveClass(/proposed/);
  await expect(silver.getByRole("cell").nth(2)).toHaveText(/162,65 km/);
  await expect(silver).not.toContainText(/Předběžně/);
  await expect(panel.getByRole("button", { name: "Vytrvalost · 5 hodin", exact: true })).toHaveCount(1);
  await expect(eventRow(page, "Převýšení · dolní bod")).toHaveClass(/provisional/);
  await expect(page.locator(".event-table").getByRole("button", { name: /^OB [12]/ })).toHaveCount(2);
  const initialDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Uložit hodnocení", exact: true }).click();
  const initial = JSON.parse(String(await readFile((await (await initialDownload).path())!)));
  expect(initial.preview).toBeUndefined();
  expect(initial.selections.release).toBeNull();
  expect(initial.eventProposals.landing[0].evidence.clockUtc).toBe("15:23:09");
  expect(initial.performances.claims.find(({ id }: { id: string }) => id === "silver_distance").actual).toBeNull();
  await flightNavigation(page, "Výstupy").click();
  await page.getByRole("button", { name: "Stáhnout XLSX" }).click();
  await expect(page.getByRole("alert")).toContainText("Zvolte zaznamenané fixy začátku rozjezdu a přistání.");
  await expect(page.getByLabel("Index fixu · Přistání")).toHaveValue("");

  await flightNavigation(page, "Hodnocení letu").click();
  await openMarkEvent(page);
  await page.getByRole("button", { name: "Začátek rozjezdu zde", exact: true }).click();
  await expect(eventRow(page, "Začátek rozjezdu")).toContainText("Ruční volba");
  await expect(page.getByLabel("Index fixu · Vzlet")).toHaveValue("0");
  await expect(eventRow(page, "Začátek rozjezdu").getByRole("button", { name: "Zrušit volbu · Začátek rozjezdu" }))
    .toHaveAttribute("title", "Zrušit volbu");
  await openEventProposals(page, "Vypnutí");
  const logger = page.locator(".candidate").filter({ hasText: "Začátek bezmotorového letu z loggeru" });
  await logger.getByRole("button", { name: "Potvrdit", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Zpracování letu" })).toBeHidden({ timeout: 12_000 });
  await expect(eventRow(page, "Vypnutí")).toContainText("Potvrzeno");
  await eventRow(page, "Vypnutí").getByRole("button", { name: "Vypnutí", exact: true }).click();
  const releaseIndex = (await page.getByRole("slider", { name: "Časová osa celého letu" }).getAttribute("aria-valuenow"))!;
  await flightNavigation(page, "Výstupy").click();
  const rollInput = page.getByLabel("Index fixu · Vzlet");
  await rollInput.fill(releaseIndex);
  await page.getByRole("button", { name: "Použít indexy" }).click();
  await expect(page.getByRole("alert")).toContainText("Začátek rozjezdu musí předcházet vypnutí.");
  await expect(rollInput).toHaveValue("0");
  await flightNavigation(page, "Hodnocení letu").click();
  const toggle = height.getByRole("button", { name: "Stříbrné převýšení" });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const details = panel.locator(".performance-expanded").filter({ hasText: "Dolní bod převýšení" });
  await expect(details.getByRole("cell")).toHaveAttribute("colspan", "6");
  await expect(details).toContainText("Původní tlakové výšky");
  await details.getByRole("button", { name: /Dolní bod převýšení/ }).click();
  await expect(page.locator(".profile-panel")).toContainText("Přiblížený úsek");
  await expect(page.locator(".map-scale")).toHaveText(/1\s*:\s*20\s*000/);
  await expect(page.locator(".profile-point")).toContainText("Zaznamenaný fix");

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
  await flightNavigation(page, "Výstupy").click();
  await expect(page.getByLabel("Index fixu · Vzlet")).toHaveValue("0");
  await expect(page.locator("#excel-export")).toContainText("Diamantu na vzdálenost se dvěma OB");
  await page.getByLabel("Index fixu · Přistání").fill("1000");
  await page.getByRole("button", { name: "Použít indexy" }).click();
  await flightNavigation(page, "Hodnocení letu").click();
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

test("36IVALQ1 zobrazí celou vytrvalost, deklarovanou trať, obě pásky a návrh přistání", async ({ page }) => {
  await page.goto("/");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Vybrat IGC", exact: true }).click();
  await (await chooser).setFiles("references/cases/36IVALQ1/36IVALQ1.igc");
  const panel = page.getByRole("region", { name: "Přehled výkonů" });
  await expect(panel.getByRole("status")).toContainText("Předběžný výsledek", { timeout: 30_000 });
  const duration = panel.getByRole("row").filter({ hasText: "Vytrvalost · 5 hodin" });
  await expect(duration).toContainText("8:55:23");
  await expect(duration).toContainText("Výpočtem splněno");
  const diplomaClaim = panel.locator(".performance-claim").filter({ has: page.getByRole("button", { name: "Vzdálenostní diplom" }) });
  const diploma = diplomaClaim.locator(".performance-heading");
  const displayedDistance = diploma.locator("td:nth-child(4) > .numeric");
  await expect(diploma).toContainText("Výpočtem splněno");
  await expect(displayedDistance).toHaveText("753,18 km");
  await expect(diploma.getByText("Deklarace", { exact: true })).toBeVisible();
  const distance = page.locator(".metric-strip > div").filter({ hasText: "Volná vzdálenost" });
  await expect(distance).toContainText("754,59 km");
  await expect(panel.getByText(/Mezera v záznamu|Rozporné fixy/)).toHaveCount(0);
  await expect(eventRow(page, "Startovní páska · OBORA")).toContainText("08:17:49");
  await expect(eventRow(page, "Cílová páska · MEDLANKY")).toContainText(/16:58:(30|31)/);
  await expect(eventRow(page, "Přistání")).toContainText("17:12:33");

  await diploma.getByRole("button", { name: "Vzdálenostní diplom" }).click();
  const proofPoints = diplomaClaim.locator(".proof-point-label");
  const declaredPoints = proofPoints.filter({ has: page.getByText("Deklarovaný bod", { exact: true }) });
  await expect(proofPoints).toHaveCount(3);
  await expect(declaredPoints).toHaveCount(3);
  await expect(declaredPoints.first()).toContainText("Startovní páska");
  await expect(declaredPoints.last()).toContainText("Cílová páska");
  await expect(diplomaClaim.getByRole("button", { name: /^Startovní páska ·/ })).toBeVisible();
  await expect(diplomaClaim.getByText(/3TP · Startovní páska.*před srážkami/)).toBeVisible();
  await diplomaClaim.getByText("Rozsah hledání a varianty", { exact: true }).click();
  const variants = diplomaClaim.getByRole("table", { name: "Varianty tratě" });
  const officialDistance = (amount: RegExp) => page.locator("td:nth-child(5)").filter({ hasText: amount });
  const declared = variants.getByRole("row").filter({ has: officialDistance(/^753,18 km$/) });
  await expect(declared.getByText("Deklarace", { exact: true })).toBeVisible();
  await expect(declared).toContainText("Startovní páska · OBORA → OB 1 · 750 → Cílová páska · MEDLANKY");
  await expect(declared.getByRole("button", { name: "Zobrazená varianta" })).toHaveAttribute("aria-pressed", "true");
  const longest = variants.getByRole("row").filter({ has: officialDistance(/^754,59 km$/) });
  await longest.getByRole("button", { name: "Zobrazit variantu" }).click();
  await expect(displayedDistance).toHaveText("754,59 km");
  await expect(diploma.locator(".variant-declaration")).toHaveCount(0);
  await expect(declaredPoints).toHaveCount(1);
  await expect(declaredPoints).toContainText("OB 1");
  await diplomaClaim.getByRole("button", { name: "Zpět k automatickému výběru" }).click();
  await expect(displayedDistance).toHaveText("753,18 km");

  const shorter = variants.getByRole("row").filter({ has: officialDistance(/^742,37 km/) });
  await shorter.getByRole("button", { name: "Zobrazit variantu" }).click();
  await expect(diploma).toContainText("Podmínku dokládá jiná varianta.");
  await expect(diplomaClaim.getByText("Limit v zobrazené variantě nedosažen.")).toBeVisible();
  await expect(distance).toContainText("754,59 km");
});

test("důkaz zvolené polohy ve stejné sekundě přiblíží mapu k otočnému bodu", async ({ page }) => {
  function coordinate(value: number, digits: number, positive: string, negative: string) {
    const minutes = Math.round(Math.abs(value) * 60_000);
    return String(Math.floor(minutes / 60_000)).padStart(digits, "0") + String(minutes % 60_000).padStart(5, "0") +
      (value < 0 ? negative : positive);
  }
  const position = (lat: number, lon: number) => coordinate(lat, 2, "N", "S") + coordinate(lon, 3, "E", "W");
  const route = [[0, 0], [1.8, 1.6], [0, 0.001], [0, 0]];
  const track = [[0, -0.01, -0.01], [20, -0.002, -0.002], [40, 0.005, 0.005], [60, 0.05, 0.05],
    [80, 0.5, 0.5], [100, 1.79, 1.59], [120, 1.8, 1.6], [140, 0.5, 0.5], [160, 0, 0.01],
    [180, 0, -0.001], [180, 0, 0.001], [200, 0, -0.01]];
  for (const pressureWarning of [false, true]) {
    const igc = ["ALXVFAP", "HFDTE090525", "C090525070000000000000102", "C0000000N00000000E",
      ...route.map(([lat, lon], index) => "C" + position(lat, lon) + "BOD" + index), "C0000000N00000000E",
      ...track.map(([seconds, lat, lon], index) => {
        const pressure = pressureWarning && index === 5 ? "15000" : pressureWarning && index === 10 ? "02500" : "01500";
        return "B08" + String(Math.floor(seconds / 60)).padStart(2, "0") + String(seconds % 60).padStart(2, "0") +
          position(lat, lon) + "A" + pressure + "00800";
      }),
    ];
    await page.goto("/");
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Vybrat IGC", exact: true }).click();
    await (await chooser).setFiles({ name: "sporny-otocny-bod.igc", mimeType: "application/octet-stream", buffer: Buffer.from(igc.join("\r\n")) });
    await page.getByRole("slider", { name: "Časová osa celého letu" }).press("ArrowRight");
    await openMarkEvent(page);
    await page.getByRole("button", { name: "Nastavit vypnutí", exact: true }).click();
    const goal = page.locator(".performance-heading").filter({ hasText: "Diamant na cíl" });
    if (pressureWarning) await expect(goal).toContainText("15 000 m");
    await goal.getByRole("button", { name: "Diamant na cíl", exact: true }).click();

    const scale = page.locator(".map-scale");
    await expect(scale).not.toHaveText(/1\s*:\s*20\s*000/);
    await page.getByRole("button", { name: /^OB 2 · BOD2 · .*08:03:00 UTC .*fix #10$/ }).click();
    await expect(page.locator(".profile-readout")).toContainText("08:03:00 UTC");
    await expect(scale).toHaveText(/1\s*:\s*20\s*000/);
  }
});

test("časovaný tlakový fix lze vybrat jako konec úseku", async ({ page }) => {
  await page.goto("/");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Vybrat IGC", exact: true }).click();
  const track = ["ALXVFAP", "HFDTE090525", "HFFTYFRTYPE:LXNAV,LX9050PF",
    "B0800004900000N01600000EA0040000800",
    "B0800304900000N01600000EV00410     ",
    "B0801004900000N01600000EV01450     ",
    "B0801304900000N01600000EA0043000800"];
  await (await chooser).setFiles({ name: "tlakovy-konec.igc", mimeType: "application/octet-stream", buffer: Buffer.from(track.join("\r\n")) });
  await expect(eventRow(page, "Přistání")).toHaveClass(/missing/);
  await expect(page.locator(".calculation-input-missing[role=status]")).toContainText("použitelné vypnutí");
  await openMarkEvent(page);
  await page.getByRole("button", { name: "Nastavit vypnutí", exact: true }).click();
  await expect(page.locator(".event-table")).toContainText("Vypnutí");
  const slider = page.getByRole("slider", { name: "Časová osa celého letu" });
  await slider.press("End");
  await slider.press("ArrowLeft");
  await expect(page.locator(".profile-readout")).toContainText("08:01:00");
  await openMarkEvent(page);
  await expect(page.getByRole("button", { name: "Přistání zde", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Konec úseku zde", exact: true }).click();
  const end = page.locator(".event-table").getByRole("row").filter({ hasText: "Konec úseku" });
  await expect(end).toContainText("08:01:00");
  await expect(page.getByRole("row").filter({ hasText: "Vytrvalost · 5 hodin" })
    .getByRole("cell", { name: "0:01:00", exact: true })).toBeVisible();
  const height = page.locator(".performance-heading").filter({ hasText: "Stříbrné převýšení" });
  await expect(height.locator(".claim-badge.satisfied")).toHaveText("Výpočtem splněno");
  await expect(height.locator(".claim-badge.badge-outline")).toHaveText("bez kalibrace");
  await expect(height.getByText("Velmi doporučujeme doplnit kalibraci.", { exact: true })).toBeVisible();

  await flightNavigation(page, "Výstupy").click();
  const landingInput = page.getByLabel("Index fixu · Přistání");
  const apply = page.getByRole("button", { name: "Použít indexy" });
  await landingInput.fill("3");
  await apply.click();
  await flightNavigation(page, "Hodnocení letu").click();
  await expect(eventRow(page, "Přistání")).toContainText("08:01:30");
  await flightNavigation(page, "Výstupy").click();
  await landingInput.fill("2");
  await apply.click();
  await expect(page.getByRole("alert")).toContainText("Přistání vyžaduje časovaný fix s platnou polohou.");
  await expect(landingInput).toHaveValue("3");
  await flightNavigation(page, "Hodnocení letu").click();
  await expect(eventRow(page, "Přistání")).toContainText("08:01:30");
});
