import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { connectorFor } from '../../transport';
import { VentControlClient } from './client';
import type { VentStatus } from './protocol';

const POLL_MS = 1500;

/** 'none' = no module configured yet. */
export type Connection = 'none' | 'connecting' | 'online' | 'offline';

/**
 * Polls the unit while the app is in the foreground and exposes commands.
 * Mount with `key={host}` so state resets when the host changes.
 */
export function useVentControl(host: string) {
  const [status, setStatus] = useState<VentStatus | null>(null);
  const [connection, setConnection] = useState<Connection>(host ? 'connecting' : 'none');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const clientRef = useRef<VentControlClient | null>(null);

  const refresh = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;
    try {
      const s = await client.status();
      if (clientRef.current !== client) return;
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
      await refresh();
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
    if (!client) return Promise.reject(new Error('Нет подключения'));
    return fn(client);
  }, []);

  return {
    withClient,
    status,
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
