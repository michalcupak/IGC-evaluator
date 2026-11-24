import { test as base, type BrowserContext } from "@playwright/test";

export { expect } from "@playwright/test";

export async function blockMapServices(context: BrowserContext) {
  await context.route(/^https:\/\/(?:tile\.openstreetmap\.org\/|s3\.amazonaws\.com\/elevation-tiles-prod\/)/,
    (route) => route.abort());
}

export const test = base.extend<{ localMapServices: void }>({
  localMapServices: [async ({ context }, use) => {
    await blockMapServices(context);
    await use();
  }, { auto: true }],
});
