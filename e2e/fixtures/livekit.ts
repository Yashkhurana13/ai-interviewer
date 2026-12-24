import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { setTimeout as pollDelay } from 'node:timers/promises';
import { AgentDispatchClient, RoomServiceClient } from 'livekit-server-sdk';
import { freePort } from './app.mjs';

async function freeUdpPort() {
  const socket = createSocket('udp4');
  socket.bind(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise<void>(resolve => socket.close(() => resolve()));
  return port;
}

// A real local LiveKit server with the checked-in settings (same version as docker-compose.yml).
// Only the ports and the throwaway keys differ, so parallel workers do not collide.
export async function livekitServer() {
  const name = `proto-livekit-${randomUUID()}`, key = `test-${randomUUID()}`, secret = randomUUID() + randomUUID();
  const signal = await freePort(), tcp = await freePort(), udp = await freeUdpPort();
  execFileSync('docker', ['run', '--detach', '--rm', '--name', name,
    // ops/livekit.yaml names a webhook address, and LiveKit will not start without the key that signs for it.
    '-e', `LIVEKIT_KEYS=${key}: ${secret}`, '-e', `LIVEKIT_WEBHOOK_API_KEY=${key}`, '-e', `LIVEKIT_CONFIG=${readFileSync('ops/livekit.yaml', 'utf8')}`,
    '-p', `127.0.0.1:${signal}:7880`, '-p', `127.0.0.1:${tcp}:${tcp}`, '-p', `127.0.0.1:${udp}:${udp}/udp`,
    'livekit/livekit-server:v1.14.1', '--node-ip', '127.0.0.1', '--rtc.tcp_port', String(tcp), '--udp-port', String(udp)], { stdio: 'pipe' });
  const dispose = () => { execFileSync('docker', ['stop', name], { stdio: 'pipe' }); };
  try {
    const deadline = Date.now() + 60000;
    for (;;) {
      try { if ((await fetch(`http://127.0.0.1:${signal}`, { signal: AbortSignal.timeout(1000) })).ok) break; } catch { /* bounded readiness */ }
      if (Date.now() >= deadline) throw new Error('LiveKit did not become ready.');
      await pollDelay(100);
    }
  } catch (error) { dispose(); throw error; }
  const url = `ws://127.0.0.1:${signal}`;
  return { key, secret, env: { LIVEKIT_URL: url, LIVEKIT_API_KEY: key, LIVEKIT_API_SECRET: secret },
    rooms: new RoomServiceClient(url, key, secret), dispatches: new AgentDispatchClient(url, key, secret), dispose,
    logs: () => execFileSync('docker', ['logs', name], { encoding: 'utf8', stdio: 'pipe' }) };
}
