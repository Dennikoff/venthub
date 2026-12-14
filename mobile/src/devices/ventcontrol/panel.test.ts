import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { encodePanelFrame, keyByte, PanelKey, panelFrameLength, panelRequest, parsePanelFrame, parsePanelScreen, PanelBusyError, panelGuard, isLiveScreen } from './panel';
import { expectedLength } from './protocol';

const hex = (h: string) => Uint8Array.from(h.match(/../g)!.map((x) => parseInt(x, 16)));

// Captured from the official app on 2026‑12‑13 / 14.
const MAIN =
  '01045aa95454433105043020205420414b05480437202070a8bfb8ba6f350525302020251859230713122603012020202020202020614870b4b365c52065bbbfba05703931202520203332353a8039428080433331312f2f3230323632f35a';
const RANGE =
  '01045a20202020202020202020202020202020202020202020b8e0be61b761bd6fbd2021131300011412260004be61c77005b620202020202020202e302e2e3031302c2056202020202020202020202020202020202020202020202020f898';

test('decodes the main screen', () => {
  assert.deepEqual(parsePanelFrame(hex(MAIN)), [
    'TУCT:10°   TKAH:7°  ',
    'Пpитoк:50%          ',
    'Haгpeв элeктp:19%   ',
    '23:59  BC 13/12/2026',
  ]);
});

test('awake flag from the status block (captured asleep 0x18 / awake 0x1a)', () => {
  assert.equal(parsePanelScreen(hex(MAIN)).awake, false); // 0x18: captured before the first press
  assert.equal(parsePanelScreen(encodePanelFrame(['x'], true)).awake, true);
  assert.equal(parsePanelScreen(encodePanelFrame(['x'], false)).awake, false);
});

test('decodes a menu screen', () => {
  const lines = parsePanelFrame(hex(RANGE));
  assert.equal(lines[1].trim(), 'Диaпaзoн нaпpяж:');
  assert.equal(lines[2].trim(), '0...10,0V');
});

test('request bytes and keys match the official app', () => {
  assert.deepEqual([...panelRequest(0xff)], [0, 0, 0, 0, 0, 0, 0, 0, 0x49, 0x4d, 0xff]);
  assert.equal(keyByte(PanelKey.power), 0xfe);
  assert.equal(keyByte(PanelKey.ok), 0xfd);
  assert.equal(keyByte(PanelKey.back), 0xfb);
  assert.equal(keyByte(PanelKey.up), 0xf7);
  assert.equal(keyByte(PanelKey.down), 0xef);
});

test('busy reply is recognised by both parsers', () => {
  const busy = hex('00468042');
  assert.equal(panelFrameLength(busy), 4);
  assert.equal(expectedLength(busy), 4);
  assert.throws(() => parsePanelFrame(busy), PanelBusyError);
});

test('encode round trip with Cyrillic look‑alikes', () => {
  const lines = ['ДЕМО-РЕЖИМ', 'Приток: 50%', 'Туст: 18°', ''];
  const back = parsePanelFrame(encodePanelFrame(lines));
  assert.equal(back[0].trim(), 'ДEMO-PEЖИM');
  assert.equal(back[1].trim(), 'Пpитoк: 50%');
  assert.equal(back[2].trim(), 'Tycт: 18°');
});

test('demo simulator answers the panel and applies one tap once', async () => {
  const { demoConnector, resetDemo } = await import('./simulator');
  after(resetDemo);
  const { VentControlClient } = await import('./client');
  const vc = new VentControlClient(demoConnector, 'demo');
  const before = (await vc.status()).speedPercent;
  assert.equal((await vc.panel(0xff)).awake, false);
  await vc.panel(keyByte(PanelKey.ok)); // wakes only
  const woke = await vc.panel(0xff);
  assert.equal(woke.awake, true);
  assert.equal((await vc.status()).speedPercent, before);
  await vc.panel(keyByte(PanelKey.ok));
  await vc.panel(0xff);
  assert.equal((await vc.status()).speedPercent, Math.min(100, before + 10));
  vc.close();
});

const parsePanelGuard = (h: string) => panelGuard(parsePanelFrame(hex(h)));

test('guards dangerous screens, not the main menu', () => {
  const g = (...lines: string[]) => panelGuard(lines);
  assert.equal(g('', '  Глaвнoe мeню:', '  1)Tип нaгpeв-ля', ''), null);
  assert.equal(g('', '  Tип нaгpeвaтeля:', '  2)Элeкт.плaвнo', ''), 'heaterType');
  assert.equal(g('', '  ШИM Элeктpичecт.', '  нa Y1(клeммa 17)', ''), 'heaterOutputs');
  assert.equal(parsePanelGuard(RANGE), 'heaterOutputs');
  assert.equal(g('', '  Глaвнoe мeню:', '  2)Пo yмoлчaнию', ''), 'factoryReset');
  assert.equal(g('', '  Глaвнoe мeню:', '  20)MODBUS', ''), null);
  assert.equal(g('', '  MODBUS', '  Aдpec: 1', ''), 'modbus');
  assert.equal(g('', '  Koнф. cкopocти', '  Mин: 20%', ''), null);
});

test('live screens vs settings menu', () => {
  assert.equal(isLiveScreen(parsePanelFrame(hex(MAIN))), true);
  assert.equal(isLiveScreen(['', '', '', '']), true);
  assert.equal(isLiveScreen(['', '     CONV3.3', ' V1.6    Tecт cиcтeмы...', '']), true);
  assert.equal(isLiveScreen(['', '      Coxpaнeниe', '          нacтpoeк...', '']), true);
  assert.equal(isLiveScreen(['', '  Глaвнoe мeню:', '  13)Koнф. cкopocти', '']), false);
  assert.equal(isLiveScreen(parsePanelFrame(hex(RANGE))), false);
});
