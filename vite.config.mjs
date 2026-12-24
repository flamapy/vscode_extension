import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import autoprefixer from "autoprefixer";
import tailwindcss from "tailwindcss";
import { defineConfig } from "vite";
import ideTailwind from "./flamapy-ide/tailwind.config.js";

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const ide = path("./flamapy-ide");

// The webviews of the graph and the charts, with the components of the IDE.
export default defineConfig({
  root: path("./src/webview"),
  base: "./",
  publicDir: false,
  plugins: [react()],
  resolve: {
    alias: [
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
    emptyOutDir: true,
    target: "chrome122",
    cssCodeSplit: false,
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      input: path("./src/webview/main.tsx"),
      output: {
        format: "iife",
        entryFileNames: "main.js",
        assetFileNames: "main[extname]",
      },
    },
  },
});
