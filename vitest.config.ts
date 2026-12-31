import { configDefaults, defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  test: {
    exclude: ["e2e/**", "e2e-sync/**", "e2e-prod/**", ...configDefaults.exclude],
    projects: [
      {
        plugins: [react()],
        test: {
          name: "app",
          environment: "jsdom",
          setupFiles: ["./src/test/setup.ts"],
          css: false,
          include: ["src/**/*.test.{ts,tsx}"],
          exclude: ["src/worker/**"],
        },
      },
      {
        test: {
          name: "worker",
          environment: "node",
          include: ["src/worker/**/*.test.ts"],
        },
      },
    ],
  },
});
