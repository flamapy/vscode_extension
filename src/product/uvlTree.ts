// What the extension adds to the code of the IDE that reads and changes the text of a model
// (flamapy-ide/packages/plugin-flamapy-engine/src/uvl).

export const GROUP_NAMES = ['mandatory', 'optional', 'alternative', 'or'] as const;

/** The names most like one with a mistake. */
export function similar(name: string, names: Iterable<string>, most = 3): string[] {
  const limit = Math.max(1, Math.floor(name.length / 3));
  return [...new Set(names)].map((other) => ({ other, far: distance(name.toLowerCase(), other.toLowerCase()) }))
    .filter(({ far }) => far <= limit).sort((a, b) => a.far - b.far || a.other.localeCompare(b.other)).slice(0, most).map(({ other }) => other);
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return row[b.length]!;
}

/** The feature of a node of the graph, which writes also its instances and its type. */
export function nameOfNode(text: string): string {
  return text.replace(/( \[\d+\.\.(\d+|\*)\])?( : [A-Za-z]+)?$/, '');
}
