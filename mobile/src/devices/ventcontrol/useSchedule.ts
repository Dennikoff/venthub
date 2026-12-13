import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState } from 'react';
import type { VentControlClient } from './client';
import { disabledCopy, hasActiveEvents, type Schedule } from './schedule';

type WithClient = <T>(fn: (c: VentControlClient) => Promise<T>) => Promise<T>;

/**
 * Controller schedule with a master on/off switch.
 *
 * The controller has no "schedule enabled" flag, so "off" = all actions written as
 * "none" (times kept) while the real schedule is kept on the phone. "On" writes it back.
 * While off, edits go to the saved copy.
 */
export function useSchedule(host: string, withClient: WithClient) {
  const key = `ventcontrol.scheduleBackup.${host}`;
  const [device, setDevice] = useState<Schedule | null>(null);
  const [backup, setBackup] = useState<Schedule | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const enabled = device ? hasActiveEvents(device) : false;
  /** What the user sees and edits. */
  const schedule = enabled ? device : (backup ?? device);

  /** Reads controller + saved copy; state is applied by the caller's `.then`. */
  const fetchState = useCallback(async () => {
    const [dev, saved] = await Promise.all([
      withClient((c) => c.readSchedule()),
      AsyncStorage.getItem(key).then((s) => (s ? (JSON.parse(s) as Schedule) : null)),
    ]);
    if (hasActiveEvents(dev) && saved) {
      // Schedule was re-enabled elsewhere (e.g. official app): the saved copy is stale.
      await AsyncStorage.removeItem(key);
      return { dev, saved: null };
    }
    return { dev, saved };
  }, [key, withClient]);

  const load = useCallback(
    () =>
      fetchState().then(
        ({ dev, saved }) => {
          setDevice(dev);
          setBackup(saved);
          setError(null);
          setLoading(false);
        },
        (e: Error) => {
          setError(e.message);
          setLoading(false);
        },
      ),
    [fetchState],
  );

  useEffect(() => {
    let cancelled = false;
    fetchState().then(
      ({ dev, saved }) => {
        if (cancelled) return;
        setDevice(dev);
        setBackup(saved);
        setError(null);
        setLoading(false);
      },
      (e: Error) => {
        if (cancelled) return;
        setError(e.message);
        setLoading(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [fetchState]);

  const guarded = async (fn: () => Promise<void>) => {
    setSaving(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
      throw e;
    } finally {
      setSaving(false);
    }
  };

  const setEnabled = (on: boolean) =>
    guarded(async () => {
      if (!device) return;
      if (!on && enabled) {
        await AsyncStorage.setItem(key, JSON.stringify(device));
        setBackup(device);
        setDevice(await withClient((c) => c.writeSchedule(disabledCopy(device))));
      } else if (on && !enabled && backup) {
        setDevice(await withClient((c) => c.writeSchedule(backup)));
        await AsyncStorage.removeItem(key);
        setBackup(null);
      }
    });

  const save = (next: Schedule) =>
    guarded(async () => {
      if (enabled || !backup) {
        setDevice(await withClient((c) => c.writeSchedule(next)));
      } else {
        await AsyncStorage.setItem(key, JSON.stringify(next));
        setBackup(next);
      }
    });

  return {
    schedule,
    enabled,
    /** Switch can be turned on only if there is something to restore. */
    canEnable: enabled || !!backup,
    loading,
    saving,
    error,
    reload: () => {
      setLoading(true);
      return load();
    },
    setEnabled,
    save,
  };
}
