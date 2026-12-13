import { VentControlClient, modbus, type Connector } from './client';
import { DEFAULT_PORT, HOLDING_BLOCK, readHolding } from './protocol';
import { AP_HOST } from './wifi';

/** True if `host` answers our Modbus framing like a VentControl module. */
export async function probe(connector: Connector, host: string, timeoutMs = 1200): Promise<boolean> {
  const c = new VentControlClient(connector, host, DEFAULT_PORT, timeoutMs);
  try {
    const regs = await c.exchange({
      ...modbus(readHolding(HOLDING_BLOCK.addr, HOLDING_BLOCK.count)),
      retry: false,
    });
    return regs.length === HOLDING_BLOCK.count;
  } catch {
    return false;
  } finally {
    c.close();
  }
}

/** "192.168.1.57" → "192.168.1"; null for anything that is not IPv4. */
export function subnetOf(ip: string | null | undefined): string | null {
  const m = ip?.match(/^(\d+\.\d+\.\d+)\.\d+$/);
  if (!m || ip?.startsWith('0.')) return null;
  return m[1];
}

export const isModuleApNetwork = (ip: string | null | undefined) => subnetOf(ip) === subnetOf(AP_HOST);

/**
 * Scans a /24 for VentControl modules. `preferred` hosts (e.g. the last known IP)
 * are checked first so a module that kept its address is found instantly.
 */
export async function scanSubnet(
  connector: Connector,
  subnet: string,
  opts: {
    preferred?: string[];
    concurrency?: number;
    timeoutMs?: number;
    onProgress?: (done: number, total: number) => void;
    signal?: { cancelled: boolean };
  } = {},
): Promise<string[]> {
  const { concurrency = 24, timeoutMs = 900, onProgress, signal } = opts;
  const preferred = (opts.preferred ?? []).filter((h) => subnetOf(h) === subnet);
  for (const h of preferred) {
    if (await probe(connector, h, 2000)) return [h];
  }
  const hosts = Array.from({ length: 254 }, (_, i) => `${subnet}.${i + 1}`).filter(
    (h) => !preferred.includes(h),
  );
  const found: string[] = [];
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < hosts.length && !signal?.cancelled) {
      const host = hosts[next++];
      if (await probe(connector, host, timeoutMs)) found.push(host);
      onProgress?.(++done, hosts.length);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  return found.sort((a, b) => Number(a.split('.')[3]) - Number(b.split('.')[3]));
}
