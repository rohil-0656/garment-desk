// Live AI tests: real calls to the provider in .env (costs a little). Run with `npm run test:live`.
// Kept out of `npm test` so CI never spends money or needs a key.
import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "vitest/config";

function fromDotEnv(name: string) {
  try {
    const line = fs.readFileSync(path.resolve(__dirname, ".env"), "utf8").split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
    return line ? line.slice(name.length + 1).trim().replace(/^"|"$/g, "") : "";
  } catch {
    return "";
  }
}

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      "server-only": path.resolve(__dirname, "tests/helpers/empty.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/live/**/*.live.ts"],
    globalSetup: ["tests/live/setup.ts"],
    setupFiles: ["tests/helpers/next-mocks.ts"],
    fileParallelism: false,
    testTimeout: 120_000,
    env: {
      DATABASE_URL: "file:./livetest.db",
      LOOM_PROVIDER: "groq",
      GROQ_API_KEY: process.env.GROQ_API_KEY || fromDotEnv("GROQ_API_KEY"),
      NODE_ENV: "test",
    },
  },
});
