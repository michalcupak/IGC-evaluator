import { test as base, type BrowserContext, type Page } from "@playwright/test";

export { expect } from "@playwright/test";

export async function blockMapServices(context: BrowserContext) {
  await context.route(/^https:\/\/(?:tile\.openstreetmap\.org\/|s3\.amazonaws\.com\/elevation-tiles-prod\/)/,
    (route) => route.abort());
}

export function eventRow(page: Page, name: string) {
  return page.locator(".event-table tbody tr").filter({
    has: page.getByRole("rowheader", { name, exact: true }),
  });
}

export async function openEventProposals(page: Page, name: string) {
  const details = eventRow(page, name).locator(".event-actions > details");
  if ((await details.getAttribute("open")) === null) await details.locator(":scope > summary").click();
}

export const test = base.extend<{ localMapServices: void }>({
  localMapServices: [async ({ context }, use) => {
    await blockMapServices(context);
    await use();
  }, { auto: true }],
});
