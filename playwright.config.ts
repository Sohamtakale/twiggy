import { defineConfig } from "@playwright/test";

const url = process.env.E2E_URL ?? "http://localhost:3000";
export default defineConfig({
  testDir: "e2e", timeout: 60_000, fullyParallel: true, workers: 2,
  use: { baseURL: url, channel: process.env.CI ? undefined : "chrome", screenshot: "only-on-failure" },
  projects: [
    { name: "desktop", use: { viewport: { width: 1280, height: 800 } } },
    { name: "phone", use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
  ],
});
