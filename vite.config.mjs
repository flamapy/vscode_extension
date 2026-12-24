import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import autoprefixer from "autoprefixer";
import tailwindcss from "tailwindcss";
import { defineConfig } from "vite";
import ideTailwind from "./flamapy-ide/tailwind.config.js";

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const ide = path("./flamapy-ide");

// The webviews of the graph and the charts, with the components of the IDE. With --mode plugins,
// the tab of the plugins: a page like these is one file, so each one is a build.
export default defineConfig(({ mode }) => {
  const name = mode === "plugins" ? "plugins" : "main";
  return {
  root: path("./src/webview"),
  base: "./",
  publicDir: false,
  plugins: [react()],
  resolve: {
    alias: [
      { find: "@flamapy/web-core", replacement: `${ide}/packages/flamapy-web-core/src/index.js` },
      { find: "@flamapy/ide-plugin-api", replacement: `${ide}/packages/ide-plugin-api/src/index.ts` },
      { find: /^@flamapy\/web-ui\//, replacement: `${ide}/packages/flamapy-web-ui/` },
      // One copy of React, the one of the IDE.
      { find: /^(react|react-dom)(\/.*)?$/, replacement: `${ide}/node_modules/$1$2` },
    ],
  },
  css: {
    postcss: {
      plugins: [
        tailwindcss({
          ...ideTailwind,
          content: [`${ide}/packages/flamapy-web-ui/src/**/*.{js,jsx}`, path("./src/webview/**/*.{ts,tsx}")],
        }),
        autoprefixer(),
      ],
    },
  },
  build: {
    outDir: path("./dist/webview"),
    emptyOutDir: name === "main",
    target: "chrome122",
    cssCodeSplit: false,
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      input: path(`./src/webview/${name}.tsx`),
      output: {
        format: "iife",
        entryFileNames: `${name}.js`,
        assetFileNames: "main[extname]",
      },
    },
  },
  };
});
