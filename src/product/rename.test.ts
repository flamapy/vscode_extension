import { expect, it } from 'vitest';

import { inConfiguration, inMapping, inModel, inTemplate, type Place } from './rename';
import { nameProblem, uvlNames } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/uvl/names';

const apply = (text: string, places: Place[]) =>
  [...places].reverse().reduce((result, { start, end, newText }) => result.slice(0, start) + newText + result.slice(end), text);

const MODEL = `namespace GPS
features
    Phone {abstract, Price 3}
        mandatory
            GPS {Price 2, constraint GPS => HD, constraints [HD, Phone & GPS], Tag 'GPS'} // GPS
            Integer Size cardinality [1..2]
        or
            HD
            "The Port" {
                Price 5
            }
        [1..2]
            A
            B
constraints
    GPS => HD /* GPS */ | "The Port"
    HD.Price > 3 & GPS.Price == 2
    sum(Price) > GPS
`;

it('finds the features in a model, and not what only looks like them', () => {
  const { uses, constraints } = uvlNames(MODEL);
  expect(uses.filter(({ declaration }) => declaration).map(({ name }) => name))
    .toEqual(['Phone', 'GPS', 'Size', 'HD', 'The Port', 'A', 'B']);
  expect(uses.filter(({ name }) => name === 'GPS')).toHaveLength(6);
  expect(constraints.map(({ features }) => [...features])).toEqual([['GPS', 'HD', 'The Port'], ['HD', 'GPS'], ['GPS']]);
  expect(apply(MODEL, inModel(MODEL, 'GPS', 'Sat Nav'))).toBe(`namespace GPS
features
    Phone {abstract, Price 3}
        mandatory
            "Sat Nav" {Price 2, constraint "Sat Nav" => HD, constraints [HD, Phone & "Sat Nav"], Tag 'GPS'} // GPS
            Integer Size cardinality [1..2]
        or
            HD
            "The Port" {
                Price 5
            }
        [1..2]
            A
            B
constraints
    "Sat Nav" => HD /* GPS */ | "The Port"
    HD.Price > 3 & "Sat Nav".Price == 2
    sum(Price) > "Sat Nav"
`);
  expect(apply(MODEL, inModel(MODEL, 'The Port', 'Port'))).toContain('| Port\n');
  expect(apply(MODEL, inModel(MODEL, 'HD', 'or'))).toContain('            "or"\n');
});

it('finds the features of the imported models', () => {
  const text = `imports
    parts.engine as e
    wheels
    a.b
features
    Car
        mandatory
            e.Engine {Price 2}
            wheels.Wheels
            Radio
constraints
    Radio => e.Electric & e.fuel.Diesel.Price > 2 & Radio.Price > 1
    a.b.C | other.D
`;
  const { uses, imports, constraints } = uvlNames(text);
  expect(imports.map(({ prefix, file }) => [prefix, file])).toEqual([['e', 'parts/engine.uvl'], ['wheels', 'wheels.uvl'], ['a.b', 'a/b.uvl']]);
  expect(uses.filter(({ declaration }) => declaration).map(({ name }) => name)).toEqual(['Car', 'e.Engine', 'wheels.Wheels', 'Radio']);
  expect([...constraints[0]!.features]).toEqual(['Radio', 'e.Electric', 'e.fuel', 'e.fuel.Diesel', 'e.fuel.Diesel.Price']);
  expect([...constraints[1]!.features]).toEqual(['a.b.C']);
  expect(apply(text, inModel(text, 'e.Electric', 'On batteries'))).toContain('Radio => e."On batteries" & e.fuel');
  expect(apply(text, inModel(text, 'e.Engine', 'Motor'))).toContain('            e.Motor {Price 2}');
  expect(uvlNames('imports\n    ../../secret\nfeatures\n    A\n').imports).toEqual([]);
});

it('renames in the configurations, in every instance', () => {
  const text = '{"config": {"GPS": true, "Name": "GPS", "S": [{"GPS" : 1}], "GPS2": false}}';
  expect(apply(text, inConfiguration(text, 'GPS', 'Nav'))).toBe('{"config": {"Nav": true, "Name": "GPS", "S": [{"Nav" : 1}], "GPS2": false}}');
});

it('renames in the mapping', () => {
  const text = 'Feature, Handler, Value\nGPS, GPS, GPS\n"GPS", x,\n  GPS , y,\nGPS2, z,\n';
  expect(apply(text, inMapping(text, 'GPS', 'Nav'))).toBe('Feature, Handler, Value\nNav, GPS, GPS\n"Nav", x,\n  Nav , y,\nGPS2, z,\n');
});

it('renames in the code of the templates', () => {
  const text = "GPS {{ GPS }} {# GPS #}\n{% if s.GPS and GPS2 == 'GPS' %}{{ f(GPS=GPS) }}{{ config['GPS'] }}{% endif %}\n{{ GPS }}";
  expect(apply(text, inTemplate(text, 'GPS', new Set([1, 2]), 'Nav')))
    .toBe("GPS {{ Nav }} {# GPS #}\n{% if s.Nav and GPS2 == 'GPS' %}{{ f(GPS=Nav) }}{{ config['Nav'] }}{% endif %}\n{{ GPS }}");
  expect(() => inTemplate(text, 'GPS', new Set([1]), 'Sat Nav')).toThrow('only have letters');
  expect(inTemplate("{{ config['GPS'] }}", 'GPS', new Set([1]), 'Sat Nav')).toHaveLength(1);
});

it('refuses names that UVL cannot write', () => {
  expect(['A b', 'é', '', ' a', 'a"b', 'a.b'].map((name) => nameProblem(name) === undefined)).toEqual([true, true, false, false, false, false]);
});
