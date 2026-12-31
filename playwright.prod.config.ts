import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.KUROVEIL_E2E_BASE?.trim();
if (!baseURL) {
  throw new Error(
    "KUROVEIL_E2E_BASE belum diisi; contoh: https://kuroveil.dawnnobility.workers.dev",
  );
}

export default defineConfig({
  testDir: "e2e-prod",
  timeout: 240_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  workers: 1,
});
