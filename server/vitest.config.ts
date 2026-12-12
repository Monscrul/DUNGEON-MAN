import { defineConfig } from "vitest/config";
import os from "node:os";
import path from "node:path";

const tmp = path.join(process.env.TMPDIR ?? os.tmpdir(), `dm-test-${process.pid}`);

export default defineConfig({
  test: {
    testTimeout: 60_000,
    hookTimeout: 60_000,
    fileParallelism: false,
    env: {
      DATA_DIR: tmp,
      DATABASE_URL: `file:${path.join(tmp, "test.db")}`,
      ROLL_TIMEOUT_MS: "4000",
      AUTO_PAUSE_MS: "400",
      ACTION_WINDOW_MS: "60000",
      ANTHROPIC_API_KEY: "",
      OPENAI_API_KEY: "",
      GEMINI_API_KEY: "",
    },
  },
});
