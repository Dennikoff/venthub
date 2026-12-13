import type { Connector } from '../devices/ventcontrol/client';
import { DEMO_HOST, demoConnector } from '../devices/ventcontrol/simulator';
import { rnTcpConnector } from './rnTcp';

/** Real TCP for module addresses, the in‑memory simulator for demo mode. */
export const connectorFor = (host: string): Connector => (host === DEMO_HOST ? demoConnector : rnTcpConnector);
