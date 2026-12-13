/// <reference types="node" />
// Run: npm test   (frames below are copied from the official app's captured traffic)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeStatus,
  expectedLength,
  parseResponse,
  readHolding,
  readInput,
  writeRegister,
} from './protocol';

const hex = (s: string) => Uint8Array.from(s.match(/../g)!.map((b) => parseInt(b, 16)));
const toHex = (b: Uint8Array) => Buffer.from(b).toString('hex');

test('requests match the official app byte for byte', () => {
  assert.equal(toHex(readHolding(1, 6).bytes), '00000000000000000103000100069408');
  assert.equal(toHex(readHolding(0x30, 8).bytes), '00000000000000000103003000084403');
  assert.equal(toHex(readInput(1, 71).bytes), '0000000000000000010400010047e1f8');
  assert.equal(toHex(writeRegister(6, 1).bytes), '000000000000000001100006000102000167f6');
  assert.equal(toHex(writeRegister(6, 3).bytes), '0000000000000000011000060001020003e637');
  assert.equal(toHex(writeRegister(1, 60).bytes), '000000000000000001100001000102003ca790');
  assert.equal(toHex(writeRegister(2, 42).bytes), '000000000000000001100002000102002a266d');
});

const HOLDING = hex('01030c003200290000006400000000e591');
const INPUT = hex(
  '01048e03040003001000000000001e00b900b900b900000000000000060001000000ff003c04d2394100000000ffffffffffffa000005300140101000100000000000000010001000100010001000100000028ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff0000b90e',
);

test('frame length detection', () => {
  assert.equal(expectedLength(HOLDING.subarray(0, 2)), null);
  assert.equal(expectedLength(HOLDING), HOLDING.length);
  assert.equal(expectedLength(INPUT), INPUT.length);
  assert.equal(expectedLength(hex('011000060001e1c8')), 8);
});

test('parse and decode captured status (unit off, +11 °C, supply air 0 °C)', () => {
  const holding = parseResponse(HOLDING, readHolding(1, 6));
  const input = parseResponse(INPUT, readInput(1, 71));
  assert.deepEqual(holding, [50, 41, 0, 100, 0, 0]);
  assert.equal(input.length, 71);
  const s = decodeStatus(holding, input);
  assert.equal(s.state, 'off');
  assert.equal(s.isOn, false);
  assert.equal(s.speedPercent, 50);
  assert.equal(s.tempSetpoint, 11);
  assert.equal(s.supplyTemp, 0);
  assert.equal(s.maxSpeed, 100);
  assert.equal(s.controllerId, 14657); // matches "(null)-14657" in the official app
  assert.equal(s.heaterPercent, 0);
});

test('write ack parses, corrupted CRC is rejected', () => {
  assert.deepEqual(parseResponse(hex('011000060001e1c8'), writeRegister(6, 1)), []);
  assert.throws(() => parseResponse(hex('011000060001e1c9'), writeRegister(6, 1)), /CRC/);
});

test('official register map: config, outputs, alarms', () => {
  const holding = parseResponse(HOLDING, readHolding(1, 6));
  const input = parseResponse(INPUT, readInput(1, 71));
  const s = decodeStatus(holding, input);
  assert.equal(s.controllerType, 'CON'); // input 1 = 0x0304
  assert.equal(s.firmware, '1.6'); // input 3 = 16
  assert.equal(s.heaterType, 'Электричество плавно + ступени');
  assert.equal(s.minSpeed, 20); // input 27
  assert.equal(s.maxSetpoint, 30); // input 17 = 60
  assert.equal(s.stateText, 'Выключено');
  assert.equal(s.alarm, null);
  assert.equal(s.filterAlarm, false);
  assert.equal(s.currents, null); // 0xFFFF = no current sensors
  assert.equal(s.hasRecirculation, false); // input 37 = 1 «Нет»
  assert.deepEqual(s.heaterStagesKw, [1, 1, 0, 0]); // input 28 = 0x0101

  // Running, Y1 (electric) at 50 %, Y2 (supply speed) at 127
  const running = [...input];
  running[3] = 3;
  running[9] = 128;
  running[10] = 127;
  const r = decodeStatus(holding, running);
  assert.equal(r.state, 'running');
  assert.equal(r.stateText, 'Работа, нагрев электричеством');
  assert.equal(r.heaterPercent, 50);

  assert.equal(r.fanOutput, 127);

  // Friend's alarm from the official app screenshot
  const alarm = [...input];
  alarm[3] = 11;
  const a = decodeStatus(holding, alarm);
  assert.equal(a.state, 'alarm');
  assert.equal(a.alarm, 'Угроза замораживания по воздуху');
  assert.equal(a.isOn, false);

  const filter = [...input];
  filter[24] |= 1 << 12;
  assert.equal(decodeStatus(holding, filter).filterAlarm, true);
});

test('heater power from stages and outputs', async () => {
  const { heaterKwNow, Flag } = await import('./protocol');
  const stages: [number, number, number, number] = [1, 1, 0, 0];
  assert.equal(heaterKwNow(stages, 255, Flag.heaterContactor), 1);
  assert.equal(heaterKwNow(stages, 128, Flag.heaterContactor), 0.5);
  assert.equal(heaterKwNow(stages, 255, 0), 0); // contactor off
  assert.equal(heaterKwNow(stages, 255, Flag.heaterContactor | Flag.heaterStage2), 2);
});
