import { spawn } from 'node:child_process';
import process from 'node:process';

export interface Ended {
  /** Null when it was stopped, or did not start. */
  code: number | null;
  why?: 'timeout' | 'stopped' | 'failed to start';
  seconds: number;
}

/** Runs a command of the user in a shell, and ends also what it started when it has to stop. */
export function runCommand(
  command: string, cwd: string,
  { env = {}, seconds, signal, onOutput }: { env?: Record<string, string>; seconds: number; signal?: AbortSignal; onOutput(text: string): void },
): Promise<Ended> {
  const start = Date.now();
  // VS Code starts its own processes with these: a program of the user must not get them.
  const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ELECTRON|VSCODE)_/.test(name)));
  const windows = process.platform === 'win32';
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve({ code: null, why: 'stopped', seconds: 0 });
    let why: Ended['why'];
    const child = spawn(command, { cwd, shell: true, env: { ...clean, ...env }, stdio: ['ignore', 'pipe', 'pipe'], detached: !windows, windowsHide: true });
    const kill = (reason: Ended['why']) => {
      why ??= reason;
      if (child.pid === undefined) return;
      if (windows) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).on('error', () => child.kill());
      else {
        try {
          process.kill(-child.pid, 'SIGKILL'); // the group that `detached` makes
        } catch {
          // It has just ended.
        }
      }
    };
    const timer = setTimeout(() => kill('timeout'), seconds * 1000);
    const onAbort = () => kill('stopped');
    signal?.addEventListener('abort', onAbort);
    const end = (code: number | null) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve({ code: why ? null : code, why, seconds: (Date.now() - start) / 1000 });
    };
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', onOutput);
    child.on('error', (error) => {
      why ??= 'failed to start';
      onOutput(`${error.message}\n`);
      end(null);
    });
    // A program that was killed from outside has no code: it did not pass.
    child.on('close', (code) => end(code ?? -1));
  });
}
