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
});
export function configuration() {
const config = schema.parse(process.env);
if (config.APP_ENV === "production" && new URL(config.AUTH_URL).protocol !== "https:") {
  throw new Error("AUTH_URL must use HTTPS in production.");
}
// Browsers send their room pass and media to LiveKit: TLS everywhere except local development.
const livekit = new URL(config.LIVEKIT_URL);
if (livekit.protocol !== "wss:" && (config.APP_ENV === "production" || !["localhost", "127.0.0.1", "[::1]"].includes(livekit.hostname))) {
  throw new Error("LIVEKIT_URL must use WSS outside local development.");
}
return config;
}
