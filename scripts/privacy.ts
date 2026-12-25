// The owner's privacy commands. They call the running app as the signed-in owner, so the same
// access checks and the same confirmation apply as for any other caller. See docs/operations/privacy.md.
//   printf '%s' "$owner_password" | APP_URL=... OWNER_EMAIL=... npx tsx scripts/privacy.ts requests
//   ... npx tsx scripts/privacy.ts delete <candidateId> --confirm
//   ... npx tsx scripts/privacy.ts close-role <roleId> --confirm
const [command, id, flag] = process.argv.slice(2);
const base = process.env.APP_URL ?? process.env.AUTH_URL, email = process.env.OWNER_EMAIL;
const usage = 'Usage: privacy.ts requests | delete <candidateId> --confirm | close-role <roleId> --confirm. Set APP_URL and OWNER_EMAIL, and pipe the owner password in.';

async function main() {
  const changes = command === 'delete' || command === 'close-role';
  if (!base || !email || process.stdin.isTTY || !(command === 'requests' || (changes && id))) throw new Error(usage);
  // Deleting and closing cannot be undone, so nothing is sent without the flag.
  if (changes && flag !== '--confirm') throw new Error(`This cannot be undone. Add --confirm to ${command === 'delete' ? 'delete this candidate\'s data' : 'close this role'}.`);
  // Read from a pipe so the password is absent from command arguments and shell history.
  let password = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) password += chunk;
  const origin = new URL(base).origin, json = { Origin: origin, 'Content-Type': 'application/json' };
  const login = await fetch(origin + '/api/auth/login', { method: 'POST', headers: json, body: JSON.stringify({ email, password }) });
  if (!login.ok) throw new Error(`Sign-in failed (${login.status}). Check OWNER_EMAIL and the password.`);
  const headers = { ...json, Cookie: login.headers.getSetCookie().map(cookie => cookie.split(';')[0]).join('; ') };
  const response = command === 'requests' ? await fetch(origin + '/api/v1/admin/privacy/deletions', { headers })
    : command === 'delete' ? await fetch(origin + '/api/v1/admin/privacy/deletions', { method: 'POST', headers, body: JSON.stringify({ candidateId: id, confirm: 'delete' }) })
    : await fetch(`${origin}/api/v1/roles/${id}/close`, { method: 'POST', headers, body: JSON.stringify({ confirm: 'close' }) });
  const body = await response.json();
  if (!response.ok) throw new Error(`${body.error?.message ?? 'The request failed.'} (${response.status})`);
  console.log(JSON.stringify(body.data, null, 2));
  if (body.data.status === 'deleting' || (body.data.status === 'closed' && body.data.anonymised < body.data.candidates))
    console.log('Access has ended. The data is being removed by the job runner. Run the same command again to see when it is done.');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
