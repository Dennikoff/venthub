/// <reference types="node" />
// Frames below are the official app's last schedule writes from the capture (2026-12-13).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeRegisters } from './protocol';
import {
  Action,
  SCHEDULE_BLOCKS,
  decodeSchedule,
  describeEvent,
  disabledCopy,
  encodeSchedule,
  formatTime,
  dayEvents,
  nextEvent,
} from './schedule';

const WRITE_56 = '000000000000000001100038003060ff020505ff010520ff010506ff0205080e0305090f050505ff020505ff01052015000509ff000505ff000505ff000505ff020505ff010520ff000505ff000505ff000505ff000505ff020505ff010520ff000505ff000505ff000505ff0005054929';
const WRITE_104 = '000000000000000001100068002448ff020505ff010520ff000505ff000505ff000505ff000505ff020505ff010520ff000505ff000505ff000505ff000505ff020510ff010520ff000505ff000505ff000505ff000505b273';

const toHex = (b: Uint8Array) => Buffer.from(b).toString('hex');
function regsOf(frameHex: string): number[] {
  const b = Buffer.from(frameHex, 'hex').subarray(8); // strip password prefix
  const n = b.readUInt16BE(4);
  return Array.from({ length: n }, (_, i) => b.readUInt16BE(7 + i * 2));
}
const REGS = [...regsOf(WRITE_56), ...regsOf(WRITE_104)];

test('decodes the schedule set in the official app (Monday)', () => {
  const s = decodeSchedule(REGS);
  const mon = dayEvents(s, 0).map((e) => `${formatTime(e)} ${describeEvent(e)}`);
  // User confirmed in the official app: on 06:05, off 08:05, temperature 09:05, recirc max 05:05.
  assert.ok(mon.includes('06:05 Включить'));
  assert.ok(mon.includes('08:05 Выключить'));
  assert.ok(mon.includes('09:05 Температура · 14 °C'));
  assert.ok(mon.includes('05:05 Рециркуляция макс · 15 %'));
  // Tuesday event was deleted ("НЕТ"): action 0, value kept.
  assert.equal(s[1][2].action, Action.none);
  assert.equal(s[1][2].value, 21);
});

test('encode is byte-exact with the official app writes', () => {
  const regs = encodeSchedule(decodeSchedule(REGS));
  assert.deepEqual(regs, REGS);
  const [b1, b2] = SCHEDULE_BLOCKS;
  const off1 = b1.addr - 56;
  const off2 = b2.addr - 56;
  assert.equal(toHex(writeRegisters(b1.addr, regs.slice(off1, off1 + b1.count)).bytes), WRITE_56);
  assert.equal(toHex(writeRegisters(b2.addr, regs.slice(off2, off2 + b2.count)).bytes), WRITE_104);
});

test('disabling clears actions but keeps times and values', () => {
  const s = decodeSchedule(REGS);
  const off = disabledCopy(s);
  assert.ok(off.every((d) => d.every((e) => e.action === Action.none)));
  assert.equal(off[0][2].hour, s[0][2].hour);
});

test('next event', () => {
  const s = decodeSchedule(REGS);
  // Monday 2026-12-14 07:00 local → next is 08:05 off on Monday
  const n = nextEvent(s, new Date(2026, 11, 14, 7, 0));
  assert.equal(n?.day, 0);
  assert.equal(formatTime(n!.event), '08:05');
});

test('quick daily plan and copying days', async () => {
  const { applyDailyPlan, copyDay, describeDays, WEEKDAYS } = await import('./schedule');
  const s = decodeSchedule(REGS);
  const next = applyDailyPlan(s, WEEKDAYS, { on: { hour: 7, minute: 0 }, off: { hour: 22, minute: 30 }, temperature: 18 });
  const fri = dayEvents(next, 4).map((e) => `${formatTime(e)} ${describeEvent(e)}`);
  assert.deepEqual(fri, ['07:00 Включить', '07:00 Температура · 18 °C', '22:30 Выключить']);
  assert.deepEqual(next[6], s[6]); // Sunday untouched
  assert.equal(next[0].length, 6);
  // round-trips through the controller format
  assert.deepEqual(decodeSchedule(encodeSchedule(next)), next);

  const copied = copyDay(next, 0, [5, 6]);
  assert.deepEqual(copied[6], next[0]);
  assert.notEqual(copied[6][0], next[0][0]); // deep copy

  assert.equal(describeDays([0, 1, 2, 3, 4]), 'Пн–Пт');
  assert.equal(describeDays([5, 6]), 'Сб, Вс');
  assert.equal(describeDays([0, 2, 4]), 'Пн, Ср, Пт');
  assert.equal(describeDays([0, 1, 2, 3, 4, 5, 6]), 'Каждый день');
});

test('typed time parsing', async () => {
  const { parseTime } = await import('./schedule');
  assert.deepEqual(parseTime('7'), { hour: 7, minute: 0 });
  assert.deepEqual(parseTime('730'), { hour: 7, minute: 30 });
  assert.deepEqual(parseTime('0730'), { hour: 7, minute: 30 });
  assert.deepEqual(parseTime('7:30'), { hour: 7, minute: 30 });
  assert.deepEqual(parseTime('19.05'), { hour: 19, minute: 5 });
  assert.deepEqual(parseTime(' 23 59 '), { hour: 23, minute: 59 });
  assert.equal(parseTime('24:00'), null);
  assert.equal(parseTime('12:60'), null);
  assert.equal(parseTime('abc'), null);
  assert.equal(parseTime(''), null);
});

test('power action (code 4) as set in the official app', async () => {
  const { decodeEvent, encodeEvent, describeEvent: describe, Action: A } = await import('./schedule');
  // Read back from the controller: Monday 03:05 «Мощность 90 %»
  const e = { action: 4, value: 90, hour: 3, minute: 5 };
  assert.equal(A.power, 4);
  assert.equal(describe(e), 'Мощность · 90 %');
  const [a, b] = encodeEvent(e);
  assert.equal(a, (90 << 8) | 4);
  assert.equal(b, 0x0503);
  assert.deepEqual(decodeEvent(a, b), e);
});

test('erased slots (0xFFFF after factory reset) decode as empty', async () => {
  const { decodeEvent, decodeSchedule, hasActiveEvents, SCHEDULE_REGS, Action: A } = await import('./schedule');
  const empty = { action: A.none, value: null, hour: 0, minute: 0 };
  assert.deepEqual(decodeEvent(0xffff, 0xffff), empty);
  assert.deepEqual(decodeEvent(0xff01, 0x6565), empty); // invalid time
  const s = decodeSchedule(new Array(SCHEDULE_REGS).fill(0xffff));
  assert.equal(hasActiveEvents(s), false);
});
