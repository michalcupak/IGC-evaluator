import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./web/e2e",
  timeout: 60_000,
  use: { baseURL: "http://127.0.0.1:4184", trace: "retain-on-failure" },
  webServer: {
    command: "npm run preview -- --port 4184 --strictPort",
    url: "http://127.0.0.1:4184",
    reuseExistingServer: false,
  },
});
