/**
 * Weekly schedule stored in the controller (see /docs/ventcontrol-protocol.md).
 *
 * Holding registers 56..139 = 7 days (Mon..Sun) × 6 events × 2 registers.
 * The official app always reads/writes it as two blocks: 56 (48 regs) and 104 (36 regs).
 *
 * Event register A: high byte = value (0xFF = none), low byte = action code.
 * Event register B: high byte = minutes (BCD), low byte = hours (BCD).
 */

export const SCHEDULE_START = 56;
export const DAYS = 7;
export const EVENTS_PER_DAY = 6;
export const SCHEDULE_REGS = DAYS * EVENTS_PER_DAY * 2;
/** Block split used by the official app (FC16 requests must stay small). */
export const SCHEDULE_BLOCKS = [
  { addr: 56, count: 48 },
  { addr: 104, count: 36 },
] as const;

export const DAY_NAMES = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
export const DAY_NAMES_LONG = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'];

export const Action = {
  none: 0,
  on: 1,
  off: 2,
  temperature: 3,
  recircMax: 5,
  recircMin: 6,
} as const;

export interface ActionInfo {
  label: string;
  /** Unit of the value, or null when the action takes no value. */
  unit: '°C' | null;
  min?: number;
  max?: number;
  default?: number;
}

/** Known action codes. Code 4 never appeared in captures — kept raw if found. */
export const ACTIONS: Record<number, ActionInfo> = {
  [Action.none]: { label: 'Нет', unit: null },
  [Action.on]: { label: 'Включить', unit: null },
  [Action.off]: { label: 'Выключить', unit: null },
  [Action.temperature]: { label: 'Температура', unit: '°C', min: 10, max: 30, default: 18 },
  [Action.recircMax]: { label: 'Рециркуляция макс', unit: '°C', min: 10, max: 30, default: 20 },
  [Action.recircMin]: { label: 'Рециркуляция мин', unit: '°C', min: 10, max: 30, default: 20 },
};

export const EDITABLE_ACTIONS = [
  Action.on,
  Action.off,
  Action.temperature,
  Action.recircMax,
  Action.recircMin,
  Action.none,
];

export interface ScheduleEvent {
  action: number;
  /** null when the register holds 0xFF (no value). */
  value: number | null;
  hour: number;
  minute: number;
}

/** schedule[day][slot] */
export type Schedule = ScheduleEvent[][];

const fromBcd = (b: number) => (b >> 4) * 10 + (b & 0x0f);
const toBcd = (n: number) => ((Math.floor(n / 10) % 10) << 4) | n % 10;

export function decodeEvent(a: number, b: number): ScheduleEvent {
  const valueByte = a >> 8;
  return {
    action: a & 0xff,
    value: valueByte === 0xff ? null : valueByte,
    minute: fromBcd(b >> 8),
    hour: fromBcd(b & 0xff),
  };
}

export function encodeEvent(e: ScheduleEvent): [number, number] {
  const valueByte = e.value === null ? 0xff : e.value & 0xff;
  return [(valueByte << 8) | (e.action & 0xff), (toBcd(e.minute) << 8) | toBcd(e.hour)];
}

/** regs = SCHEDULE_REGS registers starting at SCHEDULE_START. */
export function decodeSchedule(regs: number[]): Schedule {
  if (regs.length !== SCHEDULE_REGS) throw new Error(`Expected ${SCHEDULE_REGS} registers`);
  const days: Schedule = [];
  for (let d = 0; d < DAYS; d++) {
    const events: ScheduleEvent[] = [];
    for (let s = 0; s < EVENTS_PER_DAY; s++) {
      const i = (d * EVENTS_PER_DAY + s) * 2;
      events.push(decodeEvent(regs[i], regs[i + 1]));
    }
    days.push(events);
  }
  return days;
}

export function encodeSchedule(schedule: Schedule): number[] {
  return schedule.flatMap((day) => day.flatMap(encodeEvent));
}

export const isActive = (e: ScheduleEvent) => e.action !== Action.none;

export const formatTime = (e: Pick<ScheduleEvent, 'hour' | 'minute'>) =>
  `${String(e.hour).padStart(2, '0')}:${String(e.minute).padStart(2, '0')}`;

export function describeEvent(e: ScheduleEvent): string {
  const info = ACTIONS[e.action];
  const label = info?.label ?? `Действие ${e.action}`;
  if (e.value === null || (info && !info.unit)) return label;
  return `${label} · ${e.value}${info?.unit ? ` ${info.unit}` : ''}`;
}

/** Active events of a day sorted by time. */
export function dayEvents(schedule: Schedule, day: number) {
  return schedule[day]
    .map((e, slot) => ({ ...e, slot }))
    .filter(isActive)
    .sort((x, y) => x.hour * 60 + x.minute - (y.hour * 60 + y.minute));
}

/** Monday = 0 … Sunday = 6 */
export const weekdayIndex = (d: Date) => (d.getDay() + 6) % 7;

/** Next active event from `now` within the coming week. */
export function nextEvent(schedule: Schedule, now: Date) {
  const today = weekdayIndex(now);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  for (let offset = 0; offset < 8; offset++) {
    const day = (today + offset) % 7;
    const ev = dayEvents(schedule, day).find((e) => offset > 0 || e.hour * 60 + e.minute > nowMin);
    if (ev) return { day, offset, event: ev };
  }
  return null;
}

/** All actions cleared, times kept — what "schedule off" writes to the controller. */
export function disabledCopy(schedule: Schedule): Schedule {
  return schedule.map((day) => day.map((e) => ({ ...e, action: Action.none })));
}

export const hasActiveEvents = (schedule: Schedule) => schedule.some((day) => day.some(isActive));

export const WEEKDAYS = [0, 1, 2, 3, 4];
export const WEEKEND = [5, 6];
export const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

export interface DailyPlan {
  on: { hour: number; minute: number };
  off: { hour: number; minute: number };
  /** Optional temperature set together with switching on. */
  temperature?: number | null;
}

const NONE = (): ScheduleEvent => ({ action: Action.none, value: null, hour: 0, minute: 0 });

/** Replaces the events of `days` with "on at X, off at Y" (+ temperature at X). */
export function applyDailyPlan(schedule: Schedule, days: number[], plan: DailyPlan): Schedule {
  const events: ScheduleEvent[] = [
    { action: Action.on, value: null, ...plan.on },
    { action: Action.off, value: null, ...plan.off },
  ];
  if (plan.temperature != null) {
    events.push({ action: Action.temperature, value: plan.temperature, ...plan.on });
  }
  while (events.length < EVENTS_PER_DAY) events.push(NONE());
  return schedule.map((day, i) => (days.includes(i) ? events.map((e) => ({ ...e })) : day));
}

/** Copies the events of day `from` to `to` days (replacing theirs). */
export function copyDay(schedule: Schedule, from: number, to: number[]): Schedule {
  return schedule.map((day, i) => (to.includes(i) && i !== from ? schedule[from].map((e) => ({ ...e })) : day));
}

/** "Пн–Пт", "Сб, Вс", "Пн, Ср, Пт", "Каждый день". */
export function describeDays(days: number[]): string {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  if (sorted.length === 7) return 'Каждый день';
  if (sorted.length === 0) return 'Дни не выбраны';
  const parts: string[] = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (const d of [...sorted.slice(1), -1]) {
    if (d === prev + 1) {
      prev = d;
      continue;
    }
    parts.push(prev - start >= 2 ? `${DAY_NAMES[start]}–${DAY_NAMES[prev]}` : start === prev ? DAY_NAMES[start] : `${DAY_NAMES[start]}, ${DAY_NAMES[prev]}`);
    start = prev = d;
  }
  return parts.join(', ');
}
