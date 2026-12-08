import { createHmac } from 'node:crypto';

// Independent test signer for expired claims and identities that cannot use owner login.
export function sessionCookie(secret: string, accountId: string, expires = Math.floor(Date.now() / 1000) + 3600) {
  const payload = Buffer.from(JSON.stringify({ sub: accountId, exp: expires })).toString('base64url');
  return `screenly.session=${payload}.${createHmac('sha256', secret).update(payload).digest('base64url')}`;
}
