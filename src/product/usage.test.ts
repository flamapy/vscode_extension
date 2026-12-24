import { expect, it } from 'vitest';

import type { Feature, ModelDescription } from './model';
import { freeNames, mapRows, signature, usageOf } from './usage';

const feature = (name: string, children: Array<[Feature, number]> = [], instances: Feature['instances'] = null): Feature => ({
  name, type: name === 'Port' ? 'Integer' : 'Boolean', abstract: false, instances,
  groups: children.map(([child, min]) => ({ cardinality: [min, 1], children: [child] })),
});
const model: ModelDescription = {
  root: feature('Shop', [
    [feature('Service', [[feature('Web'), 0], [feature('Port'), 0], [feature('Mail', [[feature('Spam'), 0]]), 0]], [1, null]), 1],
    [feature('Big', [[feature('Huge'), 0]]), 0],
    [feature('Pay'), 0],
  ]),
  constraints: [],
};
const configs = [
  { Shop: true, Pay: true, Big: false, Service: [{ Service: true, Web: true, Port: 80 }, { Web: true, Port: 0 }] },
  { Shop: true, Pay: true, Service: [{ Service: true, Web: true }] },
];

it('says what each configuration has', () => {
  expect(mapRows(model, configs).map(({ name, depth, cells }) => [name, depth, ...cells])).toEqual([
    ['Shop', 0, '✓', '✓'], ['Service', 1, '×2', '×1'], ['Web', 2, '✓ ×2', '✓'], ['Port', 2, '80, 0', ''],
    ['Mail', 2, '', ''], ['Spam', 3, '', ''], ['Big', 1, '', ''], ['Huge', 2, '', ''], ['Pay', 1, '✓', '✓'],
  ]);
});

it('finds the features of no configuration, and those of all', () => {
  expect(usageOf(model, configs, new Set(['Service']))).toEqual({ never: ['Mail', 'Big'], always: ['Pay'] });
  expect(usageOf(model, configs, new Set(['Pay'])).always).toEqual([]);
  expect(usageOf(model, configs.slice(0, 1), new Set()).always).toEqual([]);
  expect(usageOf(model, [], new Set())).toEqual({ never: [], always: [] });
});

it('knows which configurations are the same', () => {
  expect(signature({ B: true, A: 1, C: false, S: [{ Y: true, X: null }] })).toBe(signature({ A: 1, B: true, S: [{ Y: true }] }));
  expect(signature({ A: 1 })).not.toBe(signature({ A: 2 }));
});

it('names the new configurations', () => {
  expect(freeNames('pairs', 3, ['Pairs-2', 'cone'])).toEqual(['pairs-1', 'pairs-3', 'pairs-4']);
});
