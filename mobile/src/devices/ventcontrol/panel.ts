/**
 * Remote control panel (the controller's own LCD menu) over the VentControl module,
 * as used by the official app's hidden panel. See /docs/ventcontrol-protocol.md.
 *
 * Request:  00×8 | 'I' 'M' | keys   — keys = bitmask of HELD buttons, active‑low (0xFF = none)
 * Reply:    01 04 5A | 90 bytes | CRC16
 *   The 90 bytes are 16‑bit words with swapped bytes. After swapping:
 *   [0..31] + [42..89] = 80 characters = 4 lines × 20 (HD44780 Cyrillic ROM),
 *   [32..41] = status block; byte 32 bit 1 = panel awake (backlight on), bit 0 = key click.
 *
 * The panel falls asleep 10 s after the last press (measured 2026‑12‑14). A press on a
 * sleeping panel only wakes it and does nothing else.
 * While the panel is in use the module answers Modbus requests with `00 46 80 42` (busy).
 *
 * The official app sends the held‑buttons state ~10×/s, so a network stall stretches a
 * press into a long hold and the controller auto‑repeats (one tap → several «OK»).
 * We send a tap as exactly one "held" frame followed at once by "released".
 */
import { crc16 } from './protocol';

export const PANEL_COLS = 20;
export const PANEL_ROWS = 4;
const FRAME_LEN = 95;

/** Buttons, by their bit in the key byte. Names follow observed behaviour (captures 2026‑12‑14). */
export const PanelKey = {
  /** Purpose unknown: a short press does nothing; a ~2 s hold did not switch the unit off (2026‑12‑14). */
  power: 0,
  /** Main screen: supply fan + ; menu: enter / confirm («Записано!»); hold while the unit is off → menu. */
  ok: 1,
  /** Main screen: supply fan − ; menu: back / «Применить настр. и выйти из меню?». */
  back: 2,
  /** Main screen: temperature setpoint + ; menu: previous item / value. */
  up: 3,
  /** Main screen: temperature setpoint − ; menu: next item / value. */
  down: 4,
} as const;
export type PanelKeyBit = (typeof PanelKey)[keyof typeof PanelKey];

export const NO_KEYS = 0xff;
export const keyByte = (bit: PanelKeyBit) => 0xff & ~(1 << bit);

export function panelRequest(keys: number): Uint8Array {
  const b = new Uint8Array(11);
  b[8] = 0x49; // I
  b[9] = 0x4d; // M
  b[10] = keys;
  return b;
}

/** Busy reply the module sends to Modbus requests while the panel is active. */
export const isBusyReply = (buf: Uint8Array) => buf.length >= 2 && buf[0] === 0x00 && buf[1] === 0x46;

export function panelFrameLength(buf: Uint8Array): number | null {
  if (isBusyReply(buf)) return 4;
  if (buf.length < 3) return null;
  if (buf[0] !== 0x01 || buf[1] !== 0x04 || buf[2] !== 0x5a) throw new Error('Unexpected panel reply');
  return FRAME_LEN;
}

const CYR: Record<number, string> = {
  0xa0: 'Б', 0xa1: 'Г', 0xa2: 'Ё', 0xa3: 'Ж', 0xa4: 'З', 0xa5: 'И', 0xa6: 'Й', 0xa7: 'Л',
  0xa8: 'П', 0xa9: 'У', 0xaa: 'Ф', 0xab: 'Ч', 0xac: 'Ш', 0xad: 'Ъ', 0xae: 'Ы', 0xaf: 'Э',
  0xb0: 'Ю', 0xb1: 'Я', 0xb2: 'б', 0xb3: 'в', 0xb4: 'г', 0xb5: 'ё', 0xb6: 'ж', 0xb7: 'з',
  0xb8: 'и', 0xb9: 'й', 0xba: 'к', 0xbb: 'л', 0xbc: 'м', 0xbd: 'н', 0xbe: 'п', 0xbf: 'т',
  0xc0: 'ч', 0xc1: 'ш', 0xc2: 'ъ', 0xc3: 'ы', 0xc4: 'ь', 0xc5: 'э', 0xc6: 'ю', 0xc7: 'я',
  0xe0: 'Д', 0xe1: 'Ц', 0xe2: 'Щ', 0xe3: 'д', 0xe4: 'ф', 0xe5: 'ц', 0xe6: 'щ',
  0x04: '°', 0x05: ':', 0x80: ' ',
};
const CYR_REVERSE: Record<string, number> = Object.fromEntries(Object.entries(CYR).map(([k, v]) => [v, Number(k)]));
// The LCD has no own glyphs for Cyrillic letters that look like Latin ones.
[...'АВЕКМНОРСТХаеорсух'].forEach((ch, i) => (CYR_REVERSE[ch] = 'ABEKMHOPCTXaeopcyx'.charCodeAt(i)));

const charOf = (x: number) => (x >= 0x20 && x < 0x7f ? String.fromCharCode(x) : (CYR[x] ?? '·'));

export class PanelBusyError extends Error {}

export interface PanelScreen {
  lines: string[];
  /** false = the panel sleeps: the next press only wakes it. */
  awake: boolean;
}

export const AWAKE_BIT = 0x02;
/** How long the panel stays awake after the last press. */
export const PANEL_AWAKE_MS = 10_000;

export function parsePanelScreen(frame: Uint8Array): PanelScreen {
  const lines = parsePanelFrame(frame);
  // byte 32 of the swapped body = raw byte 3 + 33
  return { lines, awake: (frame[3 + 33] & AWAKE_BIT) !== 0 };
}

/** Returns the 4 screen lines. */
export function parsePanelFrame(frame: Uint8Array): string[] {
  if (isBusyReply(frame)) throw new PanelBusyError('busy');
  if (frame.length !== FRAME_LEN) throw new Error('Bad panel frame length');
  const crc = frame[93] | (frame[94] << 8);
  if (crc16(frame.subarray(0, 93)) !== crc) throw new Error('Panel frame CRC mismatch');
  const body = frame.slice(3, 93);
  for (let i = 0; i < body.length; i += 2) [body[i], body[i + 1]] = [body[i + 1], body[i]];
  const chars = [...body.subarray(0, 32), ...body.subarray(42, 90)].map(charOf).join('');
  return Array.from({ length: PANEL_ROWS }, (_, r) => chars.slice(r * PANEL_COLS, (r + 1) * PANEL_COLS));
}

/** Builds a reply frame for the given lines (demo simulator and tests). */
export function encodePanelFrame(lines: string[], awake = true): Uint8Array {
  const text = Array.from({ length: PANEL_ROWS }, (_, r) => (lines[r] ?? '').padEnd(PANEL_COLS).slice(0, PANEL_COLS)).join('');
  const codes = [...text].map((ch) => (ch === ' ' ? 0x20 : CYR_REVERSE[ch]) ?? (ch.charCodeAt(0) < 0x7f ? ch.charCodeAt(0) : 0x20));
  const body = new Uint8Array(90).fill(0);
  body.set(codes.slice(0, 32), 0);
  body.set(codes.slice(32), 42);
  body[32] = awake ? 0x1a : 0x18;
  for (let i = 0; i < body.length; i += 2) [body[i], body[i + 1]] = [body[i + 1], body[i]];
  const out = new Uint8Array(FRAME_LEN);
  out.set([0x01, 0x04, 0x5a], 0);
  out.set(body, 3);
  const crc = crc16(out.subarray(0, 93));
  out[93] = crc & 0xff;
  out[94] = crc >> 8;
  return out;
}

const LATIN_LOOKALIKES: Record<string, string> = {
  A: 'А', B: 'В', E: 'Е', K: 'К', M: 'М', H: 'Н', O: 'О', P: 'Р', C: 'С', T: 'Т', X: 'Х',
  a: 'а', e: 'е', o: 'о', p: 'р', c: 'с', y: 'у', x: 'х',
};

/** Screen text with Latin look‑alikes turned into Cyrillic, lower case, single spaces. */
export function normalizeScreen(lines: string[]): string {
  return lines
    .join(' ')
    .replace(/[A-Za-z]/g, (ch) => LATIN_LOOKALIKES[ch] ?? ch)
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export type PanelGuard = 'heaterType' | 'heaterOutputs' | 'factoryReset' | 'modbus';

/**
 * Screens where OK may do lasting damage. Changing the heater type resets the heater
 * outputs to arbitrary values (this caused the «Защита калорифера» alarm on 2026‑12‑14).
 * The main menu itself only opens items, except «По умолчанию».
 */
export function panelGuard(lines: string[]): PanelGuard | null {
  const s = normalizeScreen(lines);
  const mainMenu = s.includes('главное меню');
  if (s.includes('по умолчанию')) return 'factoryReset';
  if (mainMenu) return null;
  if (s.includes('тип нагрев')) return 'heaterType';
  if (s.includes('шим') || s.includes('диапазон напр')) return 'heaterOutputs';
  if (lines.join(' ').toLowerCase().includes('modbus')) return 'modbus';
  return null;
}

/** Main screen: its last line is the clock, e.g. «14:00  ПН 14/12/2026». */
export const isMainScreen = (lines: string[]) => /\d\d\/\d\d\/\d{4}/.test(lines.join(' '));

/**
 * Screens that change on their own and should be refreshed continuously: the main screen
 * and the save/reboot/loading screens. Inside the settings menu nothing changes without a press.
 */
export function isLiveScreen(lines: string[]): boolean {
  if (isMainScreen(lines)) return true;
  const s = normalizeScreen(lines);
  return s === '' || ['выключено', 'тест систем', 'сохранени', 'загрузка', 'записано'].some((w) => s.includes(w));
}
