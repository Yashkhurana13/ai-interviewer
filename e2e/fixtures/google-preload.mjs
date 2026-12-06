// Only this test entry point replaces Google HTTP responses. Production never imports it.
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
if (process.env.NODE_ENV === 'production') throw new Error('Google test transport cannot run in production.');
const originalFetch = globalThis.fetch;
const issuer = 'https://accounts.google.com';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-google', alg: 'RS256', use: 'sig' };
const json = (body, status = 200) => Response.json(body, { status });
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.href === `${issuer}/.well-known/openid-configuration`) return json({
    issuer, authorization_endpoint: `${issuer}/o/oauth2/v2/auth`,
    token_endpoint: 'https://oauth2.googleapis.com/token', jwks_uri: `${issuer}/jwks`,
    userinfo_endpoint: 'https://openidconnect.googleapis.com/v1/userinfo',
    response_types_supported: ['code'], subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: ['RS256'], token_endpoint_auth_methods_supported: ['client_secret_post'],
  });
  if (url.href === `${issuer}/jwks`) return json({ keys: [jwk] });
  if (url.href === 'https://oauth2.googleapis.com/token') {
    const body = new URLSearchParams(init?.body);
    const profile = JSON.parse(Buffer.from(body.get('code') ?? '', 'base64url').toString());
    if (createHash('sha256').update(body.get('code_verifier') ?? '').digest('base64url') !== profile.challenge) {
      return json({ error: 'invalid_grant' }, 400);
    }
    const now = Math.floor(Date.now() / 1000);
    const payload = { iss: issuer, aud: process.env.AUTH_GOOGLE_ID, sub: profile.sub ?? profile.email,
      email: profile.email, email_verified: profile.verified ?? true, name: 'Test owner', nonce: profile.nonce,
      iat: now, exp: now + 300 };
    const encoded = [ { alg: 'RS256', kid: jwk.kid }, payload ].map(value => Buffer.from(JSON.stringify(value)).toString('base64url')).join('.');
    const signature = sign('RSA-SHA256', Buffer.from(encoded), privateKey).toString('base64url');
    return json({ access_token: 'unused-test-access-token', token_type: 'Bearer', expires_in: 300, id_token: `${encoded}.${signature}` });
  }
  if (['accounts.google.com', 'oauth2.googleapis.com', 'openidconnect.googleapis.com'].includes(url.hostname)) {
    throw new Error(`Unexpected Google test request: ${url.origin}${url.pathname}`);
  }
  return originalFetch(input, init);
};
