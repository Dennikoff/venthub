import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import {
  ALL_DAYS,
  DAY_NAMES,
  DAY_NAMES_LONG,
  WEEKDAYS,
  WEEKEND,
  describeDays,
  formatTime,
  type DailyPlan,
} from '../devices/ventcontrol/schedule';
import { IconButton, Label, tap } from './components';
import { font, icon, radius, space, type Colors } from './theme';

const sameSet = (a: number[], b: number[]) => a.length === b.length && a.every((x) => b.includes(x));

export function DayPicker(props: { c: Colors; days: number[]; onChange: (d: number[]) => void; exclude?: number }) {
  const { c } = props;
  const presets: [string, number[]][] = [
    ['Будни', WEEKDAYS],
    ['Выходные', WEEKEND],
    ['Все', ALL_DAYS],
  ];
  const available = (d: number[]) => d.filter((x) => x !== props.exclude);
  return (
    <View style={styles.dayPicker}>
      <View style={styles.daysRow}>
        {DAY_NAMES.map((name, i) => {
          if (i === props.exclude) return null;
          const on = props.days.includes(i);
          return (
            <Pressable
              key={name}
              accessibilityRole="checkbox"
              accessibilityLabel={DAY_NAMES_LONG[i]}
              accessibilityState={{ checked: on }}
              onPress={() => {
                tap();
                props.onChange(on ? props.days.filter((d) => d !== i) : [...props.days, i]);
              }}
              style={[
                styles.day,
                { backgroundColor: on ? c.accent : c.cardRaised, borderColor: on ? c.accent : c.border },
              ]}
            >
              <Text style={[styles.dayText, { color: on ? c.onAccent : c.foreground }]}>{name}</Text>
            </Pressable>
          );
        })}
      </View>
      <View style={styles.presets}>
        {presets.map(([label, d]) => {
          const selected = sameSet(props.days, available(d));
          return (
            <Pressable
              key={label}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => {
                tap();
                props.onChange(available(d));
              }}
              style={[styles.preset, { borderColor: selected ? c.accent : c.border }]}
            >
              <Text style={[styles.presetText, { color: selected ? c.accent : c.foreground }]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function TimeStepper(props: {
  c: Colors;
  label: string;
  value: { hour: number; minute: number };
  onChange: (v: { hour: number; minute: number }) => void;
}) {
  const { c, value } = props;
  const shift = (minutes: number) => {
    const total = (value.hour * 60 + value.minute + minutes + 24 * 60) % (24 * 60);
    props.onChange({ hour: Math.floor(total / 60), minute: total % 60 });
  };
  return (
    <View style={styles.timeBlock}>
      <Label>{props.label}</Label>
      <View style={styles.timeRow}>
        <IconButton name="chevron-double-left" label={`${props.label}: на час раньше`} onPress={() => shift(-60)} />
        <IconButton name="minus" label={`${props.label}: на 5 минут раньше`} onPress={() => shift(-5)} />
        <Text
          style={[styles.time, { color: c.foreground }]}
          accessibilityLabel={`${props.label} ${formatTime(value)}`}
        >
          {formatTime(value)}
        </Text>
        <IconButton name="plus" label={`${props.label}: на 5 минут позже`} onPress={() => shift(5)} />
        <IconButton name="chevron-double-right" label={`${props.label}: на час позже`} onPress={() => shift(60)} />
      </View>
    </View>
  );
}

/** "On at X, off at Y on these days" — applied and saved with one button. */
export function QuickSetup(props: {
  c: Colors;
  saving: boolean;
  onApply: (days: number[], plan: DailyPlan) => void;
  onCancel: () => void;
}) {
  const { c } = props;
  const [days, setDays] = useState<number[]>(WEEKDAYS);
  const [on, setOn] = useState({ hour: 7, minute: 0 });
  const [off, setOff] = useState({ hour: 22, minute: 0 });
  const [withTemp, setWithTemp] = useState(false);
  const [temp, setTemp] = useState(18);

  return (
    <View style={[styles.panel, { backgroundColor: c.card, borderColor: c.accent }]}>
      <View style={styles.panelHead}>
        <MaterialCommunityIcons name="lightning-bolt-outline" size={icon.md} color={c.accent} />
        <Text style={[styles.panelTitle, { color: c.foreground }]}>Быстрая настройка</Text>
      </View>

      <Label>Дни</Label>
      <DayPicker c={c} days={days} onChange={setDays} />

      <TimeStepper c={c} label="Включить в" value={on} onChange={setOn} />
      <TimeStepper c={c} label="Выключить в" value={off} onChange={setOff} />

      <View style={styles.tempRow}>
        <Text style={[styles.text, { color: c.foreground }]}>Задать температуру при включении</Text>
        <Switch
          accessibilityLabel="Задать температуру при включении"
          value={withTemp}
          onValueChange={(v) => {
            tap();
            setWithTemp(v);
          }}
          trackColor={{ true: c.accent, false: c.track }}
          ios_backgroundColor={c.track}
        />
      </View>
      {withTemp ? (
        <View style={styles.timeRow}>
          <IconButton name="minus" label="Температура: меньше" disabled={temp <= 10} onPress={() => setTemp(temp - 1)} />
          <Text style={[styles.time, { color: c.foreground }]}>{temp} °C</Text>
          <IconButton name="plus" label="Температура: больше" disabled={temp >= 30} onPress={() => setTemp(temp + 1)} />
        </View>
      ) : null}

      <Text style={[styles.hint, { color: c.muted }]}>
        {days.length
          ? `${describeDays(days)}: включение в ${formatTime(on)}, выключение в ${formatTime(off)}${withTemp ? `, ${temp} °C` : ''}. Текущие события этих дней будут заменены.`
          : 'Выберите хотя бы один день.'}
      </Text>

      <View style={styles.actions}>
        <Pressable accessibilityRole="button" onPress={props.onCancel} style={styles.cancel} hitSlop={8}>
          <Text style={[styles.cancelText, { color: c.muted }]}>Отмена</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !days.length || props.saving, busy: props.saving }}
          disabled={!days.length || props.saving}
          onPress={() => {
            tap();
            props.onApply(days, { on, off, temperature: withTemp ? temp : null });
          }}
          style={({ pressed }) => [
            styles.apply,
            { backgroundColor: c.accent, opacity: !days.length ? 0.4 : pressed ? 0.85 : 1 },
          ]}
        >
          {props.saving ? (
            <ActivityIndicator color={c.onAccent} />
          ) : (
            <Text style={[styles.applyText, { color: c.onAccent }]}>Применить и сохранить</Text>
          )}
        </Pressable>
      </View>
    </View>
  );
}

/** Copy the selected day's events to other days. */
export function CopyDay(props: {
  c: Colors;
  from: number;
  saving: boolean;
  onApply: (to: number[]) => void;
  onCancel: () => void;
}) {
  const { c } = props;
  const [to, setTo] = useState<number[]>([]);
  return (
    <View style={[styles.panel, { backgroundColor: c.card, borderColor: c.accent }]}>
      <View style={styles.panelHead}>
        <MaterialCommunityIcons name="content-copy" size={icon.md} color={c.accent} />
        <Text style={[styles.panelTitle, { color: c.foreground }]}>
          Копировать {DAY_NAMES_LONG[props.from].toLowerCase()}
        </Text>
      </View>
      <Label>На какие дни</Label>
      <DayPicker c={c} days={to} onChange={setTo} exclude={props.from} />
      <Text style={[styles.hint, { color: c.muted }]}>
        {to.length ? `События этих дней (${describeDays(to)}) будут заменены.` : 'Выберите дни.'}
      </Text>
      <View style={styles.actions}>
        <Pressable accessibilityRole="button" onPress={props.onCancel} style={styles.cancel} hitSlop={8}>
          <Text style={[styles.cancelText, { color: c.muted }]}>Отмена</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !to.length || props.saving, busy: props.saving }}
          disabled={!to.length || props.saving}
          onPress={() => {
            tap();
            props.onApply(to);
          }}
          style={({ pressed }) => [
            styles.apply,
            { backgroundColor: c.accent, opacity: !to.length ? 0.4 : pressed ? 0.85 : 1 },
          ]}
        >
          {props.saving ? (
            <ActivityIndicator color={c.onAccent} />
          ) : (
            <Text style={[styles.applyText, { color: c.onAccent }]}>Копировать и сохранить</Text>
          )}
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { borderWidth: 1.5, borderRadius: radius.lg, padding: space.md, gap: space.sm },
  panelHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: space.xs },
  panelTitle: { fontFamily: font.bold, fontSize: 19 },
  dayPicker: { gap: space.sm },
  daysRow: { flexDirection: 'row', gap: space.xs },
  day: {
    flex: 1,
    minHeight: 44,
    borderRadius: radius.md - 6,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayText: { fontFamily: font.semibold, fontSize: 14 },
  presets: { flexDirection: 'row', gap: space.sm },
  preset: {
    minHeight: 36,
    paddingHorizontal: space.md - 4,
    borderRadius: radius.pill,
    borderWidth: 1,
    justifyContent: 'center',
  },
  presetText: { fontFamily: font.medium, fontSize: 14 },
  timeBlock: { gap: space.xs, marginTop: space.sm },
  timeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  time: { fontFamily: font.semibold, fontSize: 28, fontVariant: ['tabular-nums'], minWidth: 92, textAlign: 'center' },
  tempRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md, marginTop: space.sm },
  text: { flex: 1, fontFamily: font.regular, fontSize: 15, lineHeight: 21 },
  hint: { fontFamily: font.regular, fontSize: 13, lineHeight: 18, marginTop: space.xs },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: space.sm },
  cancel: { minHeight: 44, justifyContent: 'center' },
  cancelText: { fontFamily: font.medium, fontSize: 16 },
  apply: {
    minHeight: 48,
    paddingHorizontal: space.lg,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  applyText: { fontFamily: font.semibold, fontSize: 16 },
});
