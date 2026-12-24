import { createHash } from "node:crypto";
import { plannerConfig } from "./profiles";

// T15 replaces the provisional region statement after the provider check. Hash the
// full notice and configuration so changing either requires a new acceptance.
export function currentDisclosure() {
  const planner = plannerConfig();
  const ai = planner.provider === "gemini" ? "Google Gemini" : "OpenAI";
  const text = `We use ${ai} (AI), Deepgram (speech to text), and Google Cloud Text-to-Speech (voice). The interview runs on a server in India. These services may process your data outside India. Their specific processing regions still need confirmation. This prototype is for volunteers using fictional test data only.`;
  const notice = { consentVersion: "1", profile: planner.profile, plannerModel: planner.model, text,
    recording: "Audio, video and a written transcript for the hiring team's review.",
    use: "Scores use answer content only, never accent, face or background. A person makes the decision; the AI never rejects you.",
    retention: "Your recording, transcript and resume are kept for 90 days after the interview, then deleted. You can request deletion earlier.",
  };
  return { ...notice, version: createHash("sha256").update(JSON.stringify(notice)).digest("hex") };
}
export type Disclosure = ReturnType<typeof currentDisclosure>;
