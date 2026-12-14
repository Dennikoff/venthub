import { MaterialCommunityIcons } from '@expo/vector-icons';
import { locale, t } from '../i18n';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { VentControlClient } from '../devices/ventcontrol/client';
import { decodeAlarmArchive } from '../devices/ventcontrol/alarmArchive';
import { clockDriftMinutes, decodeClock } from '../devices/ventcontrol/clock';
import type { VentStatus } from '../devices/ventcontrol/protocol';
import { DEMO_HOST } from '../devices/ventcontrol/simulator';
import { activeAlarms, type AlarmEntry } from '../devices/ventcontrol/useAlarmLog';
import { estimateAirflow } from '../devices/ventcontrol/useAirflow';
import { Card, tap } from './components';
import { font, icon, radius, space, useColors, type Colors } from './theme';

type Raw = { holding: number[]; clock: number[]; input: number[] };
type WithClient = <T>(fn: (c: VentControlClient) => Promise<T>) => Promise<T>;

const signed = (n: number) => `${n > 0 ? '+' : ''}${n}`;
const two = (n: number) => String(n).padStart(2, '0');
/** "8 мин", "2 ч 5 мин", "396 дн" — the clock can be off by a lot after a power loss. */
function formatDrift(minutes: number) {
  const m = Math.abs(minutes);
  if (m < 60) return t('{m} мин', { m });
  if (m < 24 * 60) return t('{p0} ч {p1} мин', { p0: Math.floor(m / 60), p1: m % 60 });
  return t('{p0} дн', { p0: Math.round(m / (24 * 60)) });
}

const fmt = (n: number, digits = 2) => n.toLocaleString(locale(), { maximumFractionDigits: digits });

const formatDateTime = (d: Date) =>
  `${two(d.getDate())}.${two(d.getMonth() + 1)}.${d.getFullYear()} ${two(d.getHours())}:${two(d.getMinutes())}`;

export function StatusSheet(props: {
  visible: boolean;
  host: string;
  status: VentStatus | null;
  heaterAvg: number | null;
  heaterKwAvg: number | null;
  ratedAirflow: number | null;
  withClient: WithClient;
  alarmLog: AlarmEntry[];
  onClearAlarmLog: () => void;
  onClose: () => void;
}) {
  const c = useColors();
  const [raw, setRaw] = useState<Raw | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [showRegs, setShowRegs] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<string | null>(null);

  const syncClock = async () => {
    tap();
    setSyncing(true);
    setSyncResult(null);
    try {
      const after = await props.withClient((cl) => cl.setClock(new Date()));
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      setSyncResult(after ? t('Время установлено: {p0}', { p0: formatDateTime(after) }) : t('Время отправлено'));
    } catch (e) {
      setSyncResult(t('Не удалось: {p0}', { p0: (e as Error).message }));
    } finally {
      setSyncing(false);
    }
  };
  const prev = useRef<Raw | null>(null);
  const [changed, setChanged] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!props.visible) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const loop = () => {
      props
        .withClient((cl) => cl.readRaw())
        .then(
          (r) => {
            if (cancelled) return;
            const diff = new Set<string>();
            const p = prev.current;
            if (p) {
              r.input.forEach((v, i) => v !== p.input[i] && diff.add(`i${i + 1}`));
              r.holding.forEach((v, i) => v !== p.holding[i] && diff.add(`h${i + 1}`));
              r.clock.forEach((v, i) => v !== p.clock[i] && diff.add(`h${i + 48}`));
            }
            prev.current = r;
            setChanged(diff);
            setRaw(r);
            setNow(new Date());
            setError(null);
          },
          (e: Error) => !cancelled && setError(e.message),
        )
        .finally(() => {
          if (!cancelled) timer = setTimeout(loop, 1500);
        });
    };
    loop();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // withClient is stable; restart only when the sheet opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.visible]);

  const s = props.status;
  const active = activeAlarms(s);
  const clock = raw ? decodeClock(raw.clock) : null;
  const drift = clock ? clockDriftMinutes(clock, now) : null;
  const archive = raw ? decodeAlarmArchive(raw.input) : null;

  return (
    <Modal visible={props.visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={props.onClose}>
      <SafeAreaView style={[styles.root, { backgroundColor: c.background }]} edges={['bottom']}>
        <View style={styles.header}>
          <View style={styles.headerSide} />
          <Text style={[styles.headerTitle, { color: c.foreground }]} accessibilityRole="header">
            {t('Статус системы')}
          </Text>
          <Pressable accessibilityRole="button" onPress={props.onClose} hitSlop={12} style={styles.headerSide}>
            <Text style={[styles.headerAction, { color: c.accent }]}>{t('Готово')}</Text>
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.body}>
          {!raw && !error ? <ActivityIndicator color={c.muted} /> : null}
          {error ? (
            <Text style={[styles.text, { color: c.danger }]} accessibilityLiveRegion="polite">
              {t('Нет связи с модулем:')} {error}
            </Text>
          ) : null}

          <Section c={c} title={t('Установка')}>
            <Row c={c} label={t('Режим')} value={s ? t(s.stateText) : '—'} warn={s?.state === 'alarm'} />
            {s?.state === 'starting' ? <Row c={c} label={t('Прогрев, осталось')} value={t('{p0} с', { p0: s.startCountdown })} /> : null}
            {s?.state === 'stopping' ? <Row c={c} label={t('До остановки')} value={t('{p0} с', { p0: s.stopCountdown })} /> : null}
            <Row c={c} label={t('Т канала (приточный воздух)')} value={s ? `${signed(s.supplyTemp)} °C` : '—'} />
            <Row c={c} label={t('Уставка температуры')} value={s ? `${signed(s.tempSetpoint)} °C` : '—'} />
            <Row c={c} label={t('Скорость (задание)')} value={s ? t('{p0} % (мин. {p1} %)', { p0: s.speedPercent, p1: s.minSpeed }) : '—'} />
            <Row
              c={c}
              label={t('Вентилятор (выход)')}
              value={s ? `${Math.round((s.fanOutput / 255) * 100)} %` : '—'}
            />
            <Row c={c} label={t('Нагрев сейчас (импульсы)')} value={s ? `${s.heaterPercent} %` : '—'} />
            <Row
              c={c}
              label={t('Нагрев в среднем за минуту')}
              value={props.heaterAvg === null ? t('считаем…') : `${props.heaterAvg} %`}
            />
            <Row
              c={c}
              label={t('Потребление нагревом (ср.)')}
              value={
                props.heaterKwAvg === null
                  ? t('считаем…')
                  : t('{p0} кВт · ≈ {p1} кВт·ч/сут', { p0: fmt(props.heaterKwAvg), p1: fmt(props.heaterKwAvg * 24, 1) })
              }
            />
            <Row
              c={c}
              label={t('Ступени нагревателя')}
              value={s ? s.heaterStagesKw.filter((p) => p > 0).join(' + ') + t(' кВт') : '—'}
            />
            <Row
              c={c}
              label={t('Расход воздуха (оценка)')}
              value={
                !s
                  ? '—'
                  : props.ratedAirflow
                    ? t('≈ {p0} м³/ч', { p0: estimateAirflow(props.ratedAirflow, Math.round((s.fanOutput / 255) * 100)) })
                    : t('укажите в настройках')
              }
              last
            />
          </Section>

          <Section c={c} title={t('Часы контроллера')}>
            <Row c={c} label={t('Время в контроллере')} value={clock ? formatDateTime(clock) : '—'} />
            <Row
              c={c}
              label={t('Отклонение от телефона')}
              value={drift === null ? '—' : drift === 0 ? t('нет') : `${drift > 0 ? '+' : '−'}${formatDrift(drift)}`}
              warn={drift !== null && Math.abs(drift) >= 3}
              last
            />
          </Section>
          {drift !== null && Math.abs(drift) >= 3 ? (
            <Text style={[styles.hint, { color: c.muted }]}>
              {t('Расписание срабатывает по часам контроллера, поэтому события будут смещены на {drift}.', { drift: formatDrift(drift) })}
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: syncing || !raw, busy: syncing }}
            disabled={syncing || !raw}
            onPress={syncClock}
            style={({ pressed }) => [
              styles.syncBtn,
              {
                backgroundColor: drift !== null && Math.abs(drift) >= 3 ? c.accent : c.card,
                borderColor: drift !== null && Math.abs(drift) >= 3 ? c.accent : c.border,
                opacity: !raw ? 0.4 : pressed ? 0.85 : 1,
              },
            ]}
          >
            {syncing ? (
              <ActivityIndicator color={c.foreground} />
            ) : (
              <>
                <MaterialCommunityIcons
                  name="clock-check-outline"
                  size={icon.sm}
                  color={drift !== null && Math.abs(drift) >= 3 ? c.onAccent : c.accent}
                />
                <Text
                  style={[
                    styles.syncText,
                    { color: drift !== null && Math.abs(drift) >= 3 ? c.onAccent : c.foreground },
                  ]}
                >
                  {t('Синхронизировать с телефоном')}
                </Text>
              </>
            )}
          </Pressable>
          {syncResult ? (
            <Text style={[styles.hint, { color: c.muted }]} accessibilityLiveRegion="polite">
              {syncResult}
            </Text>
          ) : null}

          <Section c={c} title={t('Аварии')}>
            {active.length ? (
              active.map((a, k) => (
                <View key={a} style={[styles.pending, k < active.length - 1 && styles.divider, { borderColor: c.border }]}>
                  <MaterialCommunityIcons name="alert" size={icon.md} color={c.danger} />
                  <Text style={[styles.text, styles.pendingText, { color: c.foreground }]}>{t(a)}</Text>
                </View>
              ))
            ) : (
              <View style={styles.pending}>
                <MaterialCommunityIcons name="check-circle" size={icon.md} color={c.accent} />
                <Text style={[styles.text, styles.pendingText, { color: c.foreground }]}>{t('Активных аварий нет')}</Text>
              </View>
            )}
          </Section>

          <Section c={c} title={t('Архив аварий контроллера')}>
            {archive === null ? (
              <Text style={[styles.hint, styles.logEmpty, { color: c.muted }]}>—</Text>
            ) : archive.length ? (
              archive.map((e, k) => (
                <Row
                  key={k}
                  c={c}
                  label={e.text ? t(e.text) : t('Авария, код {p0}', { p0: e.code })}
                  value={e.at ? formatDateTime(e.at) : '—'}
                  last={k === archive.length - 1}
                />
              ))
            ) : (
              <Text style={[styles.hint, styles.logEmpty, { color: c.muted }]}>{t('Аварий не было.')}</Text>
            )}
          </Section>
          <Text style={[styles.hint, { color: c.muted }]}>
            {t('Последние 10 аварий хранит сам контроллер, время — по часам контроллера.')}
          </Text>

          <Section c={c} title={t('Журнал приложения')}>
            {props.alarmLog.length ? (
              <>
                {props.alarmLog.slice(0, 20).map((e, k) => (
                  <Row key={`${e.at}${e.text}`} c={c} label={t(e.text)} value={formatDateTime(new Date(e.at))} last={k === Math.min(props.alarmLog.length, 20) - 1} />
                ))}
              </>
            ) : (
              <Text style={[styles.hint, styles.logEmpty, { color: c.muted }]}>{t('Пока пусто.')}</Text>
            )}
          </Section>
          <Text style={[styles.hint, { color: c.muted }]}>
            {t('Приложение дополнительно записывает аварии фильтра и насоса, пока оно открыто, — по времени телефона.')}
          </Text>
          {props.alarmLog.length ? (
            <Pressable accessibilityRole="button" onPress={props.onClearAlarmLog} style={styles.clear} hitSlop={8}>
              <Text style={[styles.clearText, { color: c.danger }]}>{t('Очистить журнал')}</Text>
            </Pressable>
          ) : null}

          <Section c={c} title={t('Контроллер')}>
            <Row c={c} label={t('Модуль')} value={props.host === DEMO_HOST ? t('Демо‑режим') : props.host} />
            <Row c={c} label={t('Номер контроллера')} value={s ? String(s.controllerId) : '—'} />
            <Row c={c} label={t('Тип / прошивка')} value={s ? `${s.controllerType} · ${s.firmware}` : '—'} />
            <Row c={c} label={t('Нагреватель')} value={s ? t(s.heaterType) : '—'} />
            <Row
              c={c}
              label={t('Токи фаз A / B / C')}
              value={!s ? '—' : s.currents ? s.currents.map((a) => a.toFixed(1)).join(' / ') + t(' А') : t('нет датчиков')}
              last
            />
          </Section>

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showRegs }}
            onPress={() => {
              tap();
              setShowRegs((v) => !v);
            }}
            style={styles.expander}
          >
            <Text style={[styles.sectionTitle, { color: c.muted }]}>{t('Для специалистов: регистры')}</Text>
            <MaterialCommunityIcons name={showRegs ? 'chevron-up' : 'chevron-down'} size={icon.md} color={c.muted} />
          </Pressable>
          {showRegs && raw ? (
            <Card>
              <Text style={[styles.hint, { color: c.muted }]}>
                {t('Обновляется каждые 1,5 с. Изменившиеся значения подсвечены.')}
              </Text>
              <RegGrid c={c} prefix="h" title="Holding 1–6" start={1} values={raw.holding} changed={changed} />
              <RegGrid c={c} prefix="h" title={t('Holding 48–55 (часы)')} start={48} values={raw.clock} changed={changed} />
              <RegGrid c={c} prefix="i" title="Input 1–71" start={1} values={raw.input} changed={changed} />
            </Card>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

function Section({ c, title, children }: { c: Colors; title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={[styles.sectionTitle, { color: c.muted }]} accessibilityRole="header">
        {title}
      </Text>
      <Card style={styles.sectionCard}>{children}</Card>
    </View>
  );
}

function Row(props: { c: Colors; label: string; value: string; warn?: boolean; last?: boolean }) {
  const { c } = props;
  return (
    <View
      style={[styles.row, !props.last && { borderBottomColor: c.border, borderBottomWidth: StyleSheet.hairlineWidth }]}
      accessible
      accessibilityLabel={`${props.label}: ${props.value}`}
    >
      <Text style={[styles.text, styles.rowLabel, { color: c.foreground }]}>{props.label}</Text>
      <Text style={[styles.text, styles.rowValue, { color: props.warn ? c.warning : c.foreground }]}>{props.value}</Text>
    </View>
  );
}

function RegGrid(props: {
  c: Colors;
  prefix: 'h' | 'i';
  title: string;
  start: number;
  values: number[];
  changed: Set<string>;
}) {
  const { c } = props;
  return (
    <View style={styles.regBlock}>
      <Text style={[styles.regTitle, { color: c.foreground }]}>{props.title}</Text>
      <View style={styles.regGrid}>
        {props.values.map((v, i) => {
          const n = props.start + i;
          const hot = props.changed.has(`${props.prefix}${n}`);
          return (
            <View
              key={n}
              style={[styles.reg, { backgroundColor: hot ? c.warning : c.cardRaised, borderColor: c.border }]}
            >
              <Text style={[styles.regAddr, { color: hot ? c.background : c.muted }]}>{n}</Text>
              <Text style={[styles.regValue, { color: hot ? c.background : c.foreground }]}>
                {v === 0xffff ? '—' : v}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: space.md },
  headerSide: { minWidth: 72, alignItems: 'flex-end' },
  headerTitle: { fontFamily: font.semibold, fontSize: 17 },
  headerAction: { fontFamily: font.semibold, fontSize: 17 },
  body: { padding: space.md, gap: space.md, paddingBottom: space.xl },
  section: { gap: space.sm },
  sectionTitle: { fontFamily: font.semibold, fontSize: 13, textTransform: 'uppercase', letterSpacing: 0.5 },
  sectionCard: { paddingVertical: 0 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: space.md },
  rowLabel: { flex: 1 },
  rowValue: { fontFamily: font.semibold, fontVariant: ['tabular-nums'], textAlign: 'right' },
  text: { fontFamily: font.regular, fontSize: 15, lineHeight: 21 },
  hint: { fontFamily: font.regular, fontSize: 13, lineHeight: 18 },
  pending: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.md - 4 },
  pendingText: { flex: 1 },
  syncBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  syncText: { fontFamily: font.semibold, fontSize: 16 },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth },
  logEmpty: { paddingVertical: space.md - 4 },
  clear: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  clearText: { fontFamily: font.semibold, fontSize: 15 },
  expander: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 },
  regBlock: { marginTop: space.md, gap: space.sm },
  regTitle: { fontFamily: font.semibold, fontSize: 14 },
  regGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  reg: {
    width: 58,
    paddingVertical: space.xs,
    borderRadius: radius.md - 8,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
  },
  regAddr: { fontFamily: font.medium, fontSize: 11 },
  regValue: { fontFamily: font.semibold, fontSize: 13, fontVariant: ['tabular-nums'] },
});
