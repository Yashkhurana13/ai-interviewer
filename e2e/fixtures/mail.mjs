import { createServer } from 'node:http';
import { once } from 'node:events';

// Stands in for the mail service (Resend's POST /emails). It answers as Resend does: one receipt per
// retry key however often that same request is sent, 409 when the request changed, 422 for an address it
// refuses ('reject'), 403 for a sender that is not verified ('setup'), 503 when it is down ('down'),
// 429 when the day's emails are used up ('busy').
// `forget` drops the receipts, as Resend does after a day. 'lose-reply' takes the next email and then drops the connection, once.
// `sent` holds each email once; `requests` counts every call, repeats included.
export async function mailServer() {
  const mail = { mode: 'accept', sent: [], requests: 0, url: '', forget: () => receipts.clear(),
    // The candidate's link, as it stands in the newest email to that address.
    link(to) {
      const email = mail.sent.findLast(item => item.to[0] === to);
      const link = email?.text.match(/https?:\/\/\S+\/i\/[0-9a-f-]{36}\.[a-f0-9]{64}/)?.[0];
      if (!link) throw new Error(`No emailed link for ${to}`);
      return link;
    },
    async dispose() { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); } };
  const receipts = new Map();
  const server = createServer(async (request, response) => {
    let body = ''; for await (const chunk of request) body += chunk;
    mail.requests++;
    const key = request.headers['idempotency-key'];
    if (request.method !== 'POST' || request.url !== '/emails' || !request.headers.authorization?.startsWith('Bearer ') || !key) { response.statusCode = 400; return void response.end(); }
    const refusal = { reject: [422, 'Invalid `to` field.'], setup: [403, 'The domain is not verified.'], down: [503, 'Unavailable'], busy: [429, 'You have reached your daily email quota.'] }[mail.mode]
      ?? (receipts.has(key) && receipts.get(key).body !== body ? [409, 'The idempotency key was used with another request.'] : null);
    if (refusal) { response.statusCode = refusal[0]; return void response.end(JSON.stringify({ message: refusal[1] })); }
    if (!receipts.has(key)) { receipts.set(key, { id: crypto.randomUUID(), body }); mail.sent.push({ ...JSON.parse(body), key }); }
    // The service took the email, but its reply never arrives.
    if (mail.mode === 'lose-reply') { mail.mode = 'accept'; return void request.socket.destroy(); }
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ id: receipts.get(key).id }));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  mail.url = `http://127.0.0.1:${server.address().port}`;
  return mail;
}

// One pass of the job runner: claims and runs every job that is due, through the worker endpoints.
// Returns the job types it ran. With `failing`, a job that fails is reported back to the queue, as the runner does.
export async function runJobs(baseURL, secret, failing = false) {
  const call = async (action, body = {}) => {
    const response = await fetch(`${baseURL}/api/internal/jobs/${action}`, { method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!response.ok) throw new Error(`Job ${action} answered ${response.status}: ${await response.text()}`);
    return (await response.json()).data;
  };
  const ran = [];
  for (let next = await call('claim'); next; next = await call('claim')) {
    const receipt = { id: next.id, claimToken: next.claimToken };
    try { await call(next.type, receipt); } catch (error) { if (!failing) throw error; await call('fail', receipt); }
    ran.push(next.type);
  }
  return ran;
}
