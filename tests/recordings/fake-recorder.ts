import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';

// LiveKit's Egress service needs a headless browser and Redis, so these tests stand in for its API,
// which is the storage-side boundary the recordings module calls. The tests also send the join
// reports themselves, so "who is in the room" is answered here too. Every other call goes to the
// real LiveKit server.
export type FakeEgress = { egressId: string; roomName: string; identity: string; filepath: string; manifest: boolean;
  status: string; bytes: number; times?: [string, string] };

export async function fakeRecorder(livekitUrl: string) {
  const egresses: FakeEgress[] = [];
  // Identity to the id of the connection it has now.
  const present = new Map<string, string>();
  const nanoseconds = (time: string) => String(BigInt(Date.parse(time)) * 1_000_000n);
  const egressInfo = (item: FakeEgress) => ({ egressId: item.egressId, roomName: item.roomName, status: item.status,
    // A failed egress has no file result, only the times of the egress itself.
    ...(item.status === 'EGRESS_FAILED' && item.times ? { startedAt: nanoseconds(item.times[0]), endedAt: nanoseconds(item.times[1]) } : {}),
    participant: { roomName: item.roomName, identity: item.identity, fileOutputs: [{ filepath: item.filepath }] },
    fileResults: item.status === 'EGRESS_COMPLETE' && item.times ? [{ filename: item.filepath, size: String(item.bytes),
      startedAt: nanoseconds(item.times[0]), endedAt: nanoseconds(item.times[1]) }] : [] });
  const server = createServer(async (request, response) => {
    let body = ''; for await (const chunk of request) body += chunk;
    const reply = (data: unknown, status = 200) => { response.statusCode = status; response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(data)); };
    if (request.url === '/twirp/livekit.Egress/StartParticipantEgress') {
      const { roomName, identity, fileOutputs } = JSON.parse(body);
      egresses.push({ egressId: `EG_${randomUUID()}`, roomName, identity, filepath: fileOutputs[0].filepath, manifest: !fileOutputs[0].disableManifest, status: 'EGRESS_ACTIVE', bytes: 0 });
      return reply(egressInfo(egresses.at(-1)!));
    }
    if (request.url === '/twirp/livekit.Egress/ListEgress') return reply({ items: egresses.filter(item => item.roomName === JSON.parse(body).roomName).map(egressInfo) });
    if (request.url === '/twirp/livekit.RoomService/GetParticipant') {
      const { identity } = JSON.parse(body), sid = present.get(identity);
      return sid ? reply({ sid, identity }) : reply({ code: 'not_found', msg: 'participant does not exist' }, 404);
    }
    const forwarded = await fetch(livekitUrl.replace('ws:', 'http:') + request.url, { method: 'POST', body,
      headers: { 'Content-Type': request.headers['content-type']!, Authorization: request.headers.authorization! } });
    response.statusCode = forwarded.status; response.setHeader('Content-Type', forwarded.headers.get('content-type') ?? 'application/json');
    response.end(await forwarded.text());
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('No recorder address');
  return { egresses, present, egressInfo, url: `ws://127.0.0.1:${address.port}`,
    close: async () => { server.closeAllConnections(); if (server.listening) await new Promise<void>(resolve => server.close(() => resolve())); } };
}
