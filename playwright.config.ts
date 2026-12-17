import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  testIgnore: process.env.FLOWSOUND_LIVE === "1" ? [] : ["**/live.spec.ts"],
  workers: 2,
  use: {
    baseURL: "http://127.0.0.1:3000",
    channel: process.env.PLAYWRIGHT_CHANNEL || "chrome",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "npm start",
    env: { HOSTNAME: "127.0.0.1", PORT: "3000" },
    url: "http://127.0.0.1:3000",
    reuseExistingServer: !process.env.CI,
  },
});
