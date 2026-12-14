/**
 * Configuration registers that only change when someone edits settings (not live values like
 * temperatures, outputs, countdowns or state). Used by the remote panel to show what a menu
 * edit actually changed in the controller.
 */
export interface RawRegs {
  holding: number[]; // holding 1..6
  input: number[]; // input 1..71
}

/** [kind, register, Russian label (pass through t())] */
const CONFIG: [kind: 'input' | 'holding', reg: number, label: string][] = [
  ['holding', 1, 'Скорость притока, %'],
  ['holding', 2, 'Уставка температуры'],
  ['holding', 3, 'Рециркуляция мин.'],
  ['holding', 4, 'Рециркуляция макс.'],
  ['input', 2, 'Тип нагревателя'],
  ['input', 13, 'Роль выхода Y1'],
  ['input', 14, 'Роль выхода Y2'],
  ['input', 15, 'Роль выхода Y3/Y4'],
  ['input', 17, 'Макс. уставка'],
  ['input', 18, 'Пароль'],
  ['input', 26, 'input 26'],
  ['input', 27, 'Мин. скорость, %'],
  ['input', 28, 'Мощность ступеней 1/2'],
  ['input', 29, 'input 29'],
  ['input', 30, 'Мощность ступеней 3/4'],
  ['input', 31, 'input 31'],
  ['input', 33, 'Датчик 3'],
  ['input', 34, 'Датчик 4'],
  ['input', 35, 'Охлаждение'],
  ['input', 36, 'Утилизация тепла'],
  ['input', 37, 'Рециркуляция'],
  ['input', 38, 'input 38'],
  ['input', 39, 'Ограничение мощности'],
  ['input', 40, 'input 40'],
];

export interface ConfigChange {
  register: string; // "input 27"
  label: string;
  from: number;
  to: number;
}

export function diffConfig(before: RawRegs, after: RawRegs): ConfigChange[] {
  const out: ConfigChange[] = [];
  for (const [kind, reg, label] of CONFIG) {
    const a = before[kind][reg - 1];
    const b = after[kind][reg - 1];
    if (a === undefined || b === undefined || a === b) continue;
    out.push({ register: `${kind} ${reg}`, label, from: a, to: b });
  }
  return out;
}
