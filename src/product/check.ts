import {
  childrenOf,
  featuresOf,
  isSelected,
  type Constraint,
  type Feature,
  type Formula,
  type ModelDescription,
  type Range,
  type Value,
  type Values,
} from './model';

// Whether the model allows a configuration, and why not. flamapy has no operation for the
// features with several instances, such as `Services cardinality [1..*]`, and does not say why.

export interface Reason {
  message: string;
  /** The name in the configuration that it is about. */
  feature?: string;
}

export interface Check {
  /** With the parents and the mandatory children of the selected features. */
  config: Values;
  reasons: Reason[];
  /** The constraints that are not logic between features of the same instance. */
  unchecked: Constraint[];
  /** Whether every feature has one instance at most, so that flamapy can check it. */
  plain: boolean;
}

export function checkConfiguration(model: ModelDescription, config: Values): Check {
  const plain = [...featuresOf(model.root)].every((feature) => !feature.instances);
  const unchecked = model.constraints.filter(
    (constraint) => constraint.formula === null || !sameInstance(model.root, constraint) || hasUnknown(constraint.formula));
  const checked = model.constraints.filter((constraint) => !unchecked.includes(constraint));
  const reasons: Reason[] = [];
  const complete = checkInstance(model.root, config, checked, reasons, '');
  return { config: complete, reasons, unchecked, plain };
}

function hasUnknown(formula: Formula): boolean {
  return formula === null || ('args' in formula && formula.args.some(hasUnknown));
}

/** The features of an instance of `root`: those below, but not what is in their instances. */
function* ofInstance(root: Feature): Generator<Feature> {
  yield root;
  for (const child of childrenOf(root)) {
    if (child.instances) yield child;
    else yield* ofInstance(child);
  }
}

/** The repeated features directly in an instance. */
function repeatedIn(root: Feature): Feature[] {
  return [...ofInstance(root)].filter((feature) => feature !== root && feature.instances);
}

/** Whether a constraint is about the features of one instance, and not of several levels. */
function sameInstance(root: Feature, constraint: Constraint): boolean {
  const names = new Set([...ofInstance(root)].map((feature) => feature.name));
  return constraint.features.every((name) => names.has(name))
    || repeatedIn(root).some((feature) => sameInstance(feature, constraint));
}

/** Checks `values`, the configuration of an instance of `root`, and returns it completed. */
function checkInstance(root: Feature, values: Values, constraints: Constraint[], reasons: Reason[], where: string): Values {
  const features = new Map([...ofInstance(root)].map((feature) => [feature.name, feature]));
  const say = (message: string, feature?: string) => reasons.push({ message: message + where, feature });
  const parents = new Map<Feature, Feature>();
  for (const feature of features.values()) {
    if (feature !== root && feature.instances) continue;
    for (const child of childrenOf(feature)) parents.set(child, feature);
  }

  for (const [name, value] of Object.entries(values)) {
    const feature = features.get(name);
    if (!feature) {
      const container = isSelected(value) ? containerOf(root, name) : undefined;
      if (container) say(`'${name}' has to be in an instance of '${container}'`, name);
      else if (![...featuresOf(root)].some((other) => other.name === name)) say(`The model has no feature '${name}'`, name);
    } else {
      const problem = valueProblem(feature, value, feature === root);
      if (problem) say(`'${name}' ${problem}`, name);
    }
  }

  // The parents of what is selected, and the mandatory children.
  const selected = new Map<Feature, Value>();
  const select = (feature: Feature, because?: Feature): void => {
    if (selected.has(feature)) return;
    const value = values[feature.name];
    if (because && value === false) {
      say(`'${feature.name}' is not selected, but '${because.name}' needs it`, feature.name);
    }
    if (feature !== root && feature.instances) {
      selected.set(feature, Array.isArray(value) ? value : []);
    } else {
      selected.set(feature, isSelected(value) && !Array.isArray(value) ? value! : true);
      if (because && feature.type !== 'Boolean' && !isSelected(value)) say(`'${feature.name}' needs a value`, feature.name);
    }
    const parent = parents.get(feature);
    if (parent) select(parent, feature);
    if (feature !== root && feature.instances) return;
    for (const { cardinality, children } of feature.groups) {
      if (cardinality[0] === children.length) for (const child of children) select(child, feature);
    }
  };
  select(root);
  if (values[root.name] === false) say(`'${root.name}' is the root of the model, and has to be selected`, root.name);
  for (const [name, feature] of features) if (isSelected(values[name])) select(feature);

  for (const feature of selected.keys()) {
    if (feature !== root && feature.instances) {
      const instances = selected.get(feature) as Values[];
      // Optional: it may have none.
      if (!inRange(instances.length, feature.instances)) {
        say(`'${feature.name}' needs ${rangeText(feature.instances, 'instance')}, and has ${instances.length}`, feature.name);
      }
      selected.set(feature, instances.map((instance, index) =>
        checkInstance(feature, instance, constraints, reasons, ` (in '${feature.name}' ${index + 1}${where && `,${where.slice(2, -1)}`})`)));
      continue;
    }
    for (const { cardinality, children } of feature.groups) {
      const chosen = children.filter((child) => selected.has(child)).map((child) => `'${child.name}'`);
      if (inRange(chosen.length, cardinality) || cardinality[0] === children.length) continue;
      const names = children.map((child) => `'${child.name}'`).join(', ');
      say(`'${feature.name}' needs ${rangeText(cardinality)} of ${names}, and has ${chosen.join(' and ') || 'none'}`, feature.name);
    }
  }

  for (const { text, formula, features: used } of constraints) {
    // A repeated feature is in the instance that has it, and in each of its own.
    const mine = used.every((name) => features.has(name)) && (used.length > 0 || where === '');
    if (!mine || (used.length === 1 && used[0] === root.name && where !== '')) continue;
    if (!holds(formula, (name) => selected.has(features.get(name)!) && isPresent(selected.get(features.get(name)!)!))) {
      say(`It does not satisfy the constraint ${text}`, used.find((name) => isSelected(values[name])) ?? used[0]);
    }
  }

  // In the order of the user, and then of the model. What is not selected stays as it was.
  const complete: Values = { ...values };
  for (const [feature, value] of selected) complete[feature.name] = value;
  return complete;
}

function isPresent(value: Value): boolean {
  return !Array.isArray(value) || value.length > 0;
}

function containerOf(root: Feature, name: string): string | undefined {
  return repeatedIn(root).find((feature) => [...featuresOf(feature)].some((other) => other.name === name))?.name;
}

/** What is wrong with a value, to go after the name of the feature. */
export function valueProblem(feature: Feature, value: Value | undefined, inItsInstance = false): string | undefined {
  if (value === undefined || value === null || value === false) return undefined;
  if (feature.instances && !inItsInstance) {
    return Array.isArray(value) && value.every((item) => typeof item === 'object' && item !== null && !Array.isArray(item))
      ? undefined
      : 'needs a list with the configuration of each instance';
  }
  switch (feature.type) {
    case 'Boolean':
      return value === true ? undefined : 'can only be true or false';
    case 'Integer':
      return Number.isInteger(value) ? undefined : 'needs a whole number';
    case 'Real':
      return typeof value === 'number' ? undefined : 'needs a number';
    case 'String':
      return typeof value === 'string' ? undefined : 'needs a text';
  }
}

function inRange(count: number, [min, max]: Range): boolean {
  return count >= min && (max === null || count <= max);
}

function rangeText([min, max]: Range, noun = ''): string {
  const text = min === max ? `exactly ${min === 1 ? 'one' : min}`
    : max === null ? `at least ${min === 1 ? 'one' : min}`
      : min === 0 ? `at most ${max === 1 ? 'one' : max}` : `between ${min} and ${max}`;
  return noun ? `${text} ${noun}${(max ?? min) === 1 ? '' : 's'}` : text;
}

function holds(formula: Formula, has: (feature: string) => boolean): boolean {
  if (formula === null) return true;
  if ('feature' in formula) return has(formula.feature);
  const [a, b] = formula.args.map((arg) => holds(arg, has));
  switch (formula.op) {
    case 'NOT': return !a;
    case 'AND': return a! && b!;
    case 'OR': return a! || b!;
    case 'XOR': return a !== b;
    case 'EQUIVALENCE': return a === b;
    case 'EXCLUDES': return !(a && b);
    case 'REQUIRES':
    case 'IMPLIES': return !a || b!;
    default: throw new Error(`Unknown operator ${formula.op}`);
  }
}
