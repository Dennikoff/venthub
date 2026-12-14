/**
 * In‑memory VentControl module for demo mode (App Review, screenshots, trying the app
 * without hardware). It speaks the real wire protocol, so the whole client stack runs.
 */
import type { Connection, Connector } from './client';
import { Command, Flag, Holding, Input, MIN_TEMP_SETPOINT, OutputRole, TEMP_OFFSET, crc16 } from './protocol';
import { encodeArchiveEntry } from './alarmArchive';
import { encodePanelFrame, keyByte, PANEL_AWAKE_MS, PanelKey } from './panel';
import { Action, SCHEDULE_START, encodeSchedule, type Schedule } from './schedule';

export const DEMO_HOST = 'demo';

const START_SECONDS = 15; // shorter than the real 40 s so the demo is not boring
const PURGE_SECONDS = 10;
const OUTDOOR = -6;

const bcd = (n: number) => ((Math.floor(n / 10) % 10) << 4) | n % 10;

function demoSchedule(): Schedule {
  const empty = { action: Action.none, value: null, hour: 0, minute: 0 };
  const weekday = [
    { action: Action.on, value: null, hour: 7, minute: 0 },
    { action: Action.off, value: null, hour: 9, minute: 0 },
    { action: Action.on, value: null, hour: 18, minute: 30 },
    { action: Action.temperature, value: 20, hour: 18, minute: 30 },
    { action: Action.off, value: null, hour: 23, minute: 0 },
    empty,
  ];
  const weekend = [
    { action: Action.on, value: null, hour: 9, minute: 30 },
    { action: Action.off, value: null, hour: 23, minute: 30 },
    empty,
    empty,
    empty,
    empty,
  ];
  return [weekday, weekday, weekday, weekday, weekday, weekend, weekend].map((d) => d.map((e) => ({ ...e })));
}

class SimulatedModule {
  holding = new Array<number>(SCHEDULE_START + 84).fill(0);
  input = new Array<number>(72).fill(0);
  private state = 0;
  private countdown = 0;
  private supply = OUTDOOR + 4;

  constructor() {
    this.holding[Holding.speedPercent] = 50;
    this.holding[Holding.tempSetpoint] = 18 + TEMP_OFFSET;
    this.holding[Holding.recircMaxPercent] = 100;
    encodeSchedule(demoSchedule()).forEach((v, i) => (this.holding[SCHEDULE_START + i] = v));
    for (let r = 41; r <= 70; r++) this.input[r] = 0xffff;
    // one past alarm so the demo shows the controller archive
    const past = new Date();
    past.setDate(past.getDate() - 3);
    past.setHours(6, 42, 0, 0);
    encodeArchiveEntry(23, past).forEach((v, i) => (this.input[41 + i] = v));
    this.input[7] = this.input[8] = this.input[9] = 185;
    this.input[19] = 4242;
    // Same configuration as the real unit: CON controller, table v3, electric heater, fw 1.6
    this.input[Input.controllerType] = 0x0304;
    this.input[Input.heaterType] = 3;
    this.input[Input.firmware] = 16;
    this.input[Input.y1Role] = OutputRole.electric;
    this.input[Input.y2Role] = OutputRole.supplySpeed;
    this.input[Input.maxSetpoint] = 30 + TEMP_OFFSET;
    this.input[Input.minSpeed] = 20;
    this.input[Input.flags] = 0xa000;
    this.input[Input.recircType] = 1; // like the real unit: no recirculation
    this.input[Input.stagePower12] = 0x0101; // 1 kW smooth + 1 kW relay stage, like the real unit
    this.tick();
  }

  /** Advances the unit by one second. */
  tick() {
    if (this.state === 1 || this.state === 8) {
      this.countdown = Math.max(0, this.countdown - 1);
      if (this.countdown === 0) this.state = this.state === 1 ? 3 : 0;
    }
    const running = this.state === 3;
    const target = running ? this.holding[Holding.tempSetpoint] - TEMP_OFFSET : OUTDOOR + 4;
    this.supply += Math.sign(target - this.supply) * Math.min(Math.abs(target - this.supply), 0.25);
    this.refresh();
  }

  /** Mirrors the internal state into the registers (the real controller does it continuously). */
  private refresh() {
    const setpoint = this.holding[Holding.tempSetpoint] - TEMP_OFFSET;
    const heating = this.state === 3 && this.supply < setpoint;
    const now = new Date();
    this.holding[48] = bcd(now.getMinutes());
    this.holding[49] = bcd(now.getHours());
    this.holding[50] = ((now.getDay() + 6) % 7) + 1;
    this.holding[51] = bcd(now.getDate());
    this.holding[52] = bcd(now.getMonth() + 1);
    this.holding[53] = bcd(now.getFullYear() % 100);

    this.input[Input.state] = this.state;
    this.input[Input.startCountdown] = this.state === 1 ? this.countdown : 0;
    this.input[Input.stopCountdown] = this.state === 8 ? this.countdown : 255;
    this.input[Input.supplyTemp] = Math.round(this.supply) + TEMP_OFFSET;
    this.input[Input.y1] = heating || (this.state === 1 && this.countdown < 5) ? 255 : 0;
    // damper relay + heater contactor while the unit runs, timer marks always
    this.input[Input.flags] =
      0xa000 | (this.state === 1 || this.state === 3 ? Flag.damperRelay | Flag.heaterContactor : 0);
    this.input[Input.y2] =
      this.state === 3 ? Math.round((this.holding[Holding.speedPercent] / 100) * 255) : this.state === 8 ? 255 : 0;
  }

  private write(addr: number, value: number) {
    if (addr === Holding.command) {
      if (value === Command.start && (this.state === 0 || this.state === 8)) {
        this.state = 1;
        this.countdown = START_SECONDS;
      } else if (value === Command.stop && this.state >= 10) {
        this.state = 0; // "выход из аварийного режима"
      } else if (value === Command.stop && (this.state === 1 || this.state === 3)) {
        this.state = 8;
        this.countdown = PURGE_SECONDS;
      }
      return;
    }
    if (addr === Holding.tempSetpoint) value = Math.max(value, MIN_TEMP_SETPOINT + TEMP_OFFSET);
    this.holding[addr] = value;
  }

  private lastKeys = 0xff;
  private lastPress = 0;

  /** Remote panel: main screen only; OK/Back = fan ±10 %, up/down = setpoint ±1 °C, like the real one. */
  private panel(keys: number): Uint8Array {
    let pressed = keys !== 0xff && keys !== this.lastKeys;
    this.lastKeys = keys;
    const now0 = Date.now();
    if (pressed && now0 - this.lastPress >= PANEL_AWAKE_MS) pressed = false; // first press only wakes the panel
    if (keys !== 0xff) this.lastPress = now0;
    if (pressed && keys === keyByte(PanelKey.ok)) this.write(Holding.speedPercent, Math.min(100, this.holding[Holding.speedPercent] + 10));
    if (pressed && keys === keyByte(PanelKey.back)) this.write(Holding.speedPercent, Math.max(20, this.holding[Holding.speedPercent] - 10));
    const setpoint = this.holding[Holding.tempSetpoint];
    if (pressed && keys === keyByte(PanelKey.up)) this.write(Holding.tempSetpoint, Math.min(30 + TEMP_OFFSET, setpoint + 1));
    if (pressed && keys === keyByte(PanelKey.down)) this.write(Holding.tempSetpoint, Math.max(MIN_TEMP_SETPOINT + TEMP_OFFSET, setpoint - 1));
    const two = (n: number) => String(n).padStart(2, '0');
    const now = new Date();
    const sp = this.holding[Holding.tempSetpoint] - TEMP_OFFSET;
    const day = ['ВС', 'ПН', 'ВТ', 'СР', 'ЧТ', 'ПТ', 'СБ'][now.getDay()];
    return encodePanelFrame([
      `ТУСТ:${sp}°   ТКАН:${Math.round(this.supply)}°`,
      `Приток:${this.holding[Holding.speedPercent]}%`,
      this.state === 0 ? '     Выключено' : this.state === 1 ? 'Прогрев' : this.state === 8 ? 'Продувка' : 'Демо-режим',
      `${two(now.getHours())}:${two(now.getMinutes())}  ${day} ${two(now.getDate())}/${two(now.getMonth() + 1)}/${now.getFullYear()}`,
    ], Date.now() - this.lastPress < PANEL_AWAKE_MS);
  }

  /** Returns the reply bytes, or null when the real module would stay silent. */
  handle(bytes: Uint8Array): Uint8Array | null {
    const text = new TextDecoder().decode(bytes);
    if (text.startsWith('WF?')) return new TextEncoder().encode('WF,L');
    if (text.startsWith('WF,')) return null;

    if (bytes[8] === 0x49 && bytes[9] === 0x4d) return this.panel(bytes[10]);

    const f = bytes.subarray(8); // 8‑byte password prefix
    if (f.length < 8 || f[0] !== 1) return null;
    const crc = crc16(f.subarray(0, f.length - 2));
    if ((f[f.length - 2] | (f[f.length - 1] << 8)) !== crc) return null;
    const fc = f[1];
    const addr = (f[2] << 8) | f[3];
    const count = (f[4] << 8) | f[5];

    if (fc === 0x03 || fc === 0x04) {
      const src = fc === 0x03 ? this.holding : this.input;
      const out = [1, fc, count * 2];
      for (let i = 0; i < count; i++) {
        const v = src[addr + i] ?? 0;
        out.push(v >> 8, v & 0xff);
      }
      return withCrc(out);
    }
    if (fc === 0x10) {
      for (let i = 0; i < count; i++) this.write(addr + i, (f[7 + i * 2] << 8) | f[8 + i * 2]);
      this.refresh();
      return withCrc([1, 0x10, f[2], f[3], f[4], f[5]]);
    }
    return withCrc([1, fc | 0x80, 1]);
  }
}

function withCrc(body: number[]): Uint8Array {
  const b = Uint8Array.from(body);
  const crc = crc16(b);
  return Uint8Array.from([...body, crc & 0xff, crc >> 8]);
}

let shared: SimulatedModule | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

function module(): SimulatedModule {
  if (!shared) {
    shared = new SimulatedModule();
    timer = setInterval(() => shared?.tick(), 1000);
  }
  return shared;
}

/** Stops the demo clock (tests). */
export function resetDemo() {
  if (timer) clearInterval(timer);
  timer = null;
  shared = null;
}

export const demoConnector: Connector = () =>
  Promise.resolve<Connection>(
    (() => {
      let onData: ((b: Uint8Array) => void) | null = null;
      let closed = false;
      return {
        write: (bytes) => {
          const reply = module().handle(bytes);
          if (reply) setTimeout(() => !closed && onData?.(reply), 40);
        },
        onData: (cb) => {
          onData = cb;
        },
        onClose: () => undefined,
        close: () => {
          closed = true;
        },
      };
    })(),
  );
