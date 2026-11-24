import { expect, test } from "./fixtures.js";

test("mapa s barogramem podporuje dlaždice, ovládání a celou obrazovku", async ({ page, context }) => {
  await page.goto("/");
  const tile = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext("2d")!;
    // Terrarium encodes 430.25 m as R=129, G=174, B=64.
    ctx.fillStyle = "rgb(129,174,64)";
    ctx.fillRect(0, 0, 256, 256);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  const body = Buffer.from(tile, "base64");
  await page.route("https://tile.openstreetmap.org/**", (route) => route.fulfill({ body, contentType: "image/png" }));
  await page.route("https://s3.amazonaws.com/elevation-tiles-prod/terrarium/**", (route) => route.fulfill({
    body, contentType: "image/png", headers: { "access-control-allow-origin": "*" },
  }));
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Vybrat IGC", exact: true }).click();
  await (await chooser).setFiles("references/flight/559vfap1.igc");
  const panel = page.locator("#flight-map");
  const map = panel.getByRole("img", { name: /^Mapa letové stopy/ });
  const profile = panel.getByRole("img", { name: /^Barogram/ });
  await expect(profile).toBeVisible();
  const mapBounds = (await map.boundingBox())!;
  expect((await profile.boundingBox())!.y).toBeGreaterThan(mapBounds.y + mapBounds.height);
  for (const text of ["Startovní páska", "Cílová páska", "Válec", "Sektor"]) {
    await expect(panel.getByText(text, { exact: true })).toBeVisible();
  }
  await expect(panel.getByRole("link", { name: /OpenStreetMap/ })).toBeVisible();
  await expect(panel.getByText(/Terén ve fixu · ≈ 430 m/)).toBeVisible();

  const tiles = panel.locator(".map-tiles img");
  await expect.poll(() => tiles.first().evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(256);
  const initial = await tiles.first().getAttribute("src");
  await panel.getByRole("button", { name: "Přiblížit mapu" }).click();
  await expect(tiles.first()).not.toHaveAttribute("src", initial!);
  const position = await tiles.first().getAttribute("style");
  const bounds = (await map.boundingBox())!;
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2 + 65, bounds.y + bounds.height / 2 + 35, { steps: 4 });
  await page.mouse.up();
  await expect(tiles.first()).not.toHaveAttribute("style", position!);
  const shifted = await tiles.first().getAttribute("src");
  await page.mouse.wheel(0, 300);
  await expect(tiles.first()).not.toHaveAttribute("src", shifted!);
  await panel.getByRole("button", { name: "Celý let" }).click();
  await expect(tiles.first()).toHaveAttribute("src", initial!);

  await panel.getByRole("button", { name: "Celá obrazovka", exact: true }).click();
  const exit = panel.getByRole("button", { name: "Ukončit celou obrazovku" });
  await expect(exit).toBeVisible();
  await expect(profile).toBeInViewport();
  await panel.getByRole("button", { name: "Následující fix" }).focus();
  await page.keyboard.press("Tab");
  await expect(panel.getByRole("checkbox", { name: "Mapový podklad" })).toBeFocused();
  await exit.click();
  await expect(panel.getByRole("button", { name: "Celá obrazovka", exact: true })).toBeVisible();

  await panel.evaluate((element) => { Object.defineProperty(element, "requestFullscreen", { value: undefined }); });
  await panel.getByRole("button", { name: "Celá obrazovka", exact: true }).click();
  await expect(panel).toHaveClass(/is-expanded/);
  await panel.getByRole("button", { name: "Následující fix" }).focus();
  await page.keyboard.press("Tab");
  await expect(panel.getByRole("checkbox", { name: "Mapový podklad" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel).not.toHaveClass(/is-expanded/);
  await expect(page.getByRole("button", { name: "Uložit hodnocení" })).toBeVisible();

  await context.setOffline(true);
  await expect(tiles).toHaveCount(0);
  await expect(panel.getByText("Terén pro bod nedostupný")).toBeVisible();
  await expect(map).toBeVisible();
  await expect(profile).toBeVisible();

  await panel.getByRole("checkbox", { name: "Mapový podklad" }).uncheck();
  await panel.getByRole("checkbox", { name: "Terén", exact: true }).uncheck();
  await context.setOffline(false);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Uložit hodnocení" }).click();
  const archivePath = await (await download).path();
  const openArchive = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Otevřít hodnocení" }).click();
  await (await openArchive).setFiles(archivePath!);
  await expect(page.getByText(/Uložená revize/)).toBeVisible();
  await expect(panel.getByRole("checkbox", { name: "Mapový podklad" })).not.toBeChecked();
  await expect(panel.getByRole("checkbox", { name: "Terén", exact: true })).not.toBeChecked();
});
