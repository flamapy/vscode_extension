import { expect, it } from 'vitest';

import type { EngineWorkerService } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/services';
import { sharedModelWorker } from './modelWorker';

function fakeEngine() {
  const calls: string[] = [];
  let model = '';
  const listeners: Array<() => void> = [];
  const worker = {
    isLoaded: true,
    onStateChange: (listener: () => void) => (listeners.push(listener), { dispose() {} }),
    async call(action: string, data?: unknown) {
      calls.push(action);
      if (action === 'validateModel') return (model = data as string) === 'bad' ? { valid: false } : { valid: true };
      return `${action} of ${model}`;
    },
  };
  return {
    calls,
    worker: worker as unknown as EngineWorkerService,
    restart() {
      worker.isLoaded = false;
      listeners.forEach((listener) => listener());
      worker.isLoaded = true;
    },
  };
}

it('loads the model of each call, only when the engine has another', async () => {
  const { calls, worker } = fakeEngine();
  const forModel = sharedModelWorker(worker);
  const a = forModel(() => 'a');
  const b = forModel(() => 'b');
  await a.call('validateModel', 'a');
  expect(await a.call('getFeatures')).toBe('getFeatures of a');
  expect(await Promise.all([a.call('x'), b.call('x'), a.call('y'), a.call('z')])).toEqual(['x of a', 'x of b', 'y of a', 'z of a']);
  expect(calls).toEqual(['validateModel', 'getFeatures', 'x', 'validateModel', 'x', 'validateModel', 'y', 'z']);
});

it('refuses a model that is not valid, and loads it again after a restart', async () => {
  const { calls, worker, restart } = fakeEngine();
  const forModel = sharedModelWorker(worker);
  await expect(forModel(() => 'bad').call('getFeatures')).rejects.toThrow('not valid');
  const a = forModel(() => 'a');
  await a.call('x');
  restart();
  calls.length = 0;
  await a.call('x');
  expect(calls).toEqual(['validateModel', 'x']);
});

it('gives the engine the imported files, and loads the model again when one changes', async () => {
  const { calls, worker } = fakeEngine();
  let imported = 'one';
  const forModel = sharedModelWorker(worker, (text, folder: string) => (text === 'a' ? Promise.resolve({ [`${folder}.uvl`]: imported }) : undefined));
  const a = forModel(() => 'a', 'x');
  await a.call('validateModel', 'a');
  expect(await a.call('one')).toBe('one of a');
  await forModel(() => 'b', 'x').call('two');
  imported = 'other';
  await a.call('three');
  await a.call('four');
  imported = 'again';
  await a.call('five');
  expect(calls).toEqual([
    'products.setImports', 'validateModel', 'one', 'validateModel', 'two',
    'products.setImports', 'validateModel', 'three', 'four', 'products.setImports', 'validateModel', 'five']);
});
