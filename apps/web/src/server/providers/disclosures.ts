import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "smol-toml";
import { plannerConfig, projectRoot } from "./profiles";

// The region statement stays provisional until the recorded provider check has run
// (docs/evidence/PROTO/provider-check.md). Hash the full notice and configuration,
// including the live speech and model choices, so changing any of them requires a new acceptance.
export function currentDisclosure() {
  const planner = plannerConfig();
  // Prices sit in the same file and are left out: a price change is not a change in who processes what.
  const file = parse(readFileSync(resolve(projectRoot(), "config", `providers.${planner.profile}.toml`), "utf8")) as {
    stt?: { provider: string; model: string; language: string }; tts?: { provider: string; voice: string };
    llm?: Record<string, { model: string }> };
  const live = {
    speechToText: file.stt && `${file.stt.provider} ${file.stt.model} ${file.stt.language}`,
    voice: file.tts && `${file.tts.provider} ${file.tts.voice}`,
    models: file.llm && Object.fromEntries(Object.entries(file.llm).map(([role, choice]) => [role, choice.model])),
  };
  const ai = planner.provider === "gemini" ? "Google Gemini" : "OpenAI";
  const text = `We use ${ai} (AI), Deepgram (speech to text), and Google Cloud Text-to-Speech (voice). The interview runs on a server in India. These services may process your data outside India. Their specific processing regions still need confirmation. This prototype is for volunteers using fictional test data only.`;
  const notice = { consentVersion: "1", profile: planner.profile, plannerModel: planner.model, live, text,
    recording: "Audio, video and a written transcript for the hiring team's review.",
    use: "Scores use answer content only, never accent, face or background. A person makes the decision; the AI never rejects you.",
    retention: "Your recording, transcript and resume are kept for 90 days after the interview, then deleted. You can request deletion earlier.",
  };
  return { ...notice, version: createHash("sha256").update(JSON.stringify(notice)).digest("hex") };
}
export type Disclosure = ReturnType<typeof currentDisclosure>;
