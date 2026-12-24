import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker as Thread } from 'node:worker_threads';

import { reasoningWith, type Reasoning } from '../product/reasoning';

/** The questions about what a model implies, in a thread that starts with the first one. */
export class Reasoner {
  readonly ask: Reasoning = reasoningWith((action, data) => this.call(action, data));
  private thread: Thread | undefined;
  private readonly waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  private last = 0;

  /** `dist` is the folder of the built extension. */
  constructor(private readonly dist: string) {}

  private call(action: string, data: unknown): Promise<unknown> {
    this.thread ??= this.start();
    const id = ++this.last;
    this.thread.postMessage({ id, action, data });
    return new Promise((resolve, reject) => this.waiting.set(id, { resolve, reject }));
  }

  private start(): Thread {
    const engine = path.join(this.dist, 'engine');
    const thread = new Thread(path.join(this.dist, 'reasoner.js'), {
      workerData: {
        pyodide: pathToFileURL(path.join(engine, 'pyodide/pyodide.mjs')).href,
        folder: path.join(engine, 'pyodide') + path.sep,
        source: path.join(engine, 'reasoning.py'),
      },
      stdout: true,
      stderr: true,
    });
    thread.on('message', ({ id, result, error }: { id: number; result?: unknown; error?: string }) => {
      const question = this.waiting.get(id);
      this.waiting.delete(id);
      if (error === undefined) question?.resolve(result);
      else question?.reject(new Error(error));
    });
    const onEnd = (error?: unknown) => this.thread === thread && this.end(error instanceof Error ? error.message : 'The reasoning ended unexpectedly.');
    thread.on('error', onEnd);
    thread.on('exit', () => onEnd());
    return thread;
  }

  private end(message: string): void {
    const { thread } = this;
    this.thread = undefined;
    void thread?.terminate();
    for (const { reject } of this.waiting.values()) reject(new Error(message));
    this.waiting.clear();
  }

  /** Ends every question. The next one starts the thread again. */
  stop(): void {
    this.end('Operation interrupted.');
  }

  dispose(): void {
    this.stop();
  }
}
