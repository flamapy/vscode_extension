import { expect, it } from 'vitest';

import { automaticIn, decisionsIn, isAutomatic } from './edit';

it('tells the decisions of the user from what they need', () => {
  const decided = { Web: true, Service: [{ Port: 80 }, {}] };
  const all = { Shop: true, Web: true, Service: [{ Port: 80, Kind: true }, { Kind: true }], Pay: [{ Card: true }] };
  const automatic = automaticIn(decided, all);
  expect(isAutomatic(automatic, [], 'Shop')).toBe(true);
  expect(isAutomatic(automatic, [], 'Web')).toBe(false);
  expect(isAutomatic(automatic, ['Service', 1], 'Kind')).toBe(true);
  expect(decisionsIn(all, automatic)).toEqual(decided);
});
