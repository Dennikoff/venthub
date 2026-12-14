import { MaterialCommunityIcons } from "@expo/vector-icons";
import { locale, t, type LangPref } from '../i18n';
import * as Haptics from "expo-haptics";
import { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  MIN_TEMP_SETPOINT,
  SPEED_STEP,
  type VentStatus,
} from "../devices/ventcontrol/protocol";
import { useAirflowSetting, estimateAirflow } from "../devices/ventcontrol/useAirflow";
import { useAlarmLog } from "../devices/ventcontrol/useAlarmLog";
import { useAutoRediscover } from "../devices/ventcontrol/useAutoRediscover";
import { useSchedule } from "../devices/ventcontrol/useSchedule";
import { DEMO_HOST } from "../devices/ventcontrol/simulator";
import { useVentControl } from "../devices/ventcontrol/useVentControl";
import { ScheduleCard } from "./Schedule";
import {
  Card,
  Countdown,
  Label,
  LevelBar,
  Pill,
  Stepper,
  tap,
  type IconName,
} from "./components";
import { HostSheet } from "./HostSheet";
import { PanelSheet } from "./PanelSheet";
import { SetupSheet, type SetupStart } from "./SetupSheet";
import { StatusSheet } from "./StatusSheet";
import { font, icon, radius, space, useColors, type Colors } from "./theme";

const START_SECONDS = 40;
const PURGE_SECONDS = 10;

const signed = (n: number) => `${n > 0 ? "+" : ""}${n}`;

function describe(
  s: VentStatus,
  c: Colors,
): { text: string; icon: IconName; color: string } {
  switch (s.state) {
    case "off":
      return { text: t('Выключена'), icon: "power", color: c.idle };
    case "starting":
      return { text: t('Запуск'), icon: "timer-sand", color: c.warning };
    case "running":
      return { text: t('Работает'), icon: "check-circle", color: c.accent };
    case "stopping":
      return { text: t('Продувка'), icon: "weather-windy", color: c.warning };
    case "defrost":
      return { text: t('Разморозка'), icon: "snowflake-melt", color: c.warning };
    case "alarm":
      return { text: t('Авария'), icon: "alert", color: c.danger };
    default:
      return { text: t('Неизвестно'), icon: "help-circle-outline", color: c.idle };
  }
}

export function VentScreen({
  host,
  onChangeHost,
  langPref,
  onChangeLangPref,
}: {
  host: string;
  onChangeHost: (h: string) => void;
  langPref: LangPref;
  onChangeLangPref: (p: LangPref) => void;
}) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const [sheet, setSheet] = useState(false);
  const [setup, setSetup] = useState<SetupStart | null>(null);
  const [statusOpen, setStatusOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const openSetup = (start: SetupStart) => {
    tap();
    setSheet(false);
    // iOS cannot present a second sheet while the first one is dismissing
    setTimeout(() => setSetup(start), 450);
  };
  const vc = useVentControl(host, panelOpen);
  const sch = useSchedule(host, vc.withClient);
  const alarms = useAlarmLog(host, vc.status);
  const airflow = useAirflowSetting(host);
  const s = vc.status;
  const online = vc.connection === "online";
  const rediscovering = useAutoRediscover(host, vc.connection, onChangeHost);
  const demo = host === DEMO_HOST;

  const openPanel = () => {
    Alert.alert(
      t('Открыть пульт контроллера?'),
      t('Это настройки монтажника. Неверные значения (тип нагревателя, датчики, выходы, «По умолчанию») могут вывести установку в аварию. Меняйте их только если знаете, что делаете.'),
      [
        { text: t('Отмена'), style: "cancel" },
        {
          text: t('Открыть'),
          onPress: () => {
            setSheet(false);
            setTimeout(() => setPanelOpen(true), 450);
          },
        },
      ],
    );
  };

  const resetWifi = () => {
    if (demo) {
      Alert.alert("Демо‑режим", t('В демо‑режиме сброс модуля недоступен.'));
      return;
    }
    Alert.alert(
      t('Сбросить Wi‑Fi модуля?'),
      t('Модуль отключится от домашней сети и создаст сеть «VentControl». Приточка и расписание продолжат работать, но управлять ими из приложения можно будет после новой настройки.'),
      [
        { text: t('Отмена'), style: "cancel" },
        {
          text: t('Сбросить'),
          style: "destructive",
          onPress: () => {
            vc.withClient((client) => client.resetWifi())
              .then(() => openSetup("joinAp"))
              .catch((e: Error) =>
                Alert.alert(
                  t('Не удалось сбросить'),
                  t('Модуль не отвечает ({p0}). Используйте кнопку RESET на модуле.', { p0: e.message }),
                ),
              );
          },
        },
      ],
    );
  };

  const statusLine = demo
    ? t('Демо‑режим · виртуальная приточка')
    : vc.connection === "none"
      ? t('Модуль не подключён')
      : rediscovering
        ? t("Адрес изменился? Ищем модуль в сети…")
        : `${vc.connection === "connecting" ? t("Подключение…") : online ? t("На связи") : t("Нет связи")} · ${host}`;

  return (
    <View style={[styles.root, { backgroundColor: c.background }]}>
      <ScrollView
        contentContainerStyle={{
          paddingTop: insets.top + space.sm,
          paddingBottom: insets.bottom + 120,
          paddingHorizontal: space.md,
          gap: space.md - 4,
        }}
      >
        {/* Header */}
        <View style={styles.header}>
          <View>
            <Text
              style={[styles.title, { color: c.foreground }]}
              accessibilityRole="header"
            >
              {t('Приточка')}
            </Text>
            <View style={styles.row}>
              <MaterialCommunityIcons
                name={demo ? "test-tube" : online ? "wifi" : "wifi-off"}
                size={icon.sm}
                color={
                  demo
                    ? c.warning
                    : online
                      ? c.accent
                      : vc.connection === "none"
                        ? c.muted
                        : c.danger
                }
              />
              <Text style={[styles.subtitle, { color: c.muted }]}>
                {statusLine}
              </Text>
            </View>
          </View>
          <View style={styles.headerButtons}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('Статус системы')}
              disabled={vc.connection === "none"}
              onPress={() => {
                tap();
                setStatusOpen(true);
              }}
              hitSlop={8}
              style={({ pressed }) => [
                styles.settings,
                {
                  backgroundColor: pressed ? c.border : c.card,
                  borderColor: c.border,
                  opacity: vc.connection === "none" ? 0.4 : 1,
                },
              ]}
            >
              <MaterialCommunityIcons
                name="clipboard-pulse-outline"
                size={icon.md}
                color={c.foreground}
              />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('Настройки модуля')}
              onPress={() => {
                tap();
                setSheet(true);
              }}
              hitSlop={8}
              style={({ pressed }) => [
                styles.settings,
                {
                  backgroundColor: pressed ? c.border : c.card,
                  borderColor: c.border,
                },
              ]}
            >
              <MaterialCommunityIcons
                name="cog-outline"
                size={icon.md}
                color={c.foreground}
              />
            </Pressable>
          </View>
        </View>

        {demo ? (
          <View
            style={[
              styles.demoBanner,
              { backgroundColor: c.card, borderColor: c.warning },
            ]}
          >
            <Text style={[styles.demoText, { color: c.foreground }]}>
              {t('Это демо: все действия выполняются на виртуальной приточке.')}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                tap();
                onChangeHost("");
              }}
              hitSlop={8}
              style={styles.demoExit}
            >
              <Text style={[styles.demoExitText, { color: c.accent }]}>
                {t('Выйти')}
              </Text>
            </Pressable>
          </View>
        ) : null}

        {!s && vc.connection === "none" ? (
          <Card style={styles.empty}>
            <MaterialCommunityIcons name="fan" size={48} color={c.accent} />
            <Text
              style={[
                styles.emptyTitle,
                styles.centerText,
                { color: c.foreground },
              ]}
            >
              {t('Подключите приточную установку')}
            </Text>
            <Text style={[styles.body, styles.centerText, { color: c.muted }]}>
              {t('Приложение управляет вентустановкой через Wi‑Fi модуль VentControl в вашей домашней сети.')}
            </Text>
            <View style={styles.emptyActions}>
              <EmptyButton c={c} primary onPress={() => openSetup("reset")}>
                {t('Подключить модуль')}
              </EmptyButton>
              <EmptyButton c={c} onPress={() => openSetup("search")}>
                {t('Модуль уже в сети — найти')}
              </EmptyButton>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  tap();
                  onChangeHost(DEMO_HOST);
                }}
                style={styles.demoLink}
              >
                <Text style={[styles.emptyBtnText, { color: c.accent }]}>
                  {t('Посмотреть демо‑режим')}
                </Text>
              </Pressable>
            </View>
          </Card>
        ) : !s ? (
          <Card style={styles.empty}>
            {vc.connection === "offline" ? (
              <>
                <MaterialCommunityIcons
                  name="lan-disconnect"
                  size={40}
                  color={c.muted}
                />
                <Text style={[styles.emptyTitle, { color: c.foreground }]}>
                  {t('Модуль не отвечает')}
                </Text>
                <Text
                  style={[styles.body, styles.centerText, { color: c.muted }]}
                >
                  {rediscovering
                    ? t('Модуль мог получить от роутера новый адрес. Ищем его в сети…')
                    : t('Телефон должен быть в той же Wi‑Fi сети, что и модуль.')}
                </Text>
                {rediscovering ? <ActivityIndicator color={c.muted} /> : null}
                <View style={styles.emptyActions}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => openSetup("search")}
                    style={({ pressed }) => [
                      styles.emptyBtn,
                      {
                        backgroundColor: c.accent,
                        opacity: pressed ? 0.85 : 1,
                      },
                    ]}
                  >
                    <Text style={[styles.emptyBtnText, { color: c.onAccent }]}>
                      {t('Найти модуль в сети')}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => openSetup("reset")}
                    style={({ pressed }) => [
                      styles.emptyBtn,
                      {
                        borderWidth: 1,
                        borderColor: c.border,
                        opacity: pressed ? 0.7 : 1,
                      },
                    ]}
                  >
                    <Text
                      style={[styles.emptyBtnText, { color: c.foreground }]}
                    >
                      {t('Подключить новый модуль')}
                    </Text>
                  </Pressable>
                </View>
              </>
            ) : (
              <ActivityIndicator color={c.muted} />
            )}
          </Card>
        ) : (
          <>
            <Content s={s} vc={vc} c={c} ratedAirflow={airflow.rated} />
            <ScheduleCard sch={sch} disabled={!online} hasRecirculation={s.hasRecirculation} />
          </>
        )}
      </ScrollView>

      {s ? (
        <PowerBar
          s={s}
          busy={vc.busy}
          online={online}
          onPress={s.state === "alarm" ? vc.resetAlarm : vc.togglePower}
          bottom={insets.bottom}
        />
      ) : null}

      <HostSheet
        visible={sheet}
        host={host}
        onClose={() => setSheet(false)}
        onSave={(h) => {
          setSheet(false);
          onChangeHost(h);
        }}
        onSetup={openSetup}
        onResetWifi={resetWifi}
        onPanel={openPanel}
        onDemo={() => {
          setSheet(false);
          onChangeHost(DEMO_HOST);
        }}
        ratedAirflow={airflow.rated}
        onSaveRatedAirflow={airflow.save}
        langPref={langPref}
        onChangeLangPref={onChangeLangPref}
      />

      <PanelSheet visible={panelOpen} withClient={vc.withClient} onClose={() => setPanelOpen(false)} />

      <StatusSheet
        visible={statusOpen}
        host={host}
        status={vc.status}
        heaterAvg={vc.heaterAvg}
        heaterKwAvg={vc.heaterKwAvg}
        ratedAirflow={airflow.rated}
        withClient={vc.withClient}
        alarmLog={alarms.log}
        onClearAlarmLog={alarms.clear}
        onClose={() => setStatusOpen(false)}
      />

      <SetupSheet
        visible={setup !== null}
        start={setup ?? "choose"}
        knownHost={host && !demo ? host : null}
        onClose={() => setSetup(null)}
        onFound={onChangeHost}
      />
    </View>
  );
}

function EmptyButton(props: {
  c: Colors;
  primary?: boolean;
  onPress: () => void;
  children: string;
}) {
  const { c } = props;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.emptyBtn,
        props.primary
          ? { backgroundColor: c.accent, opacity: pressed ? 0.85 : 1 }
          : {
              borderWidth: 1,
              borderColor: c.border,
              opacity: pressed ? 0.7 : 1,
            },
      ]}
    >
      <Text
        style={[
          styles.emptyBtnText,
          { color: props.primary ? c.onAccent : c.foreground },
        ]}
      >
        {props.children}
      </Text>
    </Pressable>
  );
}

function Content({
  s,
  vc,
  c,
  ratedAirflow,
}: {
  s: VentStatus;
  vc: ReturnType<typeof useVentControl>;
  c: Colors;
  ratedAirflow: number | null;
}) {
  const st = describe(s, c);
  const fanPercent = Math.round((s.fanOutput / 255) * 100);
  const airflowNow = estimateAirflow(ratedAirflow, fanPercent);
  const kw = vc.heaterKwAvg;
  const disabled = vc.busy || vc.connection !== "online";

  return (
    <>
      {s.alarm ? (
        <View
          style={[styles.alarmCard, { backgroundColor: c.card, borderColor: c.danger }]}
          accessibilityLiveRegion="assertive"
        >
          <View style={styles.alarmHead}>
            <MaterialCommunityIcons name="alert" size={icon.lg} color={c.danger} />
            <View style={styles.alarmTextWrap}>
              <Text style={[styles.alarmTitle, { color: c.danger }]}>{t('Авария')}</Text>
              <Text style={[styles.alarmText, { color: c.foreground }]}>{t(s.alarm)}</Text>
            </View>
          </View>
          <Text style={[styles.alarmHint, { color: c.muted }]}>
            {t('Установка остановлена защитой. Устраните причину, затем сбросьте аварию.')}
          </Text>
          <Pressable
            accessibilityRole="button"
            disabled={vc.busy || vc.connection !== "online"}
            onPress={() => {
              tap();
              vc.resetAlarm();
            }}
            style={({ pressed }) => [
              styles.alarmBtn,
              { backgroundColor: c.danger, opacity: pressed ? 0.85 : 1 },
            ]}
          >
            <Text style={[styles.alarmBtnText, { color: c.background }]}>{t('Сбросить аварию')}</Text>
          </Pressable>
        </View>
      ) : null}
      {s.filterAlarm || s.pumpAlarm ? (
        <View style={[styles.alarmCard, { backgroundColor: c.card, borderColor: c.warning }]}>
          <View style={styles.alarmHead}>
            <MaterialCommunityIcons name="air-filter" size={icon.lg} color={c.warning} />
            <View style={styles.alarmTextWrap}>
              <Text style={[styles.alarmText, { color: c.foreground }]}>
                {[s.filterAlarm && t('Авария фильтра: проверьте или замените фильтр'), s.pumpAlarm && t('Авария насоса')]
                  .filter(Boolean)
                  .join(". ")}
              </Text>
            </View>
          </View>
        </View>
      ) : null}

      {/* Hero */}
      <Card style={styles.hero}>
        <View style={styles.heroTop}>
          <Pill name={st.icon} text={st.text} color={st.color} />
          {vc.connection === "offline" ? (
            <Pill name="wifi-off" text={t('Данные устарели')} color={c.danger} />
          ) : null}
        </View>
        <View
          accessible
          accessibilityLabel={t('Приточный воздух {p0} градусов', { p0: signed(s.supplyTemp) })}
        >
          <Text style={[styles.temp, { color: c.foreground }]}>
            {signed(s.supplyTemp)}
            <Text style={[styles.tempUnit, { color: c.muted }]}>°C</Text>
          </Text>
          <Label>{t('Т канала · приточный воздух')}</Label>
        </View>
        {s.state === "starting" ? (
          <View style={styles.countdown}>
            <Text style={[styles.body, { color: c.foreground }]}>
              {t('Открывается заслонка · {n} с', { n: s.startCountdown })}
            </Text>
            <Countdown
              remaining={s.startCountdown}
              total={START_SECONDS}
              color={c.warning}
            />
          </View>
        ) : null}
        {s.state === "stopping" ? (
          <View style={styles.countdown}>
            <Text style={[styles.body, { color: c.foreground }]}>
              {t('Продувка нагревателя · {n} с', { n: s.stopCountdown })}
            </Text>
            <Countdown
              remaining={s.stopCountdown}
              total={PURGE_SECONDS}
              color={c.warning}
            />
          </View>
        ) : null}
      </Card>

      {/* Metrics */}
      <View style={styles.metrics}>
        <Card style={styles.metric}>
          <MaterialCommunityIcons
            name={fanPercent > 0 ? "fan" : "fan-off"}
            size={icon.lg}
            color={fanPercent > 0 ? c.accent : c.muted}
          />
          <Text style={[styles.metricValue, { color: c.foreground }]}>
            {airflowNow === null ? `${fanPercent}%` : `≈ ${airflowNow}`}
          </Text>
          <Label>{airflowNow === null ? t('Вентилятор') : t('м³/ч · {fanPercent} %', { fanPercent })}</Label>
        </Card>
        <Card style={styles.metric}>
          <MaterialCommunityIcons
            name="fire"
            size={icon.lg}
            color={s.heaterOn ? c.heat : c.muted}
          />
          <Text
            style={[styles.metricValue, { color: c.foreground }]}
            accessibilityLabel={t('Нагрев, в среднем за минуту {p0} процентов', { p0: vc.heaterAvg ?? s.heaterPercent })}
          >
            {vc.heaterAvg === null ? `${s.heaterPercent} %` : `≈ ${vc.heaterAvg} %`}
          </Text>
          <Label>{t('Нагрев · за минуту')}</Label>
          {kw !== null && s.heaterStagesKw.some((p) => p > 0) ? (
            <Text style={[styles.metricSub, { color: c.muted }]}>
              ≈ {kw.toLocaleString(locale(), { maximumFractionDigits: 2 })} {t("кВт")}
            </Text>
          ) : null}
        </Card>
      </View>

      {/* Controls */}
      <Stepper
        icon="thermometer"
        title={t('Температура')}
        value={`${signed(s.tempSetpoint)} °C`}
        a11yValue={t('{p0} градусов', { p0: signed(s.tempSetpoint) })}
        disabled={disabled}
        canDec={s.tempSetpoint > MIN_TEMP_SETPOINT}
        canInc={s.tempSetpoint < s.maxSetpoint}
        onDec={() => vc.setTemperature(s.tempSetpoint - 1)}
        onInc={() => vc.setTemperature(s.tempSetpoint + 1)}
      />
      <Stepper
        icon="fan"
        title={t('Скорость')}
        value={`${s.speedPercent}%`}
        a11yValue={t('{p0} процентов', { p0: s.speedPercent })}
        disabled={disabled}
        canDec={s.speedPercent > s.minSpeed}
        canInc={s.speedPercent < s.maxSpeed}
        onDec={() => vc.setSpeed(s.speedPercent - SPEED_STEP)}
        onInc={() => vc.setSpeed(s.speedPercent + SPEED_STEP)}
        footer={
          <LevelBar value={s.speedPercent} max={s.maxSpeed} color={c.accent} />
        }
      />
      {vc.error && vc.connection === "online" ? (
        <Text
          style={[styles.body, { color: c.danger }]}
          accessibilityLiveRegion="polite"
        >
          {t('Не удалось выполнить команду:')} {vc.error}
        </Text>
      ) : null}
    </>
  );
}

function PowerBar(props: {
  s: VentStatus;
  busy: boolean;
  online: boolean;
  onPress: () => void;
  bottom: number;
}) {
  const c = useColors();
  const { s } = props;
  const transitioning = s.state === "starting" || s.state === "stopping";
  const disabled = props.busy || transitioning || !props.online;
  const alarm = s.state === "alarm";
  const on = s.isOn || alarm;
  /** "Выключить" (and alarm reset) is shown in red, "Включить" in green. */
  const offStyle = (s.isOn && !transitioning) || alarm;
  const label = alarm
    ? t('Сбросить аварию')
    : transitioning
    ? s.state === "starting"
      ? t('Запускается… {p0} с', { p0: s.startCountdown })
      : t('Останавливается… {p0} с', { p0: s.stopCountdown })
    : on
      ? t('Выключить')
      : t('Включить');

  return (
    <View
      style={[
        styles.powerBar,
        {
          paddingBottom: props.bottom + space.sm,
          backgroundColor: c.background,
          borderTopColor: c.border,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled, busy: props.busy }}
        disabled={disabled}
        onPress={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(
            () => undefined,
          );
          props.onPress();
        }}
        style={({ pressed }) => [
          styles.power,
          on || transitioning
            ? { backgroundColor: c.card, borderColor: offStyle ? c.danger : c.border }
            : { backgroundColor: c.accent, borderColor: c.accent },
          { opacity: disabled ? 0.55 : pressed ? 0.8 : 1 },
        ]}
      >
        {props.busy ? (
          <ActivityIndicator color={on ? c.foreground : c.onAccent} />
        ) : (
          <>
            <MaterialCommunityIcons
              name={offStyle ? "power-off" : "power"}
              size={icon.md}
              color={offStyle ? c.danger : on || transitioning ? c.foreground : c.onAccent}
            />
            <Text
              style={[
                styles.powerText,
                { color: offStyle ? c.danger : on || transitioning ? c.foreground : c.onAccent },
              ]}
            >
              {label}
            </Text>
          </>
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: space.xs + 2 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: space.sm,
  },
  title: { fontFamily: font.bold, fontSize: 34, letterSpacing: -0.5 },
  subtitle: {
    fontFamily: font.medium,
    fontSize: 14,
    fontVariant: ["tabular-nums"],
  },
  headerButtons: { flexDirection: "row", gap: space.sm },
  settings: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  empty: { alignItems: "center", gap: space.sm, paddingVertical: space.xl },
  emptyTitle: { fontFamily: font.semibold, fontSize: 20 },
  centerText: { textAlign: "center" },
  emptyActions: { alignSelf: "stretch", gap: space.sm, marginTop: space.md },
  emptyBtn: {
    minHeight: 52,
    borderRadius: radius.md,
    alignItems: "center",
    justifyContent: "center",
  },
  alarmCard: { borderWidth: 1.5, borderRadius: radius.lg, padding: space.md, gap: space.sm },
  alarmHead: { flexDirection: "row", alignItems: "center", gap: space.md - 4 },
  alarmTextWrap: { flex: 1 },
  alarmTitle: { fontFamily: font.bold, fontSize: 13, textTransform: "uppercase", letterSpacing: 0.5 },
  alarmText: { fontFamily: font.semibold, fontSize: 18, lineHeight: 24 },
  alarmHint: { fontFamily: font.regular, fontSize: 14, lineHeight: 20 },
  alarmBtn: { minHeight: 48, borderRadius: radius.md, alignItems: "center", justifyContent: "center" },
  alarmBtnText: { fontFamily: font.semibold, fontSize: 16 },
  emptyBtnText: { fontFamily: font.semibold, fontSize: 16 },
  demoLink: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  demoBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingLeft: space.md,
    paddingRight: space.xs,
  },
  demoText: {
    flex: 1,
    fontFamily: font.regular,
    fontSize: 14,
    lineHeight: 20,
    paddingVertical: space.sm + 2,
  },
  demoExit: {
    minHeight: 44,
    paddingHorizontal: space.md - 4,
    justifyContent: "center",
  },
  demoExitText: { fontFamily: font.semibold, fontSize: 15 },
  body: {
    fontFamily: font.regular,
    fontSize: 15,
    lineHeight: 22,
    textAlign: "left",
  },
  hero: { gap: space.md, padding: space.lg - 4 },
  heroTop: { flexDirection: "row", gap: space.sm, flexWrap: "wrap" },
  temp: {
    fontFamily: font.light,
    fontSize: 72,
    letterSpacing: -2,
    fontVariant: ["tabular-nums"],
  },
  tempUnit: { fontFamily: font.regular, fontSize: 28, letterSpacing: 0 },
  countdown: { gap: space.sm },
  metrics: { flexDirection: "row", gap: space.md - 4 },
  metric: { flex: 1, gap: space.xs },
  metricSub: { fontFamily: font.medium, fontSize: 13 },
  metricValue: {
    fontFamily: font.semibold,
    fontSize: 22,
    marginTop: space.xs,
    fontVariant: ["tabular-nums"],
  },
  powerBar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: space.md,
    paddingTop: space.sm + 4,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  power: {
    minHeight: 56,
    borderRadius: radius.md + 2,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
  },
  powerText: { fontFamily: font.semibold, fontSize: 17 },
});
