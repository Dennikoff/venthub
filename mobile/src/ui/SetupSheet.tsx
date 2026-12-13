import { MaterialCommunityIcons } from '@expo/vector-icons';
import { t } from '../i18n';
import * as Haptics from 'expo-haptics';
import * as Network from 'expo-network';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { VentControlClient } from '../devices/ventcontrol/client';
import { isModuleApNetwork, scanSubnet, subnetOf } from '../devices/ventcontrol/discovery';
import { AP_HOST, AP_SSID, validateCredentials, type CredentialsError } from '../devices/ventcontrol/wifi';
import { rnTcpConnector } from '../transport/rnTcp';
import { Card, tap, type IconName } from './components';
import { font, icon, radius, space, useColors } from './theme';

export type SetupStart = 'choose' | 'search' | 'reset' | 'joinAp';
type ApplyPhase = 'sending' | 'rebooting' | 'waitHome' | 'backHome';
type Step = 'choose' | 'reset' | 'joinAp' | 'credentials' | 'applying' | 'search' | 'pick' | 'done' | 'failed';

const CRED_ERRORS: Record<CredentialsError, string> = {
  'ssid-empty': 'Введите название сети',
  'ssid-long': 'Название сети слишком длинное (до 32 байт)',
  comma: 'Модуль не принимает запятые в названии и пароле',
  'password-length': 'Пароль Wi‑Fi — от 8 до 63 символов (или пусто для открытой сети)',
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function SetupSheet(props: {
  visible: boolean;
  start: SetupStart;
  knownHost: string | null;
  onClose: () => void;
  onFound: (host: string) => void;
}) {
  const c = useColors();
  const [step, setStep] = useState<Step>(props.start);
  const [ssid, setSsid] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [credError, setCredError] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [found, setFound] = useState<string[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [debug, setDebug] = useState<string | null>(null);
  const [phase, setPhase] = useState<ApplyPhase>('sending');
  const [phoneNet, setPhoneNet] = useState<string | null>(null);
  const run = useRef({ cancelled: false });

  const go = (s: Step) => {
    tap();
    setStep(s);
  };

  const finish = (host: string) => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    setFound([host]);
    setStep('done');
  };

  // Wait for the phone to join the module's access point. We try the module directly
  // instead of trusting the reported IP: iOS may report the cellular address while the
  // Wi‑Fi network has no internet.
  useEffect(() => {
    if (!props.visible || step !== 'joinAp') return;
    const sig = { cancelled: false };
    (async () => {
      while (!sig.cancelled) {
        const ip = await Network.getIpAddressAsync().catch(() => null);
        const client = new VentControlClient(rnTcpConnector, AP_HOST, 502, 2000);
        try {
          const wifi = await client.readWifi();
          if (sig.cancelled) return;
          // After a factory RESET the module answers with its AP settings; after a remote
          // switch to AP mode it still answers "locked" but accepts new settings.
          if (wifi.mode === 'ap' || wifi.mode === 'locked') {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
            setStep('credentials');
            return;
          }
          setDebug(t('IP телефона: {p0} · модуль ответил: {p1}', { p0: ip ?? '—', p1: wifi.mode }));
        } catch (e) {
          if (!sig.cancelled) setDebug(t('IP телефона: {p0} · {p1}', { p0: ip ?? '—', p1: (e as Error).message }));
        } finally {
          client.close();
        }
        await sleep(2000);
      }
    })();
    return () => {
      sig.cancelled = true;
    };
  }, [props.visible, step]);

  // After applying: wait until the phone is back on the home network, then search.
  useEffect(() => {
    if (!props.visible || step !== 'applying') return;
    const sig = { cancelled: false };
    (async () => {
      const deadline = Date.now() + 3 * 60_000;
      await sleep(8000); // the module drops its access point while rebooting
      if (!sig.cancelled) setPhase('waitHome');
      while (!sig.cancelled && Date.now() < deadline) {
        const [ip, state] = await Promise.all([
          Network.getIpAddressAsync().catch(() => null),
          Network.getNetworkStateAsync().catch(() => null),
        ]);
        // Home Wi‑Fi = Wi‑Fi with internet (the module's network has none).
        const home =
          state?.type === Network.NetworkStateType.WIFI && state.isInternetReachable === true;
        if (!sig.cancelled) {
          setPhoneNet(
            home
              ? t('домашний Wi‑Fi')
              : state?.type === Network.NetworkStateType.WIFI
                ? t('Wi‑Fi без интернета (вероятно, ещё VentControl)')
                : state?.type === Network.NetworkStateType.CELLULAR
                  ? t('мобильный интернет')
                  : t('нет сети'),
          );
          setDebug(`IP: ${ip ?? '—'}`);
        }
        if (home && subnetOf(ip) && !isModuleApNetwork(ip)) {
          setPhase('backHome');
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
          await sleep(5000); // give the module time to get its address from the router
          if (!sig.cancelled) setStep('search');
          return;
        }
        await sleep(2000);
      }
      if (!sig.cancelled) {
        setMessage(t('Телефон не вернулся в домашнюю сеть. Подключитесь к ней в Настройках → Wi‑Fi.'));
        setStep('failed');
      }
    })();
    return () => {
      sig.cancelled = true;
    };
  }, [props.visible, step]);

  // Scan the home subnet; retry for a while because the module may still be booting.
  useEffect(() => {
    if (!props.visible || step !== 'search') return;
    const sig = { cancelled: false };
    run.current = sig;
    (async () => {
      const ip = await Network.getIpAddressAsync().catch(() => null);
      const subnet = subnetOf(ip);
      if (!subnet || isModuleApNetwork(ip)) {
        setMessage(t('Телефон не подключён к домашней сети Wi‑Fi.'));
        setStep('failed');
        return;
      }
      for (let attempt = 0; attempt < 3 && !sig.cancelled; attempt++) {
        setProgress(0);
        const hosts = await scanSubnet(rnTcpConnector, subnet, {
          preferred: props.knownHost ? [props.knownHost] : [],
          signal: sig,
          onProgress: (done, total) => !sig.cancelled && setProgress(done / total),
        });
        if (sig.cancelled) return;
        if (hosts.length === 1) return finish(hosts[0]);
        if (hosts.length > 1) {
          setFound(hosts);
          setStep('pick');
          return;
        }
        await sleep(5000);
      }
      if (!sig.cancelled) {
        setMessage(null);
        setStep('failed');
      }
    })();
    return () => {
      sig.cancelled = true;
    };
    // finish/knownHost are stable for the life of the sheet
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.visible, step]);

  const apply = async () => {
    const err = validateCredentials(ssid, password);
    if (err) {
      setCredError(t(CRED_ERRORS[err]));
      return;
    }
    tap();
    setPhase('sending');
    setPhoneNet(null);
    setStep('applying');
    const client = new VentControlClient(rnTcpConnector, AP_HOST, 502, 3000);
    try {
      await client.joinHomeWifi(ssid.trim(), password);
      setPhase((p) => (p === 'sending' ? 'rebooting' : p));
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (e) {
      setMessage(t('Не удалось отправить настройки: {p0}', { p0: (e as Error).message }));
      setStep('failed');
    }
  };

  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  /** Works only while the module is still reachable on the home network. */
  const remoteReset = async () => {
    if (!props.knownHost) return;
    tap();
    setResetting(true);
    setResetError(null);
    const client = new VentControlClient(rnTcpConnector, props.knownHost, 502, 3000);
    try {
      await client.resetWifi();
      setStep('joinAp');
    } catch {
      setResetError(t('Модуль не отвечает по адресу {p0}. Сбросьте его кнопкой RESET.', { p0: props.knownHost }));
    } finally {
      setResetting(false);
    }
  };

  const close = () => {
    run.current.cancelled = true;
    props.onClose();
  };

  return (
    <Modal
      visible={props.visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={close}
      onShow={() => {
        setStep(props.start);
        setPassword('');
        setCredError(null);
        setMessage(null);
        setFound([]);
        setResetError(null);
        setDebug(null);
      }}
    >
      <SafeAreaView style={[styles.root, { backgroundColor: c.background }]} edges={['bottom']}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" onPress={close} hitSlop={12}>
            <Text style={[styles.headerAction, { color: c.muted }]}>{step === 'done' ? '' : t('Отмена')}</Text>
          </Pressable>
          <Text style={[styles.headerTitle, { color: c.foreground }]} accessibilityRole="header">
            {t('Подключение модуля')}
          </Text>
          <View style={styles.headerSpacer} />
        </View>

        <KeyboardAvoidingView behavior="padding" style={styles.root}>
          <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            {step === 'choose' ? (
              <>
                <Title c={c}>{t('Как подключаем?')}</Title>
                <Option
                  icon="magnify"
                  title={t('Найти модуль в сети')}
                  text={t('Модуль уже работает в вашей домашней Wi‑Fi сети.')}
                  onPress={() => go('search')}
                />
                <Option
                  icon="wifi-plus"
                  title={t('Подключить новый модуль')}
                  text={t('Модуль после сброса или ещё не настроен: подключим его к домашнему Wi‑Fi.')}
                  onPress={() => go('reset')}
                />
              </>
            ) : null}

            {step === 'reset' ? (
              <>
                <Title c={c}>{t('Сбросьте модуль')}</Title>
                <Steps
                  items={[
                    t('Нажмите и удерживайте кнопку RESET на модуле, пока светодиод не погаснет.'),
                    t('Отпустите кнопку и подождите около 20 секунд.'),
                    t('Модуль создаст открытую сеть Wi‑Fi «{AP_SSID}».', { AP_SSID }),
                  ]}
                />
                <Note c={c} icon="information-outline">
                  {t('Расписание и настройки приточки при этом не теряются: сбрасываются только настройки Wi‑Fi модуля.')}
                </Note>
                <Primary onPress={() => go('joinAp')}>{t('Модуль сброшен')}</Primary>
                {props.knownHost ? (
                  <Secondary c={c} onPress={remoteReset} busy={resetting}>
                    {t('Сбросить из приложения')}
                  </Secondary>
                ) : null}
                {resetError ? (
                  <Text style={[styles.error, { color: c.danger }]} accessibilityLiveRegion="polite">
                    {resetError}
                  </Text>
                ) : null}
              </>
            ) : null}

            {step === 'joinAp' ? (
              <>
                <Title c={c}>{t('Подключитесь к модулю')}</Title>
                <Steps
                  items={[
                    t('Откройте Настройки → Wi‑Fi на телефоне.'),
                    t('Выберите сеть «{AP_SSID}» (без пароля).', { AP_SSID }),
                    t('Если iOS предупредит, что в сети нет интернета, оставайтесь в ней.'),
                    t('Вернитесь в это приложение.'),
                  ]}
                />
                <Waiting c={c} text={t('Ждём подключения к «{AP_SSID}»…', { AP_SSID })} />
                {debug ? <Text style={[styles.debug, { color: c.muted }]}>{debug}</Text> : null}
              </>
            ) : null}

            {step === 'credentials' ? (
              <>
                <Note c={c} icon="check-circle" color={c.accent}>
                  {t('Модуль найден. Теперь укажите домашнюю сеть, к которой он будет подключаться.')}
                </Note>
                <Field c={c} label={t('Название сети (SSID)')} nativeID="ssid">
                  <TextInput
                    accessibilityLabelledBy="ssid"
                    value={ssid}
                    onChangeText={(t) => {
                      setSsid(t);
                      setCredError(null);
                    }}
                    autoCapitalize="none"
                    autoCorrect={false}
                    textContentType="none"
                    placeholder={t('Например, Home_WiFi')}
                    placeholderTextColor={c.muted}
                    style={[styles.input, { color: c.foreground, backgroundColor: c.card, borderColor: c.border }]}
                  />
                </Field>
                <Field c={c} label={t('Пароль Wi‑Fi')} nativeID="pass">
                  <View>
                    <TextInput
                      accessibilityLabelledBy="pass"
                      value={password}
                      onChangeText={(t) => {
                        setPassword(t);
                        setCredError(null);
                      }}
                      secureTextEntry={!showPassword}
                      autoCapitalize="none"
                      autoCorrect={false}
                      textContentType="password"
                      onSubmitEditing={apply}
                      style={[
                        styles.input,
                        styles.inputWithButton,
                        { color: c.foreground, backgroundColor: c.card, borderColor: credError ? c.danger : c.border },
                      ]}
                    />
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={showPassword ? t('Скрыть пароль') : t('Показать пароль')}
                      onPress={() => setShowPassword((v) => !v)}
                      style={styles.eye}
                      hitSlop={8}
                    >
                      <MaterialCommunityIcons
                        name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                        size={icon.md}
                        color={c.muted}
                      />
                    </Pressable>
                  </View>
                </Field>
                {credError ? (
                  <Text style={[styles.error, { color: c.danger }]} accessibilityLiveRegion="polite">
                    {credError}
                  </Text>
                ) : null}
                <Note c={c} icon="wifi-alert">
                  {t('Модуль работает только с сетями 2,4 ГГц. Если у роутера отдельная сеть 5 ГГц, выберите 2,4 ГГц.')}
                </Note>
                <Primary onPress={apply}>{t('Подключить модуль')}</Primary>
              </>
            ) : null}

            {step === 'applying' ? (
              <>
                {phase === 'sending' ? (
                  <Waiting c={c} text={t('Отправляем настройки модулю…')} />
                ) : (
                  <Note c={c} icon="check-circle" color={c.accent}>
                    {t('Настройки отправлены. Модуль перезагружается и подключается к сети «{ssid}».', { ssid: ssid.trim() })}
                  </Note>
                )}

                {phase !== 'sending' && phase !== 'backHome' ? (
                  <View
                    style={[styles.callout, { backgroundColor: c.card, borderColor: c.warning }]}
                    accessibilityLiveRegion="polite"
                  >
                    <View style={styles.calloutHead}>
                      <MaterialCommunityIcons name="wifi-arrow-left-right" size={icon.lg} color={c.warning} />
                      <Text style={[styles.calloutTitle, { color: c.foreground }]}>{t('Вернитесь в домашний Wi‑Fi')}</Text>
                    </View>
                    <Text style={[styles.text, { color: c.foreground }]}>
                      {t('Откройте Настройки → Wi‑Fi и выберите сеть «{ssid}», затем вернитесь в приложение.', { ssid: ssid.trim() })}
                    </Text>
                    <Text style={[styles.noteText, { color: c.muted }]}>
                      {t('Обычно iPhone переключается сам через 20–30 секунд, когда сеть «{ap}» пропадает.', { ap: AP_SSID })}
                    </Text>
                  </View>
                ) : null}

                <Timeline
                  items={[
                    { label: t('Настройки отправлены'), state: phase === 'sending' ? 'active' : 'done' },
                    {
                      label: t('Модуль перезагружается'),
                      state: phase === 'sending' ? 'todo' : phase === 'rebooting' ? 'active' : 'done',
                    },
                    {
                      label: t('Телефон возвращается в домашнюю сеть'),
                      hint: phase === 'waitHome' && phoneNet ? t('Сейчас: {phoneNet}', { phoneNet }) : undefined,
                      state: phase === 'waitHome' ? 'action' : phase === 'backHome' ? 'done' : 'todo',
                    },
                    { label: t('Поиск модуля в сети'), state: phase === 'backHome' ? 'active' : 'todo' },
                  ]}
                />
                {debug ? <Text style={[styles.debug, { color: c.muted }]}>{debug}</Text> : null}
              </>
            ) : null}

            {step === 'search' ? (
              <>
                <Title c={c}>{t('Ищем модуль в сети')}</Title>
                <View style={[styles.progressTrack, { backgroundColor: c.track }]}>
                  <View style={[styles.progressFill, { backgroundColor: c.accent, flex: progress }]} />
                  <View style={{ flex: 1 - progress }} />
                </View>
                <Text style={[styles.text, { color: c.muted }]}>
                  {t('Проверяем адреса домашней сети…')} {Math.round(progress * 100)}%
                </Text>
              </>
            ) : null}

            {step === 'pick' ? (
              <>
                <Title c={c}>{t('Найдено несколько модулей')}</Title>
                {found.map((h) => (
                  <Option key={h} icon="router-wireless" title={h} text={t('Модуль VentControl')} onPress={() => finish(h)} />
                ))}
              </>
            ) : null}

            {step === 'done' ? (
              <>
                <View style={styles.hero}>
                  <MaterialCommunityIcons name="check-circle" size={64} color={c.accent} />
                  <Title c={c}>{t('Модуль подключён')}</Title>
                  <Text style={[styles.text, { color: c.muted }]}>{t('Адрес в сети: {host}', { host: found[0] })}</Text>
                </View>
                <Primary
                  onPress={() => {
                    props.onFound(found[0]);
                    props.onClose();
                  }}
                >
                  {t('Готово')}
                </Primary>
              </>
            ) : null}

            {step === 'failed' ? (
              <>
                <Title c={c}>{t('Модуль не найден')}</Title>
                {message ? <Text style={[styles.text, { color: c.foreground }]}>{message}</Text> : null}
                <Steps
                  items={[
                    t('Светодиод горит постоянно — модуль в сети: проверьте, что телефон в той же Wi‑Fi сети, и повторите поиск.'),
                    t('Мигает 1 раз в секунду — модуль не может подключиться к роутеру: неверный пароль или сеть 5 ГГц. Сбросьте модуль и настройте заново.'),
                    t('Мигает 2 раза в секунду — модуль не видит приточку: проверьте провод к вентустановке.'),
                  ]}
                />
                <Primary onPress={() => go('search')}>{t('Искать снова')}</Primary>
                <Secondary c={c} onPress={() => go('reset')}>
                  {t('Настроить модуль заново')}
                </Secondary>
              </>
            ) : null}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

function Title({ c, children }: { c: ReturnType<typeof useColors>; children: ReactNode }) {
  return (
    <Text style={[styles.title, { color: c.foreground }]} accessibilityRole="header">
      {children}
    </Text>
  );
}

function Steps({ items }: { items: string[] }) {
  const c = useColors();
  return (
    <Card style={styles.steps}>
      {items.map((t, i) => (
        <View key={i} style={styles.stepRow}>
          <View style={[styles.stepNum, { backgroundColor: c.cardRaised, borderColor: c.border }]}>
            <Text style={[styles.stepNumText, { color: c.foreground }]}>{i + 1}</Text>
          </View>
          <Text style={[styles.text, styles.stepText, { color: c.foreground }]}>{t}</Text>
        </View>
      ))}
    </Card>
  );
}

type TimelineState = 'todo' | 'active' | 'action' | 'done';

function Timeline({ items }: { items: { label: string; hint?: string; state: TimelineState }[] }) {
  const c = useColors();
  const look: Record<TimelineState, { icon: IconName; color: string }> = {
    done: { icon: 'check-circle', color: c.accent },
    active: { icon: 'progress-clock', color: c.foreground },
    action: { icon: 'gesture-tap', color: c.warning },
    todo: { icon: 'circle-outline', color: c.muted },
  };
  return (
    <Card style={styles.steps}>
      {items.map((it) => {
        const l = look[it.state];
        const suffix =
          it.state === 'done'
            ? t('готово')
            : it.state === 'action'
              ? t('требуется ваше действие')
              : it.state === 'active'
                ? t('выполняется')
                : '';
        const label = suffix ? `${it.label}, ${suffix}` : it.label;
        return (
          <View key={it.label} style={styles.stepRow} accessible accessibilityLabel={label}>
            {it.state === 'active' ? (
              <ActivityIndicator color={l.color} style={styles.timelineIcon} />
            ) : (
              <MaterialCommunityIcons name={l.icon} size={icon.md} color={l.color} style={styles.timelineIcon} />
            )}
            <View style={styles.stepText}>
              <Text
                style={[
                  styles.text,
                  { color: it.state === 'todo' ? c.muted : c.foreground },
                  it.state === 'action' && { fontFamily: font.semibold },
                ]}
              >
                {it.label}
              </Text>
              {it.hint ? <Text style={[styles.noteText, { color: c.muted }]}>{it.hint}</Text> : null}
            </View>
          </View>
        );
      })}
    </Card>
  );
}

function Note(props: { c: ReturnType<typeof useColors>; icon: IconName; color?: string; children: ReactNode }) {
  return (
    <View style={[styles.note, { backgroundColor: props.c.card, borderColor: props.c.border }]}>
      <MaterialCommunityIcons name={props.icon} size={icon.sm} color={props.color ?? props.c.muted} />
      <Text style={[styles.noteText, { color: props.c.foreground }]}>{props.children}</Text>
    </View>
  );
}

function Waiting({ c, text }: { c: ReturnType<typeof useColors>; text: string }) {
  return (
    <View style={styles.waiting} accessibilityLiveRegion="polite">
      <ActivityIndicator color={c.muted} />
      <Text style={[styles.text, { color: c.muted }]}>{text}</Text>
    </View>
  );
}

function Field(props: { c: ReturnType<typeof useColors>; label: string; nativeID: string; children: ReactNode }) {
  return (
    <View style={styles.field}>
      <Text nativeID={props.nativeID} style={[styles.label, { color: props.c.foreground }]}>
        {props.label}
      </Text>
      {props.children}
    </View>
  );
}

function Option(props: { icon: IconName; title: string; text: string; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${props.title}. ${props.text}`}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.option,
        { backgroundColor: pressed ? c.cardRaised : c.card, borderColor: c.border },
      ]}
    >
      <View style={[styles.optionIcon, { backgroundColor: c.cardRaised }]}>
        <MaterialCommunityIcons name={props.icon} size={icon.lg} color={c.accent} />
      </View>
      <View style={styles.optionText}>
        <Text style={[styles.optionTitle, { color: c.foreground }]}>{props.title}</Text>
        <Text style={[styles.noteText, { color: c.muted }]}>{props.text}</Text>
      </View>
      <MaterialCommunityIcons name="chevron-right" size={icon.md} color={c.muted} />
    </Pressable>
  );
}

function Primary({ onPress, children }: { onPress: () => void; children: ReactNode }) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.primary, { backgroundColor: c.accent, opacity: pressed ? 0.85 : 1 }]}
    >
      <Text style={[styles.primaryText, { color: c.onAccent }]}>{children}</Text>
    </Pressable>
  );
}

function Secondary(props: { c: ReturnType<typeof useColors>; onPress: () => void; busy?: boolean; children: ReactNode }) {
  const { c } = props;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy: !!props.busy, disabled: !!props.busy }}
      disabled={props.busy}
      onPress={props.onPress}
      style={({ pressed }) => [styles.primary, styles.secondary, { borderColor: c.border, opacity: pressed ? 0.7 : 1 }]}
    >
      {props.busy ? (
        <ActivityIndicator color={c.foreground} />
      ) : (
        <Text style={[styles.primaryText, { color: c.foreground }]}>{props.children}</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: space.md },
  headerTitle: { fontFamily: font.semibold, fontSize: 17 },
  headerAction: { fontFamily: font.medium, fontSize: 17, minWidth: 72 },
  headerSpacer: { minWidth: 72 },
  body: { padding: space.md, gap: space.md, paddingBottom: space.xl },
  title: { fontFamily: font.bold, fontSize: 26, letterSpacing: -0.3 },
  text: { fontFamily: font.regular, fontSize: 15, lineHeight: 22 },
  label: { fontFamily: font.medium, fontSize: 15 },
  error: { fontFamily: font.regular, fontSize: 14, lineHeight: 20 },
  debug: { fontFamily: font.regular, fontSize: 13, lineHeight: 18 },
  callout: { borderWidth: 1.5, borderRadius: radius.lg, padding: space.md, gap: space.sm },
  calloutHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  calloutTitle: { flex: 1, fontFamily: font.bold, fontSize: 20 },
  timelineIcon: { width: 24, height: 24 },
  steps: { gap: space.md },
  stepRow: { flexDirection: 'row', gap: space.md - 4, alignItems: 'flex-start' },
  stepNum: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepNumText: { fontFamily: font.semibold, fontSize: 14 },
  stepText: { flex: 1 },
  note: {
    flexDirection: 'row',
    gap: space.sm,
    padding: space.md - 4,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  noteText: { flex: 1, fontFamily: font.regular, fontSize: 14, lineHeight: 20 },
  waiting: { flexDirection: 'row', alignItems: 'center', gap: space.md - 4, paddingVertical: space.sm },
  field: { gap: space.sm },
  input: {
    fontFamily: font.medium,
    fontSize: 17,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    minHeight: 52,
  },
  inputWithButton: { paddingRight: 52 },
  eye: { position: 'absolute', right: 4, top: 4, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md - 4,
    padding: space.md,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  optionIcon: { width: 48, height: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  optionText: { flex: 1, gap: 2 },
  optionTitle: { fontFamily: font.semibold, fontSize: 17 },
  progressTrack: { height: 8, borderRadius: 4, overflow: 'hidden', flexDirection: 'row' },
  progressFill: { borderRadius: 4 },
  hero: { alignItems: 'center', gap: space.sm, paddingVertical: space.lg },
  primary: { minHeight: 54, borderRadius: radius.md + 2, alignItems: 'center', justifyContent: 'center', marginTop: space.sm },
  primaryText: { fontFamily: font.semibold, fontSize: 17 },
  secondary: { borderWidth: 1, marginTop: 0 },
});
