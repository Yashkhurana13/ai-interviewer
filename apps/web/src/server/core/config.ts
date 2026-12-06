import { z } from "zod";

// Configuration is server-only. Never put identity or secrets in NEXT_PUBLIC variables.
const schema = z.object({
  DATABASE_URL: z.url(),
  AUTH_URL: z.url(),
  AUTH_SECRET: z.string().min(32),
  AUTH_GOOGLE_ID: z.string().min(1),
  AUTH_GOOGLE_SECRET: z.string().min(1),
  ORGANISATION_ID: z.uuid(),
  ORGANISATION_NAME: z.string().trim().min(1).max(200),
  OWNER_EMAIL: z.email().toLowerCase().max(254),
  APP_ENV: z.enum(["development", "test", "production"]),
});
export function configuration() {
const config = schema.parse(process.env);
if (config.APP_ENV === "production" && new URL(config.AUTH_URL).protocol !== "https:") {
  throw new Error("AUTH_URL must use HTTPS in production.");
}
return config;
}
