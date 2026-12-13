/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pushSample, timeAverage, type Sample } from './average';

test('heater pulses average to their duty cycle', () => {
  let s: Sample[] = [];
  // 100 % for 3 s, 0 % for 7 s, repeated for 2 minutes → 30 %
  for (let t = 0; t <= 120_000; t += 1_000) s = pushSample(s, { t, v: t % 10_000 < 3_000 ? 100 : 0 });
  assert.equal(timeAverage(s, 120_000), 30);
  assert.ok(s.length <= 62); // old samples are dropped
});

test('not enough data yet', () => {
  assert.equal(timeAverage([{ t: 0, v: 100 }], 1_000), null);
  assert.equal(timeAverage([{ t: 0, v: 100 }, { t: 1_000, v: 0 }], 2_000), null);
});

test('airflow estimate from rated capacity', async () => {
  const { estimateAirflow } = await import('./useAirflow');
  assert.equal(estimateAirflow(500, 50), 250);
  assert.equal(estimateAirflow(430, 70), 300); // 301 → rounded to 5
  assert.equal(estimateAirflow(null, 50), null);
});
