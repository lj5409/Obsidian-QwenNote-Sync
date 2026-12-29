import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      obsidian: fileURLToPath(
        new URL("./tests/__mocks__/obsidian.ts", import.meta.url),
      ),
    },
  },
  test: {
    environment: "node",
    setupFiles: ["./tests/setup.ts"],
    include: ["tests/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/{auth,i18n,mcp,net,storage,sync,util,writer}/**/*.ts"],
      thresholds: {
        statements: 85,
        branches: 85,
      },
    },
  },
});
