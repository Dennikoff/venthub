/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { en } from './en';
import { resolveLanguage, setLanguage, t } from './index';
import { HEATER_TYPES, STATE_TEXT } from '../devices/ventcontrol/protocol';
import { ACTIONS, DAY_NAMES, DAY_NAMES_LONG, describeDays, describeEvent } from '../devices/ventcontrol/schedule';
import { activeAlarms } from '../devices/ventcontrol/useAlarmLog';

const root = join(__dirname, '..', '..');

function sourceFiles(): string[] {
  const out = [join(root, 'App.tsx')];
  const walk = (d: string) =>
    readdirSync(d).forEach((f) => {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(f) && !f.endsWith('.test.ts')) out.push(p);
    });
  walk(join(root, 'src'));
  return out;
}

/** Every string the UI can show: literal t('…') calls plus controller/schedule texts passed to t(). */
function allKeys(): string[] {
  const keys = new Set<string>();
  const re = /\bt\(\s*(['"])((?:\\.|(?!\1).)*)\1/g;
  for (const f of sourceFiles()) {
    for (const m of readFileSync(f, 'utf8').matchAll(re)) keys.add(m[2].replace(/\\'/g, "'"));
  }
  [
    ...Object.values(STATE_TEXT),
    ...Object.values(HEATER_TYPES),
    ...DAY_NAMES,
    ...DAY_NAMES_LONG,
    ...Object.values(ACTIONS).map((a) => a.label),
  ].forEach((k) => keys.add(k));
  const setup = readFileSync(join(root, 'src/ui/SetupSheet.tsx'), 'utf8');
  const start = setup.indexOf('const CRED_ERRORS');
  for (const m of setup.slice(start, setup.indexOf('};', start)).matchAll(/:\s*'([^']+)'/g)) keys.add(m[1]);
  return [...keys];
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('every UI string has an English translation with the same placeholders', () => {
  const missing: string[] = [];
  const badParams: string[] = [];
  for (const k of allKeys()) {
    if (!(k in en)) missing.push(k);
    else if (placeholders(k).join() !== placeholders(en[k]).join()) badParams.push(k);
  }
  assert.deepEqual(missing, [], `missing English for: ${missing.join(' | ')}`);
  assert.deepEqual(badParams, [], `placeholder mismatch: ${badParams.join(' | ')}`);
});

test('alarm texts from the log are translatable', () => {
  const s = { alarm: 'Угроза замораживания по воздуху', filterAlarm: true, pumpAlarm: true } as never;
  for (const a of activeAlarms(s)) assert.ok(a in en, a);
});

test('t() switches language and fills placeholders', () => {
  setLanguage('en');
  assert.equal(t('Выключить'), 'Turn off');
  assert.equal(t('Время установлено: {p0}', { p0: '12:00' }), 'Time set: 12:00');
  assert.equal(describeDays([0, 1, 2, 3, 4]), 'Mon–Fri');
  assert.equal(describeEvent({ action: 4, value: 90, hour: 3, minute: 5 }), 'Fan power · 90 %');
  setLanguage('ru');
  assert.equal(t('Выключить'), 'Выключить');
  assert.equal(describeDays([5, 6]), 'Сб, Вс');
});

test('system language resolution', () => {
  assert.equal(resolveLanguage('system', 'ru'), 'ru');
  assert.equal(resolveLanguage('system', 'en'), 'en');
  assert.equal(resolveLanguage('system', 'de'), 'en');
  assert.equal(resolveLanguage('ru', 'en'), 'ru');
  assert.equal(resolveLanguage('en', 'ru'), 'en');
});
