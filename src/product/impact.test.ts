import { expect, it } from 'vitest';

import { impactText, onlyKnown } from './impact';
import type { Feature, ModelDescription } from './model';

const feature = (name: string, children: Feature[] = []): Feature => ({ name, type: 'Boolean', abstract: false, instances: null, groups: children.map((child) => ({ cardinality: [0, 1], children: [child] })) });

it('leaves out what the model does not have, also in the instances', () => {
  const model: ModelDescription = { root: feature('A', [{ ...feature('S', [feature('X')]), instances: [1, 2] }]), constraints: [] };
  expect(onlyKnown(model, { A: true, Gone: true, S: [{ S: true, X: true, Old: 3 }] })).toEqual({ A: true, S: [{ S: true, X: true }] });
});

it('says which configurations stop being valid', () => {
  expect(impactText([])).toBe('');
  expect(impactText([{ name: 'a', before: true, reasons: [] }])).toBe('Every configuration that was valid still is.');
  expect(impactText([
    { name: 'a', before: true, reasons: ['x', 'y'] }, { name: 'b', before: false, reasons: [] }, { name: 'c', before: false, reasons: ['z'] },
  ])).toBe('1 of the 3 configurations stops being valid:\n- a: x; y\nNow valid, and not before: b.\nNot valid in either version: c.');
});
