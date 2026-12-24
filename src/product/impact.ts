import { featuresOf, type ModelDescription, type Values } from './model';

// What a change of the model does to the configurations that there are.

/** Without the features that the model does not have, in every instance. */
export function onlyKnown({ root }: ModelDescription, config: Values): Values {
  const names = new Set([...featuresOf(root)].map(({ name }) => name));
  const clean = (values: Values): Values => Object.fromEntries(Object.entries(values).filter(([name]) => names.has(name))
    .map(([name, value]) => [name, Array.isArray(value) ? value.map(clean) : value]));
  return clean(config);
}

export interface Impact {
  name: string;
  before: boolean;
  /** Why it is not valid with the new version. Empty: it is. */
  reasons: string[];
}

export function impactText(impacts: Impact[]): string {
  if (impacts.length === 0) return '';
  const broken = impacts.filter(({ before, reasons }) => before && reasons.length > 0);
  const fixed = impacts.filter(({ before, reasons }) => !before && reasons.length === 0);
  const still = impacts.filter(({ before, reasons }) => !before && reasons.length > 0);
  return [
    broken.length === 0 ? 'Every configuration that was valid still is.'
      : `${broken.length} of the ${impacts.length} configurations ${broken.length === 1 ? 'stops' : 'stop'} being valid:`,
    ...broken.map(({ name, reasons }) => `- ${name}: ${reasons.join('; ')}`),
    ...(fixed.length ? [`Now valid, and not before: ${fixed.map(({ name }) => name).join(', ')}.`] : []),
    ...(still.length ? [`Not valid in either version: ${still.map(({ name }) => name).join(', ')}.`] : []),
  ].join('\n');
}
