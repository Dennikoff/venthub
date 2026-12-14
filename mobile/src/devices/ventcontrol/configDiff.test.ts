import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffConfig } from './configDiff';

test('reports config changes and ignores live values', () => {
  const input = new Array<number>(71).fill(0);
  input[26] = 20; // input 27 min speed
  input[5] = 40; // input 6 duct temperature (live)
  const before = { holding: [50, 40, 0, 100, 0, 0], input };
  const after = { holding: [50, 40, 0, 100, 0, 0], input: [...input] };
  after.input[26] = 30;
  after.input[5] = 45;
  assert.deepEqual(diffConfig(before, after), [{ register: 'input 27', label: 'Мин. скорость, %', from: 20, to: 30 }]);
  assert.deepEqual(diffConfig(before, before), []);
});
