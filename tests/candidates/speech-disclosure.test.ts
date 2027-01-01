import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { currentDisclosure } from '../../apps/web/src/server/providers/disclosures.ts';

// Fix sarvam-speech. Contract: the real consent notice names the selected services and
// fingerprints provider, model and voice changes. Regression: hardcoded names or an unhashed model.
// New; closest consent.test.ts owns HTTP acceptance but changes only the entire profile.
// Pure notice computation needs no database or network and no production-only test seam.
test('Consent names configured speech services and changes version with provider, model or voice', () => {
  const cwd = process.cwd();
  const env = { ...process.env };
  const folder = mkdtempSync(resolve(tmpdir(), 'speech-consent-'));
  const source = readFileSync(resolve(cwd, 'config/providers.dev.toml'), 'utf8');
  const models = source.slice(0, source.indexOf('[stt]')) + source.slice(source.indexOf('[llm.talker]'));
  const speech = `\n[stt]\nprovider="sarvam"\nmodel="saaras:v4"\nlanguage="en-IN"\n[tts]\nprovider="sarvam"\nmodel="bulbul:v4-flash"\nvoice="simran_en_conversation"\nlanguage="en-IN"\n`;
  const notice = (choices = speech) => {
    writeFileSync(resolve(folder, 'config/providers.dev.toml'), models + choices);
    return currentDisclosure();
  };
  try {
    mkdirSync(resolve(folder, 'config'));
    process.chdir(folder);
    process.env.PROVIDER_PROFILE = 'dev';
    process.env.APP_ENV = 'test';
    const sarvam = notice();
    assert.match(sarvam.text, /Sarvam \(speech to text\)/);
    assert.match(sarvam.text, /Sarvam \(voice\)/);
    assert.match(sarvam.text, /Google Gemini \(AI\)/);
    assert.doesNotMatch(sarvam.text, /Deepgram|Google Cloud Text-to-Speech/);
    const legacy = notice(speech.replace('provider="sarvam"', 'provider="deepgram"').replace('provider="sarvam"', 'provider="google"').replace('saaras:v4', 'nova-3').replace('simran_en_conversation', 'en-IN-Wavenet-D'));
    assert.match(legacy.text, /Deepgram \(speech to text\)/);
    assert.match(legacy.text, /Google Cloud Text-to-Speech \(voice\)/);
    for (const [before, after] of [['provider="sarvam"', 'provider="deepgram"'], ['saaras:v4', 'saaras:v3-realtime'], ['bulbul:v4-flash', 'bulbul:v4-pro'], ['simran_en_conversation', 'dev_en_conversational']]) {
      assert.notEqual(notice(speech.replace(before, after)).version, sarvam.version, before);
    }
    assert.notEqual(notice(speech.replace('[tts]\nprovider="sarvam"', '[tts]\nprovider="google"')).version, sarvam.version);
    assert.equal(notice(speech + '\nusd_per_million_characters=99\n').version, sarvam.version);
  } finally {
    process.chdir(cwd);
    process.env = env;
    rmSync(folder, { recursive: true, force: true });
  }
});
