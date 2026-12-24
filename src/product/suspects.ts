import { featuresOf, isSelected, type ModelDescription, type Values } from './model';

// Which features may be the reason why some products fail their tests.

/** A feature that is in a product, or that is not. */
export interface Fact {
  feature: string;
  selected: boolean;
}

export interface Suspect {
  facts: Fact[];
  /** How many of the products that fail have it. No product that passes does. */
  failed: number;
  /** Other features that are always together with these in the tested products. */
  same: Fact[][];
}

export interface Tested {
  config: Values;
  passed: boolean;
}

function namesIn(values: Values): string[] {
  return Object.entries(values).flatMap(([name, value]) =>
    isSelected(value) ? [name, ...(Array.isArray(value) ? value.flatMap(namesIn) : [])] : []);
}

/**
 * The features, or else the pairs of features, that some failing products have and no passing
 * one has, those of most failures first. Values, and which instance has a feature, do not count.
 */
export function suspectsOf({ root }: ModelDescription, products: Tested[]): Suspect[] {
  if (!products.some(({ passed }) => passed) || products.every(({ passed }) => passed)) return [];
  const have = products.map(({ config }) => new Set(namesIn(config)));
  const names = [...featuresOf(root)].map(({ name }) => name);
  // Where each fact is true, as text: '1011'. Those that do not change say nothing.
  const facts = [true, false].flatMap((selected) => names.map((feature) => ({
    facts: [{ feature, selected }], where: have.map((set) => (set.has(feature) === selected ? 1 : 0)),
  }))).filter(({ where }) => where.includes(1) && where.includes(0));
  const isSuspect = (where: number[]) => where.some((is, i) => is && !products[i]!.passed) && where.every((is, i) => !is || !products[i]!.passed);

  const found = collect(facts.filter(({ where }) => isSuspect(where)));
  const failures = products.filter(({ passed }) => !passed).length;
  if (found.some(({ failed }) => failed === failures)) return found;
  // No feature is alone in every failure. Pairs of those that are not suspects on their own;
  // features that are always together count once.
  const groups = collect(facts.filter(({ where }) => !isSuspect(where)));
  const pairs = groups.flatMap((a, i) => groups.slice(i + 1).map((b) => ({
    facts: [...a.facts, ...b.facts], where: a.where.map((is, j) => (is && b.where[j] ? 1 : 0)),
  }))).filter(({ where }) => isSuspect(where));
  return [...found, ...collect(pairs)].sort((a, b) => b.failed - a.failed || a.facts.length - b.facts.length);

  /** Joins those that are true in the same products. */
  function collect(list: Array<{ facts: Fact[]; where: number[] }>): Array<Suspect & { where: number[] }> {
    const byWhere = new Map<string, Suspect & { where: number[] }>();
    for (const { facts: these, where } of list) {
      const known = byWhere.get(where.join(''));
      if (known) known.same.push(these);
      else byWhere.set(where.join(''), { facts: these, where, same: [], failed: where.filter((is, i) => is && !products[i]!.passed).length });
    }
    return [...byWhere.values()].sort((a, b) => b.failed - a.failed);
  }
}

const factText = ({ feature, selected }: Fact) => `${selected ? 'with' : 'without'} '${feature}'`;
const factsText = (facts: Fact[]) => facts.map(factText).join(' and ');

export function suspectsText(suspects: Suspect[], products: Tested[], most = 10): string {
  const failures = products.filter(({ passed }) => !passed).length;
  if (failures === 0) return '';
  if (failures === products.length) return 'Every product fails, so the features do not say why. The reason may be in what all of them have, or in the command.';
  if (suspects.length === 0) return 'No feature, nor pair of features, is only in products that fail. The reason may be three or more features together, or a value.';
  const lines = suspects.slice(0, most).map(({ facts, failed, same }) =>
    `- ${factsText(facts)}: ${failed} of the ${failures} that fail${same.length ? `. In these products it is the same as ${same.slice(0, 5).map(factsText).join(', or ')}${same.length > 5 ? `, and ${same.length - 5} more` : ''}` : ''}`);
  return [
    'What only the products that fail have:', '', ...lines,
    ...(suspects.length > most ? [`- and ${suspects.length - most} more`] : []),
  ].join('\n');
}

/**
 * Decisions for new products that tell the suspects apart: each one has a suspect, and not the
 * others. Of those that were always together, too.
 */
export function apart(suspects: Suspect[], most = 6): Values[] {
  const all = suspects.flatMap(({ facts, same }) => [facts, ...same]).slice(0, most);
  if (all.length < 2) return [];
  return all.map((mine) => {
    const decisions: Values = Object.fromEntries(mine.map(({ feature, selected }) => [feature, selected]));
    for (const other of all) {
      // One of the facts of the other is enough to not have it.
      const free = other === mine ? undefined : other.find(({ feature }) => !(feature in decisions));
      if (free) decisions[free.feature] = !free.selected;
    }
    return decisions;
  });
}
