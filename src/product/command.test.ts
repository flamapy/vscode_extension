import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';

import { runCommand } from './command';

const cwd = mkdtempSync(path.join(tmpdir(), 'command-'));
const run = async (command: string, options: { seconds?: number; signal?: AbortSignal; env?: Record<string, string> } = {}) => {
  let output = '';
  const ended = await runCommand(command, cwd, { seconds: 20, ...options, onOutput: (text) => (output += text) });
  return { ...ended, output };
};

it('gives the code and the output, in the folder and with the variables', async () => {
  process.env.VSCODE_SOMETHING = 'x';
  const script = 'console.log(process.cwd(), process.env.PRODUCT, process.env.VSCODE_SOMETHING); process.exitCode = 3';
  const { code, why, output } = await run(`node -e "${script}"`, { env: { PRODUCT: 'cone' } });
  expect({ code, why }).toEqual({ code: 3, why: undefined });
  expect(output).toContain(path.basename(cwd));
  expect(output).toContain('cone undefined');
  expect((await run('a-program-that-does-not-exist')).code).not.toBe(0);
});

it('ends the command and what it started, after the time or when it is asked to', async () => {
  const forever = `node -e "require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' })"`;
  expect(await run(forever, { seconds: 1 })).toMatchObject({ code: null, why: 'timeout' });
  const abort = new AbortController();
  setTimeout(() => abort.abort(), 500);
  expect(await run(forever, { signal: abort.signal })).toMatchObject({ code: null, why: 'stopped' });
});
