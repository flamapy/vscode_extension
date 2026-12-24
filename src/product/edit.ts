import {
  featuresOf,
  type Feature,
  type ModelDescription,
  type Value,
  type Values,
} from './model';

// The changes of the configuration editor.

/** The instances to go through: [] is the configuration, ['Services', 0] its first service. */
export type Path = Array<string | number>;

export function valuesAt(config: Values, path: Path): Values {
  let values: unknown = config;
  for (const key of path) values = (values as Record<string | number, unknown> | undefined)?.[key];
  return (typeof values === 'object' && values !== null && !Array.isArray(values) ? values : {}) as Values;
}

function edit(config: Values, path: Path, change: (values: Values) => void): Values {
  const copy = structuredClone(config);
  change(valuesAt(copy, path));
  return copy;
}

function forget(values: Values, feature: Feature): void {
  for (const { name } of featuresOf(feature)) delete values[name];
}

/** The children of a group of which only one can be selected, next to `feature`. */
function alternativesTo(root: Feature, feature: Feature): Feature[] {
  for (const parent of featuresOf(root)) {
    const group = parent.groups.find(({ children }) => children.includes(feature));
    if (group) return group.cardinality[1] === 1 ? group.children.filter((child) => child !== feature) : [];
  }
  return [];
}

/** Undefined leaves the feature without a decision. */
export function setValue(
  { root }: ModelDescription, config: Values, path: Path, feature: Feature, value: Value | undefined,
): Values {
  return edit(config, path, (values) => {
    if (value === undefined || value === false) {
      // What is below would select it again.
      forget(values, feature);
      if (value === false) values[feature.name] = false;
    } else {
      for (const other of alternativesTo(root, feature)) forget(values, other);
      values[feature.name] = value;
    }
  });
}

export function addInstance({ root }: ModelDescription, config: Values, path: Path, feature: Feature): Values {
  return edit(config, path, (values) => {
    const known = values[feature.name];
    if (!Array.isArray(known)) for (const other of alternativesTo(root, feature)) forget(values, other);
    values[feature.name] = [...(Array.isArray(known) ? known : []), { [feature.name]: true }];
  });
}

export function removeInstance(config: Values, path: Path, feature: Feature, index: number): Values {
  return edit(config, path, (values) => {
    const known = values[feature.name];
    if (Array.isArray(known)) values[feature.name] = known.filter((_, i) => i !== index);
  });
}

/** What the group of a feature asks of it. */
export function groupText(parent: Feature | undefined, feature: Feature): string {
  const group = parent?.groups.find(({ children }) => children.includes(feature));
  if (!group) return '';
  const { cardinality: [min, max], children } = group;
  if (children.length === 1) return min === 1 ? 'mandatory' : 'optional';
  if (min === 1 && max === 1) return 'alternative';
  if (min === 1 && (max === null || max === children.length)) return 'or';
  return `[${min}..${max ?? '*'}]`;
}

/** The line of a name in the text of a configuration, counted from 0. */
export function lineOf(text: string, feature: string | undefined): number {
  const lines = text.split('\n');
  const key = feature && JSON.stringify(feature);
  return Math.max(0, lines.findIndex((line) => line.includes(key ?? '"config"')));
}

/** The decisions with the features that they force. Not those that need a value or instances. */
export function withForced({ root }: ModelDescription, config: Values, scopes: Array<{ path: Path; selected: string[] }>): Values {
  const plain = new Set([...featuresOf(root)].filter((feature) => feature.type === 'Boolean' && !feature.instances).map(({ name }) => name));
  return scopes.reduce((all, { path, selected }) => edit(all, path, (values) => {
    for (const name of selected) if (plain.has(name)) values[name] = true;
  }), config);
}

// What the editor selects for the user has to go away with the decision that needed it, so the
// editor remembers which features those are.

const keyOf = (path: Path, name: string) => JSON.stringify([...path, name]);

/** The features of a configuration that are not in the decisions of the user. */
export function automaticIn(decided: Values, all: Values, path: Path = []): Set<string> {
  const keys = new Set<string>();
  for (const [name, value] of Object.entries(all)) {
    const own = decided[name];
    if (own === undefined) keys.add(keyOf(path, name));
    else if (Array.isArray(own) && Array.isArray(value)) {
      own.forEach((instance, i) => automaticIn(instance, value[i] ?? {}, [...path, name, i]).forEach((key) => keys.add(key)));
    }
  }
  return keys;
}

export function isAutomatic(keys: ReadonlySet<string>, path: Path, name: string): boolean {
  return keys.has(keyOf(path, name));
}

/** Only the decisions of the user. */
export function decisionsIn(all: Values, keys: ReadonlySet<string>, path: Path = []): Values {
  return Object.fromEntries(Object.entries(all).filter(([name]) => !keys.has(keyOf(path, name))).map(([name, value]) => [
    name, Array.isArray(value) ? value.map((instance, i) => decisionsIn(instance, keys, [...path, name, i])) : value,
  ]));
}
