import {
  PlusJakartaSans_300Light,
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  useFonts,
} from '@expo-google-fonts/plus-jakarta-sans';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getLocales } from 'expo-localization';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { resolveLanguage, setLanguage, type LangPref } from './src/i18n';
import { useColors } from './src/ui/theme';
import { VentScreen } from './src/ui/VentScreen';

const HOST_KEY = 'ventcontrol.host';
/** The real module address is remembered while trying the demo, and restored on exit. */
const HOST_BEFORE_DEMO_KEY = 'ventcontrol.hostBeforeDemo';
const DEMO = 'demo';
const LANG_KEY = 'app.language';

export default function App() {
  const c = useColors();
  const [fontsLoaded] = useFonts({
    PlusJakartaSans_300Light,
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
  });
  /** undefined = still loading, '' = no module configured yet. */
  const [host, setHost] = useState<string | undefined>(undefined);
  const [langPref, setLangPref] = useState<LangPref>('system');
  const lang = resolveLanguage(langPref, getLocales()[0]?.languageCode);
  // Set before children render: every t() call reads it. The tree is keyed by `lang`.
  setLanguage(lang);

  useEffect(() => {
    AsyncStorage.getItem(LANG_KEY)
      .then((v) => (v === 'ru' || v === 'en' || v === 'system') && setLangPref(v))
      .catch(() => undefined);
  }, []);

  const changeLangPref = (p: LangPref) => {
    setLangPref(p);
    AsyncStorage.setItem(LANG_KEY, p).catch(() => undefined);
  };

  useEffect(() => {
    AsyncStorage.getItem(HOST_KEY)
      .then((h) => setHost(h ?? ''))
      .catch(() => setHost(''));
  }, []);

  const changeHost = async (h: string) => {
    let next = h;
    if (h === DEMO && host && host !== DEMO) {
      await AsyncStorage.setItem(HOST_BEFORE_DEMO_KEY, host).catch(() => undefined);
    } else if (host === DEMO && h === '') {
      next = (await AsyncStorage.getItem(HOST_BEFORE_DEMO_KEY).catch(() => null)) ?? '';
      AsyncStorage.removeItem(HOST_BEFORE_DEMO_KEY).catch(() => undefined);
    }
    setHost(next);
    AsyncStorage.setItem(HOST_KEY, next).catch(() => undefined);
  };

  return (
    <SafeAreaProvider>
      <StatusBar style="auto" />
      {fontsLoaded && host !== undefined ? (
        <VentScreen
          key={`${lang}:${host}`}
          host={host}
          onChangeHost={changeHost}
          langPref={langPref}
          onChangeLangPref={changeLangPref}
        />
      ) : (
        <View style={{ flex: 1, backgroundColor: c.background }} />
      )}
    </SafeAreaProvider>
  );
}
