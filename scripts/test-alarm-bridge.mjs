import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createClient } from '@aws-amplifygen3/backend-client-js';

function loopback(value) {
  const url = new URL(value);
  assert.ok(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname));
  return url.origin;
}
const config = JSON.parse(await readFile('amplify.local.json', 'utf8'));
const backend = loopback(config.local.endpoint);
const frontend = loopback(process.env.HEARTBEAT_TEST_FRONTEND ?? 'http://localhost:8320');
const cli = process.env.AWS_CLI_PATH ?? 'aws';
function checked(result) {
  assert.equal(result.error, null, JSON.stringify(result.error));
  return result.data;
}
async function account() {
  const email = 'bridge-' + randomUUID() + '@example.com';
  const password = randomUUID() + 'Aa1!';
  execFileSync(cli, ['amplifygen3', 'local', 'backend', 'user', 'create', '--email', email, '--email-verified'],
    { input: password + '\n', stdio: ['pipe', 'pipe', 'pipe'] });
  const client = createClient(backend, 'hpk_v1.local');
  checked(await client.auth.signIn.email({ email, password }));
  return { email, client, jwt: checked(await client.auth.token()).token };
}
const mode = await (await fetch(frontend + '/api/alarm-monitor')).json();
assert.equal(mode.enabled, true);
const owner = await account();
const other = await account();
const monitor = checked(await owner.client.from('monitors').insert({
  name: 'Bridge test bot', interval_minutes: 10, grace_minutes: 0, alert_email: owner.email
}).select('id,ping_token,last_ping_at').single());
async function action(action, jwt) {
  return fetch(frontend + '/api/alarm-monitor', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(jwt ? { authorization: 'Bearer ' + jwt } : {}) },
    body: JSON.stringify({ action, id: monitor.id })
  });
}
assert.equal((await action('register')).status, 401);
assert.equal((await action('register', other.jwt)).status, 404);
assert.equal((await action('register', owner.jwt)).status, 204);
assert.equal((await action('status', other.jwt)).status, 404);
const response = await fetch(frontend + '/api/ping/' + monitor.ping_token);
assert.equal(response.status, 204);
const result = async () => {
  const response = await action('status', owner.jwt);
  assert.equal(response.status, 200);
  return response.json();
};
assert.ok((await result()).lastPing);
assert.equal((await fetch(frontend + '/api/ping/' + monitor.ping_token, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'waiting_action' })
})).status, 204);
const waiting = await result();
assert.equal(waiting.report, 'waiting_action');
assert.ok(waiting.waitUntil);
checked(await owner.client.from('monitors').update({ interval_minutes: 15 }).eq('id', monitor.id).select('id').single());
assert.equal((await action('register', owner.jwt)).status, 204);
const updated = await result();
assert.equal(updated.configVersion, 1);
assert.equal(updated.dueAt, waiting.lastPing + 15 * 60_000);
const current = checked(await owner.client.from('monitors').select('last_ping_at').eq('id', monitor.id).single());
assert.equal(current.last_ping_at, monitor.last_ping_at);
console.log('PASS: Amplify email session, owner-only control, Next.js ping and report forwarding, refreshed DynamoDB deadline, and no Postgres heartbeat write.');
