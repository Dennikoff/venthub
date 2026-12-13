import TcpSocket from 'react-native-tcp-socket';
import type { Connector } from '../devices/ventcontrol/client';

/** TCP connector backed by react-native-tcp-socket (requires a development build). */
export const rnTcpConnector: Connector = (host, port, connectTimeoutMs = 3000) =>
  new Promise((resolve, reject) => {
    let opened = false;
    const socket = TcpSocket.createConnection(
      { host, port, interface: 'wifi', connectTimeout: connectTimeoutMs },
      () => {
        opened = true;
        resolve({
          write: (bytes) => {
            socket.write(bytes);
          },
          onData: (cb) => {
            socket.on('data', (data) => {
              cb(typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data));
            });
          },
          onClose: (cb) => {
            socket.on('close', () => cb());
          },
          close: () => {
            socket.destroy();
          },
        });
      },
    );
    socket.on('error', (err) => {
      if (!opened) {
        socket.destroy();
        reject(err);
      }
    });
  });
