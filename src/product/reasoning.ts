import type { ModelDescription, Values } from './model';
import type { Path } from './edit';

// The questions that reasoning.py answers.

export interface Why {
  /** The decisions, and the rules of the model, that are the reason. */
  features: string[];
  reasons: string[];
}

export interface Scope {
  path: Path;
  selected: string[];
  deselected: string[];
  conflict: Why | null;
}
/** How many configurations have some decisions. */
export interface Left {
  number: number;
  exact: boolean;
}

export interface Completed {
  config: Values;
  /** Decisions that were in conflict with others. */
  dropped: string[];
  /** Selected features that need a value. */
  needs: string[];
}

export type Defect = { reasons: string[] } & (
  | { kind: 'void' | 'dead'; feature: string }
  | { kind: 'falseOptional'; feature: string; parent: string }
  | { kind: 'redundant'; constraint: number });

export interface Comparison {
  added: Array<{ scope: string | null; product: string[] }>;
  removed: Array<{ scope: string | null; product: string[] }>;
  notes: string[];
}

type Call = (action: string, data: unknown) => Promise<unknown>;

/** The questions, on an engine. */
export function reasoningWith(call: Call) {
  const ask = <T>(name: string, request: unknown) => call(name, request) as Promise<T>;
  return {
    propagate: (model: ModelDescription, config: Values) => ask<Scope[]>('propagate', { model, config }),
    /** Null when it is not easy to know. */
    count: (model: ModelDescription, config: Values) => ask<Left | null>('count', { model, config }),
    explain: (model: ModelDescription, config: Values, path: Path, feature: string, selected: boolean) =>
      ask<Why | null>('explain', { model, config, path, feature, selected }),
    /** A whole configuration, or only without the decisions in conflict. */
    complete: (model: ModelDescription, config: Values, options: { latest?: string; onlyFix?: boolean; defaults?: boolean } = {}) =>
      ask<Completed>('complete', { model, config, ...options }),
    cover: (model: ModelDescription, features: string[], most: number) =>
      ask<{ configs: Values[]; impossible: string[] }>('cover', { model, features, most }),
    defects: (model: ModelDescription) => ask<{ defects: Defect[]; complete: boolean }>('defects', { model }),
    compare: (old: ModelDescription, now: ModelDescription) => ask<Comparison>('compare', { old, new: now }),
  };
}
export type Reasoning = ReturnType<typeof reasoningWith>;

const quoted = (names: string[]) => names.map((name) => `'${name}'`).join(names.length === 2 ? ' and ' : ', ');

export function whyText({ features, reasons }: Why): string {
  return [features.length ? `the decision about ${quoted(features)}` : '', ...reasons].filter(Boolean).join('; ');
}

export function conflictText({ features, reasons }: Why): string {
  const who = features.length === 0 ? 'The model allows no configuration'
    : features.length === 1 ? `The decision about ${quoted(features)} is not possible` : `The decisions about ${quoted(features)} cannot be together`;
  return reasons.length ? `${who}: ${reasons.join('; ')}` : who;
}

export function defectText(defect: Defect): string {
  const because = defect.reasons.length ? ` Because of: ${defect.reasons.join('; ')}` : '';
  switch (defect.kind) {
    case 'void': return `The model allows no product.${because}`;
    case 'dead': return `'${defect.feature}' is dead: no product can have it.${because}`;
    case 'falseOptional': return `'${defect.feature}' is not really optional: every product with '${defect.parent}' has it.${because}`;
    case 'redundant': return `This constraint is redundant: the rest of the model already implies it.${because}`;
  }
}

/** What a comparison says, for the panel of results. */
export function comparisonText({ added, removed, notes }: Comparison): string {
  const verdict = added.length && removed.length ? 'The change adds products and removes others.'
    : added.length ? 'Generalization: the change adds products, and keeps all the ones that there were.'
      : removed.length ? 'Specialization: the change removes products, and adds none.'
        : 'Refactoring: the products are the same.';
  const example = (title: string, list: Comparison['added']) => list.map(({ scope, product }) =>
    `${title}${scope ? ` (in an instance of '${scope}')` : ''}: ${product.length ? product.join(', ') : 'another number of instances'}`);
  return [
    notes.length && !(added.length && removed.length) ? `${verdict} But see the notes.` : verdict,
    '',
    ...example('For example, a new one', added),
    ...example('For example, one that is not possible any more', removed),
    ...(notes.length ? ['', 'Not compared:', ...notes.map((note) => `- ${note}`)] : []),
  ].join('\n').trimEnd();
}
