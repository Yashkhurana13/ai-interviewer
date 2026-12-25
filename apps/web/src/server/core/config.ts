import { z } from "zod";

// Configuration is server-only. Never put identity or secrets in NEXT_PUBLIC variables.
const schema = z.object({
  DATABASE_URL: z.url(),
  AUTH_URL: z.url(),
  AUTH_SECRET: z.string().min(32),
  OWNER_PASSWORD_HASH: z.string().regex(/^\$argon2id\$v=19\$m=\d+,t=\d+,p=\d+\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/),
  ORGANISATION_ID: z.uuid(),
  ORGANISATION_NAME: z.string().trim().min(1).max(200),
  OWNER_EMAIL: z.email().toLowerCase().max(254),
  APP_ENV: z.enum(["development", "test", "production"]),
  LIVEKIT_URL: z.url({ protocol: /^wss?$/ }),
  LIVEKIT_API_KEY: z.string().min(1),
  LIVEKIT_API_SECRET: z.string().min(1),
  // Candidate email through Resend. The sender must be verified there. Replies go to INTERVIEW_REPLY_TO.
  // Production requires all four. Elsewhere a missing key means each email shows "Not sent".
  RESEND_API_KEY: z.string().default(""),
  RESEND_FROM: z.string().trim().max(320).default(""),
  INTERVIEW_REPLY_TO: z.union([z.literal(""), z.email().max(254)]).default(""),
  // Encrypts the candidate links kept for email retries. Used for nothing else.
  EMAIL_DELIVERY_KEY: z.union([z.literal(""), z.string().min(32)]).default(""),
  // Only automated tests point this at a stand-in.
  RESEND_API_URL: z.url().default("https://api.resend.com"),
  // The zone the invitation email shows beside UTC, before the candidate has told us theirs.
  EMAIL_TIME_ZONE: z.string().default("Asia/Kolkata").refine(zone => { try { new Intl.DateTimeFormat("en", { timeZone: zone }); return true; } catch { return false; } }, "Use an IANA time zone such as Asia/Kolkata."),
});
export function configuration() {
const config = schema.parse(process.env);
if (config.APP_ENV === "production" && new URL(config.AUTH_URL).protocol !== "https:") {
  throw new Error("AUTH_URL must use HTTPS in production.");
}
if (config.APP_ENV === "production") {
  if (config.RESEND_API_URL !== "https://api.resend.com") throw new Error("RESEND_API_URL cannot be changed in production.");
  for (const name of ["RESEND_API_KEY", "RESEND_FROM", "INTERVIEW_REPLY_TO", "EMAIL_DELIVERY_KEY"] as const) if (!config[name]) throw new Error(`${name} is required in production.`);
  // The sample value is public, so links encrypted with it could be read by anyone who gets a copy of the table.
  if (config.EMAIL_DELIVERY_KEY.startsWith("replace-with")) throw new Error("EMAIL_DELIVERY_KEY is still the sample value. Generate one with: openssl rand -base64 32");
}
// Local development without email settings: Resend's own test sender, replies to the owner, and a
// link key derived from the sign-in secret.
config.RESEND_FROM ||= "Interviews <onboarding@resend.dev>";
config.INTERVIEW_REPLY_TO ||= config.OWNER_EMAIL;
config.EMAIL_DELIVERY_KEY ||= `email-links:${config.AUTH_SECRET}`;
// Browsers send their room pass and media to LiveKit: TLS everywhere except local development.
const livekit = new URL(config.LIVEKIT_URL);
if (livekit.protocol !== "wss:" && (config.APP_ENV === "production" || !["localhost", "127.0.0.1", "[::1]"].includes(livekit.hostname))) {
  throw new Error("LIVEKIT_URL must use WSS outside local development.");
}
return config;
}
