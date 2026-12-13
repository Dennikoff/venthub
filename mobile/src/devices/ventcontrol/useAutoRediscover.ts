import * as Network from 'expo-network';
import { useEffect, useRef, useState } from 'react';
import { rnTcpConnector } from '../../transport/rnTcp';
import { isModuleApNetwork, scanSubnet, subnetOf } from './discovery';
import { DEMO_HOST } from './simulator';
import type { Connection } from './useVentControl';

/** How long the saved address must stay silent before we look for the module elsewhere. */
const OFFLINE_GRACE_MS = 10_000;

/**
 * Routers may hand the module a new DHCP address (e.g. after a router reboot). When the
 * saved address stops answering, scan the phone's /24 once per outage and switch to the
 * module if exactly one is found at a different address.
 */
export function useAutoRediscover(host: string, connection: Connection, onFound: (host: string) => void) {
  const [searching, setSearching] = useState(false);
  const triedThisOutage = useRef(false);
  const onFoundRef = useRef(onFound);

  useEffect(() => {
    onFoundRef.current = onFound;
  }, [onFound]);

  useEffect(() => {
    if (connection === 'online') triedThisOutage.current = false;
    if (!host || host === DEMO_HOST || connection !== 'offline' || triedThisOutage.current) return;

    const sig = { cancelled: false };
    const timer = setTimeout(async () => {
      triedThisOutage.current = true;
      setSearching(true);
      try {
        const ip = await Network.getIpAddressAsync().catch(() => null);
        const subnet = subnetOf(ip);
        if (!subnet || isModuleApNetwork(ip)) return;
        const hosts = await scanSubnet(rnTcpConnector, subnet, { preferred: [host], signal: sig });
        if (!sig.cancelled && hosts.length === 1 && hosts[0] !== host) onFoundRef.current(hosts[0]);
      } finally {
        if (!sig.cancelled) setSearching(false);
      }
    }, OFFLINE_GRACE_MS);

    return () => {
      sig.cancelled = true;
      clearTimeout(timer);
    };
  }, [host, connection]);

  return searching;
}
