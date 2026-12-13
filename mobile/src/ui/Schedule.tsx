import { MaterialCommunityIcons } from '@expo/vector-icons';
import { t } from '../i18n';
import { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  ACTIONS,
  Action,
  DAY_NAMES,
  dayName,
  dayNameLong,
  actionLabel,
  EDITABLE_ACTIONS,
  EVENTS_PER_DAY,
  applyDailyPlan,
  copyDay,
  dayEvents,
  describeDays,
  describeEvent,
  formatTime,
  isActive,
  nextEvent,
  weekdayIndex,
  type Schedule,
  type ScheduleEvent,
} from '../devices/ventcontrol/schedule';
import type { useSchedule } from '../devices/ventcontrol/useSchedule';
import * as Haptics from 'expo-haptics';
import { Card, IconButton, Label, TimeInput, tap, type IconName } from './components';
import { CopyDay, QuickSetup } from './ScheduleQuick';
import { font, icon, radius, space, useColors, type Colors } from './theme';

type ScheduleState = ReturnType<typeof useSchedule>;

const ACTION_ICONS: Record<number, IconName> = {
  [Action.on]: 'power',
  [Action.off]: 'power-off',
  [Action.temperature]: 'thermometer',
  [Action.power]: 'fan',
  [Action.recircMax]: 'sync',
  [Action.recircMin]: 'sync',
  [Action.none]: 'close-circle-outline',
};

/** Switch‑on is green, switch‑off is red everywhere; other actions stay neutral. */
export function actionColor(action: number, c: Colors, fallback: string): string {
  if (action === Action.on) return c.accent;
  if (action === Action.off) return c.danger;
  return fallback;
}

function nextLabel(schedule: Schedule) {
  const n = nextEvent(schedule, new Date());
  if (!n) return t('Нет событий');
  const when = n.offset === 0 ? t('сегодня') : n.offset === 1 ? t('завтра') : dayName(n.day);
  return t('Далее: {when} в {p0} · {p1}', { when, p0: formatTime(n.event), p1: describeEvent(n.event) });
}

/** Card on the main screen: one-tap master switch + next event. */
export function ScheduleCard({
  sch,
  disabled,
  hasRecirculation,
}: {
  sch: ScheduleState;
  disabled: boolean;
  /** Hide recirculation actions for units without a recirculation damper. */
  hasRecirculation: boolean;
}) {
  const c = useColors();
  const [open, setOpen] = useState(false);

  const subtitle = sch.loading
    ? t('Загрузка…')
    : !sch.schedule
      ? (sch.error ?? t('Нет данных'))
      : sch.enabled
        ? nextLabel(sch.schedule)
        : sch.canEnable
          ? t('Выключено · события сохранены')
          : t('Нет событий');

  return (
    <Card>
      <View style={styles.cardRow}>
        <Pressable
          style={styles.cardMain}
          accessibilityRole="button"
          accessibilityLabel={t('Открыть расписание')}
          accessibilityHint={subtitle}
          disabled={!sch.schedule}
          onPress={() => {
            tap();
            setOpen(true);
          }}
        >
          <View style={styles.row}>
            <MaterialCommunityIcons name="calendar-clock" size={icon.sm} color={c.muted} />
            <Label>{t('Расписание')}</Label>
            <MaterialCommunityIcons name="chevron-right" size={icon.sm} color={c.muted} />
          </View>
          <Text style={[styles.cardSubtitle, { color: c.foreground }]} numberOfLines={2}>
            {subtitle}
          </Text>
        </Pressable>
        {sch.saving ? (
          <ActivityIndicator color={c.muted} />
        ) : (
          <Switch
            accessibilityLabel={t('Расписание')}
            value={sch.enabled}
            disabled={disabled || sch.loading || !sch.canEnable}
            onValueChange={(v) => {
              tap();
              sch.setEnabled(v).catch(() => undefined);
            }}
            trackColor={{ true: c.accent, false: c.track }}
            ios_backgroundColor={c.track}
          />
        )}
      </View>
      {sch.error && sch.schedule ? (
        <Text style={[styles.error, { color: c.danger }]} accessibilityLiveRegion="polite">
          {sch.error}
        </Text>
      ) : null}
      {sch.schedule ? (
        <ScheduleSheet
          visible={open}
          sch={sch}
          schedule={sch.schedule}
          hasRecirculation={hasRecirculation}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </Card>
  );
}

function ScheduleSheet(props: {
  visible: boolean;
  sch: ScheduleState;
  schedule: Schedule;
  hasRecirculation: boolean;
  onClose: () => void;
}) {
  const c = useColors();
  const [draft, setDraft] = useState<Schedule>(props.schedule);
  const [day, setDay] = useState(weekdayIndex(new Date()));
  const [editing, setEditing] = useState<{ day: number; slot: number } | null>(null);
  const [panel, setPanel] = useState<'quick' | 'copy' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(props.schedule);

  const updateEvent = (d: number, slot: number, e: ScheduleEvent) =>
    setDraft((s) => s.map((evs, i) => (i !== d ? evs : evs.map((x, j) => (j === slot ? e : x)))));

  const save = async () => {
    try {
      await props.sch.save(draft);
      tap();
      props.onClose();
    } catch {
      // error is shown from hook state
    }
  };

  /** Bulk changes are written immediately: "one button". */
  const applyAndSave = async (next: Schedule, message: string, showDay: number) => {
    setDraft(next);
    try {
      await props.sch.save(next);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      setPanel(null);
      setEditing(null);
      setDay(showDay);
      setNotice(props.sch.enabled ? t('{message} Сохранено в приточке.', { message }) : t('{message} Сохранено в телефоне.', { message }));
    } catch {
      // error is shown from hook state
    }
  };

  const events = dayEvents(draft, day);
  const freeSlot = draft[day].findIndex((e) => !isActive(e));

  const addEvent = () => {
    if (freeSlot < 0) return;
    const now = new Date();
    updateEvent(day, freeSlot, { action: Action.on, value: null, hour: now.getHours(), minute: 0 });
    setEditing({ day, slot: freeSlot });
  };

  return (
    <Modal
      visible={props.visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={props.onClose}
      onShow={() => {
        setDraft(props.schedule);
        setEditing(null);
        setPanel(null);
        setNotice(null);
      }}
    >
      <SafeAreaView style={[styles.root, { backgroundColor: c.background }]} edges={['bottom']}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" onPress={props.onClose} hitSlop={12}>
            <Text style={[styles.headerAction, { color: c.muted }]}>{t('Закрыть')}</Text>
          </Pressable>
          <Text style={[styles.headerTitle, { color: c.foreground }]} accessibilityRole="header">
            {t('Расписание')}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !dirty || props.sch.saving }}
            disabled={!dirty || props.sch.saving}
            onPress={save}
            hitSlop={12}
          >
            {props.sch.saving ? (
              <ActivityIndicator color={c.accent} />
            ) : (
              <Text
                style={[
                  styles.headerAction,
                  styles.headerRight,
                  { color: dirty ? c.accent : c.muted, fontFamily: font.semibold },
                ]}
              >
                {t('Сохранить')}
              </Text>
            )}
          </Pressable>
        </View>

        {!props.sch.enabled ? (
          <View style={[styles.banner, { backgroundColor: c.card, borderColor: c.border }]}>
            <MaterialCommunityIcons name="pause-circle-outline" size={icon.sm} color={c.warning} />
            <Text style={[styles.bannerText, { color: c.foreground }]}>
              {t('Расписание выключено. Изменения сохранятся в телефоне и запишутся в приточку при включении.')}
            </Text>
          </View>
        ) : null}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.days}>
          {DAY_NAMES.map((name, i) => {
            const selected = i === day;
            const count = dayEvents(draft, i).length;
            return (
              <Pressable
                key={name}
                accessibilityRole="tab"
                accessibilityLabel={t('{p0}, событий: {count}', { p0: dayNameLong(i), count })}
                accessibilityState={{ selected }}
                onPress={() => {
                  tap();
                  setDay(i);
                  setEditing(null);
                }}
                style={[
                  styles.dayChip,
                  {
                    backgroundColor: selected ? c.foreground : c.card,
                    borderColor: selected ? c.foreground : c.border,
                  },
                ]}
              >
                <Text style={[styles.dayText, { color: selected ? c.background : c.foreground }]}>{dayName(i)}</Text>
                <Text style={[styles.dayCount, { color: selected ? c.background : c.muted }]}>{count}</Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <ScrollView contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled">
          {panel === 'quick' ? (
            <QuickSetup
              c={c}
              saving={props.sch.saving}
              onCancel={() => setPanel(null)}
              onApply={(days, plan) =>
                applyAndSave(
                  applyDailyPlan(draft, days, plan),
                  `${describeDays(days)}: ${formatTime(plan.on)}–${formatTime(plan.off)}.`,
                  days.includes(day) ? day : days[0],
                )
              }
            />
          ) : panel === 'copy' ? (
            <CopyDay
              c={c}
              from={day}
              saving={props.sch.saving}
              onCancel={() => setPanel(null)}
              onApply={(to) =>
                applyAndSave(copyDay(draft, day, to), t('{p0} скопирован: {p1}.', { p0: dayNameLong(day), p1: describeDays(to) }), day)
              }
            />
          ) : (
            <View style={styles.tools}>
              <ToolButton c={c} icon="lightning-bolt-outline" label={t('Быстрая настройка')} onPress={() => setPanel('quick')} />
              <ToolButton c={c} icon="content-copy" label={t('Копировать день')} onPress={() => setPanel('copy')} />
            </View>
          )}
          {notice && !panel ? (
            <View style={[styles.banner, styles.noticeBanner, { backgroundColor: c.card, borderColor: c.accent }]}>
              <MaterialCommunityIcons name="check-circle" size={icon.sm} color={c.accent} />
              <Text style={[styles.bannerText, { color: c.foreground }]} accessibilityLiveRegion="polite">
                {notice}
              </Text>
            </View>
          ) : null}
          <Text style={[styles.dayTitle, { color: c.foreground }]}>{dayNameLong(day)}</Text>
          {events.length === 0 ? (
            <Text style={[styles.empty, { color: c.muted }]}>{t('В этот день событий нет.')}</Text>
          ) : null}
          {events.map((e) =>
            editing?.day === day && editing.slot === e.slot ? (
              <EventEditor
                key={e.slot}
                c={c}
                event={draft[day][e.slot]}
                hasRecirculation={props.hasRecirculation}
                onChange={(ne) => updateEvent(day, e.slot, ne)}
                onDone={() => setEditing(null)}
              />
            ) : (
              <Pressable
                key={e.slot}
                accessibilityRole="button"
                accessibilityLabel={t('{p0}, {p1}. Изменить', { p0: formatTime(e), p1: describeEvent(e) })}
                onPress={() => {
                  tap();
                  setEditing({ day, slot: e.slot });
                }}
                style={({ pressed }) => [
                  styles.event,
                  { backgroundColor: pressed ? c.cardRaised : c.card, borderColor: c.border },
                ]}
              >
                <Text style={[styles.eventTime, { color: c.foreground }]}>{formatTime(e)}</Text>
                <MaterialCommunityIcons
                  name={ACTION_ICONS[e.action] ?? 'help-circle-outline'}
                  size={icon.md}
                  color={actionColor(e.action, c, c.muted)}
                />
                <Text style={[styles.eventText, { color: c.foreground }]} numberOfLines={1}>
                  {describeEvent(e)}
                </Text>
                <MaterialCommunityIcons name="pencil-outline" size={icon.sm} color={c.muted} />
              </Pressable>
            ),
          )}

          <Pressable
            accessibilityRole="button"
            disabled={freeSlot < 0 || editing !== null}
            onPress={() => {
              tap();
              addEvent();
            }}
            style={({ pressed }) => [
              styles.add,
              { borderColor: c.border, opacity: freeSlot < 0 || editing !== null ? 0.45 : pressed ? 0.7 : 1 },
            ]}
          >
            <MaterialCommunityIcons name="plus" size={icon.md} color={c.accent} />
            <Text style={[styles.addText, { color: c.accent }]}>{t('Добавить событие')}</Text>
          </Pressable>
          {freeSlot < 0 ? (
            <Text style={[styles.empty, { color: c.muted }]}>
              {t('Контроллер хранит не больше {n} событий в день.', { n: EVENTS_PER_DAY })}
            </Text>
          ) : null}
          {props.sch.error ? (
            <Text style={[styles.error, { color: c.danger }]} accessibilityLiveRegion="polite">
              {t('Не удалось сохранить:')} {props.sch.error}
            </Text>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

function ToolButton(props: { c: Colors; icon: IconName; label: string; onPress: () => void }) {
  const { c } = props;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        tap();
        props.onPress();
      }}
      style={({ pressed }) => [
        styles.tool,
        { backgroundColor: pressed ? c.cardRaised : c.card, borderColor: c.border },
      ]}
    >
      <MaterialCommunityIcons name={props.icon} size={icon.sm} color={c.accent} />
      <Text style={[styles.toolText, { color: c.foreground }]} numberOfLines={1}>
        {props.label}
      </Text>
    </Pressable>
  );
}

function EventEditor(props: {
  c: Colors;
  event: ScheduleEvent;
  hasRecirculation: boolean;
  onChange: (e: ScheduleEvent) => void;
  onDone: () => void;
}) {
  const { c, event: e } = props;
  const info = ACTIONS[e.action];
  const set = (patch: Partial<ScheduleEvent>) => props.onChange({ ...e, ...patch });
  const wrap = (v: number, n: number) => (v + n) % n;

  return (
    <View style={[styles.editor, { backgroundColor: c.card, borderColor: c.accent }]}>
      <Label>{t('Время')}</Label>
      <View style={styles.timeRow}>
        <IconButton name="minus" label={t('Час: меньше')} onPress={() => set({ hour: wrap(e.hour - 1, 24) })} />
        <TimeInput label={t('Время')} value={e} onChange={(t) => set(t)} />
        <IconButton name="plus" label={t('Час: больше')} onPress={() => set({ hour: wrap(e.hour + 1, 24) })} />
      </View>
      <View style={styles.minuteRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('Минуты: минус 5')}
          onPress={() => {
            tap();
            set({ minute: wrap(e.minute - 5, 60) });
          }}
          style={[styles.minuteBtn, { borderColor: c.border }]}
        >
          <Text style={[styles.minuteText, { color: c.foreground }]}>{t('−5 мин')}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('Минуты: плюс 5')}
          onPress={() => {
            tap();
            set({ minute: wrap(e.minute + 5, 60) });
          }}
          style={[styles.minuteBtn, { borderColor: c.border }]}
        >
          <Text style={[styles.minuteText, { color: c.foreground }]}>{t('+5 мин')}</Text>
        </Pressable>
      </View>

      <Label>{t('Действие')}</Label>
      <View style={styles.actions}>
        {EDITABLE_ACTIONS.filter(
          (a) =>
            a !== Action.none &&
            // an existing recirculation event stays visible so it can be changed or deleted
            (props.hasRecirculation || (a !== Action.recircMax && a !== Action.recircMin) || a === e.action),
        ).map((a) => {
          const selected = a === e.action;
          return (
            <Pressable
              key={a}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              onPress={() => {
                tap();
                const ai = ACTIONS[a];
                // keep the value only when switching between actions with the same unit
                const keep = ai.unit && ACTIONS[e.action]?.unit === ai.unit && e.value !== null;
                set({ action: a, value: ai.unit ? (keep ? e.value : (ai.default ?? null)) : null });
              }}
              style={[
                styles.actionChip,
                {
                  backgroundColor: selected ? actionColor(a, c, c.accent) : c.cardRaised,
                  borderColor: selected ? actionColor(a, c, c.accent) : c.border,
                },
              ]}
            >
              <MaterialCommunityIcons
                name={ACTION_ICONS[a]}
                size={icon.sm}
                color={selected ? (a === Action.off ? c.background : c.onAccent) : actionColor(a, c, c.foreground)}
              />
              <Text
                style={[
                  styles.actionText,
                  { color: selected ? (a === Action.off ? c.background : c.onAccent) : c.foreground },
                ]}
              >
                {actionLabel(a)}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {info?.unit && e.value !== null ? (
        <>
          <Label>{info.unit === '%' ? t('Мощность вентилятора') : t('Температура')}</Label>
          <View style={styles.timeRow}>
            <IconButton
              name="minus"
              label={t('Значение: меньше')}
              disabled={e.value <= (info.min ?? 0)}
              onPress={() => set({ value: Math.max(info.min ?? 0, (e.value ?? 0) - (info.step ?? 1)) })}
            />
            <Text style={[styles.timeText, { color: c.foreground }]}>
              {e.value} {info.unit}
            </Text>
            <IconButton
              name="plus"
              label={t('Значение: больше')}
              disabled={e.value >= (info.max ?? 99)}
              onPress={() => set({ value: Math.min(info.max ?? 99, (e.value ?? 0) + (info.step ?? 1)) })}
            />
          </View>
        </>
      ) : null}

      <View style={styles.editorFooter}>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            tap();
            set({ action: Action.none });
            props.onDone();
          }}
          hitSlop={8}
          style={styles.footerBtn}
        >
          <MaterialCommunityIcons name="trash-can-outline" size={icon.sm} color={c.danger} />
          <Text style={[styles.footerText, { color: c.danger }]}>{t('Удалить')}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            tap();
            props.onDone();
          }}
          style={[styles.doneBtn, { backgroundColor: c.foreground }]}
        >
          <Text style={[styles.footerText, { color: c.background }]}>{t('Готово')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.xs + 2 },
  cardRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  cardMain: { flex: 1, gap: space.xs, minHeight: 44, justifyContent: 'center' },
  cardSubtitle: { fontFamily: font.medium, fontSize: 15, lineHeight: 21 },
  error: { fontFamily: font.regular, fontSize: 14, marginTop: space.sm },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: space.md,
  },
  headerTitle: { fontFamily: font.semibold, fontSize: 17 },
  headerAction: { fontFamily: font.medium, fontSize: 17, minWidth: 80 },
  headerRight: { textAlign: 'right' },
  banner: {
    flexDirection: 'row',
    gap: space.sm,
    marginHorizontal: space.md,
    padding: space.md - 4,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  bannerText: { flex: 1, fontFamily: font.regular, fontSize: 14, lineHeight: 20 },
  days: { paddingHorizontal: space.md, paddingVertical: space.md - 4, gap: space.sm },
  dayChip: {
    width: 48,
    paddingVertical: space.sm,
    borderRadius: radius.md - 4,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
  },
  dayText: { fontFamily: font.semibold, fontSize: 15 },
  dayCount: { fontFamily: font.medium, fontSize: 12, marginTop: 2 },
  list: { paddingHorizontal: space.md, paddingBottom: space.xl, gap: space.sm },
  tools: { flexDirection: 'row', gap: space.sm },
  tool: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs + 2,
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: space.sm,
  },
  toolText: { fontFamily: font.semibold, fontSize: 14 },
  noticeBanner: { marginHorizontal: 0 },
  dayTitle: { fontFamily: font.bold, fontSize: 22, marginBottom: space.xs },
  empty: { fontFamily: font.regular, fontSize: 15, lineHeight: 22 },
  event: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md - 4,
    minHeight: 56,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  eventTime: { fontFamily: font.semibold, fontSize: 20, fontVariant: ['tabular-nums'], width: 64 },
  eventText: { flex: 1, fontFamily: font.medium, fontSize: 15 },
  add: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    minHeight: 52,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: 'dashed',
    marginTop: space.xs,
  },
  addText: { fontFamily: font.semibold, fontSize: 16 },
  editor: { borderRadius: radius.md, borderWidth: 1.5, padding: space.md, gap: space.sm },
  timeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  timeText: { fontFamily: font.semibold, fontSize: 34, fontVariant: ['tabular-nums'] },
  minuteRow: { flexDirection: 'row', gap: space.sm, marginBottom: space.sm },
  minuteBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: radius.md - 4,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  minuteText: { fontFamily: font.medium, fontSize: 15 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginBottom: space.sm },
  actionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs + 2,
    minHeight: 44,
    paddingHorizontal: space.md - 4,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  actionText: { fontFamily: font.medium, fontSize: 14 },
  editorFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: space.sm,
  },
  footerBtn: { flexDirection: 'row', alignItems: 'center', gap: space.xs + 2, minHeight: 44 },
  footerText: { fontFamily: font.semibold, fontSize: 16 },
  doneBtn: {
    minHeight: 44,
    paddingHorizontal: space.lg,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
