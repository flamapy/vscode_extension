import { childrenOf, featuresOf, isSelected, type Feature, type ModelDescription, type Value, type Values } from './model';

// How the configurations of a product line use the features of the model.

/** The values of a feature in a configuration: one for each instance that has it. */
function valuesOf(config: Values, name: string): Value[] {
  return Object.entries(config).flatMap(([key, value]) => [
    ...(key === name && isSelected(value) ? [value!] : []),
    ...(Array.isArray(value) ? value.flatMap((instance) => valuesOf(key === name ? without(instance, name) : instance, name)) : []),
  ]);
}

/** An instance has the feature itself, too: `Flavors: [{ Flavors: true }]`. */
function without(instance: Values, name: string): Values {
  const { [name]: _, ...others } = instance;
  return others;
}

export interface MapRow {
  name: string;
  depth: number;
  abstract: boolean;
  /** What each configuration has: nothing, ✓, a value or a number of instances. */
  cells: string[];
}

export function mapRows({ root }: ModelDescription, configs: Values[]): MapRow[] {
  const rows: MapRow[] = [];
  const visit = (feature: Feature, depth: number) => {
    rows.push({ name: feature.name, depth, abstract: feature.abstract, cells: configs.map((config) => cellOf(valuesOf(config, feature.name))) });
    for (const child of childrenOf(feature)) visit(child, depth + 1);
  };
  visit(root, 0);
  return rows;
}

function cellOf(values: Value[]): string {
  const [first] = values;
  if (first === undefined) return '';
  if (Array.isArray(first)) return `×${first.length}`;
  if (values.length > 1) return first === true ? `✓ ×${values.length}` : values.join(', ');
  return first === true ? '✓' : String(first) || '""';
}

/**
 * The features that no configuration has, and the optional ones that all have. Only the highest
 * ones: below them it is the same. `core` are those that every product has.
 */
export function usageOf(model: ModelDescription, configs: Values[], core: ReadonlySet<string>): { never: string[]; always: string[] } {
  const [never, always]: [string[], string[]] = [[], []];
  if (configs.length === 0) return { never, always };
  const count = new Map([...featuresOf(model.root)].map(({ name }) => [name, configs.filter((config) => valuesOf(config, name).length > 0).length]));
  const visit = (feature: Feature, inInstance: boolean) => {
    for (const { cardinality, children } of feature.groups) {
      for (const child of children) {
        const used = count.get(child.name)!;
        if (used === 0) never.push(child.name);
        const free = cardinality[0] < children.length && !core.has(child.name) && !inInstance;
        if (configs.length > 1 && used === configs.length && free) always.push(child.name);
        if (used > 0) visit(child, inInstance || Boolean(child.instances));
      }
    }
  };
  visit(model.root, false);
  return { never, always };
}

/** The same text for two configurations that select the same. */
export function signature(config: Values): string {
  const selected = (values: Values): unknown => Object.entries(values).filter(([, value]) => isSelected(value))
    .sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, value]) => [name, Array.isArray(value) ? value.map(selected) : value]);
  return JSON.stringify(selected(config));
}

/** `count` names that no configuration has: pairs-1, pairs-2… */
export function freeNames(prefix: string, count: number, taken: Iterable<string>): string[] {
  const used = new Set([...taken].map((name) => name.toLowerCase()));
  const names: string[] = [];
  for (let i = 1; names.length < count; i++) {
    if (!used.has(`${prefix}-${i}`.toLowerCase())) names.push(`${prefix}-${i}`);
  }
  return names;
}
