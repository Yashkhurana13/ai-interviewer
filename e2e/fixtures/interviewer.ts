import type { Browser } from '@playwright/test';
import { AccessToken } from 'livekit-server-sdk';
import type { livekitServer } from './livekit';

// Stands in for the interviewer agent, which does not exist yet: a real LiveKit participant of the
// agent kind that speaks a tone and keeps what the candidate's buttons send it.
export async function standInInterviewer(browser: Browser, baseURL: string, livekit: Awaited<ReturnType<typeof livekitServer>>, room: string) {
  const token = new AccessToken(livekit.key, livekit.secret, { identity: 'agent-stand-in', ttl: 600 });
  token.kind = 'agent';
  token.attributes = { 'lk.agent.state': 'listening' };
  token.addGrant({ roomJoin: true, room, agent: true, canPublish: true, canSubscribe: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${baseURL}/health`);
  await page.addScriptTag({ path: 'node_modules/livekit-client/dist/livekit-client.umd.js' });
  await page.evaluate(async ({ url, pass }) => {
    const state = window as unknown as { LivekitClient: typeof import('livekit-client'); received: string[]; room: import('livekit-client').Room };
    const room = new state.LivekitClient.Room();
    state.room = room;
    state.received = [];
    room.on('dataReceived', (payload, _participant, _kind, topic) => { state.received.push(`${topic} ${new TextDecoder().decode(payload)}`); });
    await room.connect(url, pass);
    const audio = new AudioContext(), tone = audio.createOscillator(), output = audio.createMediaStreamDestination();
    tone.connect(output); tone.start(); await audio.resume();
    await room.localParticipant.publishTrack(output.stream.getAudioTracks()[0]);
  }, { url: livekit.env.LIVEKIT_URL, pass: await token.toJwt() });
  return { received: () => page.evaluate(() => (window as unknown as { received: string[] }).received), // Leave the call before the window goes, so nothing in it is still holding the connection.
    close: async () => {
      await Promise.race([page.evaluate(() => (window as unknown as { room: import('livekit-client').Room }).room.disconnect()).catch(() => undefined),
        new Promise(resolve => setTimeout(resolve, 5_000))]);
      await context.close();
    },
    // Captions: the words the interviewer is speaking, sent the way the real agent sends them.
    say: (text: string) => page.evaluate(async words => {
      await (window as unknown as { room: import('livekit-client').Room }).room.localParticipant.sendText(words, { topic: 'lk.transcription' });
    }, text) };
}
