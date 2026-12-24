import path from 'node:path';
import { createPluginSettings } from '@flamapy/ide-plugin-api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createEngine, type Engine } from '../extension/engine';
import { Reasoner } from '../extension/reasoner';
import { checkConfiguration } from './check';
import { featuresOf, type ModelDescription, type Values } from './model';
import { hasNumbers, joinDefects, type Defect } from './reasoning';

// Against every configuration of small models. The built engine: npm run build first.
let engine: Engine;
const reasoner = new Reasoner(path.resolve(__dirname, '../../dist'));
beforeAll(async () => {
  engine = createEngine(path.resolve(__dirname, '../../dist'), createPluginSettings('test', { getItem: () => null, setItem: () => {} }));
  await new Promise<void>((resolve) => {
    engine.worker.onStateChange(() => engine.worker.isLoaded && resolve());
  });
});
afterAll(() => (engine?.dispose(), reasoner.dispose()));

const call = (action: string, data: any) => (reasoner as any).call(action, data) as Promise<any>;
async function describeModel(text: string): Promise<ModelDescription> {
  expect(await engine.worker.call('validateModel', text)).toMatchObject({ valid: true });
  return engine.worker.call('products.describeModel') as Promise<ModelDescription>;
}

let seed = 7;
const random = (n: number) => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % n;

/** A model with 8 features: every kind of group, and random constraints. */
function randomModel(): string {
  const kinds = ['mandatory', 'optional', 'or', 'alternative', '[1..2]', '[2..3]'];
  const kind = () => kinds[random(kinds.length)];
  const name = () => 'BCDEFGH'[random(7)];
  const formulas = [() => `${name()} => ${name()}`, () => `!(${name()} & ${name()})`, () => `${name()} | !${name()}`,
    () => `${name()} <=> ${name()}`, () => `!${name()}`];
  const constraints = Array.from({ length: 1 + random(4) }, () => `    ${formulas[random(formulas.length)]!()}`);
  return `features
    A
        ${kind()}
            B
                ${kind()}
                    E
                    F
                    G
            C
            D
        ${kind()}
            H
constraints
${constraints.join('\n')}
`.replace(/\[2\.\.3\]\n( +)H/, 'optional\n$1H').replace(/\[1\.\.2\]\n( +)H/, 'optional\n$1H');
}

function products(model: ModelDescription): Values[] {
  const names = [...featuresOf(model.root)].map(({ name }) => name).filter((name) => name !== 'A');
  return Array.from({ length: 2 ** names.length }, (_, bits) => {
    const config: Values = { A: true };
    names.forEach((name, i) => (config[name] = Boolean(bits & (1 << i))));
    return config;
  }).filter((config) => checkConfiguration(model, config).reasons.length === 0);
}
const has = (list: Values[], decisions: Values) =>
  list.filter((config) => Object.entries(decisions).every(([name, value]) => config[name] === value));

describe('against every product of random models', () => {
  it('propagates, counts, explains and completes', async () => {
    let conflicts = 0;
    for (let i = 0; i < 60; i++) {
      const model = await describeModel(randomModel());
      const all = products(model);
      const decisions: Values = {};
      for (let j = random(4); j > 0; j--) decisions['BCDEFGH'[random(7)]!] = random(3) > 0;
      const left = has(all, decisions);
      const [scope] = await call('propagate', { model, config: decisions });
      const count = await call('count', { model, config: decisions });
      if (left.length === 0) {
        conflicts += 1;
        // The features of the conflict cannot be together, whatever the others are.
        const together = Object.fromEntries(scope.conflict.features.map((name: string) => [name, decisions[name]]));
        expect(has(all, together)).toEqual([]);
      } else {
        const open = 'BCDEFGH'.split('').filter((name) => !(name in decisions));
        expect(scope.conflict).toBeNull();
        expect(count).toEqual({ number: left.length, exact: true });
        expect(scope.selected.sort()).toEqual(open.filter((name) => left.every((config) => config[name])));
        expect(scope.deselected.sort()).toEqual(open.filter((name) => left.every((config) => !config[name])));
        for (const feature of [...scope.selected, ...scope.deselected]) {
          const selected = scope.selected.includes(feature);
          const why = await call('explain', { model, config: decisions, path: [], feature, selected });
          expect(why.reasons.length + why.features.length).toBeGreaterThan(0);
          const because = Object.fromEntries(why.features.map((name: string) => [name, decisions[name]]));
          expect(has(all, because).every((config) => config[feature] === selected)).toBe(true);
        }
      }
      if (all.length > 0) {
        const { config, dropped } = await call('complete', { model, config: decisions });
        const fixed = await call('complete', { model, config: decisions, onlyFix: true });
        expect(fixed.dropped).toEqual(dropped);
        expect(has(all, fixed.config).length).toBeGreaterThan(0);
        expect(Object.keys(fixed.config).length + dropped.length).toBe(Object.keys(decisions).length);
        expect(checkConfiguration(model, config).reasons).toEqual([]);
        expect(dropped.length > 0).toBe(left.length === 0);
      }
    }
    expect(conflicts).toBeGreaterThan(2);
  });

  it('finds the defects', async () => {
    const kinds = new Set<string>();
    for (let i = 0; i < 60; i++) {
      const model = await describeModel(randomModel());
      const all = products(model);
      const { defects, complete } = await call('defects', { model });
      expect(complete).toBe(true);
      defects.forEach(({ kind }: { kind: string }) => kinds.add(kind));
      const of = (kind: string) => defects.filter((defect: { kind: string }) => defect.kind === kind);
      expect(of('void').length).toBe(all.length === 0 ? 1 : 0);
      if (all.length === 0) continue;
      const parents = new Map([...featuresOf(model.root)].flatMap((parent) => parent.groups.flatMap((group) =>
        group.children.map((child) => [child.name, { parent: parent.name, optional: group.children.length === 1 && group.cardinality[0] === 0 }] as const))));
      const isDead = (name: string) => !all.some((config) => config[name]);
      const names = [...parents.keys()];
      expect(of('dead').map((defect: { feature: string }) => defect.feature).sort())
        .toEqual(names.filter((name) => isDead(name) && !isDead(parents.get(name)!.parent)).sort());
      expect(of('falseOptional').map((defect: { feature: string }) => defect.feature).sort())
        .toEqual(names.filter((name) => {
          const { parent, optional } = parents.get(name)!;
          return optional && !isDead(name) && has(all, { [parent]: true }).every((config) => config[name]);
        }).sort());
      expect(of('redundant').map((defect: { constraint: number }) => defect.constraint)).toEqual(
        model.constraints.map((_, index) => index).filter((index) =>
          products({ ...model, constraints: model.constraints.filter((__, other) => other !== index) }).length === all.length));
    }
    expect([...kinds].sort()).toEqual(['dead', 'falseOptional', 'redundant', 'void']);
  });

  it('finds the defects of the constraints with numbers', async () => {
    const kinds = new Set<string>();
    for (let i = 0; i < 100; i++) {
      // Each feature has a price, and some constraints are about sums of them.
      const prices = Object.fromEntries('BCDEFGH'.split('').map((name) => [name, 1 + random(9)]));
      const [x, y] = ['BCDEFGH'[random(7)]!, 'BCDEFGH'[random(7)]!];
      const [most, least] = [4 + random(25), random(15)];
      const logic = randomModel();
      const text = `${logic.replace(/^( +)([B-H])$/gm, (_, space, name) => `${space}${name} {Price ${prices[name]}}`)}    sum(Price) < ${most}\n    ${x}.Price + ${y}.Price >= ${least}\n`;
      const all = products(await describeModel(logic)).filter((config) => {
        const price = (name: string) => (config[name] ? prices[name]! : 0);
        return 'BCDEFGH'.split('').reduce((sum, name) => sum + price(name), 0) < most && price(x) + price(y) >= least;
      });
      const model = await describeModel(text);
      expect(hasNumbers(model)).toBe(true);
      const known = (await call('defects', { model })).defects as Defect[];
      const more = known.some(({ kind }) => kind === 'void') ? { defects: [], complete: true }
        : await engine.worker.call('products.numberDefects', { known, seconds: 60 }) as { defects: Defect[]; complete: boolean };
      expect(more.complete).toBe(true);
      const defects = joinDefects(model, known, more.defects);
      more.defects.forEach(({ kind, reasons }) => (kinds.add(kind), expect(kind === 'redundant' || reasons.length > 0).toBe(true)));
      const of = (kind: string) => defects.flatMap((defect) => (defect.kind === kind && 'feature' in defect ? [defect.feature] : [])).sort();
      expect(of('void').length).toBe(all.length === 0 ? 1 : 0);
      if (all.length === 0) continue;
      const parents = new Map([...featuresOf(model.root)].flatMap((parent) => parent.groups.flatMap((group) =>
        group.children.map((child) => [child.name, { parent: parent.name, optional: group.children.length === 1 && group.cardinality[0] === 0 }] as const))));
      const isDead = (name: string) => !all.some((config) => config[name]);
      expect(of('dead')).toEqual([...parents.keys()].filter((name) => isDead(name) && !isDead(parents.get(name)!.parent)).sort());
      expect(of('falseOptional')).toEqual([...parents.keys()].filter((name) => {
        const { parent, optional } = parents.get(name)!;
        return optional && !isDead(name) && all.every((config) => !config[parent] || config[name]);
      }).sort());
    }
    expect([...kinds].sort()).toEqual(['dead', 'falseOptional', 'redundant', 'void']);
  });

  it('knows the values of the features', async () => {
    const model = await describeModel(`features
    Server
        optional
            Integer Ports
            Large {Memory 64}
            Small {Memory 8}
constraints
    Ports > 3
    sum(Memory) < 60
    Ports >= 0
`);
    const { defects } = await engine.worker.call('products.numberDefects', { known: [] }) as { defects: Defect[] };
    expect(defects.map(({ kind, reasons, ...rest }) => [kind, Object.values(rest)[0], reasons])).toEqual([
      ['falseOptional', 'Ports', [model.constraints[0]!.text]],
      ['dead', 'Large', [model.constraints[1]!.text]],
      ['redundant', 2, [model.constraints[0]!.text]],
    ]);
  });

  it('compares two versions', async () => {
    for (let i = 0; i < 40; i++) {
      const [old, now] = [await describeModel(randomModel()), await describeModel(randomModel())];
      const [before, after] = [old, now].map((model) => new Set(products(model).map((config) => JSON.stringify(config))));
      const { added, removed, notes } = await call('compare', { old, new: now });
      expect(notes).toEqual([]);
      expect([added.length > 0, removed.length > 0]).toEqual([
        [...after!].some((config) => !before!.has(config)), [...before!].some((config) => !after!.has(config))]);
    }
  });

  it('covers the features that can be in a product', async () => {
    for (let i = 0; i < 30; i++) {
      const model = await describeModel(randomModel());
      const all = products(model);
      if (all.length === 0) continue;
      const features = 'BCDEFGH'.split('');
      const { configs, impossible } = await call('cover', { model, features });
      for (const config of configs) expect(checkConfiguration(model, config).reasons).toEqual([]);
      expect(features.filter((name) => !configs.some((config: Values) => config[name]))).toEqual(impossible);
      expect(impossible).toEqual(features.filter((name) => !all.some((config) => config[name])));
    }
  });
});

const SHOP = `features
    Shop
        mandatory
            Service cardinality [1..3]
                mandatory
                    Kind
                        alternative
                            Web
                            Mail
                optional
                    Secure
                    Integer Port
                    Never
        optional
            Big
constraints
    Web => Secure
    Never => !Kind
`;

describe('features with several instances', () => {
  it('treats each one as a configuration', async () => {
    const model = await describeModel(SHOP);
    const config = { Service: [{ Web: true }, { Mail: true, Web: true }] };
    const scopes = await call('propagate', { model, config });
    expect(await call('count', { model, config })).toBeNull();
    expect(scopes[1]).toMatchObject({ path: ['Service', 0], selected: ['Kind', 'Secure'], deselected: ['Mail', 'Never'], conflict: null });
    expect(scopes[2].conflict.features.sort()).toEqual(['Mail', 'Web']);
    expect(await call('explain', { model, config, path: ['Service', 0], feature: 'Secure', selected: true }))
      .toEqual({ features: ['Web'], reasons: [expect.stringContaining('Secure')] });
    const { config: whole, dropped } = await call('complete', { model, config });
    expect(dropped).toHaveLength(1);
    expect(checkConfiguration(model, whole).reasons).toEqual([]);
  });

  it('keeps the values, and gives one when it is asked to', async () => {
    const model = await describeModel('features\n    A\n        mandatory\n            Integer N\n            Integer M\n            String S\n');
    const config = { N: 1, M: 0 };
    expect(await call('complete', { model, config })).toEqual({ config: { A: true, N: 1, M: 0 }, dropped: [], needs: ['S'] });
    expect((await call('complete', { model, config: { N: false }, defaults: true })).config).toEqual({ A: true, N: 0, M: 0, S: '' });
  });

  it('finds the defects inside them, and covers their features', async () => {
    const model = await describeModel(SHOP);
    expect((await call('defects', { model })).defects).toMatchObject([{ kind: 'dead', feature: 'Never' }]);
    const { configs, impossible } = await call('cover', { model, features: ['Secure', 'Mail', 'Web', 'Big', 'Never'] });
    expect(impossible).toEqual(['Never']);
    for (const config of configs) expect(checkConfiguration(model, config).reasons).toEqual([]);
    expect(JSON.stringify(configs)).toMatch(/Mail.*Web|Web.*Mail/);
  });

  it('compares how many there can be', async () => {
    const [old, now] = [await describeModel(SHOP), await describeModel(SHOP.replace('[1..3]', '[1..*]').replace('    Web => Secure\n', ''))];
    const { added, removed } = await call('compare', { old, new: now });
    expect(added.map(({ scope }: { scope: string }) => scope)).toEqual(['Service', 'Service']);
    expect(removed).toEqual([]);
  });
});

it('answers in time with a large model', async () => {
  const names = Array.from({ length: 2000 }, (_, i) => `F${i}`);
  const constraints = Array.from({ length: 800 }, () => `    ${names[random(2000)]} => ${names[random(2000)]} | ${names[random(2000)]}`);
  const model = await describeModel(`features\n    A\n        optional\n${names.map((name) => `            ${name}`).join('\n')}\nconstraints\n${constraints.join('\n')}\n`);
  for (const [action, most] of [['defects', 4000], ['propagate', 1500], ['propagate', 500]] as const) {
    const start = Date.now();
    await call(action, { model, config: { F1: true } });
    expect(Date.now() - start).toBeLessThan(most);
  }
});

it('can be stopped, and answers again', async () => {
  const model = await describeModel(SHOP);
  const asked = call('defects', { model });
  reasoner.stop();
  await expect(asked).rejects.toThrow('interrupted');
  expect((await call('defects', { model })).complete).toBe(true);
});
