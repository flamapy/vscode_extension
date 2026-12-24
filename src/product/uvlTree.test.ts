import { expect, it } from 'vitest';

import { inModel, type Place } from './rename';
import { uvlNames } from './uvlNames';
import { addFeature, makeMandatory, nameOfNode, similar, uvlTree } from './uvlTree';

const apply = (text: string, places: Place[]) => [...places].sort((a, b) => b.start - a.start)
  .reduce((result, { start, end, newText }) => result.slice(0, start) + newText + result.slice(end), text);

const PHONE = `features
    Phone {abstract}
        mandatory
            Screen // the big one
                alternative
                    Basic
                    HD
        optional
            GPS
            // Not for all.
            "The Camera" {Price 3,
                Weight 2}
                [1..2]
                    Flash
            Integer Zoom
constraints
    GPS => Hd
`;

it('reads the tree', () => {
  const [phone] = uvlTree(uvlNames(PHONE).lines);
  expect(phone!.children.map(({ group, children }) => [group, children.map(({ feature }) => feature)]))
    .toEqual([['mandatory', ['Screen']], ['optional', ['GPS', 'The Camera', 'Zoom']]]);
  expect(phone!.children[1]!.children[1]!.children[0]).toMatchObject({ group: '[1..2]' });
  expect(uvlNames(PHONE).unknown.map(({ name }) => name)).toEqual(['Hd']);
});

it('adds features, in the group that there is or in a new one', () => {
  expect(apply(PHONE, addFeature(PHONE, 'Phone', 'Radio', 'mandatory'))).toContain('                    HD\n            Radio\n        optional');
  expect(apply(PHONE, addFeature(PHONE, 'Phone', 'my radio', 'or'))).toContain('            Integer Zoom\n        or\n            "my radio"\nconstraints');
  expect(apply(PHONE, addFeature(PHONE, 'Basic', 'Grey', 'optional'))).toContain('Basic\n                        optional\n                            Grey\n                    HD');
  expect(apply('features\n\tA', addFeature('features\n\tA', 'A', 'B', 'optional'))).toBe('features\n\tA\n\t\toptional\n\t\t\tB');
  expect(apply(PHONE, addFeature(PHONE, 'Phone', 'Radio', 'optional'))).toContain('Zoom\n            Radio\nconstraints');
  const windows = PHONE.replaceAll('\n', '\r\n');
  expect(apply(windows, addFeature(windows, 'Phone', 'Radio', 'optional'))).toContain('Zoom\n            Radio\r\nconstraints');
});

it('makes an optional feature mandatory, with what it has', () => {
  expect(apply(PHONE, makeMandatory(PHONE, 'The Camera'))).toContain(`                    HD
            // Not for all.
            "The Camera" {Price 3,
                Weight 2}
                [1..2]
                    Flash
        optional
            GPS
            Integer Zoom
`);
  const two = 'features\n    A\n        optional\n            B\n            C';
  expect(apply(two, makeMandatory(two, 'C'))).toBe('features\n    A\n        mandatory\n            C\n        optional\n            B');
  const one = 'features\n    A\n        optional\n            B\n';
  expect(apply(one, makeMandatory(one, 'B'))).toBe('features\n    A\n        mandatory\n            B\n');
  expect(makeMandatory(PHONE, 'HD')).toEqual([]);
});

it('renames in files with the line breaks of Windows', () => {
  const windows = PHONE.replaceAll('\n', '\r\n');
  expect(apply(windows, inModel(windows, 'GPS', 'Location'))).toBe(windows.replaceAll('GPS', 'Location'));
});

it('finds similar names, and the name in a node of the graph', () => {
  expect(similar('Hd', ['HD', 'GPS', 'Screen'])).toEqual(['HD']);
  expect(similar('Screne', ['HD', 'Screen'])).toEqual(['Screen']);
  expect(similar('Radio', ['HD', 'Screen'])).toEqual([]);
  expect(['GPS', 'S [1..*]', 'Zoom : Integer', 'S [0..3] : Real', 'a b'].map(nameOfNode)).toEqual(['GPS', 'S', 'Zoom', 'S', 'a b']);
});
