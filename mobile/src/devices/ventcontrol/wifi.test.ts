/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clockDriftMinutes, decodeClock, encodeClock } from './clock';
import { writeRegisters } from './protocol';
import { subnetOf, isModuleApNetwork } from './discovery';
import { accessPointCommand, clientModeCommand, parseWifiReply, validateCredentials, wifiQuery, wifiReplyLength } from './wifi';

const enc = (s: string) => new TextEncoder().encode(s);

test('query bytes match the official app', () => {
  assert.equal(Buffer.from(wifiQuery()).toString('hex'), '5746 3f00'.replace(' ', ''));
});

test('parses the access point reply captured from the module', () => {
  const reply = enc('WF,2,VentControl,,1,0,,');
  assert.equal(wifiReplyLength(reply.subarray(0, 10)), null);
  assert.equal(wifiReplyLength(reply), reply.length);
  assert.deepEqual(parseWifiReply(reply), { mode: 'ap', ssid: 'VentControl', channel: 1, encryption: 0 });
});

test('client mode reply means settings are locked', () => {
  const reply = enc('WF,L');
  assert.equal(wifiReplyLength(reply), 4);
  assert.equal(parseWifiReply(reply).mode, 'locked');
});

test('client mode command has the captured shape', () => {
  // Captured shape (credentials masked): "AA,9,AA_AAAAAA,9999999999A,9,9,,," with mode 1, then 0,0
  assert.equal(new TextDecoder().decode(clientModeCommand('Home_WiFi', 'secret123'))
    , 'WF,1,Home_WiFi,secret123,0,0,,,');
});

test('remote reset command (verified on the real module)', () => {
  assert.equal(new TextDecoder().decode(accessPointCommand()), 'WF,2,VentControl,,1,0,,,');
});

test('credential validation', () => {
  assert.equal(validateCredentials('', 'x'.repeat(8)), 'ssid-empty');
  assert.equal(validateCredentials('a,b', 'x'.repeat(8)), 'comma');
  assert.equal(validateCredentials('Home', 'short'), 'password-length');
  assert.equal(validateCredentials('Home', ''), null);
  assert.equal(validateCredentials('Дом', 'x'.repeat(8)), null);
  assert.throws(() => clientModeCommand('a,b', '12345678'));
});

test('subnet helpers', () => {
  assert.equal(subnetOf('192.168.1.57'), '192.168.1');
  assert.equal(subnetOf('fe80::1'), null);
  assert.equal(isModuleApNetwork('192.168.4.2'), true);
  assert.equal(isModuleApNetwork('192.168.1.57'), false);
});

test('controller clock (captured 2026-12-13 20:35, real time 20:41)', () => {
  const d = decodeClock([0x35, 0x20, 7, 0x13, 0x12, 0x26, 266, 0]);
  assert.equal(d?.getHours(), 20);
  assert.equal(d?.getMinutes(), 35);
  assert.equal(d?.getDate(), 13);
  assert.equal(clockDriftMinutes(d!, new Date(2026, 11, 13, 20, 41, 30)), -6);
  assert.equal(decodeClock([0x99, 0x99, 0, 0, 0, 0, 0, 0]), null);
});

test('set clock matches the official app byte for byte', () => {
  // Official app set 21:04 12.11.2025 while reg 54 was 0x010A
  const regs = encodeClock(new Date(2025, 10, 12, 21, 4), 0x010a);
  assert.deepEqual(regs, [0x04, 0x21, 3, 0x12, 0x11, 0x25, 0x0a, 1]);
  assert.equal(
    Buffer.from(writeRegisters(48, regs).bytes).toString('hex'),
    '000000000000000001100030000810000400210003001200110025000a0001533b',
  );
  assert.equal(decodeClock(regs)?.getFullYear(), 2025);
});
