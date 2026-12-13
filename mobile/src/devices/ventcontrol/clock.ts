/** Controller real‑time clock, holding registers 48..53, BCD (see /docs/ventcontrol-protocol.md). */

export const CLOCK_BLOCK = { addr: 48, count: 8 };

const fromBcd = (b: number) => (b >> 4) * 10 + (b & 0x0f);

/** regs = 8 registers starting at 48. Returns null if the values are not a valid date. */
export function decodeClock(regs: number[]): Date | null {
  const [min, hour, , day, month, year] = regs.map(fromBcd);
  const d = new Date(2000 + year, month - 1, day, hour, min);
  if (
    Number.isNaN(d.getTime()) ||
    min > 59 ||
    hour > 23 ||
    d.getDate() !== day ||
    d.getMonth() !== month - 1
  ) {
    return null;
  }
  return d;
}

/** Controller time minus phone time, in whole minutes (the controller has no seconds). */
export function clockDriftMinutes(controller: Date, now: Date): number {
  const phoneMinute = new Date(now);
  phoneMinute.setSeconds(0, 0);
  return Math.round((controller.getTime() - phoneMinute.getTime()) / 60_000);
}

const toBcd = (n: number) => ((Math.floor(n / 10) % 10) << 4) | n % 10;

/**
 * Registers 48..55 to write for "set the controller clock", exactly as the official app does
 * (captured 2026‑12‑13): BCD time/date, weekday 1 = Mon … 7 = Sun, reg 54 = its current low
 * byte, reg 55 = 1 (one‑shot "apply" flag, the controller resets it to 0).
 */
export function encodeClock(d: Date, currentReg54: number): number[] {
  return [
    toBcd(d.getMinutes()),
    toBcd(d.getHours()),
    ((d.getDay() + 6) % 7) + 1,
    toBcd(d.getDate()),
    toBcd(d.getMonth() + 1),
    toBcd(d.getFullYear() % 100),
    currentReg54 & 0xff,
    1,
  ];
}
