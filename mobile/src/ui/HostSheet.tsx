import { useState } from 'react';
import { t, type LangPref } from '../i18n';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { tap, type IconName } from './components';
import { font, radius, space, useColors } from './theme';

const IP_RE = /^(\d{1,3}\.){3}\d{1,3}$/;

export function HostSheet(props: {
  visible: boolean;
  host: string;
  onClose: () => void;
  onSave: (h: string) => void;
  onSetup: (start: 'search' | 'reset') => void;
  onResetWifi: () => void;
  onPanel: () => void;
  onDemo: () => void;
  ratedAirflow: number | null;
  onSaveRatedAirflow: (v: number | null) => void;
  langPref: LangPref;
  onChangeLangPref: (p: LangPref) => void;
}) {
  const c = useColors();
  const [draft, setDraft] = useState(props.host);
  const [error, setError] = useState<string | null>(null);
  const [airflow, setAirflow] = useState('');
  const [airflowError, setAirflowError] = useState<string | null>(null);

  const save = () => {
    const h = draft.trim();
    const a = airflow.trim() ? Number(airflow.trim().replace(',', '.')) : null;
    if (a !== null && (!Number.isFinite(a) || a < 50 || a > 50_000)) {
      setAirflowError(t('Введите производительность от 50 до 50 000 м³/ч или оставьте пустым'));
      return;
    }
    props.onSaveRatedAirflow(a === null ? null : Math.round(a));
    if (h === 'demo') {
      tap();
      props.onSave(h);
      return;
    }
    if (!IP_RE.test(h) || h.split('.').some((p) => Number(p) > 255)) {
      setError(t('Введите IP‑адрес вида 192.168.1.112'));
      return;
    }
    tap();
    props.onSave(h);
  };

  return (
    <Modal
      visible={props.visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={props.onClose}
      onShow={() => {
        setDraft(props.host);
        setError(null);
        setAirflow(props.ratedAirflow ? String(props.ratedAirflow) : '');
        setAirflowError(null);
      }}
    >
      <SafeAreaView style={[styles.root, { backgroundColor: c.background }]} edges={['bottom']}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" onPress={props.onClose} hitSlop={12}>
            <Text style={[styles.headerAction, { color: c.muted }]}>{t('Отмена')}</Text>
          </Pressable>
          <Text style={[styles.headerTitle, { color: c.foreground }]} accessibilityRole="header">
            {t('Модуль Wi‑Fi')}
          </Text>
          <Pressable accessibilityRole="button" onPress={save} hitSlop={12}>
            <Text style={[styles.headerAction, { color: c.accent, fontFamily: font.semibold }]}>{t('Готово')}</Text>
          </Pressable>
        </View>

        <View style={styles.body}>
          <Text nativeID="hostLabel" style={[styles.label, { color: c.foreground }]}>
            {t('IP‑адрес модуля')}
          </Text>
          <TextInput
            accessibilityLabelledBy="hostLabel"
            value={draft}
            onChangeText={(t) => {
              setDraft(t);
              setError(null);
            }}
            onSubmitEditing={save}
            keyboardType="decimal-pad"
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="192.168.1.112"
            placeholderTextColor={c.muted}
            style={[
              styles.input,
              { color: c.foreground, backgroundColor: c.card, borderColor: error ? c.danger : c.border },
            ]}
          />
          {error ? (
            <Text style={[styles.help, { color: c.danger }]} accessibilityLiveRegion="polite">
              {error}
            </Text>
          ) : (
            <Text style={[styles.help, { color: c.muted }]}>
              {t('Адрес модуля VentControl в домашней сети. Его можно посмотреть в настройках роутера.')}
            </Text>
          )}

          <Text nativeID="airflowLabel" style={[styles.label, styles.fieldGap, { color: c.foreground }]}>
            {t('Производительность установки на 100 %, м³/ч')}
          </Text>
          <TextInput
            accessibilityLabelledBy="airflowLabel"
            value={airflow}
            onChangeText={(t) => {
              setAirflow(t);
              setAirflowError(null);
            }}
            onSubmitEditing={save}
            keyboardType="number-pad"
            placeholder={t('например, 500')}
            placeholderTextColor={c.muted}
            style={[
              styles.input,
              { color: c.foreground, backgroundColor: c.card, borderColor: airflowError ? c.danger : c.border },
            ]}
          />
          <Text style={[styles.help, { color: airflowError ? c.danger : c.muted }]}>
            {airflowError ??
              t('Из паспорта вентустановки. Контроллер не измеряет расход воздуха, поэтому приложение оценивает его по скорости вентилятора.')}
          </Text>

          <Text style={[styles.label, styles.fieldGap, { color: c.foreground }]}>{t('Язык')} · Language</Text>
          <View style={[styles.segment, { borderColor: c.border, backgroundColor: c.card }]} accessibilityRole="radiogroup">
            {(
              [
                ['system', t('Как в системе')],
                ['ru', 'Русский'],
                ['en', 'English'],
              ] as [LangPref, string][]
            ).map(([value, label]) => {
              const selected = props.langPref === value;
              return (
                <Pressable
                  key={value}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    tap();
                    if (!selected) props.onChangeLangPref(value);
                  }}
                  style={[styles.segmentItem, selected && { backgroundColor: c.accent }]}
                >
                  <Text style={[styles.segmentText, { color: selected ? c.onAccent : c.foreground }]}>{label}</Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.actions}>
            <SheetAction c={c} icon="magnify" label={t('Найти модуль в сети')} onPress={() => props.onSetup('search')} />
            <SheetAction c={c} icon="wifi-plus" label={t('Подключить новый модуль')} onPress={() => props.onSetup('reset')} />
            <SheetAction c={c} icon="remote" label={t('Пульт контроллера')} onPress={props.onPanel} />
            <SheetAction c={c} icon="test-tube" label={t('Демо‑режим')} onPress={props.onDemo} />
            <SheetAction c={c} icon="wifi-refresh" label={t('Сбросить Wi‑Fi модуля')} danger onPress={props.onResetWifi} />
          </View>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

function SheetAction(props: {
  c: ReturnType<typeof useColors>;
  icon: IconName;
  label: string;
  danger?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        tap();
        props.onPress();
      }}
      style={({ pressed }) => [
        styles.action,
        { backgroundColor: pressed ? props.c.cardRaised : props.c.card, borderColor: props.c.border },
      ]}
    >
      <MaterialCommunityIcons name={props.icon} size={24} color={props.danger ? props.c.danger : props.c.accent} />
      <Text style={[styles.actionText, { color: props.danger ? props.c.danger : props.c.foreground }]}>
        {props.label}
      </Text>
      <MaterialCommunityIcons name="chevron-right" size={24} color={props.c.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  segment: { flexDirection: 'row', borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.md, padding: 3, gap: 3 },
  segmentItem: { flex: 1, minHeight: 44, borderRadius: radius.md - 3, alignItems: 'center', justifyContent: 'center' },
  segmentText: { fontFamily: font.semibold, fontSize: 14 },
  fieldGap: { marginTop: space.md },
  actions: { marginTop: space.lg, gap: space.sm },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md - 4,
    minHeight: 56,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  actionText: { flex: 1, fontFamily: font.medium, fontSize: 16 },
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.md,
    paddingVertical: space.md,
  },
  headerTitle: { fontFamily: font.semibold, fontSize: 17 },
  headerAction: { fontFamily: font.medium, fontSize: 17, minWidth: 64 },
  body: { padding: space.md, gap: space.sm },
  label: { fontFamily: font.medium, fontSize: 15 },
  input: {
    fontFamily: font.medium,
    fontSize: 20,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.md - 2,
    fontVariant: ['tabular-nums'],
  },
  help: { fontFamily: font.regular, fontSize: 14, lineHeight: 20 },
});
