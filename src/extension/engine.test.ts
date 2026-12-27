import path from 'node:path';
import { createPluginSettings } from '@flamapy/ide-plugin-api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createEngine, type Engine } from './engine';

// The built engine: npm run build first.
let engine: Engine;

beforeAll(async () => {
  const saved = new Map<string, string>();
  engine = createEngine(
    path.resolve(__dirname, '../../dist'),
    createPluginSettings('test', { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => void saved.set(key, value) }),
  );
  await new Promise<void>((resolve) => {
    engine.worker.onStateChange(() => engine.worker.isLoaded && resolve());
  });
});
afterAll(() => engine?.dispose());

const run = async (method: string, args = {}) => {
  const { result } = (await engine.worker.call('executeFacadeOperation', { method, args, asView: true })) as { result: string };
  return JSON.parse(result);
};

describe('the engine in a thread of Node', () => {
  it('validates and counts with each solver', async () => {
    const model = 'features\n    A\n        optional\n            B\n            C\n';
    expect(await engine.worker.call('validateModel', model)).toEqual({ valid: true });
    for (const backend of ['sat', 'bdd', 'z3']) {
      expect(await run('configurations_number', { backend })).toMatchObject({ value: '4', provenance: { solver: backend } });
    }
  });

  it('gives all the digits of a large count', async () => {
    const large = `features\n    A\n        optional\n${Array.from({ length: 15000 }, (_, i) => `            F${i}`).join('\n')}\n`;
    expect(await engine.worker.call('validateModel', large)).toEqual({ valid: true });
    expect((await run('estimated_number_of_configurations')).value).toBe(String(2n ** 15000n));
  }, 60_000);

  it('installs an optional solver', async () => {
    expect(engine.catalog.installedBackends()).not.toContain('sdd');
    await engine.worker.installFlamapyPlugin('sdd');
    expect(engine.catalog.installedBackends()).toContain('sdd');
  });

  it('stops an operation without starting again', async () => {
    const many = `features\n    A\n        optional\n${Array.from({ length: 40 }, (_, i) => `            F${i}`).join('\n')}\n`;
    await engine.worker.call('validateModel', many);
    const listing = run('configurations', { backend: 'bdd' });
    setTimeout(() => engine.worker.stop(), 500);
    await expect(listing).rejects.toThrow('KeyboardInterrupt');
    expect(engine.worker.isLoaded).toBe(true);
    expect((await run('configurations_number')).value).toBe(String(2 ** 40));
  });
});
