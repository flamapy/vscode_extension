import { uvlName, uvlNames } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/uvl/names';

// Where a feature is in the files of a product line, and what to write there to rename it.

export interface Place {
  start: number;
  end: number;
  newText: string;
}

/** `newName` is without the prefix that `name` may have. */
export function inModel(text: string, name: string, newName = name): Place[] {
  return uvlNames(text).uses.filter((use) => use.name === name).map(({ start, end }) => ({ start, end, newText: uvlName(newName) }));
}

/** The keys of a configuration: the names are never values. */
export function inConfiguration(text: string, name: string, newName = name): Place[] {
  return [...text.matchAll(/"(?:[^"\\]|\\.)*"(?=(\s*:)?)/g)]
    .filter((match) => match[1] !== undefined && match[0] === JSON.stringify(name))
    .map(({ index, 0: key }) => ({ start: index, end: index + key.length, newText: JSON.stringify(newName) }));
}

/** The first column of the rows. */
export function inMapping(text: string, name: string, newName = name): Place[] {
  const places: Place[] = [];
  for (const row of text.matchAll(/^([ \t]*)("(?:[^"\n]|"")*"|[^,"\r\n]*)/gm)) {
    const [, space = '', cell = ''] = row;
    const value = cell.startsWith('"') ? cell.slice(1, -1).replaceAll('""', '"') : cell.trimEnd();
    if (row.index === 0 || value !== name) continue;
    const start = row.index + space.length;
    const length = cell.startsWith('"') ? cell.length : value.length;
    places.push({ start, end: start + length, newText: cell.startsWith('"') || newName.includes(',') ? `"${newName}"` : newName });
  }
  return places;
}

/**
 * The name in the code of a template, on some of its lines, which are those where flamapy knows
 * that it is the feature. A string counts only in config['The name'].
 */
export function inTemplate(text: string, name: string, lines: ReadonlySet<number>, newName = name): Place[] {
  const places: Place[] = [];
  const lineAt = (offset: number) => text.slice(0, offset).split('\n').length;
  for (const tag of text.matchAll(/\{#[\s\S]*?#\}|\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}/g)) {
    if (tag[0].startsWith('{#')) continue;
    for (const token of tag[0].matchAll(/(\[\s*)?('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")(\s*\])?|[\p{L}_][\p{L}\p{N}_]*(?!\s*=(?!=))/gu)) {
      const [whole, open, string, close] = token;
      let start = tag.index + token.index;
      let value = whole;
      if (string) {
        if (!open || !close) continue;
        start += open.length + 1;
        value = string.slice(1, -1);
      }
      if (value !== name || !lines.has(lineAt(start))) continue;
      if (!string && !/^[\p{L}_][\p{L}\p{N}_]*$/u.test(newName)) {
        throw new Error(`A template uses '${name}' as a variable, so the new name can only have letters, numbers and "_". Or give it a name for the templates in mapping.csv first.`);
      }
      places.push({ start, end: start + value.length, newText: newName });
    }
  }
  return places;
}
