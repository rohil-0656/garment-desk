import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      "server-only": path.resolve(__dirname, "tests/helpers/empty.ts"),
    },
  },
  test: {
    environment: "node",
    globalSetup: ["tests/helpers/global-setup.ts"],
    setupFiles: ["tests/helpers/next-mocks.ts"],
    fileParallelism: false, // tests share one SQLite file
    testTimeout: 30_000,
    env: {
      DATABASE_URL: "file:./test.db",
      LOOM_PROVIDER: "offline",
      HIBP_DISABLED: "1",
      WHATSAPP_APP_SECRET: "test-app-secret",
      WHATSAPP_VERIFY_TOKEN: "test-verify-token",
      NODE_ENV: "test",
    },
  },
});
