// Copies what the extension loads at run time: the engine of the IDE (Pyodide, the wheels and
// the Python code), the sample models and the standalone configurator.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const ide = `${root}flamapy-ide/`;
const engine = `${root}dist/engine/`;

const manifest = `${ide}public/flamapy/plugins.conf.json`;
if (!existsSync(manifest) || !existsSync(`${root}wheels`)) {
  throw new Error("The wheels are missing. Run: npm run wheels");
}
const { core, plugins } = JSON.parse(readFileSync(manifest, "utf8"));
const wheels = [...core.wheels, ...plugins.flatMap((plugin) => plugin.wheels ?? [])];

rmSync(engine, { recursive: true, force: true });
mkdirSync(`${engine}wheels`, { recursive: true });
for (const file of ["webworker.js", "flamapy.js", "flamapy_ide.py"]) {
  cpSync(`${ide}packages/flamapy-web-core/pyodide/${file}`, engine + file);
}
cpSync(`${ide}public/pyodide`, `${engine}pyodide`, {
  recursive: true,
  filter: (file) => !/\.d\.ts$|pyodide\.js$/.test(file),
});
// What the plugins of the web IDE import.
cpSync(`${ide}public/shared`, `${root}dist/shared`, { recursive: true });
cpSync(manifest, `${engine}wheels/${basename(manifest)}`);
for (const wheel of new Set(wheels)) {
  if (existsSync(`${ide}public/flamapy/${wheel}`)) {
    cpSync(`${ide}public/flamapy/${wheel}`, `${engine}wheels/${wheel}`);
  }
}
for (const file of ["products.js", "products.py", "numbers.py", "reasoning.py"]) cpSync(`${root}src/engine/${file}`, engine + file);
cpSync(`${root}wheels`, `${engine}products`, { recursive: true });
cpSync(`${root}examples`, `${root}dist/examples`, { recursive: true });
cpSync(`${ide}public/assets/models`, `${root}dist/models`, { recursive: true });
cpSync(`${ide}public/assets/flamapy.conf.zip`, `${root}dist/flamapy.conf.zip`);
