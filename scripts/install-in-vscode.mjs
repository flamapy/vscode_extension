// For the tests: downloads VS Code, installs the package (.vsix) in a folder of its own, and
// leaves in the environment of GitHub Actions what e2e/vscode.ts reads.
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { downloadAndUnzipVSCode, resolveCliArgsFromVSCodeExecutablePath } from "@vscode/test-electron";

const [vsix, folder] = process.argv.slice(2);
if (!vsix || !folder) throw new Error("Usage: node scripts/install-in-vscode.mjs <file.vsix> <folder>");

const extensions = path.resolve(folder, "extensions");
const tmp = path.resolve(folder, "tmp");
for (const dir of [extensions, tmp]) mkdirSync(dir, { recursive: true });

const executable = await downloadAndUnzipVSCode({ version: "stable", cachePath: path.resolve(folder, "vscode") });
const [cli] = resolveCliArgsFromVSCodeExecutablePath(executable);
const quote = (text) => (process.platform === "win32" ? `"${text}"` : text);
const args = ["--extensions-dir", extensions, "--user-data-dir", path.join(tmp, "install"), "--install-extension", path.resolve(vsix)];
const { status } = spawnSync(quote(cli), args.map(quote), { stdio: "inherit", shell: process.platform === "win32" });
if (status !== 0) throw new Error(`The extension could not be installed (${status}).`);

const variables = { VSCODE_PATH: executable, E2E_EXTENSIONS: extensions, E2E_TMP: tmp };
const lines = Object.entries(variables).map(([name, value]) => `${name}=${value}\n`).join("");
if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, lines);
console.log(lines);
