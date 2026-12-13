import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState } from 'react';

/**
 * The controller has no airflow sensor. The user enters the unit's rated airflow at 100 %
 * (from its passport) and we estimate the current one as rated × speed — the fan affinity
 * law (Q ∝ n) for an unchanged duct network.
 */
export function estimateAirflow(ratedAt100: number | null, speedPercent: number): number | null {
  if (!ratedAt100 || ratedAt100 <= 0) return null;
  return Math.round((ratedAt100 * speedPercent) / 100 / 5) * 5;
}

export function useAirflowSetting(host: string) {
  const key = `ventcontrol.ratedAirflow.${host}`;
  const [rated, setRated] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem(key)
      .then((v) => !cancelled && setRated(v ? Number(v) || null : null))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [key]);

  const save = useCallback(
    (v: number | null) => {
      setRated(v);
      (v ? AsyncStorage.setItem(key, String(v)) : AsyncStorage.removeItem(key)).catch(() => undefined);
    },
    [key],
  );

  return { rated, save };
}
