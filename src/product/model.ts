// The model as the configurations need it (products.py describes it), and the configurations as
// UVengine and UVLS write them: { "file": "model.uvl", "config": { name: value } }.

/** Lowest and highest number; null is no limit. */
export type Range = [min: number, max: number | null];

export interface Feature {
  name: string;
  type: 'Boolean' | 'Integer' | 'Real' | 'String';
  abstract: boolean;
  /** How many instances it may have, each with its own configuration. Null: it is not repeated. */
  instances: Range | null;
  groups: Array<{ cardinality: Range; children: Feature[] }>;
}

/** Null is what is not logic between features, such as sums and comparisons. */
export type Formula = { op: string; args: Formula[] } | { feature: string } | null;

export interface Constraint {
  text: string;
  formula: Formula;
  features: string[];
}

export interface ModelDescription {
  root: Feature;
  constraints: Constraint[];
}

/** A feature that is not there is not selected. The instances of a feature are a list. */
export type Value = boolean | number | string | null | Values[];
export interface Values {
  [feature: string]: Value | undefined;
}

export interface ConfigurationFile {
  file: string;
  config: Values;
}

export function parseConfiguration(text: string): ConfigurationFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`It is not valid JSON: ${(error as Error).message}`);
  }
  const { config, file } = (parsed ?? {}) as Partial<ConfigurationFile>;
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    throw new Error('It needs a "config" object, with the value of each feature.');
  }
  return { file: typeof file === 'string' ? file : 'model.uvl', config };
}

export function configurationText(configuration: ConfigurationFile): string {
  return `${JSON.stringify(configuration, null, 2)}\n`;
}

/** The children of a feature, whatever their group. */
export function childrenOf(feature: Feature): Feature[] {
  return feature.groups.flatMap((group) => group.children);
}

export function* featuresOf(root: Feature): Generator<Feature> {
  yield root;
  for (const child of childrenOf(root)) yield* featuresOf(child);
}

export function isSelected(value: Value | undefined): boolean {
  return Array.isArray(value) ? value.length > 0 : value !== undefined && value !== null && value !== false;
}
