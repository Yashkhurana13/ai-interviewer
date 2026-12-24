import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { verify } from "argon2";
import { z } from "zod";
import { configuration } from "./config";
import { currentMembership } from "./access";
import { database } from "./database";

const cookieName = "screenly.session";
const lifetimeSeconds = 7 * 24 * 60 * 60;
const claims = z.strictObject({ sub: z.uuid(), exp: z.number().int().positive() });
function signature(payload: string) {
  return createHmac("sha256", configuration().AUTH_SECRET).update(payload).digest("base64url");
}
function cookieOptions() {
  return { httpOnly: true, secure: new URL(configuration().AUTH_URL).protocol === "https:",
    sameSite: "lax" as const, path: "/", maxAge: lifetimeSeconds };
}

// Identity only: every recruiter request reloads membership in requirePrincipal.
export async function auth() {
  const token = (await cookies()).get(cookieName)?.value;
  if (!token || token.length > 1024) return null;
  const [payload, provided, extra] = token.split(".");
  if (!payload || !provided || extra !== undefined) return null;
  const expected = signature(payload);
  if (!/^[A-Za-z0-9_-]{43}$/.test(provided) || !timingSafeEqual(Buffer.from(provided), Buffer.from(expected))) return null;
  let decoded: unknown;
  try { decoded = JSON.parse(Buffer.from(payload, "base64url").toString()); } catch { return null; }
  const parsed = claims.safeParse(decoded);
  if (!parsed.success || parsed.data.exp <= Math.floor(Date.now() / 1000)) return null;
  return { user: { id: parsed.data.sub } };
}

export async function signIn(email: string, password: string) {
  const config = configuration();
  // Always do the password check, including for an unknown email.
  const matches = await verify(config.OWNER_PASSWORD_HASH, password);
  if (!matches || email.toLowerCase() !== config.OWNER_EMAIL) return false;
  const account = await database().account.findUnique({ where: { email: config.OWNER_EMAIL }, select: { id: true } });
  if (!account || !(await currentMembership(account.id))) return false;
  const payload = Buffer.from(JSON.stringify({ sub: account.id, exp: Math.floor(Date.now() / 1000) + lifetimeSeconds })).toString("base64url");
  (await cookies()).set(cookieName, `${payload}.${signature(payload)}`, cookieOptions());
  return true;
}

export async function signOut() {
  (await cookies()).set(cookieName, "", { ...cookieOptions(), maxAge: 0 });
}
