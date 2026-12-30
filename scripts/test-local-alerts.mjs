import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createClient } from '@aws-amplifygen3/backend-client-js';
import { checkFrontend } from './check-frontend.mjs';

const local = JSON.parse(await readFile('amplify.local.json', 'utf8').catch((error) => {
  if (error.code === 'ENOENT') throw new Error('Start the local stack with aws amplifygen3 local run first.');
  throw error;
})).local;
assert.ok((process.env.HEARTBEAT_QA_FRONTEND || local?.frontend_port) && local?.endpoint &&
    (process.env.HEARTBEAT_MAILPIT_URL || local.mail_url),
  'Start the local frontend, backend and Mailpit with aws amplifygen3 local run first.');
const frontend = localUrl(process.env.HEARTBEAT_QA_FRONTEND || ('http://localhost:' + local.frontend_port));
const backend = localUrl(local.endpoint);
const mailpit = localUrl(process.env.HEARTBEAT_MAILPIT_URL || local.mail_url);
const cli = process.env.AWS_CLI_PATH || 'aws';
const tag = randomUUID().slice(0, 8);
const name = 'Demo bot ' + tag;
const email = 'heartbeat-' + tag + '@example.com';
function localUrl(value) {
  const url = new URL(value);
  assert.ok(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname) &&
    !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash,
    'The alert test requires a local Amplify and Mailpit stack.');
  return url.origin;
}
function get(url, options) {
  return fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000), ...options });
}
async function account(address) {
  const password = randomUUID() + 'aA1!';
  execFileSync(cli, ['amplifygen3', 'local', 'backend', 'user', 'create', '--email', address, '--email-verified'],
    { input: password + '\n', stdio: ['pipe', 'pipe', 'pipe'] });
  const client = createClient(backend, 'hpk_v1.local');
  checked(await client.auth.signIn.email({ email: address, password }));
  return client;
}
function checked(result) {
  assert.equal(result.error, null, JSON.stringify(result.error));
  return result.data;
}
function scan() {
  execFileSync(process.execPath, ['scripts/local-alerts.mjs', '--once'], { stdio: 'inherit' });
}
async function inbox() {
  const response = await get(mailpit + '/api/v1/search?query=' + encodeURIComponent('to:' + email));
  assert.equal(response.status, 200);
  return (await response.json()).messages ?? [];
}
try {
  await checkFrontend(frontend);
  const probe = origin => get(backend + '/auth/sign-in/email', {
    method: 'OPTIONS', headers: {
      Origin: origin, 'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type'
    }
  });
  const preflight = await probe(frontend);
  assert.ok(preflight.ok, `Local auth preflight returned HTTP ${preflight.status}`);
  assert.equal(preflight.headers.get('access-control-allow-origin'), frontend,
    `Amplify did not grant CORS to ${frontend}. Restart with amplifygen3 local run on that port.`);
  assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true',
    'Local browser sign-in needs credentials permitted by CORS');
  assert.match(preflight.headers.get('access-control-allow-methods') ?? '', /\bPOST\b/);
  assert.match(preflight.headers.get('access-control-allow-headers') ?? '', /\bcontent-type\b/i);
  const unknownOrigin = await probe('https://untrusted.example');
  assert.equal(unknownOrigin.headers.get('access-control-allow-origin'), null,
    'Amplify must not grant CORS to an untrusted origin');
  console.log('PASS: Amplify permits credentialed sign-in from the actual local origin and blocks an unknown origin.');
  await inbox();
} catch (error) {
  const details = error.cause?.errors?.map(item => item.message).join(', ') ||
    error.cause?.message || error.message;
  throw new Error(`Local QA preflight failed: ${details}. ` +
    'Check the frontend, backend and Mailpit from aws amplifygen3 local run.', { cause: error });
}
const owner = await account(email);
const other = createClient(backend, 'hpk_v1.local');
const visitor = { email: 'other-' + tag + '@example.com', password: randomUUID() + 'aA1!' };
checked(await other.auth.signUp.email({ ...visitor, name: 'Synthetic visitor' }));
assert.ok(checked(await other.auth.getSession()).session, 'Public signup should immediately issue a session');
checked(await other.auth.signOut());
checked(await other.auth.signIn.email(visitor));
checked(await other.from('monitors').insert({ name: 'Visitor fixture ' + tag }).select('id').single());
const service = createClient(backend, { awsCredentialsProvider: async () => ({
  accessKeyId: 'local', secretAccessKey: 'local'
}) });
const monitor = checked(await owner.from('monitors').insert({
  name, interval_minutes: 10, grace_minutes: 0, alert_email: email
}).select('id,ping_token').single());
const read = async (id = monitor.id) => checked(await owner.from('monitors')
  .select('last_ping_at,last_report,wait_until,offline_since,offline_reason,interval_minutes,settings_version').eq('id', id).single());
const ping = async (token, report) => (await get(frontend + '/api/ping/' + token, report === undefined ? {} : {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: report })
})).status;
const outboxKinds = async () => checked(await service.from('monitor_alerts').select('kind')
  .eq('monitor_id', monitor.id).order('created_at')).map(row => row.kind);
const updateFixture = async (id, patch) => checked(await service.from('monitors').update(patch).eq('id', id));
async function simulateEarlierWaitingPing(id, elapsedMs) {
  const earlier = new Date(Date.now() - elapsedMs).toISOString();
  await updateFixture(id, { last_ping_at: earlier });
  // Backdate the test's waiting notification along with its check-in so their timeline agrees.
  checked(await service.from('monitor_alerts').update({ last_ping_at: earlier, created_at: earlier })
    .eq('monitor_id', id).eq('kind', 'waiting'));
}
const scanConcurrently = () => Promise.all(Array.from({ length: 4 }, async () =>
  checked(await service.rpc('detect_offline_monitors'))));
assert.equal(await ping('0'.repeat(32)), 404);
assert.equal(await ping(monitor.ping_token, 'unknown'), 400);
assert.equal(await ping(monitor.ping_token), 204);
const initial = await read();
assert.ok(initial.last_ping_at);
assert.equal(initial.offline_since, null);
assert.deepEqual(checked(await other.from('monitors').select('id').eq('id', monitor.id)), []);
const outbox = await other.from('monitor_alerts').select('id');
assert.equal(outbox.error?.code, '42501');
const unauthorizedReport = await owner.rpc('record_monitor_report', { token: monitor.ping_token, report: 'waiting_approval' });
assert.ok(unauthorizedReport.error, 'Owners report through the private heartbeat URL');
assert.deepEqual(checked(await other.from('monitors').update({ interval_minutes: 1 }).eq('id', monitor.id).select('id')), []);
assert.equal((await owner.from('monitors').update({ interval_minutes: 0 }).eq('id', monitor.id)).error?.code, '23514');
assert.ok((await owner.from('monitors').update({ interval_minutes: 'later' }).eq('id', monitor.id)).error);
assert.equal((await read()).interval_minutes, 10);
scan();
assert.equal((await inbox()).length, 0);
console.log('PASS: normal ping, rejected reports and timing edits, account isolation, and no early email.');

assert.deepEqual(await Promise.all(Array.from({ length: 4 }, () => ping(monitor.ping_token, 'waiting_approval'))),
  Array(4).fill(204));
const waiting = await read();
assert.equal(waiting.last_report, 'waiting_approval');
assert.ok(waiting.wait_until);
assert.equal(await ping(monitor.ping_token), 204);
assert.equal((await read()).wait_until, waiting.wait_until);
// Move only this synthetic bot's check-in back to exercise a timing change without sleeping.
await simulateEarlierWaitingPing(monitor.id, 120_000);
await scanConcurrently();
assert.equal((await read()).offline_since, null);
assert.deepEqual(await outboxKinds(), ['waiting']);
scan();
assert.equal((await inbox()).length, 1, 'Only the waiting reminder was sent before the timeout');

checked(await owner.from('monitors').update({ interval_minutes: 1 }).eq('id', monitor.id).select('id').single());
assert.equal((await read()).settings_version, 1);
await scanConcurrently();
assert.equal((await read()).offline_reason, 'heartbeat_missing');
assert.deepEqual(await outboxKinds(), ['waiting', 'offline']);
scan();
scan();
assert.equal((await inbox()).length, 2);
console.log('PASS: shorter timeout applies to the next scan, a stopped waiting bot times out, and parallel scans record one incident.');

assert.deepEqual(await Promise.all(Array.from({ length: 4 }, () => ping(monitor.ping_token, 'running'))),
  Array(4).fill(204));
const recovered = await read();
assert.equal(recovered.offline_since, null);
assert.equal(recovered.wait_until, null);
assert.equal(recovered.last_report, 'running');
assert.ok(Date.parse(recovered.last_ping_at) > Date.parse(initial.last_ping_at));
assert.deepEqual(await outboxKinds(), ['waiting', 'offline', 'recovered']);
scan();
const emails = await inbox();
assert.equal(emails.length, 3);
for (const [title, report] of [
  ['失聯警報｜Timeout alert', 'Last report: Waiting for approval'],
  ['人工等待提醒｜Human action needed', 'Last report: Waiting for approval'],
  ['已恢復｜Recovered', 'Last report: Running']
]) {
  const summary = emails.find(row => row.Subject === title + '｜' + name);
  assert.ok(summary, title);
  const message = await (await get(mailpit + '/api/v1/message/' + summary.ID)).json();
  for (const part of [name, '發生了什麼', 'What happened', '最後打卡', 'Last check-in', report, '判斷',
    'Decision', '你該做什麼', 'What to do']) assert.ok(message.Text.includes(part), part);
}
console.log('PASS: concurrent recovery records one recovery; three bilingual messages received in Mailpit for ' + name);

const limit = checked(await owner.from('monitors').insert({
  name: 'Approval limit ' + tag, interval_minutes: 10, grace_minutes: 0
}).select('id,ping_token').single());
assert.equal(await ping(limit.ping_token, 'waiting_action'), 204);
const expiredAt = new Date(Date.now() - 1000).toISOString();
await updateFixture(limit.id, { wait_until: expiredAt });
await scanConcurrently();
assert.equal((await read(limit.id)).offline_reason, 'waiting_expired');
assert.equal(await ping(limit.ping_token, 'waiting_approval'), 204);
assert.equal(Date.parse((await read(limit.id)).wait_until), Date.parse(expiredAt));
assert.ok((await read(limit.id)).offline_since);
assert.equal(await ping(limit.ping_token, 'running'), 204);
assert.equal((await read(limit.id)).offline_since, null);
console.log('PASS: the wait limit expires with fresh heartbeats and only an explicit running report clears it.');

const shared = checked(await owner.from('monitors').insert({ name: 'Inventory agent ' + tag })
  .select('id,ping_token,interval_minutes,grace_minutes,public_id').single());
assert.equal(shared.interval_minutes, 60);
assert.equal(shared.grace_minutes, 5);
assert.equal(shared.public_id, null);
const publicId = randomUUID();
const anonymous = createClient(backend, 'hpk_v1.local');
const publicPage = headers => get(frontend + '/status/' + publicId, { headers });
assert.equal((await publicPage()).status, 404);
assert.equal((await get(frontend + '/status/' + shared.ping_token)).status, 404);
assert.ok((await anonymous.from('monitors').select('public_id')).error);
assert.deepEqual(checked(await other.from('monitors').update({ public_id: publicId }).eq('id', shared.id).select('id')), []);
checked(await owner.from('monitors').update({ public_id: publicId }).eq('id', shared.id).select('id').single());
assert.equal(await ping(shared.ping_token, 'waiting_action'), 204);
const publicResponse = await publicPage();
assert.equal(publicResponse.status, 200);
assert.match(publicResponse.headers.get('cache-control') ?? '', /no-store/);
const published = await publicResponse.text();
assert.match(published, /Inventory agent/);
assert.match(published, /Waiting for human action/);
assert.match(published, /<html lang="en"/);
const publishedZh = await (await publicPage({ 'accept-language': 'en', cookie: 'heartbeat-language=zh-Hant' })).text();
assert.match(publishedZh, /<html lang="zh-Hant"/);
assert.match(publishedZh, /<title>公開狀態 · Heartbeat Monitor<\/title>/);
assert.match(publishedZh, /等待人工/);
for (const privateValue of [shared.id, shared.ping_token, email, 'waiting_action']) {
  assert.ok(!published.includes(privateValue) && !publishedZh.includes(privateValue), 'Private monitor fields stay out of the public HTML and payload');
}
checked(await owner.from('monitors').update({ public_id: null }).eq('id', shared.id).select('id').single());
assert.equal((await publicPage()).status, 404);
console.log('PASS: 60-minute default with 5-minute grace, public opt-in, owner isolation, safe projection and immediate revocation.');

async function dashboard(client) {
  const { token } = checked(await client.auth.token());
  const response = await get(frontend + '/api/monitor-dashboard', {
    method: 'POST', headers: { authorization: 'Bearer ' + token }
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  return response.json();
}

const inboxName = 'Inbox fixture ' + tag;
const inboxMonitor = checked(await owner.from('monitors').insert({
  name: inboxName, interval_minutes: 1, grace_minutes: 0
}).select('id,ping_token').single());
const ownAlerts = data => data.alerts.filter(alert => alert.monitor_name === inboxName).reverse();
const kinds = data => ownAlerts(data).map(alert => alert.kind);
assert.equal((await get(frontend + '/api/monitor-dashboard', { method: 'POST' })).status, 401);
assert.ok((await other.rpc('monitor_dashboard', { target_owner: 'anything' })).error);
assert.equal(await ping(inboxMonitor.ping_token, 'waiting_action'), 204);
assert.deepEqual(kinds(await dashboard(owner)), ['waiting']);
assert.deepEqual(kinds(await dashboard(other)), []);

await simulateEarlierWaitingPing(inboxMonitor.id, 61_000);
assert.deepEqual(kinds(await dashboard(other)), []);
assert.equal((await read(inboxMonitor.id)).offline_since, null, 'Only the owner can scan this monitor from the inbox');
const snapshots = await Promise.all(Array.from({ length: 4 }, () => dashboard(owner)));
for (const snapshot of snapshots) {
  assert.deepEqual(kinds(snapshot), ['waiting', 'offline']);
  assert.ok(snapshot.rows.find(row => row.id === inboxMonitor.id).offline_since);
  const offline = ownAlerts(snapshot).at(-1);
  assert.equal(offline.last_report, 'waiting_action');
  assert.equal(offline.reason, 'heartbeat_missing');
  assert.ok(offline.last_ping_at);
  assert.ok(!('recipient' in offline));
}
assert.equal(await ping(inboxMonitor.ping_token, 'running'), 204);
assert.equal(await ping(inboxMonitor.ping_token, 'running'), 204);
assert.deepEqual(kinds(await dashboard(owner)), ['waiting', 'offline', 'recovered']);

const missed = checked(await owner.from('monitors').insert({
  name: inboxName + ' missed', interval_minutes: 1, grace_minutes: 0
}).select('id,ping_token').single());
assert.equal(await ping(missed.ping_token, 'running'), 204);
await updateFixture(missed.id, { last_ping_at: new Date(Date.now() - 61_000).toISOString() });
assert.deepEqual(await Promise.all(Array.from({ length: 4 }, () => ping(missed.ping_token, 'running'))),
  [204, 204, 204, 204]);
const backfilled = (await dashboard(owner)).alerts.filter(alert => alert.monitor_name === inboxName + ' missed');
assert.deepEqual(backfilled.map(alert => alert.kind), ['recovered', 'offline']);
assert.equal(backfilled[1].last_report, 'running');
assert.deepEqual((await dashboard(other)).alerts, []);
assert.deepEqual(kinds(await dashboard(other)), []);
scan();
assert.equal((await inbox()).length, 3, 'Inbox-only events should never be mailed');
console.log('PASS: authenticated inbox, owner isolation, concurrent refresh and ping, and missed-incident backfill.');
