import {
  PlusJakartaSans_300Light,
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  useFonts,
} from '@expo-google-fonts/plus-jakarta-sans';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useColors } from './src/ui/theme';
import { VentScreen } from './src/ui/VentScreen';

const HOST_KEY = 'ventcontrol.host';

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

  useEffect(() => {
    AsyncStorage.getItem(HOST_KEY)
      .then((h) => setHost(h ?? ''))
      .catch(() => setHost(''));
  }, []);

  const changeHost = (h: string) => {
    setHost(h);
    AsyncStorage.setItem(HOST_KEY, h).catch(() => undefined);
  };

  return (
    <SafeAreaProvider>
      <StatusBar style="auto" />
      {fontsLoaded && host !== undefined ? (
        <VentScreen key={host} host={host} onChangeHost={changeHost} />
      ) : (
        <View style={{ flex: 1, backgroundColor: c.background }} />
      )}
    </SafeAreaProvider>
  );
}
