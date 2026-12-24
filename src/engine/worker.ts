// Runs the engine of the IDE (flamapy in Pyodide) in a thread of Node. Its scripts are those
// of a web worker: this gives them the few functions of a browser that they use.
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInThisContext } from 'node:vm';
import { parentPort, workerData } from 'node:worker_threads';

const { scripts, pyodide, productAssets, served } = workerData as {
  scripts: string[];
  /** An address that `fetch` takes from a folder: `file:` ones do not work for Python on Windows. */
  served: { address: string; folder: string };
  pyodide: string;
  productAssets: { folder: string; wheels: string[] };
};

const TYPES: Record<string, string> = { '.wasm': 'application/wasm', '.json': 'application/json' };

const scope = globalThis as unknown as Record<string, unknown> & {
  onmessage?: (event: { data: unknown }) => void;
};
scope.self = globalThis;
scope.productAssets = productAssets; // for products.js
scope.postMessage = (message: unknown) => parentPort!.postMessage(message);

scope.importScripts = (...urls: string[]) => {
  for (const url of urls) {
    if (url.endsWith('/pyodide.js')) continue; // loaded below, as a module
    const file = fileURLToPath(url);
    // A class of a script is global only for other scripts, which is enough.
    runInThisContext(readFileSync(file, 'utf8'), { filename: file });
  }
};

const fetchOutside = globalThis.fetch;
scope.fetch = async (input: string | URL | Request, init?: RequestInit) => {
  let url = input instanceof Request ? input.url : String(input);
  if (url.startsWith(served.address)) url = served.folder + url.slice(served.address.length);
  if (!url.startsWith('file:')) return fetchOutside(input, init);
  const file = fileURLToPath(url);
  try {
    return new Response(new Uint8Array(await readFile(file)), {
      headers: { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' },
    });
  } catch {
    return new Response(null, { status: 404, statusText: `${file} is missing` });
  }
};

// Stopping an operation also raises its KeyboardInterrupt outside of the call. A browser only
// reports such an error, but here it would end the thread.
process.on('uncaughtException', (error) => console.error(error));

// Messages wait in the port until there is a listener.
void import(pyodide).then(({ loadPyodide }) => {
  scope.loadPyodide = (options: { indexURL: string }) =>
    loadPyodide({
      ...options,
      indexURL: fileURLToPath(options.indexURL),
      // VS Code has no output for a thread: without these, a print in Python is an error.
      stdout: (text: string) => console.log(text),
      stderr: (text: string) => console.error(text),
    });
  (scope.importScripts as (...urls: string[]) => void)(...scripts);
  parentPort!.on('message', (data) => scope.onmessage?.({ data }));
});
