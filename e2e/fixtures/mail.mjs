import { createServer } from 'node:http';
import { once } from 'node:events';

// Stands in for the mail service (Resend's POST /emails). It answers as Resend does: one receipt per
// retry key however often that key is sent, 422 for an email it refuses ('reject'), 503 when it is
// down ('down'). 'lose-reply' takes the next email and then drops the connection, once.
// `sent` holds each email once; `requests` counts every call, repeats included.
export async function mailServer() {
  const mail = { mode: 'accept', sent: [], requests: 0, url: '',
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
    if (mail.mode === 'reject' || mail.mode === 'down') { response.statusCode = mail.mode === 'reject' ? 422 : 503; return void response.end('{}'); }
    if (!receipts.has(key)) { receipts.set(key, crypto.randomUUID()); mail.sent.push({ ...JSON.parse(body), key }); }
    // The service took the email, but its reply never arrives.
    if (mail.mode === 'lose-reply') { mail.mode = 'accept'; return void request.socket.destroy(); }
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ id: receipts.get(key) }));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  mail.url = `http://127.0.0.1:${server.address().port}`;
  return mail;
}

// One pass of the job runner: claims and runs every job that is due, through the worker endpoints.
// Returns the job types it ran.
export async function runJobs(baseURL, secret) {
  const call = async (action, body = {}) => {
    const response = await fetch(`${baseURL}/api/internal/jobs/${action}`, { method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!response.ok) throw new Error(`Job ${action} answered ${response.status}: ${await response.text()}`);
    return (await response.json()).data;
  };
  const ran = [];
  for (let next = await call('claim'); next; next = await call('claim')) { await call(next.type, { id: next.id, claimToken: next.claimToken }); ran.push(next.type); }
  return ran;
}
