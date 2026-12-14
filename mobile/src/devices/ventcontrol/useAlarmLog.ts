import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { VentStatus } from './protocol';

export interface AlarmEntry {
  text: string;
  /** ISO time on the phone when the alarm was first seen. */
  at: string;
}

const MAX_ENTRIES = 50;

/** Alarms currently reported by the controller (state code + filter/pump flags). */
export function activeAlarms(s: VentStatus | null): string[] {
  if (!s) return [];
  return [s.alarm, s.filterAlarm ? 'Авария фильтра' : null, s.pumpAlarm ? 'Авария насоса' : null].filter(
    (x): x is string => !!x,
  );
}

/**
 * Phone‑side log, in addition to the controller's own archive (alarmArchive.ts): it also
 * catches filter/pump flag alarms, which the archive does not record. Only while the app is open.
 */
export function useAlarmLog(host: string, status: VentStatus | null) {
  const key = `ventcontrol.alarmLog.${host}`;
  const [log, setLog] = useState<AlarmEntry[]>([]);
  const seen = useRef<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem(key)
      .then((v) => !cancelled && v && setLog(JSON.parse(v) as AlarmEntry[]))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [key]);

  const current = activeAlarms(status).join('\n');
  useEffect(() => {
    if (!host) return;
    const active = current ? current.split('\n') : [];
    const fresh = active.filter((a) => !seen.current.has(a));
    seen.current = new Set(active);
    if (!fresh.length) return;
    const at = new Date().toISOString();
    setLog((prev) => {
      const next = [...fresh.map((text) => ({ text, at })), ...prev].slice(0, MAX_ENTRIES);
      AsyncStorage.setItem(key, JSON.stringify(next)).catch(() => undefined);
      return next;
    });
  }, [current, host, key]);

  const clear = useCallback(() => {
    setLog([]);
    AsyncStorage.removeItem(key).catch(() => undefined);
  }, [key]);

  return { log, clear };
}
