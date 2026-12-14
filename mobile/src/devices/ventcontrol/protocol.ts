/**
 * VentControl Wi‑Fi module protocol (reverse‑engineered, see /docs/ventcontrol-protocol.md).
 *
 * Request  = 8 zero bytes ("device password", empty) + Modbus RTU frame with CRC16.
 * Response = plain Modbus RTU frame.
 *
 * Pure TypeScript, no platform dependencies: shared by the app, tests and CLI tools.
 */

export const SLAVE_ID = 1;
export const DEFAULT_PORT = 502;
const PASSWORD_PREFIX = new Uint8Array(8);

const FC_READ_HOLDING = 0x03;
const FC_READ_INPUT = 0x04;
const FC_WRITE_MULTIPLE = 0x10;

/**
 * Register map: official "Список регистров Modbus RTU" by Electrotest Engineering
 * (CON, CONP, … — our controller reports type 4 = CON), plus what we captured from the app.
 */

/** Holding registers (FC03 / FC16). */
export const Holding = {
  /** Supply fan speed, % — from min speed (input 27) to 100 in steps of 10. */
  speedPercent: 1,
  /** Temperature setpoint, °C + 30, up to input 17. */
  tempSetpoint: 2,
  recircMinPercent: 3,
  recircMaxPercent: 4,
  command: 6,
} as const;

/** Values for the command register (holding 6). */
export const Command = {
  /** "Включение установки с прогревом" — what the official app sends. */
  start: 1,
  startSkipWarmup: 2,
  /** "Выключение установки (или выход из аварийного режима)" — also resets an alarm. */
  stop: 3,
} as const;

/** Input registers (FC04), 1‑based addresses as seen on the wire. */
export const Input = {
  /** Low byte: controller type, high byte: Modbus table version. */
  controllerType: 1,
  heaterType: 2,
  /** Decimal digits = version: 16 → 1.6. */
  firmware: 3,
  state: 4,
  /** Remaining warm‑up, s (state 1). */
  startCountdown: 5,
  /** «Т канала», °C + 30. */
  supplyTemp: 6,
  returnWaterTemp: 7,
  sensor3Temp: 8,
  sensor4Temp: 9,
  /** 0–10 V outputs Y1, Y2 (0..255); Y3/Y4 packed in reg 12. */
  y1: 10,
  y2: 11,
  y34: 12,
  /** Assignment of Y1, Y2, Y3/Y4 (packed): see OutputRole. */
  y1Role: 13,
  y2Role: 14,
  y34Role: 15,
  /** Remaining purge, s (state 8). 255 when idle. */
  stopCountdown: 16,
  /** Maximum setpoint, °C + 30. */
  maxSetpoint: 17,
  /** Shown as "(null)-14657" in the official app header. */
  controllerId: 19,
  /** Electric heater PWM 0..255. */
  heaterPwm: 21,
  /** Phase current ADC, A = value / 25.4. */
  phaseA: 22,
  phaseB: 23,
  phaseC: 24,
  flags: 25,
  minSpeed: 27,
  /** Heater stage powers, kW: low byte stage 1 (smooth), high byte stage 2. */
  stagePower12: 28,
  /** Low byte stage 3, high byte stage 4, kW. */
  stagePower34: 30,
  /** Seconds until the next mode (0..180). */
  nextModeIn: 32,
  /** Recirculation type: 1 = none, 2 = 0–10 V. */
  recircType: 37,
} as const;

export const OutputRole = { none: 0, supplySpeed: 1, cooling: 2, recirc: 3, recuperation: 4, water: 5, electric: 6, exhaustSpeed: 7 } as const;

/** Input 25 bit field. */
export const Flag = {
  localControl: 1 << 0,
  weatherCurve: 1 << 1,
  damperRelay: 1 << 2,
  heaterStage2: 1 << 3,
  heaterStage3: 1 << 4,
  heaterStage4: 1 << 5,
  recuperatorRelay: 1 << 6,
  remoteSetpoints: 1 << 7,
  remoteOnOff: 1 << 8,
  heaterContactor: 1 << 9,
  returnWaterMode: 1 << 10,
  pumpAlarm: 1 << 11,
  filterAlarm: 1 << 12,
  timer: 1 << 13,
} as const;

/** Temperatures are stored as °C + 30. */
export const TEMP_OFFSET = 30;
/** Controller clamps the setpoint to this minimum (verified on our unit). */
export const MIN_TEMP_SETPOINT = 10;
export const MAX_TEMP_SETPOINT = 30;
export const SPEED_STEP = 10;
export const MIN_SPEED = 10;

export function crc16(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (const b of bytes) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
  }
  return crc;
}

function rtu(pdu: number[]): Uint8Array {
  const body = Uint8Array.from([SLAVE_ID, ...pdu]);
  const crc = crc16(body);
  const out = new Uint8Array(PASSWORD_PREFIX.length + body.length + 2);
  out.set(PASSWORD_PREFIX, 0);
  out.set(body, PASSWORD_PREFIX.length);
  out[out.length - 2] = crc & 0xff;
  out[out.length - 1] = crc >>> 8;
  return out;
}

const u16 = (v: number) => [(v >>> 8) & 0xff, v & 0xff];

export interface Request {
  bytes: Uint8Array;
  fc: number;
}

export const readHolding = (addr: number, count: number): Request => ({
  fc: FC_READ_HOLDING,
  bytes: rtu([FC_READ_HOLDING, ...u16(addr), ...u16(count)]),
});

export const readInput = (addr: number, count: number): Request => ({
  fc: FC_READ_INPUT,
  bytes: rtu([FC_READ_INPUT, ...u16(addr), ...u16(count)]),
});

/** Single register written with FC16, exactly like the official app does. */
export const writeRegister = (addr: number, value: number): Request => ({
  fc: FC_WRITE_MULTIPLE,
  bytes: rtu([FC_WRITE_MULTIPLE, ...u16(addr), ...u16(1), 2, ...u16(value)]),
});

/** Several consecutive registers in one FC16 request (used for the schedule blocks). */
export const writeRegisters = (addr: number, values: number[]): Request => ({
  fc: FC_WRITE_MULTIPLE,
  bytes: rtu([
    FC_WRITE_MULTIPLE,
    ...u16(addr),
    ...u16(values.length),
    values.length * 2,
    ...values.flatMap(u16),
  ]),
});

export class ModbusError extends Error {}

/**
 * Length of the complete response frame if enough bytes have arrived to know it,
 * otherwise null.
 */
export function expectedLength(buf: Uint8Array): number | null {
  if (buf.length < 2) return null;
  if (buf[0] === 0x00 && buf[1] === 0x46) return 4; // module busy: remote panel in use
  const fc = buf[1];
  if (fc & 0x80) return 5;
  if (fc === FC_READ_HOLDING || fc === FC_READ_INPUT) return buf.length >= 3 ? 3 + buf[2] + 2 : null;
  if (fc === FC_WRITE_MULTIPLE) return 8;
  throw new ModbusError(`Unexpected function code 0x${fc.toString(16)}`);
}

/** Validates a complete response frame and returns register values (empty for writes). */
export function parseResponse(frame: Uint8Array, req: Request): number[] {
  if (frame[0] === 0x00 && frame[1] === 0x46) throw new ModbusError('Модуль занят: открыт пульт');
  const body = frame.subarray(0, frame.length - 2);
  const crc = frame[frame.length - 2] | (frame[frame.length - 1] << 8);
  if (crc16(body) !== crc) throw new ModbusError('CRC mismatch');
  if (frame[0] !== SLAVE_ID) throw new ModbusError(`Unexpected slave ${frame[0]}`);
  if (frame[1] & 0x80) throw new ModbusError(`Modbus exception ${frame[2]}`);
  if (frame[1] !== req.fc) throw new ModbusError(`Function mismatch: ${frame[1]} != ${req.fc}`);
  if (req.fc === FC_WRITE_MULTIPLE) return [];
  const regs: number[] = [];
  for (let i = 0; i < frame[2]; i += 2) regs.push((frame[3 + i] << 8) | frame[4 + i]);
  return regs;
}

export type VentState =
  | 'off'
  | 'starting' // прогрев / открытие заслонки
  | 'running'
  | 'stopping' // продувка
  | 'defrost' // разморозка рекуператора
  | 'alarm'
  | 'unknown';

/** Controller state codes (input 4), official texts. */
export const STATE_TEXT: Record<number, string> = {
  0: 'Выключено',
  1: 'Прогрев',
  2: 'Работа, нагрев водой',
  3: 'Работа, нагрев электричеством',
  4: 'Работа, нагрев рециркуляцией',
  5: 'Работа, нагрев рекуперацией',
  6: 'Работа, охлаждение',
  7: 'Работа, охлаждение рециркуляцией',
  8: 'Продувка',
  9: 'Размораживание рекуператора',
  10: 'Угроза замораживания по обратной воде',
  11: 'Угроза замораживания по воздуху',
  12: 'Угроза замораживания по термостату',
  13: 'Защита двигателя по току',
  14: 'Защита двигателя по току, выход 1',
  15: 'Защита двигателя по току, выход 2',
  16: 'Защита двигателя по току, выход 3',
  17: 'Перекос фаз двигателя',
  18: 'Обрыв канального датчика',
  19: 'Обрыв датчика обратной воды',
  20: 'Обрыв датчика 3',
  21: 'Обрыв датчика 4',
  22: 'Авария вентилятора притока',
  23: 'Авария фильтра',
  24: 'Авария компрессора',
  25: 'Пожар',
  26: 'Защита калорифера',
  27: 'Демо‑режим контроллера закончен',
  28: 'Защита тиристоров по току',
  29: 'Авария насоса',
  30: 'Обрыв датчика пульта',
  31: 'Авария вентилятора вытяжки',
  32: 'Обрыв датчика 5',
};

export function stateOf(code: number): VentState {
  if (code === 0) return 'off';
  if (code === 1) return 'starting';
  if (code >= 2 && code <= 7) return 'running';
  if (code === 8) return 'stopping';
  if (code === 9) return 'defrost';
  if (code >= 10 && code <= 32) return 'alarm';
  return 'unknown';
}

export const HEATER_TYPES: Record<number, string> = {
  1: 'Вода',
  2: 'Электричество плавно',
  3: 'Электричество плавно + ступени',
  4: 'Вода + электричество плавно',
  5: 'Вода + электричество плавно + ступени',
};

export const CONTROLLER_TYPES: Record<number, string> = {
  0: 'OP911', 1: 'ERR', 2: 'WRR', 3: 'CONP', 4: 'CON', 5: 'CONPW', 6: 'CONPE', 7: 'AT', 8: 'OP923', 9: 'ATP', 10: 'CONPV',
};

export interface VentStatus {
  state: VentState;
  /** Raw controller state code (input 4). */
  code: number;
  /** Official text for the code, e.g. «Работа, нагрев электричеством». */
  stateText: string;
  /** Alarm text when state === 'alarm'. */
  alarm: string | null;
  /** Filter / pump alarms come as flags, independent of the state. */
  filterAlarm: boolean;
  pumpAlarm: boolean;
  /** True while starting, running or defrosting. */
  isOn: boolean;
  speedPercent: number;
  minSpeed: number;
  maxSpeed: number;
  tempSetpoint: number;
  maxSetpoint: number;
  supplyTemp: number;
  startCountdown: number;
  stopCountdown: number;
  /** Supply fan output 0..255. */
  fanOutput: number;
  heaterOn: boolean;
  /** Electric heating, % (official app: «Нагрев электричеством»). */
  heaterPercent: number;
  controllerId: number;
  controllerType: string;
  firmware: string;
  heaterType: string;
  /** Heater stage powers from the controller configuration, kW (stage 1 = smooth). */
  heaterStagesKw: [number, number, number, number];
  /** Electric power drawn by the heater right now, kW (stages × outputs). */
  heaterKw: number;
  /** False when the unit has no recirculation damper (input 37 = 1). */
  hasRecirculation: boolean;
  /** Phase currents, A; null when the controller has no current sensors (0xFFFF). */
  currents: [number, number, number] | null;
  flags: number;
}

/** Polling layout used by the official app. */
export const HOLDING_BLOCK = { addr: 1, count: 6 };
export const INPUT_BLOCK = { addr: 1, count: 71 };

/**
 * Smooth stage 1 follows its 0–10 V output (only while its contactor is on, flag bit 9);
 * stages 2–4 are relays (flag bits 3–5) and run at full power.
 */
export function heaterKwNow(stages: [number, number, number, number], output: number, flags: number): number {
  const stage1 = flags & Flag.heaterContactor ? (stages[0] * output) / 255 : 0;
  const relays =
    (flags & Flag.heaterStage2 ? stages[1] : 0) +
    (flags & Flag.heaterStage3 ? stages[2] : 0) +
    (flags & Flag.heaterStage4 ? stages[3] : 0);
  return Math.round((stage1 + relays) * 100) / 100;
}

/** Value of the 0–10 V output assigned to `role`, or null if none is. */
function outputFor(i: (reg: number) => number, role: number): number | null {
  const roles = [i(Input.y1Role), i(Input.y2Role), i(Input.y34Role) >> 8, i(Input.y34Role) & 0xff];
  const values = [i(Input.y1), i(Input.y2), i(Input.y34) >> 8, i(Input.y34) & 0xff];
  const k = roles.indexOf(role);
  return k < 0 ? null : values[k];
}

export function decodeStatus(holding: number[], input: number[]): VentStatus {
  const h = (reg: number) => holding[reg - HOLDING_BLOCK.addr];
  const i = (reg: number) => input[reg - INPUT_BLOCK.addr] ?? 0;
  const code = i(Input.state);
  const state = stateOf(code);
  const stopCountdown = i(Input.stopCountdown);
  const fan = outputFor(i, OutputRole.supplySpeed) ?? i(Input.y2);
  const heater = outputFor(i, OutputRole.electric) ?? i(Input.heaterPwm);
  const flags = i(Input.flags);
  const fw = i(Input.firmware);
  const minSpeed = i(Input.minSpeed);
  const maxSetpointRaw = i(Input.maxSetpoint);
  // ADC is 0..1023; anything above means "no sensor" (our unit reports 0xFFFF)
  const hasCurrents = [Input.phaseA, Input.phaseB, Input.phaseC].every((r) => i(r) <= 1023);
  const heaterTypeCode = i(Input.heaterType);
  const electric = heaterTypeCode >= 2 && heaterTypeCode <= 5;
  const stages: [number, number, number, number] = [
    i(Input.stagePower12) & 0xff,
    i(Input.stagePower12) >> 8,
    i(Input.stagePower34) & 0xff,
    i(Input.stagePower34) >> 8,
  ].map((v) => (v <= 100 ? v : 0)) as [number, number, number, number];
  const amps = (r: number) => Math.round((i(r) / 25.4) * 10) / 10;
  return {
    state,
    code,
    stateText: STATE_TEXT[code] ?? `Состояние ${code}`,
    alarm: state === 'alarm' ? (STATE_TEXT[code] ?? `Авария ${code}`) : null,
    filterAlarm: (flags & Flag.filterAlarm) !== 0,
    pumpAlarm: (flags & Flag.pumpAlarm) !== 0,
    isOn: state === 'starting' || state === 'running' || state === 'defrost',
    speedPercent: h(Holding.speedPercent),
    minSpeed: minSpeed >= 10 && minSpeed <= 100 ? minSpeed : MIN_SPEED,
    maxSpeed: 100,
    tempSetpoint: h(Holding.tempSetpoint) - TEMP_OFFSET,
    maxSetpoint: maxSetpointRaw > TEMP_OFFSET ? maxSetpointRaw - TEMP_OFFSET : MAX_TEMP_SETPOINT,
    supplyTemp: i(Input.supplyTemp) - TEMP_OFFSET,
    startCountdown: i(Input.startCountdown),
    stopCountdown: stopCountdown === 255 ? 0 : stopCountdown,
    fanOutput: fan,
    heaterOn: heater > 0,
    heaterPercent: Math.round((heater / 255) * 100),
    controllerId: i(Input.controllerId),
    controllerType: CONTROLLER_TYPES[i(Input.controllerType) & 0xff] ?? `тип ${i(Input.controllerType) & 0xff}`,
    firmware: `${Math.floor(fw / 10)}.${fw % 10}`,
    heaterType: HEATER_TYPES[i(Input.heaterType)] ?? '—',
    hasRecirculation: i(Input.recircType) === 2,
    heaterStagesKw: stages,
    heaterKw: electric ? heaterKwNow(stages, heater, flags) : 0,
    currents: hasCurrents ? [amps(Input.phaseA), amps(Input.phaseB), amps(Input.phaseC)] : null,
    flags,
  };
}
