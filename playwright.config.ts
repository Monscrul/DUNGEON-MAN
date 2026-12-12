import { defineConfig } from "@playwright/test";
import os from "node:os";
import path from "node:path";

const PORT = Number(process.env.E2E_PORT ?? 3312);
const dataDir = path.join(os.tmpdir(), `dungeon-man-e2e-${PORT}`);

/**
 * End-to-end test: three browsers (host + two players) play a turn against the
 * offline demo GM. Run `npm run build` first, then `npm run e2e`.
 * Uses your installed Google Chrome (no browser download needed).
 */
export default defineConfig({
  testDir: "e2e",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    channel: process.env.E2E_BROWSER_CHANNEL ?? "chrome",
    headless: true,
    trace: "retain-on-failure",
  },
  webServer: {
    command: `rm -rf "${dataDir}" && node server/dist/index.js`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      PORT: String(PORT),
      DATA_DIR: dataDir,
      NODE_ENV: "production",
      APP_SECRET: "e2e-secret-not-for-real-use-0123456789",
      // Force the offline demo GM so the test never calls a paid API.
      ANTHROPIC_API_KEY: "",
      ANTHROPIC_USE_PROFILE: "",
      OPENAI_API_KEY: "",
      AZURE_OPENAI_API_KEY: "",
      GEMINI_API_KEY: "",
      OLLAMA_BASE_URL: "",
      ROLL_TIMEOUT_MS: "60000",
    },
  },
});
