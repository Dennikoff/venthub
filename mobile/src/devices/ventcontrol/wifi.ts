/**
 * Wi‑Fi settings of the VentControl module (see /docs/ventcontrol-protocol.md).
 * Plain ASCII/UTF‑8 text on the same TCP port 502, *without* the 8‑byte prefix.
 *
 *   query:  "WF?\0"              → "WF,2,VentControl,,1,0,,"   (access point mode)
 *                                 → "WF,L"                      (client mode: settings locked,
 *                                                                 reset the module to change them)
 *   set:    "WF,1,<ssid>,<pass>,0,0,,,"  (no reply; module reboots into the new mode)
 *   reset:  "WF,2,VentControl,,1,0,,,"   (no reply; back to the open "VentControl" access point)
 *
 * Fields: mode (1 = client, 2 = access point), ssid, password, channel, encryption,
 * device password, …
 */

export const AP_HOST = '192.168.4.1';
export const AP_SSID = 'VentControl';

export type WifiMode = 'client' | 'ap';

const LOCKED = 'WF,L';

export interface WifiSettings {
  /** 'locked' = already configured as a client; settings are hidden until RESET. */
  mode: WifiMode | 'locked' | 'unknown';
  ssid: string;
  /** Present only in AP mode; the module does not reveal the client password. */
  channel: number | null;
  encryption: number | null;
}

const QUERY = Uint8Array.from([0x57, 0x46, 0x3f, 0x00]); // "WF?\0"
const REPLY_FIELDS = 8;

export const wifiQuery = () => QUERY;

/** Complete once all fields of the reply have arrived. */
export function wifiReplyLength(buf: Uint8Array): number | null {
  if (buf.length === LOCKED.length && new TextDecoder().decode(buf) === LOCKED) return buf.length;
  let commas = 0;
  for (const b of buf) if (b === 0x2c) commas++;
  return commas >= REPLY_FIELDS - 1 ? buf.length : null;
}

export function parseWifiReply(frame: Uint8Array): WifiSettings {
  const text = new TextDecoder().decode(frame).replace(/\0+$/, '');
  const f = text.split(',');
  if (f[0] !== 'WF') throw new Error(`Unexpected Wi‑Fi reply: ${text.slice(0, 20)}`);
  if (text === LOCKED) return { mode: 'locked', ssid: '', channel: null, encryption: null };
  return {
    mode: f[1] === '1' ? 'client' : f[1] === '2' ? 'ap' : 'unknown',
    ssid: f[2] ?? '',
    channel: f[4] ? Number(f[4]) : null,
    encryption: f[5] ? Number(f[5]) : null,
  };
}

export type CredentialsError = 'ssid-empty' | 'ssid-long' | 'comma' | 'password-length';

/** The command is comma‑separated with no escaping, so commas cannot be sent. */
export function validateCredentials(ssid: string, password: string): CredentialsError | null {
  if (!ssid.trim()) return 'ssid-empty';
  if (new TextEncoder().encode(ssid).length > 32) return 'ssid-long';
  if (ssid.includes(',') || password.includes(',')) return 'comma';
  if (password.length > 0 && (password.length < 8 || password.length > 63)) return 'password-length';
  return null;
}

/** Switch the module to client mode on the given home network. */
export function clientModeCommand(ssid: string, password: string): Uint8Array {
  const err = validateCredentials(ssid, password);
  if (err) throw new Error(`Invalid credentials: ${err}`);
  return new TextEncoder().encode(`WF,1,${ssid},${password},0,0,,,`);
}

/** Back to the factory open access point — the RESET button, but remotely. */
export function accessPointCommand(): Uint8Array {
  return new TextEncoder().encode(`WF,2,${AP_SSID},,1,0,,,`);
}
