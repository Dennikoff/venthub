/// <reference types="node" />
// Dev tool: drive the real unit from a Mac with the same protocol code the app uses.
//   npm run vc -- 192.168.1.112                 status
//   npm run vc -- 192.168.1.112 start|stop
//   npm run vc -- 192.168.1.112 speed 60
//   npm run vc -- 192.168.1.112 temp 12
//   npm run vc -- 192.168.1.112 schedule
//   npm run vc -- 192.168.1.112 wifi | scan | scan-all | clock | sync-clock | alarms
import net from 'node:net';
import { Connector, VentControlClient } from '../src/devices/ventcontrol/client';
import { decodeAlarmArchive } from '../src/devices/ventcontrol/alarmArchive';
import { scanSubnet } from '../src/devices/ventcontrol/discovery';
import { DAY_NAMES, dayEvents, describeEvent, formatTime } from '../src/devices/ventcontrol/schedule';

const nodeConnector: Connector = (host, port, timeoutMs = 3000) =>
  new Promise((resolve, reject) => {
    const s = net.createConnection({ host, port, timeout: timeoutMs }, () => {
      s.setTimeout(0);
      s.off('error', reject);
      resolve({
        write: (b) => s.write(b),
        onData: (cb) => s.on('data', (d: Buffer) => cb(new Uint8Array(d))),
        onClose: (cb) => s.on('close', () => cb()),
        close: () => s.destroy(),
      });
    });
    s.once('error', reject);
    s.once('timeout', () => {
      s.destroy();
      reject(new Error('connect timeout'));
    });
  });

async function main() {
  const [host = '192.168.1.112', cmd, arg] = process.argv.slice(2);
  const vc = new VentControlClient(nodeConnector, host);
  try {
    if (cmd === 'alarms') {
      const log = decodeAlarmArchive((await vc.readRaw()).input);
      if (!log.length) console.log('архив аварий пуст');
      for (const e of log) console.log(e.at?.toLocaleString('ru-RU') ?? '—', ' ', e.text ?? `код ${e.code}`);
      return;
    }
    if (cmd === 'start') await vc.start();
    else if (cmd === 'stop') await vc.stop();
    else if (cmd === 'speed') await vc.setSpeed(Number(arg));
    else if (cmd === 'temp') await vc.setTemperature(Number(arg));
    else if (cmd === 'scan') {
      const subnet = host.split('.').slice(0, 3).join('.');
      console.log('found:', await scanSubnet(nodeConnector, subnet, { preferred: [host] }));
      return;
    } else if (cmd === 'scan-all') {
      const subnet = host.split('.').slice(0, 3).join('.');
      console.log('found:', await scanSubnet(nodeConnector, subnet));
      return;
    } else if (cmd === 'clock') {
      console.log('controller:', (await vc.readClock()).date?.toString());
      return;
    } else if (cmd === 'sync-clock') {
      console.log('before:', (await vc.readClock()).date?.toString());
      console.log('after: ', (await vc.setClock(new Date()))?.toString());
      return;
    } else if (cmd === 'wifi') {
      console.log(await vc.readWifi());
      return;
    } else if (cmd === 'schedule') {
      const s = await vc.readSchedule();
      s.forEach((day, i) =>
        console.log(
          DAY_NAMES[i],
          dayEvents(s, i).map((e) => `${formatTime(e)} ${describeEvent(e)}`).join(' | ') || '—',
        ),
      );
      return;
    } else if (cmd) throw new Error(`unknown command ${cmd}`);
    console.log(await vc.status());
  } finally {
    vc.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
