import { readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker as Thread } from 'node:worker_threads';

import type { PluginSettings } from '@flamapy/ide-plugin-api';
import { createWorkerClient, type WorkerClient } from '@flamapy/web-core';
import type { CatalogService, EngineWorkerService } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/services';
import { createWorkerServices } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/workerService';

// The analysis engine of the IDE: flamapy, in Python compiled to WebAssembly. One for all the
// models, in a thread of its own, so that VS Code goes on while it works.

export interface Engine {
  worker: EngineWorkerService;
  catalog: CatalogService;
  dispose(): void;
}

/** A thread with what the client of the engine uses of a web worker. */
function startThread(script: string, workerData: unknown, onCrash: () => void): Worker {
  const thread = new Thread(script, { workerData, stdout: true, stderr: true });
  const worker = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    postMessage: (message: unknown) => thread.postMessage(message),
    terminate() {
      thread.off('exit', onCrash);
      void thread.terminate();
    },
  };
  thread.on('message', (data) => worker.onmessage?.({ data }));
  thread.on('error', (exception) => worker.onmessage?.({ data: { status: 'error', exception } }));
  thread.on('exit', onCrash);
  return worker as unknown as Worker;
}

/** Python asks for the wheels here, and the thread reads them from the disk. No such server can exist. */
const SERVED = 'https://engine.invalid/';

/** `dist` is the folder of the built extension. */
export function createEngine(dist: string, settings: PluginSettings): Engine {
  // UVengine and what it needs, which load with the first product line.
  const productWheels = readdirSync(path.join(dist, 'engine/products')).map((file) => `${SERVED}products/${file}`);
  function url(file: string): string {
    return pathToFileURL(path.join(dist, 'engine', file)).href + (file === '' ? '/' : '');
  }
  return createWorkerServices(settings, (pluginChoices): WorkerClient => {
    const client = createWorkerClient({
      createWorker: () =>
        startThread(
          path.join(dist, 'engine.js'),
          {
            pyodide: url('pyodide/pyodide.mjs'),
            served: { address: SERVED, folder: url('') },
            scripts: [url('webworker.js'), url('products.js')],
            productAssets: { folder: url(''), wheels: productWheels },
          },
          // E.g. out of memory. If it did not even start, it would not the next time either.
          () => client.getState().isLoaded && client.restart(),
        ),
      assets: () => ({
        loader: url('flamapy.js'),
        bridge: url('flamapy_ide.py'),
        pyodide: `${url('pyodide')}/`,
        wheels: `${SERVED}wheels/`,
      }),
      pluginChoices,
    });
    return client;
  });
}
