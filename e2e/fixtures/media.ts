import type { BrowserContext, Page } from '@playwright/test';

// Hardware is the only fake: Chromium video and a Web Audio microphone signal.
// The signal avoids a macOS fake-audio driver hang; the app's analyser and output are real.
export async function observeMedia(context: BrowserContext) {
  const events: string[] = [];
  await context.exposeBinding('reportMedia', (_, event: string) => { events.push(event); });
  await context.addInitScript(() => {
    const native = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    Object.assign(window, { mediaFailure: '', deviceStream: null });
    navigator.mediaDevices.getUserMedia = async constraints => {
      const state = window as typeof window & { mediaFailure: string; deviceStream: MediaStream; reportMedia: (event: string) => Promise<void> };
      await state.reportMedia('capture');
      if (state.mediaFailure) throw new DOMException('Hardware unavailable', state.mediaFailure);
      const stream = constraints?.video ? await native({ ...constraints, audio: false }) : new MediaStream();
      const input = new AudioContext(), tone = input.createOscillator(), output = input.createMediaStreamDestination();
      // A test can ask for a silent microphone and then let the candidate speak (speak below).
      const level = input.createGain(); level.gain.value = sessionStorage.getItem('silentMicrophone') ? 0 : 1;
      tone.connect(level).connect(output); tone.start(); await input.resume();
      Object.assign(window, { microphone: { input, level } });
      if (constraints?.audio) stream.addTrack(output.stream.getAudioTracks()[0]);
      else { tone.stop(); void input.close(); }
      state.deviceStream = stream;
      for (const track of stream.getTracks()) {
        const stop = track.stop.bind(track);
        track.stop = () => {
          stop();
          if (track.kind === 'audio') { tone.stop(); void input.close(); }
          // A binding can lose its message during reload. Persist only hardware states synchronously.
          const stopped = JSON.parse(sessionStorage.getItem('deviceStops') ?? '[]');
          stopped.push(track.kind + ':' + track.readyState);
          sessionStorage.setItem('deviceStops', JSON.stringify(stopped));
        };
      }
      return stream;
    };
  });
  return events;
}

export async function stoppedTracks(page: Page): Promise<string[]> {
  return page.evaluate(() => JSON.parse(sessionStorage.getItem('deviceStops') ?? '[]'));
}

// Silent from the next time the page opens the microphone.
export const silentMicrophone = (page: Page) => page.evaluate(() => sessionStorage.setItem('silentMicrophone', 'yes'));
// The candidate says something: one second of sound, then half a second of silence, so the next one is heard apart.
export const speak = (page: Page) => page.evaluate(async () => {
  const { input, level } = (window as unknown as { microphone: { input: AudioContext; level: GainNode } }).microphone;
  const from = input.currentTime, done = input.createConstantSource();
  level.gain.setValueAtTime(1, from); level.gain.setValueAtTime(0, from + 1);
  done.offset.value = 0; done.connect(input.destination); done.start(); done.stop(from + 1.5);
  await new Promise(resolve => { done.onended = resolve; });
});
