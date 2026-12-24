import { expect, it } from 'vitest';

import type { Feature, ModelDescription, Values } from './model';
import { apart, suspectsOf, suspectsText } from './suspects';

const names = ['A', 'B', 'C', 'D'];
const child = (name: string): Feature => ({ name, type: 'Boolean', abstract: false, instances: null, groups: [] });
const model: ModelDescription = {
  root: { ...child('Root'), groups: names.map((name) => ({ cardinality: [0, 1], children: [child(name)] })) }, constraints: [],
};
const all: Values[] = Array.from({ length: 16 }, (_, bits) => ({ Root: true, ...Object.fromEntries(names.map((name, i) => [name, Boolean(bits & (1 << i))])) }));
const test = (fails: (config: Values) => unknown, configs = all) => configs.map((config) => ({ config, passed: !fails(config) }));
const facts = (tested: ReturnType<typeof test>) => suspectsOf(model, tested).map((suspect) => suspect.facts.map(({ feature, selected }) => (selected ? feature : `!${feature}`)).join('&'));

it('finds the feature, or the pair, that makes products fail', () => {
  expect(facts(test((config) => config.B))).toEqual(['B']);
  expect(facts(test((config) => !config.C))).toEqual(['!C']);
  expect(facts(test((config) => config.A && config.D))).toEqual(['A&D']);
  expect(facts(test((config) => config.A && !config.D))).toEqual(['A&!D']);
});

it('says nothing when there is nothing to compare', () => {
  expect(facts(test(() => true))).toEqual([]);
  expect(facts(test(() => false))).toEqual([]);
  expect(suspectsText([], test(() => true))).toContain('Every product fails');
  expect(facts(test((config) => config.A && config.B && config.C))).toEqual([]);
});

it('finds two reasons at once', () => {
  expect(facts(test((config) => config.A || (config.B && config.C))).slice(0, 2)).toEqual(['A', 'B&C']);
});

it('looks in the instances, and joins the features that are always together', () => {
  const tested = [{ config: { Root: true, S: [{ A: true, B: true }] }, passed: false }, { config: { Root: true, C: true }, passed: true }];
  const [first] = suspectsOf(model, tested);
  expect(first!.facts).toEqual([{ feature: 'A', selected: true }]);
  expect(first!.same).toEqual([[{ feature: 'B', selected: true }], [{ feature: 'C', selected: false }]]);
  expect(suspectsText([first!], tested)).toContain("- with 'A': 1 of the 1 that fail. In these products it is the same as with 'B', or without 'C'");
  expect(apart([first!])).toEqual([{ A: true, B: false, C: true }, { B: true, A: false, C: true }, { C: false, A: false, B: false }]);
});

it('finds a pair among thousands of features', () => {
  const many = Array.from({ length: 2500 }, (_, i) => `F${i}`);
  const large: ModelDescription = { root: { ...child('Root'), groups: many.map((name) => ({ cardinality: [0, 1], children: [child(name)] })) }, constraints: [] };
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const configs = Array.from({ length: 60 }, () => Object.fromEntries(many.map((name) => [name, random() < 0.5])));
  const start = Date.now();
  const [first] = suspectsOf(large, test((config) => config.F3 && config.F9, configs));
  expect(first!.facts.map(({ feature }) => feature)).toEqual(['F3', 'F9']);
  expect(Date.now() - start).toBeLessThan(10_000);
});
