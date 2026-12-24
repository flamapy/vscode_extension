import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@flamapy/web-core": path("./flamapy-ide/packages/flamapy-web-core/src/index.js"),
      "@flamapy/ide-plugin-api": path("./flamapy-ide/packages/ide-plugin-api/src/index.ts"),
    },
  },
  define: { "globalThis.crossOriginIsolated": "true" },
  test: { include: ["src/**/*.test.ts"], testTimeout: 60_000, hookTimeout: 60_000 },
});
