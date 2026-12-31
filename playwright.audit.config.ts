import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/web-pwa.spec.ts",
  timeout: 180_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: "http://127.0.0.1:8788",
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: "npm run build:web && npx wrangler dev --port 8788 --ip 127.0.0.1",
    url: "http://127.0.0.1:8788",
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
