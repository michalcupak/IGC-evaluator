import { test as base, type BrowserContext, type Page } from "@playwright/test";

export { expect } from "@playwright/test";

export async function blockMapServices(context: BrowserContext) {
  await context.route(/^https:\/\/(?:tile\.openstreetmap\.org\/|s3\.amazonaws\.com\/elevation-tiles-prod\/)/,
    (route) => route.abort());
}

export function flightNavigation(page: Page, name: "Hodnocení letu" | "Výstupy") {
  return page.getByRole("navigation", { name: "Hlavní navigace" }).getByRole("button", { name, exact: true });
}

export function eventRow(page: Page, name: string) {
  return page.locator(".event-group > tr:first-child").filter({
    has: page.getByRole("rowheader", { name, exact: true }),
  });
}

export async function openEventProposals(page: Page, name: string) {
  const toggle = eventRow(page, name).getByRole("button", { name: /^Návrhy/ });
  if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
}

export async function openMarkEvent(page: Page) {
  const button = page.getByRole("button", { name: "Označit událost", exact: true });
  if (await button.getAttribute("aria-expanded") !== "true") await button.click();
}

export const test = base.extend<{ localMapServices: void }>({
  localMapServices: [async ({ context }, use) => {
    await blockMapServices(context);
    await use();
  }, { auto: true }],
});
