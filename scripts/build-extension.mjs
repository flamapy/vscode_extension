// The extension and the thread of its engine. With --watch, again after each change.
import { fileURLToPath } from "node:url";
import { build, context } from "esbuild";

const path = (relative) => fileURLToPath(new URL(`../${relative}`, import.meta.url));

const options = {
  entryPoints: { extension: path("src/extension/extension.ts"), engine: path("src/engine/worker.ts"), reasoner: path("src/engine/reasoner.ts") },
  outdir: path("dist"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  external: ["vscode"],
  alias: {
    "@flamapy/web-core": path("flamapy-ide/packages/flamapy-web-core/src/index.js"),
    "@flamapy/ide-plugin-api": path("flamapy-ide/packages/ide-plugin-api/src/index.ts"),
  },
  // The threads of Node share memory, with which the engine stops an operation. Web pages
  // only do it when they are isolated, and the client of the engine asks for that.
  define: { "globalThis.crossOriginIsolated": "true" },
  logLevel: "info",
};

if (process.argv.includes("--watch")) await (await context(options)).watch();
else await build(options);
