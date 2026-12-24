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

/** Facts that are true in the same products, with a bit for each one that fails or passes. */
interface Group {
  facts: Fact[][];
  fails: Uint32Array;
  passes: Uint32Array;
}

/** With few products, thousands of pairs can explain the same. */
const MOST_PAIRS = 500;

const countBits = (word: number): number => {
  let count = 0;
  for (let rest = word; rest !== 0; rest &= rest - 1) count += 1;
  return count;
};
const total = (words: Uint32Array) => words.reduce((sum, word) => sum + countBits(word), 0);
const and = (a: Uint32Array, b: Uint32Array) => a.map((word, i) => word & b[i]!);

/**
 * The features that some failing products have and no passing one has, those of most failures
 * first. For the failures that these do not explain, the pairs that explain the most, and again
 * with the rest. Values, and which instance has a feature, do not count.
 */
export function suspectsOf({ root }: ModelDescription, products: Tested[]): Suspect[] {
  const failing = products.filter(({ passed }) => !passed).map(({ config }) => new Set(namesIn(config)));
  const passing = products.filter(({ passed }) => passed).map(({ config }) => new Set(namesIn(config)));
  if (failing.length === 0 || passing.length === 0) return [];
  const bits = (sets: Array<Set<string>>, { feature, selected }: Fact) => {
    const words = new Uint32Array(Math.ceil(sets.length / 32));
    sets.forEach((set, i) => {
      if (set.has(feature) === selected) words[i >> 5]! |= 1 << (i & 31);
    });
    return words;
  };
  const groups = new Map<string, Group>();
  for (const selected of [true, false]) {
    for (const { name: feature } of featuresOf(root)) {
      const fact = { feature, selected };
      add(groups, [fact], bits(failing, fact), bits(passing, fact));
    }
  }
  const suspect = ({ facts: [facts, ...same], fails }: Group): Suspect => ({ facts: facts!, same, failed: total(fails) });
  const useful = [...groups.values()].filter(({ fails, passes }) => total(fails) > 0 && total(fails) + total(passes) < products.length);
  const alone = useful.filter(({ passes }) => total(passes) === 0);
  const result = alone.map(suspect).sort((a, b) => b.failed - a.failed);

  // Of the failures that nothing explains yet.
  const left = Uint32Array.from({ length: Math.ceil(failing.length / 32) }, (_, i) => failing.slice(i * 32, i * 32 + 32).reduce((word, __, bit) => word | (1 << bit), 0));
  const explain = (fails: Uint32Array) => fails.forEach((word, i) => { left[i]! &= ~word; });
  for (const { fails } of alone) explain(fails);
  const others = useful.filter(({ passes }) => total(passes) > 0);
  while (total(left) > 0) {
    const pairs = bestPairs(others, left);
    if (pairs.length === 0) break;
    result.push(...pairs.map(suspect));
    for (const { fails } of pairs) explain(fails);
  }
  return result;
}

/** The pairs that no passing product has, and that explain the most of the failures that are left. */
function bestPairs(groups: Group[], left: Uint32Array): Group[] {
  let best = 1;
  let found = new Map<string, Group>();
  for (let i = 0; i < groups.length; i++) {
    const a = groups[i]!;
    for (let j = i + 1; j < groups.length; j++) {
      const b = groups[j]!;
      let together = 0;
      for (let k = 0; k < a.passes.length && together === 0; k++) together |= a.passes[k]! & b.passes[k]!;
      if (together !== 0) continue;
      let explained = 0;
      for (let k = 0; k < left.length; k++) explained += countBits(a.fails[k]! & b.fails[k]! & left[k]!);
      if (explained < best) continue;
      if (explained > best) {
        best = explained;
        found = new Map();
      }
      const fails = and(a.fails, b.fails);
      if (found.size < MOST_PAIRS) add(found, [...a.facts[0]!, ...b.facts[0]!], fails, and(a.passes, b.passes));
    }
  }
  return [...found.values()].sort((a, b) => total(b.fails) - total(a.fails));
}

/** Joins those that are true in the same products. */
function add(groups: Map<string, Group>, facts: Fact[], fails: Uint32Array, passes: Uint32Array): void {
  const key = `${fails.join()} ${passes.join()}`;
  const known = groups.get(key);
  if (!known) groups.set(key, { facts: [facts], fails, passes });
  else if (known.facts.length < MOST_PAIRS) known.facts.push(facts);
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
