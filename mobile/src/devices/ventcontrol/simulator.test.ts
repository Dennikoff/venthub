/// <reference types="node" />
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { VentControlClient } from './client';
import { DEMO_HOST, demoConnector, resetDemo } from './simulator';
import { Action, dayEvents } from './schedule';

after(resetDemo);

test('demo module works through the real client', async () => {
  const c = new VentControlClient(demoConnector, DEMO_HOST);
  const s = await c.status();
  assert.equal(s.state, 'off');
  assert.equal(s.tempSetpoint, 18);

  await c.setTemperature(5); // clamped like the real controller
  assert.equal((await c.status()).tempSetpoint, 10);
  await c.setSpeed(70);
  assert.equal((await c.status()).speedPercent, 70);

  await c.start();
  const st = await c.status();
  assert.equal(st.state, 'starting');
  assert.ok(st.startCountdown > 0);

  const sched = await c.readSchedule();
  assert.equal(dayEvents(sched, 0)[0].action, Action.on);
  sched[0][5] = { action: Action.off, value: null, hour: 12, minute: 15 };
  const back = await c.writeSchedule(sched);
  assert.equal(back[0][5].hour, 12);

  assert.equal((await c.readWifi()).mode, 'locked');
  c.close();
});
