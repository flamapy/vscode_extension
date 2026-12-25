import { expect, it } from 'vitest';
import { Memory } from './memory';

it('gives back what was just written, although VS Code does not yet', () => {
  const late = { keys: () => [], get: () => undefined, update: () => new Promise<void>(() => {}) };
  const memory = new Memory(late as never);
  void memory.update('a', { x: 1 });
  void memory.update('a', { ...memory.get('a', {}), y: 2 });
  expect([memory.get('a', {}), memory.get('b', 'none')]).toEqual([{ x: 1, y: 2 }, 'none']);
});
