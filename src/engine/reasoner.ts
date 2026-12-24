// Runs reasoning.py in a thread of its own, with only Python and the SAT solver, so that the
// configuration editor goes on while the engine works on a long operation.
import { readFileSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';

const { pyodide, folder, source } = workerData as { pyodide: string; folder: string; source: string };

interface Python {
  globals: { set(name: string, value: string): void };
  loadPackage(name: string): Promise<unknown>;
  runPython(code: string): string;
}

const ready = import(pyodide).then(async ({ loadPyodide }) => {
  const python = (await loadPyodide({
    indexURL: folder,
    stdout: (text: string) => console.log(text),
    stderr: (text: string) => console.error(text),
  })) as Python;
  await python.loadPackage('python-sat');
  python.runPython(readFileSync(source, 'utf8'));
  return python;
});

parentPort!.on('message', ({ id, action, data }: { id: number; action: string; data: unknown }) => {
  void ready.then((python) => {
    python.globals.set('request', JSON.stringify(data));
    return JSON.parse(python.runPython(`actions[${JSON.stringify(action)}](json.loads(request))`));
  }).then((result) => parentPort!.postMessage({ id, result }), (error: Error) => {
    // The last line of a Python traceback has the message.
    parentPort!.postMessage({ id, error: error.message.trim().split('\n').pop()!.replace(/^\w+: /, '') });
  });
});
