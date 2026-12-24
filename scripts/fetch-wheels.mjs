// The wheels that UVengine needs, besides those of the IDE. They are not in git: this
// downloads them once and checks that they are the expected files.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const WHEELS = [
  {
    // Installed without dependencies: it asks for flamapy 2.5, and it works with 3.0.
    url: "https://files.pythonhosted.org/packages/85/13/dfe8c9440abb1e7a80bfb5b010ec0a7a2f0a3cfa12ab7b1fbad90d69ba34/uvengine-1.0.4-py3-none-any.whl",
    sha256: "0dd4bcfb2493c3abba340feb6eadc62f8982803323bb1939fa1c59463130787a",
  },
  {
    url: "https://files.pythonhosted.org/packages/62/a1/3d680cbfd5f4b8f15abc1d571870c5fc3e594bb582bc3b64ea099db13e56/jinja2-3.1.6-py3-none-any.whl",
    sha256: "85ece4451f492d0c13c5dd7c13a64681a86afae63a5f347908daf103ce6d2f67",
  },
  {
    // Compiled for the Pyodide version of the IDE (0.26.2).
    url: "https://cdn.jsdelivr.net/pyodide/v0.26.2/full/MarkupSafe-2.1.5-cp312-cp312-pyodide_2024_0_wasm32.whl",
    sha256: "7910ac1be8f17f6cc2d361907f7839a88230298eccaf9ae1d2699a9eed47fc68",
  },
];

const folder = fileURLToPath(new URL("../wheels/", import.meta.url));
const digest = (data) => createHash("sha256").update(data).digest("hex");

mkdirSync(folder, { recursive: true });
for (const { url, sha256 } of WHEELS) {
  const name = url.split("/").pop();
  const file = folder + name;
  if (existsSync(file) && digest(readFileSync(file)) === sha256) {
    console.log(`${name}: already here`);
    continue;
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${name}: ${response.status} ${response.statusText}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (digest(data) !== sha256) throw new Error(`${name}: the file is not the expected one`);
  writeFileSync(file, data);
  console.log(`${name}: downloaded`);
}
