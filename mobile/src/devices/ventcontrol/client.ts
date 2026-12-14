import { t } from '../../i18n';
import {
  Command,
  DEFAULT_PORT,
  HOLDING_BLOCK,
  Holding,
  INPUT_BLOCK,
  MAX_TEMP_SETPOINT,
  MIN_SPEED,
  MIN_TEMP_SETPOINT,
  ModbusError,
  Request,
  TEMP_OFFSET,
  VentStatus,
  decodeStatus,
  expectedLength,
  parseResponse,
  readHolding,
  readInput,
  writeRegister,
  writeRegisters,
} from './protocol';
import { panelFrameLength, panelRequest, parsePanelScreen, type PanelScreen } from './panel';
import { CLOCK_BLOCK, decodeClock, encodeClock } from './clock';
import { SCHEDULE_BLOCKS, SCHEDULE_START, decodeSchedule, encodeSchedule, type Schedule } from './schedule';
import { accessPointCommand, clientModeCommand, parseWifiReply, wifiQuery, wifiReplyLength, type WifiSettings } from './wifi';

/** Minimal byte stream; implemented with react-native-tcp-socket in the app and node:net in tools. */
export interface Connection {
  write(bytes: Uint8Array): void;
  onData(cb: (bytes: Uint8Array) => void): void;
  onClose(cb: (err?: Error) => void): void;
  close(): void;
}

export type Connector = (host: string, port: number, connectTimeoutMs?: number) => Promise<Connection>;

export class TimeoutError extends Error {}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One request/response: how to send it, when the reply is complete, how to read it. */
export interface Exchange<T> {
  bytes: Uint8Array;
  frameLength: (buf: Uint8Array) => number | null;
  parse: (frame: Uint8Array) => T;
  /** Protocol‑level errors are final; transport errors are retried once. */
  retry?: boolean;
}

export const modbus = (req: Request): Exchange<number[]> => ({
  bytes: req.bytes,
  frameLength: expectedLength,
  parse: (frame) => parseResponse(frame, req),
});

interface Pending {
  ex: Exchange<unknown>;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Talks to one VentControl module. Requests are strictly sequential (the module is a
 * serial bridge), with a timeout, and the connection is re‑opened lazily after errors.
 */
export class VentControlClient {
  private conn: Connection | null = null;
  private connecting: Promise<Connection> | null = null;
  private buf = new Uint8Array(0);
  private pending: Pending | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  /** Raw reader used by panelPress (several replies to pipelined frames). */
  private collector: (() => void) | null = null;

  constructor(
    private readonly connector: Connector,
    readonly host: string,
    private readonly port = DEFAULT_PORT,
    private readonly timeoutMs = 3000,
  ) {}

  async status(): Promise<VentStatus> {
    const holding = await this.request(readHolding(HOLDING_BLOCK.addr, HOLDING_BLOCK.count));
    const input = await this.request(readInput(INPUT_BLOCK.addr, INPUT_BLOCK.count));
    return decodeStatus(holding, input);
  }

  start() {
    return this.request(writeRegister(Holding.command, Command.start));
  }

  stop() {
    return this.request(writeRegister(Holding.command, Command.stop));
  }

  setSpeed(percent: number, maxSpeed = 100) {
    const v = Math.round(Math.min(Math.max(percent, MIN_SPEED), maxSpeed));
    return this.request(writeRegister(Holding.speedPercent, v));
  }

  setTemperature(celsius: number) {
    const c = Math.round(Math.min(Math.max(celsius, MIN_TEMP_SETPOINT), MAX_TEMP_SETPOINT));
    return this.request(writeRegister(Holding.tempSetpoint, c + TEMP_OFFSET));
  }

  async readClock(): Promise<{ date: Date | null; raw: number[] }> {
    const raw = await this.request(readHolding(CLOCK_BLOCK.addr, CLOCK_BLOCK.count));
    return { date: decodeClock(raw), raw };
  }

  /** Sets the controller clock (to the phone's time by default) and returns what it reports back. */
  async setClock(date = new Date()): Promise<Date | null> {
    const { raw } = await this.readClock();
    await this.request(writeRegisters(CLOCK_BLOCK.addr, encodeClock(date, raw[6])));
    return (await this.readClock()).date;
  }

  /** Everything the official app polls, for the diagnostics view. */
  async readRaw(): Promise<{ holding: number[]; clock: number[]; input: number[] }> {
    const holding = await this.request(readHolding(HOLDING_BLOCK.addr, HOLDING_BLOCK.count));
    const clock = await this.request(readHolding(CLOCK_BLOCK.addr, CLOCK_BLOCK.count));
    const input = await this.request(readInput(INPUT_BLOCK.addr, INPUT_BLOCK.count));
    return { holding, clock, input };
  }

  async readSchedule(): Promise<Schedule> {
    const regs: number[] = [];
    for (const b of SCHEDULE_BLOCKS) regs.push(...(await this.request(readHolding(b.addr, b.count))));
    return decodeSchedule(regs);
  }

  /** Writes the whole week like the official app, then reads it back to verify. */
  async writeSchedule(schedule: Schedule): Promise<Schedule> {
    const regs = encodeSchedule(schedule);
    for (const b of SCHEDULE_BLOCKS) {
      const off = b.addr - SCHEDULE_START;
      await this.request(writeRegisters(b.addr, regs.slice(off, off + b.count)));
    }
    const back = await this.readSchedule();
    if (encodeSchedule(back).some((v, i) => v !== regs[i])) {
      throw new Error(t('Контроллер сохранил расписание не так, как отправлено'));
    }
    return back;
  }

  /**
   * One remote‑panel exchange: report which buttons are held (0xFF = none), get the screen.
   * Never retried when a button is held — a repeated frame is a repeated key press.
   */
  panel(keys: number): Promise<PanelScreen> {
    return this.exchange({ bytes: panelRequest(keys), frameLength: panelFrameLength, parse: parsePanelScreen, retry: keys === 0xff });
  }

  /**
   * One short panel press that does not depend on Wi‑Fi delays. The module keeps a button
   * pressed until the next frame, so waiting for the reply before sending "released" made a
   * lost packet into a 0.7 s hold and the controller auto‑repeated (7 → 4 in the menu,
   * capture 2026‑12‑14). Here "pressed" and, `gapMs` later, "released" are written without
   * waiting; the module handles both (verified live: exactly one menu step at 30 and 100 ms).
   * Returns the last screen received (null if none). The connection is closed afterwards, so
   * a late reply cannot be taken for the answer to the next request.
   */
  panelPress(keys: number, gapMs = 40, collectMs = 600): Promise<PanelScreen | null> {
    return this.enqueue(async () => {
      const conn = await this.connection();
      this.buf = new Uint8Array(0);
      let last: PanelScreen | null = null;
      let frames = 0;
      this.collector = () => {
        for (;;) {
          if (this.buf.length >= 2 && this.buf[0] === 0x00 && this.buf[1] === 0x46) {
            if (this.buf.length < 4) return;
            this.buf = this.buf.slice(4); // busy
            continue;
          }
          if (this.buf.length < 95) return;
          try {
            last = parsePanelScreen(this.buf.slice(0, 95));
            frames++;
            this.buf = this.buf.slice(95);
          } catch {
            this.buf = new Uint8Array(0); // garbage: give up on this burst
            return;
          }
        }
      };
      try {
        conn.write(panelRequest(keys));
        await pause(gapMs);
        conn.write(panelRequest(0xff));
        const t0 = Date.now();
        while (Date.now() - t0 < collectMs && frames < 2) await pause(20);
      } finally {
        this.collector = null;
        this.drop(new Error('panel press done'));
      }
      return last;
    });
  }

  readWifi(): Promise<WifiSettings> {
    return this.exchange({ bytes: wifiQuery(), frameLength: wifiReplyLength, parse: parseWifiReply });
  }

  /**
   * Switch the module to client mode. It sends no reply and reboots, so we only
   * make sure the bytes left the phone.
   */
  joinHomeWifi(ssid: string, password: string): Promise<void> {
    return this.sendAndClose(clientModeCommand(ssid, password));
  }

  /** Remote RESET: the module leaves the home network and opens the "VentControl" AP. */
  resetWifi(): Promise<void> {
    return this.sendAndClose(accessPointCommand());
  }

  /** For commands the module answers by rebooting instead of replying. */
  private async sendAndClose(bytes: Uint8Array): Promise<void> {
    await this.enqueue(async () => {
      const conn = await this.connection();
      conn.write(bytes);
      await new Promise((r) => setTimeout(r, 1000));
    });
    this.close();
  }

  close() {
    this.drop(new Error('Closed'));
  }

  /** Serialized Modbus request with one retry on a fresh connection. */
  request(req: Request): Promise<number[]> {
    return this.exchange(modbus(req));
  }

  exchange<T>(ex: Exchange<T>): Promise<T> {
    return this.enqueue(async () => {
      try {
        return await this.once(ex);
      } catch (e) {
        if (e instanceof ModbusError || ex.retry === false) throw e;
        return this.once(ex);
      }
    });
  }

  private enqueue<T>(run: () => Promise<T>): Promise<T> {
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }

  private async once<T>(ex: Exchange<T>): Promise<T> {
    const conn = await this.connection();
    this.buf = new Uint8Array(0);
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending = null;
        this.drop(new TimeoutError('Module did not respond'));
        reject(new TimeoutError('Module did not respond'));
      }, this.timeoutMs);
      this.pending = { ex, resolve: resolve as (v: unknown) => void, reject, timer };
      conn.write(ex.bytes);
    });
  }

  private connection(): Promise<Connection> {
    if (this.conn) return Promise.resolve(this.conn);
    if (!this.connecting) {
      this.connecting = this.connector(this.host, this.port, this.timeoutMs)
        .then((conn) => {
          conn.onData((d) => this.onData(d));
          conn.onClose((err) => {
            if (this.conn === conn) this.drop(err ?? new Error('Connection closed'));
          });
          this.conn = conn;
          return conn;
        })
        .finally(() => {
          this.connecting = null;
        });
    }
    return this.connecting;
  }

  private onData(chunk: Uint8Array) {
    const merged = new Uint8Array(this.buf.length + chunk.length);
    merged.set(this.buf);
    merged.set(chunk, this.buf.length);
    this.buf = merged;
    if (this.collector) {
      this.collector();
      return;
    }
    const p = this.pending;
    if (!p) return;
    try {
      const len = p.ex.frameLength(this.buf);
      if (len === null || this.buf.length < len) return;
      const frame = this.buf.subarray(0, len);
      this.buf = new Uint8Array(0);
      this.pending = null;
      clearTimeout(p.timer);
      p.resolve(p.ex.parse(frame));
    } catch (e) {
      this.pending = null;
      clearTimeout(p.timer);
      this.drop(e as Error);
      p.reject(e as Error);
    }
  }

  private drop(err: Error) {
    const conn = this.conn;
    this.conn = null;
    this.buf = new Uint8Array(0);
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending.reject(err);
      this.pending = null;
    }
    try {
      conn?.close();
    } catch {
      // already closed
    }
  }
}
