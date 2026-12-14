import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { t } from '../../i18n';
import { connectorFor } from '../../transport';
import { VentControlClient } from './client';
import { pushSample, timeAverage, type Sample } from './average';
import type { VentStatus } from './protocol';

const POLL_MS = 1500;

/** 'none' = no module configured yet. */
export type Connection = 'none' | 'connecting' | 'online' | 'offline';

/**
 * Polls the unit while the app is in the foreground and exposes commands.
 * Mount with `key={host}` so state resets when the host changes. `paused` stops polling
 * (used while the remote panel is open).
 */
export function useVentControl(host: string, paused = false) {
  const pausedRef = useRef(paused);
  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);
  const [status, setStatus] = useState<VentStatus | null>(null);
  const [connection, setConnection] = useState<Connection>(host ? 'connecting' : 'none');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const clientRef = useRef<VentControlClient | null>(null);
  const heaterSamples = useRef<Sample[]>([]);
  const kwSamples = useRef<Sample[]>([]);
  const [heaterAvg, setHeaterAvg] = useState<number | null>(null);
  const [heaterKwAvg, setHeaterKwAvg] = useState<number | null>(null);

  const refresh = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;
    try {
      const s = await client.status();
      if (clientRef.current !== client) return;
      const now = Date.now();
      heaterSamples.current = pushSample(heaterSamples.current, { t: now, v: s.heaterPercent });
      setHeaterAvg(timeAverage(heaterSamples.current, now));
      // kW × 1000 so the integer average keeps watt precision
      kwSamples.current = pushSample(kwSamples.current, { t: now, v: s.heaterKw * 1000 });
      const w = timeAverage(kwSamples.current, now);
      setHeaterKwAvg(w === null ? null : w / 1000);
      setStatus(s);
      setConnection('online');
      setError(null);
    } catch (e) {
      if (clientRef.current !== client) return;
      setConnection('offline');
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    if (!host) return;
    const client = new VentControlClient(connectorFor(host), host);
    clientRef.current = client;

    let timer: ReturnType<typeof setTimeout> | undefined;
    let active = AppState.currentState === 'active';
    const loop = async () => {
      if (!active || clientRef.current !== client) return;
      // the remote panel owns the module while it is open (Modbus gets «busy» replies)
      if (!pausedRef.current) await refresh();
      timer = setTimeout(loop, POLL_MS);
    };
    loop();

    const sub = AppState.addEventListener('change', (next) => {
      const nowActive = next === 'active';
      if (nowActive && !active) {
        active = true;
        loop();
      } else if (!nowActive) {
        active = false;
        clearTimeout(timer);
      }
    });

    return () => {
      sub.remove();
      clearTimeout(timer);
      clientRef.current = null;
      client.close();
    };
  }, [host, refresh]);

  const run = useCallback(
    async (action: (c: VentControlClient) => Promise<unknown>) => {
      const client = clientRef.current;
      if (!client) return;
      setBusy(true);
      try {
        await action(client);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        await refresh();
        setBusy(false);
      }
    },
    [refresh],
  );

  /** Direct access for features with their own state (schedule). */
  const withClient = useCallback(<T,>(fn: (c: VentControlClient) => Promise<T>): Promise<T> => {
    const client = clientRef.current;
    if (!client) return Promise.reject(new Error(t('Нет подключения')));
    return fn(client);
  }, []);

  return {
    withClient,
    status,
    /** Heater power averaged over the last minute, % (null until ~5 s of data). */
    heaterAvg,
    /** Heater electric power averaged over the last minute, kW. */
    heaterKwAvg,
    connection,
    error,
    busy,
    togglePower: () => run((c) => (status?.isOn ? c.stop() : c.start())),
    /** Command 3 doubles as «выход из аварийного режима». */
    resetAlarm: () => run((c) => c.stop()),
    setSpeed: (v: number) => run((c) => c.setSpeed(v, status?.maxSpeed)),
    setTemperature: (v: number) => run((c) => c.setTemperature(v)),
  };
}
