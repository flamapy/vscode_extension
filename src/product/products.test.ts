import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createPluginSettings } from '@flamapy/ide-plugin-api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createEngine, type Engine } from '../extension/engine';
import { checkConfiguration } from './check';
import { featuresOf, parseConfiguration, type ModelDescription, type Values } from './model';

// The built engine: npm run build first.
const ROOT = path.resolve(__dirname, '../..');
let engine: Engine;
beforeAll(async () => {
  engine = createEngine(path.join(ROOT, 'dist'), createPluginSettings('test', { getItem: () => null, setItem: () => {} }));
  await new Promise<void>((resolve) => {
    engine.worker.onStateChange(() => engine.worker.isLoaded && resolve());
  });
});
afterAll(() => engine?.dispose());

const read = (...file: string[]) => readFileSync(path.join(ROOT, ...file), 'utf8');

async function describeModel(text: string): Promise<ModelDescription> {
  expect(await engine.worker.call('validateModel', text)).toMatchObject({ valid: true });
  return (await engine.worker.call('products.describeModel')) as ModelDescription;
}

function example(name: string) {
  const folder = path.join('examples', name);
  const templates: Record<string, string> = {};
  for (const file of readdirSync(path.join(ROOT, folder, 'templates'), { recursive: true }) as string[]) {
    if (file.endsWith('.jinja')) templates[file.replaceAll('\\', '/')] = read(folder, 'templates', file);
  }
  const configurations: Record<string, string> = {};
  for (const file of readdirSync(path.join(ROOT, folder, 'configs'))) {
    configurations[file.replace('.uvl.json', '')] = read(folder, 'configs', file);
  }
  return { model: read(folder, 'model.uvl'), templates, configurations };
}

type Products = Record<string, { files: Record<string, string>; problems: unknown[] }>;
const expected = (file: string) => read('src/product/expected', file);
const original = (file: string) => read('src/product/uvengine', file);

describe('the examples of UVengine', () => {
  it('allows the configurations of the examples', async () => {
    for (const name of ['icecream', 'docker']) {
      const { model, configurations } = example(name);
      const description = await describeModel(model);
      for (const text of Object.values(configurations)) {
        const { reasons, unchecked, config } = checkConfiguration(description, parseConfiguration(text).config);
        expect({ reasons, unchecked }).toEqual({ reasons: [], unchecked: [] });
        expect(config).toEqual(parseConfiguration(text).config);
      }
    }
    // The configurations of UVengine's ice creams leave the parents out.
    const description = await describeModel(example('icecream').model);
    for (const file of ['stick', 'cone', 'cup']) {
      expect(checkConfiguration(description, parseConfiguration(original(`${file}.uvl.json`)).config).reasons).toEqual([]);
    }
  });

  it('generates the same ice creams as UVengine alone', async () => {
    const icecream = { ...example('icecream'), mapping: read('examples/icecream/mapping.csv') };
    const originals = Object.fromEntries(['stick', 'cone', 'cup'].map((name) => [name, original(`${name}.uvl.json`)]));
    for (const configurations of [icecream.configurations, originals]) {
      const products = (await engine.worker.call('products.generate', { ...icecream, configurations })) as Products;
      expect(products).toEqual(Object.fromEntries(['stick', 'cone', 'cup'].map((name) =>
        [name, { files: { 'main.txt': expected(`${name}.main.txt`) }, problems: [] }])));
    }
  });

  it('generates the same Docker composition as UVengine alone', async () => {
    const docker = example('docker');
    const files = { 'main.yaml': expected('website.main.yaml') };
    expect(await engine.worker.call('products.generate', docker)).toEqual({ website: { files, problems: [] } });
    const configurations = { original: original('docker.uvl.json') };
    expect(await engine.worker.call('products.generate', { ...docker, configurations, mapping: original('docker.csv') }))
      .toEqual({ original: { files, problems: [] } });
  });

  it('refuses the names of the Docker configuration that are not in its model', async () => {
    const { reasons } = checkConfiguration(
      await describeModel(example('docker').model), parseConfiguration(original('docker.uvl.json')).config);
    expect(reasons.map(({ message }) => message)).toContain("The model has no feature 'Version'");
  });
});

it('reads the models that import others, and generates their products', async () => {
  const model = 'imports\n    parts.engine as e\nfeatures\n    Car\n        mandatory\n            e.Engine\nconstraints\n    Car => e.Electric\n';
  const imports = {
    'parts/engine.uvl': 'imports\n    deep.fuel\nfeatures\n    Engine\n        alternative\n            Electric\n            deep.fuel.Gas\n',
    'parts/deep/fuel.uvl': 'features\n    Gas\n',
  };
  await engine.worker.call('products.setImports', imports);
  const { root } = await describeModel(model);
  expect([...featuresOf(root)].map(({ name }) => name)).toEqual(['Car', 'e.Engine', 'e.Electric', 'e.deep.fuel.Gas']);
  const configurations = { one: JSON.stringify({ file: 'car.uvl', config: { Car: true, 'e.Engine': true, 'e.Electric': true } }) };
  expect(await engine.worker.call('products.generate', { model, imports, templates: { 'a.txt.jinja': "{{ Car }}{% if config['e.Electric'] %} on batteries{% endif %}" }, configurations }))
    .toEqual({ one: { files: { 'a.txt': 'True on batteries' }, problems: [] } });
  await engine.worker.call('products.setImports', {});
  expect(await engine.worker.call('validateModel', model)).toMatchObject({ valid: false });
});

describe('checkConfiguration', () => {
  it('agrees with flamapy on every configuration', async () => {
    const description = await describeModel(`features
    A
        mandatory
            B
                alternative
                    C
                    D
        optional
            E
                or
                    F
                    G
        [1..2]
            H
            I
            J
constraints
    C => F | H
    !(G & I)
    D <=> J
`);
    const names = [...featuresOf(description.root)].map(({ name }) => name).filter((name) => name !== 'A');
    let allowed = 0;
    for (let bits = 0; bits < 2 ** names.length; bits += 3) { // a third of them, of every kind
      const config: Values = { A: true };
      names.forEach((name, i) => (config[name] = Boolean(bits & (1 << i))));
      const { result } = (await engine.worker.call('executeFacadeOperationWithConfig', {
        action: { method: 'satisfiable_configuration', args: { full_configuration: true } }, configs: { configuration_path: config },
      })) as { result: string };
      const mine = checkConfiguration(description, config).reasons.length === 0;
      expect({ config, allowed: mine }).toEqual({ config, allowed: /true/i.test(result) });
      if (mine) allowed += 1;
    }
    expect(allowed).toBeGreaterThan(2);
  });

  it('leaves to flamapy what is not logic', async () => {
    const description = await describeModel('features\n    A\n        optional\n            Integer B\n            C\nconstraints\n    B > 3\n    C => B\n');
    const { unchecked, plain } = checkConfiguration(description, { A: true, B: 5 });
    expect(unchecked.map(({ text }) => text)).toHaveLength(1);
    expect(plain).toBe(true);
    for (const [B, valid] of [[5, true], [2, false]]) {
      const { result } = (await engine.worker.call('executeFacadeOperationWithConfig', {
        action: { method: 'satisfiable_configuration', args: { full_configuration: true } }, configs: { configuration_path: { A: true, B, C: false } },
      })) as { result: string };
      expect([B, /true/i.test(result)]).toEqual([B, valid]);
    }
  });
});

describe('the templates', () => {
  it('says where they use the features, and what is not in the model', async () => {
    const templates = {
      'a.txt.jinja': "{% for s in Services %}{{ s.Port }}{% include 'parts/b.txt.jinja' %}{% endfor %}\n{{ Host }} {{ Nope }}",
      'parts/b.txt.jinja': "{{ s.Name }}\n{{ config['The Port'] }}{% set x = 1 %}{{ x }}{{ range(3) }}",
      'bad.txt.jinja': 'one\n{% if %}',
    };
    const trace = await engine.worker.call('products.trace', {
      features: ['Services', 'Port', 'The Port', 'Address'], templates, mapping: 'Feature, Handler, Value\nAddress, s.Host,\nGone, X,\n',
    });
    expect(trace).toMatchObject({
      uses: [
        { feature: 'Port', name: 'Port', file: 'a.txt.jinja', line: 1 },
        { feature: 'Services', name: 'Services', file: 'a.txt.jinja', line: 1 },
        { feature: 'Address', name: 'Host', file: 'a.txt.jinja', line: 2 },
        { feature: 'The Port', name: 'The Port', file: 'parts/b.txt.jinja', line: 2 },
      ],
      unknown: [
        { name: 'Nope', file: 'a.txt.jinja', line: 2 },
        { name: 'Name', file: 'parts/b.txt.jinja', line: 1 },
      ],
      problems: [{ file: 'bad.txt.jinja', line: 2 }],
      parts: ['parts/b.txt.jinja'],
      unmapped: ['Gone'],
    });
  });

  it('says which template fails, and where', async () => {
    const generate = async (templates: Record<string, string>) =>
      ((await engine.worker.call('products.generate', { model: 'features\n    A\n', configurations: { p: '{"config": {"A": true}}' }, templates })) as Products).p!;
    expect(await generate({ 'a.txt.jinja': '{{ A }}', 'src/b.txt.jinja': 'ok\n{{ 1 / 0 }}' })).toEqual({
      files: { 'a.txt': 'True' }, problems: [{ file: 'src/b.txt.jinja', line: 2, message: 'division by zero' }],
    });
    expect((await generate({ 'a.txt.jinja': "\n{% include 'none' %}" })).problems).toMatchObject([{ file: 'a.txt.jinja', message: "there is no template 'none'" }]);
    expect((await generate({ 'a.txt.jinja': '{% if %}' })).problems).toMatchObject([{ file: 'a.txt.jinja', line: 1 }]);
  });
});
