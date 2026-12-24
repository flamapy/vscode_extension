import { describe, expect, it } from 'vitest';

import { checkConfiguration } from './check';
import type { Feature, ModelDescription, Range, Values } from './model';

const f = (name: string, groups: Feature['groups'] = [], more: Partial<Feature> = {}): Feature =>
  ({ name, type: 'Boolean', abstract: false, instances: null, groups, ...more });
const group = (cardinality: Range, ...children: Feature[]) => ({ cardinality, children });

// Shop with an owner, optional extras, and services: each has a port, and may be secure.
const model: ModelDescription = {
  root: f('Shop', [
    group([1, 1], f('Size', [group([1, 1], f('Small'), f('Big'))])),
    group([0, 1], f('Owner', [], { type: 'String' })),
    group([1, 1], f('Service', [
      group([1, 1], f('Port', [], { type: 'Integer' })),
      group([0, 1], f('Secure')),
      group([0, 1], f('Public')),
    ], { instances: [1, 2] })),
  ]),
  constraints: [
    { text: 'Owner => Big', features: ['Big', 'Owner'], formula: { op: 'IMPLIES', args: [{ feature: 'Owner' }, { feature: 'Big' }] } },
    { text: 'Public => Secure', features: ['Public', 'Secure'], formula: { op: 'IMPLIES', args: [{ feature: 'Public' }, { feature: 'Secure' }] } },
    { text: 'Small => Public', features: ['Public', 'Small'], formula: { op: 'IMPLIES', args: [{ feature: 'Small' }, { feature: 'Public' }] } },
  ],
};
const why = (config: Values) => checkConfiguration(model, config).reasons.map((reason) => reason.message);

describe('checkConfiguration', () => {
  it('adds the parents and the mandatory children', () => {
    const { config, reasons, unchecked, plain } = checkConfiguration(model, { Big: true, Service: [{ Port: 80 }] });
    expect(reasons).toEqual([]);
    expect(config).toEqual({ Big: true, Shop: true, Size: true, Service: [{ Port: 80, Service: true }] });
    // Of a shop with services, some public and some not, it would say nothing clear.
    expect(unchecked.map(({ text }) => text)).toEqual(['Small => Public']);
    expect(plain).toBe(false);
  });

  it('counts the features of each group, and the instances', () => {
    expect(why({ Service: [{ Port: 1 }] })).toEqual(["'Size' needs exactly one of 'Small', 'Big', and has none"]);
    expect(why({ Small: true, Big: true, Service: [{ Port: 1 }] })).toEqual([
      "'Size' needs exactly one of 'Small', 'Big', and has 'Small' and 'Big'",
    ]);
    expect(why({ Big: true })).toEqual(["'Service' needs between 1 and 2 instances, and has 0"]);
  });

  it('checks the constraints, in each instance', () => {
    expect(why({ Small: true, Owner: 'Ana', Service: [{ Port: 1 }] })).toEqual(['It does not satisfy the constraint Owner => Big']);
    expect(why({ Big: true, Service: [{ Port: 1, Public: true, Secure: true }, { Port: 2, Public: true }] })).toEqual([
      "It does not satisfy the constraint Public => Secure (in 'Service' 2)",
    ]);
  });

  it('checks the values and the names', () => {
    expect(why({ Big: 3, Owner: true, Service: [{ Port: 1.5 }] })).toEqual([
      "'Big' can only be true or false", "'Owner' needs a text", "'Port' needs a whole number (in 'Service' 1)",
    ]);
    expect(why({ Big: true, Service: [{}] })).toEqual(["'Port' needs a value (in 'Service' 1)"]);
    expect(why({ Big: true, Service: true })[0]).toBe("'Service' needs a list with the configuration of each instance");
    expect(why({ Big: true, Tiny: true, Port: 3, Service: [{ Port: 1 }] })).toEqual([
      "The model has no feature 'Tiny'", "'Port' has to be in an instance of 'Service'",
    ]);
  });

  it('says when something that is needed is not selected', () => {
    expect(why({ Size: false, Big: true, Service: [{ Port: 1 }] })).toEqual(["'Size' is not selected, but 'Shop' needs it"]);
  });
});
