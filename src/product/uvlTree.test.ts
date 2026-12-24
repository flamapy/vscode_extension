import { expect, it } from 'vitest';

import { inModel, type Place } from './rename';
import { nameOfNode, similar } from './uvlTree';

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
