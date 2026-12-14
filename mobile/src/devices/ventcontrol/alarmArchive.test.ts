import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeAlarmArchive, encodeArchiveEntry } from './alarmArchive';

const empty = (): number[] => new Array<number>(71).fill(0).map((_, i) => (i >= 40 && i < 70 ? 0xffff : 0));

test('decodes the real archive read on 2026-12-14, newest first', () => {
  const input = empty();
  // exactly as read from the unit: input 41..49
  [14, 0x1414, 0x2612, 14, 0x1417, 0x2612, 14, 0x1450, 0x2612].forEach((v, i) => (input[40 + i] = v));
  const log = decodeAlarmArchive(input);
  assert.equal(log.length, 3);
  assert.deepEqual(
    log.map((e) => [e.code, e.text, e.at?.getHours(), e.at?.getMinutes()]),
    [
      [26, 'Защита калорифера', 0, 50],
      [26, 'Защита калорифера', 0, 17],
      [26, 'Защита калорифера', 0, 14],
    ],
  );
  assert.deepEqual([log[0].at?.getDate(), log[0].at?.getMonth(), log[0].at?.getFullYear()], [14, 11, 2026]);
});

test('empty archive and encode round trip', () => {
  assert.deepEqual(decodeAlarmArchive(empty()), []);
  const input = empty();
  const d = new Date(2026, 0, 5, 23, 9);
  encodeArchiveEntry(23, d).forEach((v, i) => (input[40 + i] = v));
  const [e] = decodeAlarmArchive(input);
  assert.equal(e.text, 'Авария фильтра');
  assert.equal(e.at?.getTime(), d.getTime());
});

test('unknown code and broken date are kept, not dropped', () => {
  const input = empty();
  [0x0063, 0x9999, 0x2612].forEach((v, i) => (input[40 + i] = v));
  const [e] = decodeAlarmArchive(input);
  assert.equal(e.text, null);
  assert.equal(e.at, null);
});
