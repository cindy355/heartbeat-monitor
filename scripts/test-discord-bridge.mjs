import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { createClient } from '@aws-amplifygen3/backend-client-js';

const frontend = new URL(process.env.HEARTBEAT_TEST_FRONTEND);
const backend = new URL(process.env.AMPLIFY_BACKEND_URL);
const ingress = new URL(process.env.HEARTBEAT_TEST_DISCORD);
const proxy = process.env.HEARTBEAT_DISCORD_PROXY === 'true';
for (const url of [frontend, backend, ingress]) {
  assert.ok(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname));
}
const client = createClient(backend.origin, 'hpk_v1.local');
const awsClient = createClient(backend.origin, { awsCredentialsProvider: async () =>
  ({ accessKeyId: 'local', secretAccessKey: 'local' }) });
const checked = result => { assert.equal(result.error, null, JSON.stringify(result.error)); return result.data; };
const marker = randomUUID().slice(0, 8);
checked(await client.auth.signUp.email({
  email: 'discord-fixture-' + marker + '@example.test', password: randomUUID() + 'Aa1!', name: 'Local Discord QA'
}));
const { token } = checked(await client.auth.token());
const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
const monitor = checked(await client.from('monitors').insert({ name: 'Discord fixture ' + marker })
  .select('id,ping_token').single());
const getRow = async () => checked(await client.from('monitors')
  .select('status_source,last_ping_at,ping_token').eq('id', monitor.id).single());
const post = async (path, body, requestHeaders = headers) => fetch(new URL(path, frontend), {
  method: 'POST', headers: requestHeaders, body: JSON.stringify(body), signal: AbortSignal.timeout(10000)
});
const command = (action, webhook) => post('/api/discord-monitor', { id: monitor.id, action, webhook });
const dashboard = async () => {
  const response = await post('/api/monitor-dashboard', {});
  assert.equal(response.status, 200);
  return response.json();
};
const webhook = 'https://discord.com/api/webhooks/' + '1'.repeat(18) + '/' + 'A'.repeat(55);
assert.equal((await post('/api/discord-monitor', { id: monitor.id, action: 'enable', webhook }, {})).status, 401);
assert.equal((await command('enable', webhook)).status, 202);
assert.equal((await getRow()).status_source, 'discord_pending');
let confirmed;
for (let attempt = 0; attempt < 10; attempt++) {
  confirmed = await command('confirm');
  if (confirmed.status === 204) break;
  assert.equal(confirmed.status, 409);
  await wait(100);
}
assert.equal(confirmed.status, 204);
assert.equal((await getRow()).status_source, 'dynamodb');
const directPing = input => fetch(new URL('/ping/' + monitor.ping_token, ingress),
  input ? { method: 'POST', body: JSON.stringify({ status: input }) } : {});
const canonicalPing = (token, input) => fetch(new URL('/api/ping/' + token + '?source=discord', frontend),
  input ? { method: 'POST', body: JSON.stringify({ status: input }) } : {});
assert.equal((await fetch(new URL('/api/ping/' + monitor.ping_token, frontend))).status, 404);
if (proxy) {
  assert.equal((await directPing('waiting_approval')).status, 401);
  assert.equal((await canonicalPing(monitor.ping_token)).status, 204);
  assert.equal((await canonicalPing(monitor.ping_token, 'waiting_approval')).status, 204);
} else {
  assert.equal((await directPing('waiting_approval')).status, 204);
}
assert.equal((await getRow()).last_ping_at, null);
const data = await dashboard();
assert.equal(data.discordProxy, proxy);
assert.equal(data.discordOrigin, proxy ? null : ingress.origin);
const row = data.rows.find(item => item.id === monitor.id);
assert.equal(row.discord.report, 'waiting_approval');
assert.equal(row.discord.events[0].kind, 'waiting');
assert.ok(!JSON.stringify(data).includes(webhook));
const statusId = randomUUID();
checked(await client.from('monitors').update({ public_id: statusId }).eq('id', monitor.id).select('id').single());
const publicResponse = await fetch(new URL('/status/' + statusId, frontend));
assert.equal(publicResponse.status, 200);
const statusHtml = await publicResponse.text();
assert.match(statusHtml, /Waiting for human action/);
assert.ok(!statusHtml.includes(webhook) && !statusHtml.includes(monitor.ping_token));
const fast = await post('/api/discord-view', {}, { 'x-heartbeat-view': data.discordView });
assert.equal(fast.status, 200);
assert.equal((await fast.json())[monitor.id].report, 'waiting_approval');
assert.equal((await post('/api/discord-view', {}, { 'x-heartbeat-view': data.discordView + 'x' })).status, 401);
assert.equal((await command('test')).status, 202);
assert.equal((await command('test')).status, 409);
assert.equal((await command('disable')).status, 204);
assert.equal((await dashboard()).rows.find(item => item.id === monitor.id).discord.masked, null);
assert.equal((await command('return')).status, 204);
assert.equal((await (proxy ? canonicalPing(monitor.ping_token) : directPing())).status, 404);
const restored = await getRow();
assert.equal(restored.status_source, 'postgres');
assert.ok(restored.last_ping_at);
assert.notEqual(restored.ping_token, monitor.ping_token);
assert.equal(checked(await awsClient.rpc('record_monitor_ping', { token: restored.ping_token })), true);
console.log('PASS: per-monitor cutover and rollback, legacy ping disabled during DynamoDB mode, dashboard/public source, masked credential, signed poll, and test limits.');
