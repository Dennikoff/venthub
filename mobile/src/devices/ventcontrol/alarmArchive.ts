/**
 * The controller's own alarm archive (input 41..70, see /docs/ventcontrol-protocol.md):
 * 10 entries × 3 registers, 0xFFFF = empty slot.
 *   A: hi = hour (BCD), lo = archive code = state code − 12
 *      (offset inferred from a single observation, 14 → 26; unknown codes show as «код N»)
 *   B: hi = day (BCD),  lo = minute (BCD)
 *   C: hi = year − 2000 (BCD), lo = month (BCD)
 */
import { STATE_TEXT } from './protocol';

export const ARCHIVE_START = 41;
export const ARCHIVE_SIZE = 10;
const STATE_OFFSET = 12;

export interface ArchiveEntry {
  /** Controller state code (input 4) of the alarm. */
  code: number;
  /** Russian source text (pass through t()); null if the code is unknown. */
  text: string | null;
  /** Controller time of the alarm; null if the stored date is invalid. */
  at: Date | null;
}

const fromBcd = (b: number) => (b >> 4) * 10 + (b & 0x0f);
const validBcd = (b: number) => (b >> 4) <= 9 && (b & 0x0f) <= 9;

function decodeTime(a: number, b: number, c: number): Date | null {
  const bytes = [a >> 8, b >> 8, b & 0xff, c >> 8, c & 0xff];
  if (!bytes.every(validBcd)) return null;
  const [hour, day, minute, year, month] = bytes.map(fromBcd);
  const d = new Date(2000 + year, month - 1, day, hour, minute);
  if (hour > 23 || minute > 59 || d.getDate() !== day || d.getMonth() !== month - 1) return null;
  return d;
}

/** `input` = registers starting at input 1 (as polled). Newest first. */
export function decodeAlarmArchive(input: number[]): ArchiveEntry[] {
  const entries: ArchiveEntry[] = [];
  for (let k = 0; k < ARCHIVE_SIZE; k++) {
    const base = ARCHIVE_START - 1 + k * 3;
    const [a, b, c] = [input[base], input[base + 1], input[base + 2]];
    if (a === undefined || b === undefined || c === undefined) break;
    if (a === 0xffff || b === 0xffff || c === 0xffff) continue;
    const code = (a & 0xff) + STATE_OFFSET;
    entries.push({ code, text: STATE_TEXT[code] ?? null, at: decodeTime(a, b, c) });
  }
  // Slots are filled in order; sort by time so a wrapped ring buffer still reads newest first.
  return entries
    .map((e, i) => ({ e, i }))
    .sort((x, y) => (y.e.at?.getTime() ?? 0) - (x.e.at?.getTime() ?? 0) || y.i - x.i)
    .map((x) => x.e);
}

/** Registers A, B, C for one entry (used by the demo simulator and tests). */
export function encodeArchiveEntry(code: number, d: Date): [number, number, number] {
  const bcd = (n: number) => ((Math.floor(n / 10) % 10) << 4) | n % 10;
  return [
    (bcd(d.getHours()) << 8) | ((code - STATE_OFFSET) & 0xff),
    (bcd(d.getDate()) << 8) | bcd(d.getMinutes()),
    (bcd(d.getFullYear() % 100) << 8) | bcd(d.getMonth() + 1),
  ];
}
