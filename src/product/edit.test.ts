import { expect, it } from 'vitest';

import { addInstance, groupText, lineOf, removeInstance, setValue, valuesAt } from './edit';
import type { Feature, ModelDescription } from './model';

const f = (name: string, groups: Feature['groups'] = [], instances: Feature['instances'] = null): Feature =>
  ({ name, type: 'Boolean', abstract: false, instances, groups });
const [small, big, secure] = [f('Small'), f('Big'), f('Secure')];
const service = f('Service', [{ cardinality: [0, 1], children: [secure] }], [1, null]);
const size = f('Size', [{ cardinality: [1, 1], children: [small, big] }]);
const model: ModelDescription = {
  root: f('Shop', [{ cardinality: [0, 1], children: [size] }, { cardinality: [1, 1], children: [service] }]), constraints: [],
};

it('replaces the alternative, and forgets what is below', () => {
  const one = setValue(model, {}, [], small, true);
  const other = setValue(model, one, [], big, true);
  expect(other).toEqual({ Big: true });
  expect(setValue(model, other, [], size, false)).toEqual({ Size: false });
  expect(setValue(model, other, [], big, undefined)).toEqual({});
});

it('edits the instances', () => {
  const two = addInstance(model, addInstance(model, {}, [], service), [], service);
  const secured = setValue(model, two, ['Service', 1], secure, true);
  expect(secured).toEqual({ Service: [{ Service: true }, { Service: true, Secure: true }] });
  expect(valuesAt(secured, ['Service', 1])).toEqual({ Service: true, Secure: true });
  expect(removeInstance(secured, [], service, 0)).toEqual({ Service: [{ Service: true, Secure: true }] });
});

it('names the groups, and finds the lines', () => {
  expect([groupText(size, big), groupText(model.root, service), groupText(model.root, size), groupText(undefined, model.root)])
    .toEqual(['alternative', 'mandatory', 'optional', '']);
  expect(lineOf('{\n"config": {\n  "A b": true\n}}', 'A b')).toBe(2);
  expect(lineOf('{\n"config": {\n  "A b": true\n}}', undefined)).toBe(1);
});
