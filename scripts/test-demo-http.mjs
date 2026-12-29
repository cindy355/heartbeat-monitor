import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
const url = new URL(process.env.HEARTBEAT_TEST_FRONTEND);
assert.ok(url.protocol === 'http:' && url.hostname === '127.0.0.1');
const endpoint = new URL('/api/demo', url);
const mode = await fetch(endpoint).then(r => r.json());
assert.equal(mode.mode, 'offline');
const page = await fetch(new URL('/demo/patrol', url));
assert.equal(page.status, 200);
assert.match(await page.text(), /Wake the unfinished work/);
const cycle = await fetch(new URL('/demo', url));
assert.equal(cycle.status, 200);
assert.match(await cycle.text(), /Simulate a missed check-in and recovery/);
const sampleStatus = await fetch(new URL('/status', url));
assert.equal(sampleStatus.status, 200);
assert.match(await sampleStatus.text(), /Sample status page/);
function post(body, origin = url.origin) {
  return fetch(endpoint, {
    method: 'POST', headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify(body), signal: AbortSignal.timeout(15000)
  });
}
async function events(response) {
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /ndjson/);
  return (await response.text()).trim().split('\n').map(line => JSON.parse(line));
}
assert.equal((await post({ action: 'start', scene: 'draft' }, 'https://untrusted.example')).status, 403);
for (const [scene, job, state] of [['draft','寫','睡的'], ['retry','傳','等的']]) {
  const first = await events(await post({ action: 'start', scene }));
  const labels = first.find(e => e.type === 'result' && e.tool === 'classify');
  assert.deepEqual([labels.job, labels.state], [job, state]);
  const ticket = first.find(e => e.type === 'approval_required');
  assert.ok(ticket);
  const approved = await events(await post({ action: 'approve', runId: ticket.runId, ticket: ticket.ticket }));
  assert.ok(approved.find(e => e.type === 'approved'));
  const saved = approved.find(e => e.status === 'saved_and_verified');
  assert.equal(await readFile(join(process.env.HEARTBEAT_DEMO_DATA_DIR,'drafts',saved.file),'utf8'), saved.draft);
  assert.equal((await events(await post({ action: 'approve', runId: ticket.runId, ticket: ticket.ticket })))[0].type, 'error');
}
console.log('PASS: demo frontend, same-origin guard, both NDJSON tool runs, one-time approval and verified local drafts.');
