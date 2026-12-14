import { MaterialCommunityIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Alert, Modal, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { VentControlClient } from '../devices/ventcontrol/client';
import { diffConfig, type ConfigChange, type RawRegs } from '../devices/ventcontrol/configDiff';
import { isLiveScreen, isMainScreen, keyByte, NO_KEYS, normalizeScreen, PANEL_AWAKE_MS, PANEL_COLS, PanelKey, panelGuard, type PanelGuard, type PanelKeyBit } from '../devices/ventcontrol/panel';
import { t } from '../i18n';
import type { IconName } from './components';
import { font, radius, space, useColors, type Colors } from './theme';

type WithClient = <T>(fn: (c: VentControlClient) => Promise<T>) => Promise<T>;

/**
 * Longer than this = the button is held (the controller sees it pressed until release and
 * auto‑repeats). Only the arrows can be held (fast scrolling). OK, Back and ⏻ are always single
 * presses, so one tap can never confirm several menu items; the menu is entered with a
 * dedicated button that sends two separate OK presses.
 */
const HOLD_MS = 800;
const HOLDABLE: PanelKeyBit[] = [PanelKey.up, PanelKey.down];
/** Menu entry: separate OK presses on «Выключено» (the menu opens on the second one). */
const MENU_PRESSES = 2;
const MENU_STEP_MS = 350;
/** Taps made while the network is slow are not piled up beyond this. */
const MAX_QUEUED = 2;
/** Do not press in the last second before the panel may fall asleep (see PANEL_AWAKE_MS). */
const SAFETY_MS = 1000;
/** Screen re‑reads after a press, so slow screens («Сохранение настроек…») show up. */
const SETTLE_MS = [400, 1200];
/** The module answers Modbus again this long after the last panel frame. */
const MODBUS_GAP_MS = 350;
/** Continuous refresh on the main / reboot screens (like the official app's polling). */
const LIVE_MS = 250;
const LCD_FONT = 'Menlo';
const LCD_ON = '#7CFC9A';
const LCD_OFF = '#557A5E';
const MENLO_ADVANCE = 0.602; // glyph width / font size

/** Main screen of a switched‑off unit. */
const offScreen = (lines: string[] | null) => !!lines && isMainScreen(lines) && normalizeScreen(lines).includes('выключено');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Regs = { at: Date; changes: ConfigChange[] } | { at: Date; error: string };

/**
 * Emulates the controller's wall panel. Frames are sent ONLY when a button is pressed (plus a
 * couple of screen re‑reads), not continuously like the official app, so:
 *  - a tap is exactly one "pressed" frame followed by "released" — a network stall cannot turn
 *    it into several, and a sleeping panel is woken first, so every tap acts;
 *  - between presses the module is free, so the controller registers are read after every press
 *    and compared with the state when the panel was opened (see devices/ventcontrol/panel.ts).
 */
export function PanelSheet(props: { visible: boolean; withClient: WithClient; onClose: () => void }) {
  const c = useColors();
  const [lines, setLines] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [lcdWidth, setLcdWidth] = useState(0);
  const [awake, setAwake] = useState(true);
  const [regs, setRegs] = useState<Regs | null>(null);
  /** Controller state (input 4) from the last register read; null = unknown. */
  const [unitState, setUnitState] = useState<number | null>(null);

  const session = useRef(0); // bumps on open/close; stale work stops
  const queue = useRef<Promise<void>>(Promise.resolve());
  const pending = useRef(0);
  const awakeRef = useRef(false);
  const lastKeyAt = useRef<number | null>(null);
  const snapshot = useRef<RawRegs | null>(null);
  const held = useRef<{ key: PanelKeyBit; since: number; holding: boolean; timer?: ReturnType<typeof setTimeout> } | null>(null);
  const blocked = useRef(false);
  const live = useRef(true);
  const mainScreen = useRef(false);
  const regCheckDue = useRef(false);

  const enqueue = (job: (alive: () => boolean) => Promise<void>) => {
    if (pending.current >= MAX_QUEUED) return;
    const id = session.current;
    const alive = () => session.current === id;
    pending.current++;
    queue.current = queue.current
      .then(() => (alive() ? job(alive) : undefined))
      .catch((e: Error) => {
        if (alive()) setError(e.message);
      })
      .finally(() => {
        pending.current--;
      });
  };

  const frame = async (keys: number, alive: () => boolean) => {
    const s = await props.withClient((cl) => cl.panel(keys));
    if (keys !== NO_KEYS) lastKeyAt.current = Date.now();
    if (alive()) {
      const nowLive = isLiveScreen(s.lines);
      // the screen switched between menu and main/reboot/«Записано!» on its own → check registers
      // once it settles (in the menu, or back on the main screen after «Применить настр.»)
      if (live.current !== nowLive) regCheckDue.current = true;
      live.current = nowLive;
      mainScreen.current = isMainScreen(s.lines);
      awakeRef.current = s.awake;
      setLines(s.lines);
      setAwake(s.awake);
      setError(null);
    }
    return s;
  };

  const readRegs = async (alive: () => boolean) => {
    await sleep(MODBUS_GAP_MS);
    if (!alive()) return;
    try {
      const raw = await props.withClient((cl) => cl.readRaw());
      if (alive()) setUnitState(raw.input[3] ?? null); // input 4: 0 = «Выключено»
      if (!snapshot.current) snapshot.current = raw;
      if (alive()) setRegs({ at: new Date(), changes: diffConfig(snapshot.current, raw) });
    } catch (e) {
      if (alive()) setRegs({ at: new Date(), error: (e as Error).message });
    }
  };

  /** Screen re‑reads and a register check, skipped as soon as another press is waiting. */
  const settle = async (alive: () => boolean) => {
    for (const ms of SETTLE_MS) {
      await sleep(ms);
      if (!alive() || pending.current > 1) return;
      await frame(NO_KEYS, alive);
    }
    if (pending.current > 1 || live.current) return; // registers are checked in the menu, not while live
    await readRegs(alive);
  };

  /**
   * "Released" frame, retried: if it is lost the module keeps the button pressed and the
   * controller auto‑repeats (seen 2026‑12‑14: one ▲ after a long pause → 20 → 80 %).
   */
  const release = async (alive: () => boolean) => {
    for (let i = 0; ; i++) {
      try {
        return await frame(NO_KEYS, alive);
      } catch (e) {
        if (i >= 3) throw e;
        await sleep(150);
      }
    }
  };

  /**
   * One press: "pressed" and "released" written back to back (client.panelPress), so a slow
   * or lost Wi‑Fi packet cannot stretch it into a hold the controller would auto‑repeat.
   */
  const press = async (key: PanelKeyBit, alive: () => boolean) => {
    const s = await props.withClient((cl) => cl.panelPress(keyByte(key)));
    lastKeyAt.current = Date.now();
    if (s && alive()) {
      awakeRef.current = s.awake;
      live.current = isLiveScreen(s.lines);
      mainScreen.current = isMainScreen(s.lines);
      setLines(s.lines);
      setAwake(s.awake);
      setError(null);
    }
    return s ?? (await release(alive));
  };

  /** Makes sure the next press acts instead of only waking the panel. */
  const ensureAwake = async (key: PanelKeyBit, alive: () => boolean) => {
    const recent = lastKeyAt.current !== null && Date.now() - lastKeyAt.current < PANEL_AWAKE_MS - SAFETY_MS;
    if (recent && awakeRef.current) return;
    let s = await frame(NO_KEYS, alive);
    if (s.awake && !recent) {
      // awake, but we don't know since when: a press now could either wake or act — wait for sleep
      setNote(t('Ждём, пока пульт уснёт, чтобы нажатие не сработало дважды…'));
      const t0 = Date.now();
      while (s.awake && alive() && Date.now() - t0 < PANEL_AWAKE_MS + 1500) {
        await sleep(300);
        s = await frame(NO_KEYS, alive);
      }
      setNote(null);
      if (s.awake) throw new Error(t('Пульт не засыпает — нажатие отменено'));
    }
    if (!s.awake) {
      await press(key, alive); // only wakes the panel
      s = await frame(NO_KEYS, alive);
      if (!s.awake) throw new Error(t('Пульт не проснулся, нажмите ещё раз'));
    }
  };

  const tap = (key: PanelKeyBit) =>
    enqueue(async (alive) => {
      await ensureAwake(key, alive);
      await press(key, alive);
      await settle(alive);
    });

  const startHold = (key: PanelKeyBit) =>
    enqueue(async (alive) => {
      await ensureAwake(key, alive);
      // continuous "pressed" frames until the finger is lifted
      try {
        while (alive() && held.current?.key === key && held.current.holding) await frame(keyByte(key), alive);
      } finally {
        await release(alive);
      }
      await settle(alive);
    });

  const enterMenu = () =>
    enqueue(async (alive) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
      // On «Выключено» the controller opens the menu on the SECOND OK (capture 2026‑12‑14);
      // after each press check the screen so no extra OK lands inside the menu.
      await ensureAwake(PanelKey.ok, alive);
      // the menu opens only on a switched‑off unit; never press OK on a running one (that is fan +)
      const fresh = await frame(NO_KEYS, alive);
      if (!offScreen(fresh.lines)) throw new Error(t('Меню открывается только при выключенной установке'));
      for (let i = 0; i < MENU_PRESSES && alive(); i++) {
        await press(PanelKey.ok, alive);
        await sleep(MENU_STEP_MS);
        const s = await frame(NO_KEYS, alive);
        if (!normalizeScreen(s.lines).includes('выключено')) break; // «Загрузка меню…» or the menu
      }
      await settle(alive);
    });

  const refresh = () =>
    enqueue(async (alive) => {
      await frame(NO_KEYS, alive);
      await readRegs(alive);
    });

  useEffect(() => {
    if (!props.visible) return;
    session.current++;
    const id = session.current;
    const alive = () => session.current === id;
    snapshot.current = null;
    lastKeyAt.current = null;
    queue.current = Promise.resolve();
    pending.current = 0;
    // snapshot first (module still free), then one screen
    enqueue(async () => {
      await readRegs(alive);
      await frame(NO_KEYS, alive);
    });
    // live refresh on the main / reboot screens; in the settings menu frames go only on presses
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      if (!alive()) return;
      // in the menu no frames flow between presses: dim the screen when the real panel sleeps
      if (!live.current && awakeRef.current && lastKeyAt.current !== null && Date.now() - lastKeyAt.current >= PANEL_AWAKE_MS) {
        awakeRef.current = false;
        setAwake(false);
      }
      if (pending.current === 0) {
        if (regCheckDue.current && (!live.current || mainScreen.current)) {
          regCheckDue.current = false;
          enqueue((a) => readRegs(a));
        } else if (live.current) enqueue((a) => frame(NO_KEYS, a).then(() => undefined));
      }
      timer = setTimeout(tick, LIVE_MS);
    };
    timer = setTimeout(tick, LIVE_MS);
    return () => {
      clearTimeout(timer);
      // invalidates queued work of this session (a counter, not a DOM ref)
      // eslint-disable-next-line react-hooks/exhaustive-deps
      session.current++;
      if (held.current?.timer) clearTimeout(held.current.timer);
      held.current = null;
    };
    // the queue helpers only use refs and stable props
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.visible]);

  const pressIn = (key: PanelKeyBit) => {
    Haptics.selectionAsync().catch(() => undefined);
    const guard = key === PanelKey.ok && lines ? panelGuard(lines) : null;
    if (guard) {
      // nothing is sent until the user confirms; a hold here becomes a single tap
      blocked.current = true;
      const w = guardText(guard);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
      Alert.alert(w.title, w.message, [
        { text: t('Отмена'), style: 'cancel' },
        { text: t('Всё равно нажать OK'), style: 'destructive', onPress: () => tap(PanelKey.ok) },
      ]);
      return;
    }
    const h: NonNullable<typeof held.current> = { key, since: Date.now(), holding: false };
    if (!HOLDABLE.includes(key)) {
      held.current = h; // released → one tap, however long the finger stays
      return;
    }
    h.timer = setTimeout(() => {
      if (held.current !== h) return;
      h.holding = true;
      startHold(key);
    }, HOLD_MS);
    held.current = h;
  };
  const pressOut = (key: PanelKeyBit) => {
    if (blocked.current) {
      blocked.current = false;
      return;
    }
    const h = held.current;
    held.current = null;
    if (!h || h.key !== key) return;
    clearTimeout(h.timer);
    if (h.holding) return;
    // On «Выключено» two OKs open the menu; OK is not sent there at all, so the menu is
    // entered only with «Войти в меню настроек» (which stops as soon as the menu opens).
    if (key === PanelKey.ok && offScreen(lines)) {
      setNote(t('OK здесь не отправляется: для входа в меню нажмите «Войти в меню настроек».'));
      return;
    }
    setNote(null);
    tap(key);
  };

  // the screen says «Выключено» and the registers do not say otherwise
  const unitOff = offScreen(lines) && (unitState === null || unitState === 0);

  const fontSize = lcdWidth ? Math.floor(((lcdWidth - 2 * space.md) / PANEL_COLS / MENLO_ADVANCE) * 10) / 10 : 16;
  const btn = { c, pressIn, pressOut };

  return (
    // full screen: no swipe‑to‑dismiss, the panel closes only with «Готово»
    <Modal visible={props.visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={props.onClose}>
      <SafeAreaView style={[styles.root, { backgroundColor: c.background }]} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <View style={styles.headerSide} />
          <Text style={[styles.headerTitle, { color: c.foreground }]} accessibilityRole="header">
            {t('Пульт контроллера')}
          </Text>
          <Pressable accessibilityRole="button" onPress={props.onClose} hitSlop={12} style={styles.headerSide}>
            <Text style={[styles.headerAction, { color: c.accent }]}>{t('Готово')}</Text>
          </Pressable>
        </View>

        <View style={styles.body}>
          <View
            style={[styles.lcd, { borderColor: c.border }]}
            onLayout={(e: LayoutChangeEvent) => setLcdWidth(e.nativeEvent.layout.width)}
            accessible
            accessibilityLabel={lines ? lines.map((l) => l.trim()).join('. ') : t('Загрузка')}
            accessibilityLiveRegion="polite"
          >
            {(lines ?? ['', '  ' + t('Подключение…'), '', '']).map((l, i) => (
              <Text
                key={i}
                style={[styles.lcdLine, { fontSize, lineHeight: fontSize * 1.35, color: awake ? LCD_ON : LCD_OFF }]}
                numberOfLines={1}
              >
                {l.padEnd(PANEL_COLS)}
              </Text>
            ))}
          </View>
          <Text style={[styles.status, { color: error ? c.danger : c.muted }]} accessibilityLiveRegion="polite">
            {error
              ? t('Нет связи с модулем:') + ' ' + error
              : note
                ? note
                : !awake && lines
                  ? t('Пульт спит. Приложение само разбудит его перед нажатием.')
                  : ' '}
          </Text>

          <View style={[styles.regs, { backgroundColor: c.card, borderColor: c.border }]}>
            <View style={styles.regsHead}>
              <Text style={[styles.regsTitle, { color: c.muted }]}>{t('Регистры контроллера')}</Text>
              <Pressable accessibilityRole="button" onPress={refresh} hitSlop={10}>
                <Text style={[styles.regsAction, { color: c.accent }]}>{t('Обновить')}</Text>
              </Pressable>
            </View>
            <Text style={[styles.regsText, { color: regs && 'error' in regs ? c.warning : c.foreground }]}>
              {!regs
                ? '…'
                : 'error' in regs
                  ? t('Не читаются: {p0}', { p0: regs.error })
                  : regs.changes.length
                    ? regs.changes.map((ch) => `${t(ch.label)} (${ch.register}): ${ch.from} → ${ch.to}`).join('\n')
                    : t('Без изменений с открытия пульта')}
            </Text>
            {regs ? (
              <Text style={[styles.regsTime, { color: c.muted }]}>
                {t('Проверено в {p0}', { p0: regs.at.toLocaleTimeString().slice(0, 8) })}
              </Text>
            ) : null}
          </View>

          {unitOff ? (
            <Pressable
              accessibilityRole="button"
              onPress={enterMenu}
              style={({ pressed }) => [styles.menuButton, { borderColor: c.accent, backgroundColor: pressed ? c.cardRaised : c.card }]}
            >
              <MaterialCommunityIcons name="cog-outline" size={20} color={c.accent} />
              <Text style={[styles.menuButtonText, { color: c.accent }]}>{t('Войти в меню настроек')}</Text>
            </Pressable>
          ) : null}

          <View style={styles.pad}>
            <PanelButton {...btn} k={PanelKey.up} icon="chevron-up" sub={t('темп. +')} label={t('Вверх: температура плюс, в меню предыдущий пункт')} />
            <View style={styles.padRow}>
              <PanelButton {...btn} k={PanelKey.back} text={t('Назад')} sub={t('приток −')} label={t('Назад: приток минус, в меню выход')} />
              <PanelButton {...btn} k={PanelKey.ok} text="OK" sub={t('приток +')} label={t('OK: приток плюс, в меню выбор')} disabled={offScreen(lines)} />
            </View>
            <PanelButton {...btn} k={PanelKey.down} icon="chevron-down" sub={t('темп. −')} label={t('Вниз: температура минус, в меню следующий пункт')} />
            <PanelButton {...btn} k={PanelKey.power} icon="power" label={t('Кнопка ⏻, назначение не выяснено')} small />
          </View>

          <Text style={[styles.hint, { color: c.muted }]}>
            {t('Каждое нажатие отправляется ровно один раз. Удерживать можно только стрелки (быстрая прокрутка); OK, «Назад» и ⏻ при удержании не повторяются. Вход в меню: выключите установку и нажмите «Войти в меню настроек».')}
          </Text>
          <Text style={[styles.hint, { color: c.muted }]}>
            {t('На главном экране пульт обновляется постоянно. В меню настроек экран обновляется после нажатий и по «Обновить», а между нажатиями приложение читает регистры и показывает, что изменилось. Выход из меню: «Назад» в главном меню → «Применить настр. и выйти?» → OK (выхода без сохранения нет).')}
          </Text>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

function guardText(g: PanelGuard): { title: string; message: string } {
  switch (g) {
    case 'heaterType':
      return {
        title: t('Смена типа нагревателя'),
        message: t('OK здесь подтверждает тип нагревателя и сбрасывает настройки его выходов в случайные значения. 14.12.2026 из‑за этого сработала «Защита калорифера». Нажимайте, только если это делает монтажник.'),
      };
    case 'heaterOutputs':
      return {
        title: t('Выходы нагревателя'),
        message: t('Здесь настраивается управление калорифером (ШИМ, диапазон напряжения). Неверное значение может вызвать перегрев и аварию «Защита калорифера».'),
      };
    case 'factoryReset':
      return {
        title: t('Сброс к заводским'),
        message: t('OK на «По умолчанию» сбрасывает всю монтажную настройку и стирает расписание. Восстанавливать придётся вручную.'),
      };
    case 'modbus':
      return {
        title: 'MODBUS',
        message: t('Изменение адреса или скорости MODBUS отрежет Wi‑Fi модуль от контроллера — приложение перестанет работать с установкой.'),
      };
  }
}

function PanelButton(props: {
  c: Colors;
  k: PanelKeyBit;
  pressIn: (k: PanelKeyBit) => void;
  pressOut: (k: PanelKeyBit) => void;
  label: string;
  icon?: IconName;
  text?: string;
  sub?: string;
  small?: boolean;
  /** Greyed out and not pressable (OK on the «Выключено» screen). */
  disabled?: boolean;
}) {
  const { c } = props;
  const fg = props.disabled ? c.idle : c.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: !!props.disabled }}
      disabled={props.disabled}
      onPressIn={() => props.pressIn(props.k)}
      onPressOut={() => props.pressOut(props.k)}
      style={({ pressed }) => [
        styles.button,
        props.small && styles.buttonSmall,
        { backgroundColor: pressed ? c.cardRaised : c.card, borderColor: pressed ? c.accent : c.border },
        props.disabled && styles.buttonDisabled,
      ]}
    >
      {props.icon ? (
        <View style={styles.buttonTextWrap}>
          <MaterialCommunityIcons name={props.icon} size={props.small ? 24 : 30} color={fg} />
          {props.sub ? <Text style={[styles.buttonSub, { color: c.muted }]}>{props.sub}</Text> : null}
        </View>
      ) : (
        <View style={styles.buttonTextWrap}>
          <Text style={[styles.buttonText, { color: fg }]}>{props.text}</Text>
          {props.sub ? <Text style={[styles.buttonSub, { color: c.muted }]}>{props.sub}</Text> : null}
        </View>
      )}
    </Pressable>
  );
}

const BUTTON = 76;
const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.md, paddingVertical: space.md },
  headerSide: { width: 72, alignItems: 'flex-end' },
  headerTitle: { flex: 1, textAlign: 'center', fontFamily: font.semibold, fontSize: 17 },
  headerAction: { fontFamily: font.semibold, fontSize: 17 },
  body: { paddingHorizontal: space.md, gap: space.sm },
  lcd: {
    backgroundColor: '#0B1A0E',
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.md - 4,
  },
  lcdLine: { fontFamily: LCD_FONT },
  status: { fontFamily: font.regular, fontSize: 13, minHeight: 18 },
  pad: { alignItems: 'center', gap: space.sm, marginVertical: space.sm },
  padRow: { flexDirection: 'row', gap: BUTTON + space.sm * 2 - 40 },
  button: {
    width: BUTTON,
    height: BUTTON,
    borderRadius: BUTTON / 2,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonDisabled: { opacity: 0.4 },
  buttonSmall: { width: 56, height: 56, borderRadius: 28, marginTop: space.sm },
  buttonTextWrap: { alignItems: 'center' },
  buttonText: { fontFamily: font.bold, fontSize: 17 },
  buttonSub: { fontFamily: font.semibold, fontSize: 11 },
  regs: { borderWidth: 1, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm + 2, gap: 4 },
  regsHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  regsTitle: { fontFamily: font.semibold, fontSize: 13 },
  regsAction: { fontFamily: font.semibold, fontSize: 15 },
  regsText: { fontFamily: font.medium, fontSize: 15, lineHeight: 20 },
  regsTime: { fontFamily: font.regular, fontSize: 12 },
  menuButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    minHeight: 44,
    borderWidth: 1,
    borderRadius: radius.pill,
  },
  menuButtonText: { fontFamily: font.semibold, fontSize: 15 },
  hint: { fontFamily: font.regular, fontSize: 13, lineHeight: 18 },
});
