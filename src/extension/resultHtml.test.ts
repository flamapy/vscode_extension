import { expect, it } from 'vitest';
import { MAX_ROWS, resultHtml, resultText } from './resultHtml';

it('escapes the names of the features', () => {
  const html = resultHtml({ kind: 'configuration', selected: ['<img src=x onerror=alert(1)>', "'a' & \"b\""] });
  expect(html).not.toContain('<img');
  expect(html).not.toContain('"b"');
});

it('says when a result is not exact, and which solver gave it', () => {
  const html = resultHtml({ kind: 'text', value: '3', provenance: { exact: false, solver: 'z3', caveats: ['a < b'] } });
  expect(html).toContain('<b>Not exact</b>: a &#60; b');
  expect(html).toContain('Solver: Z3');
});

it('shows a part of a large result, and copies it all', () => {
  const rows = Array.from({ length: MAX_ROWS + 5 }, (_, i) => [`F${i}`]);
  expect(resultHtml({ kind: 'table', columns: ['Name'], rows })).toContain('and 5 more');
  expect(resultText({ kind: 'table', columns: ['Name'], rows }).split('\n')).toHaveLength(MAX_ROWS + 5);
});

it('copies tables with tabs', () => {
  expect(resultText({ kind: 'table', columns: ['A', 'B'], rows: [[1, true], ['x\ty', null]] })).toBe('A\tB\n1\tTrue\nx y\t');
});
