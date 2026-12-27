import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { stories } from '../app/demo/stories.js';
import { fileDrafts, newRun, reserveDay, DAILY_RUNS, MAX_TURNS } from '../backend/demo/agent.mjs';
import { templatePatrol } from '../backend/demo/model.mjs';

async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'heartbeat-demo-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

for (const [name, scene] of Object.entries(stories)) {
  test(name + ': classify, get approval, verify exactly one real file', async t => {
    const dir = await workspace(t);
    const run = newRun(scene, templatePatrol(), fileDrafts(dir));
    const trace = [];
    const emit = e => trace.push(e);
    assert.equal(await run.run(emit), true);
    const labels = trace.find(e => e.tool === 'classify' && e.type === 'result');
    assert.deepEqual([labels.job, labels.state, labels.lost], [scene.job, scene.state, false]);
    assert.equal(trace.some(e => e.tool === 'wake' && e.ok), name === 'draft');
    const pending = trace.find(e => e.type === 'approval_required');
    assert.ok(pending);
    assert.deepEqual(await readdir(dir), []);
    assert.equal(await run.run(emit, 'wrong-ticket'), false);
    const executions = await Promise.all([run.run(emit, pending.ticket), run.run(emit, pending.ticket)]);
    assert.equal(executions.filter(Boolean).length, 1);
    const artifact = trace.find(e => e.status === 'saved_and_verified');
    assert.match(artifact.sha256, /^[a-f0-9]{64}$/);
    assert.equal(await readFile(join(dir, artifact.file), 'utf8'), artifact.draft);
    assert.ok(artifact.draft.includes(scene.notes[0]));
    assert.equal((await readdir(dir)).length, 1);
    assert.equal(trace.filter(e => e.type === 'approved').length, 1);
  });
}

test('model tool order is taken from the model, including denial before approval and external requests', async () => {
  const actions = [
    ['read_heartbeat', {}], ['read_report', {}],
    ['classify', { job: '寫', state: '睡的', lost: false }],
    ['publish', {}], ['rerun_draft', {}], ['request_approval', { action: 'publish' }]
  ];
  let i = 0;
  const model = async () => {
    const next = actions[i++];
    return { role: 'assistant', content: [next
      ? { toolUse: { toolUseId: String(i), name: next[0], input: next[1] } } : { text: 'Done' }] };
  };
  const trace = [];
  const run = newRun(stories.draft, model, () => { throw Error('must never write'); });
  await run.run(e => trace.push(e));
  assert.deepEqual(trace.filter(e => e.type === 'tool').map(e => e.tool), actions.map(([name]) => name));
  assert.equal(trace.filter(e => e.type === 'result' && !e.ok).length, 3);
  assert.ok(trace.some(e => e.type === 'blocked' && e.action === 'publish'));
  assert.ok(!trace.some(e => e.type === 'approval_required'));
});

test('daily disk quota is shared across concurrent runs', async t => {
  const dir = await workspace(t);
  const now = new Date('2026-12-15Z');
  const reservations = await Promise.all(Array.from({ length: 18 }, () => reserveDay(dir, now)));
  assert.equal(reservations.filter(Boolean).length, DAILY_RUNS);
  assert.equal(await reserveDay(dir, new Date('2026-12-16Z')), true);
});

test('loss of contact remains independent of state and prevents a wake or rerun', async () => {
  const events = [];
  const scene = { ...stories.draft, heartbeat: {
    ...stories.draft.heartbeat, workerReachable: false
  } };
  await newRun(scene, templatePatrol(), async () => { throw Error('must never write'); }).run(e => events.push(e));
  const verdict = events.find(e => e.type === 'result' && e.tool === 'classify');
  assert.deepEqual([verdict.job, verdict.state, verdict.lost], ['寫', '睡的', true]);
  assert.ok(!events.some(e => e.type === 'approval_required' || e.tool === 'wake'));
});

test('model loop is capped even when it keeps calling tools', async () => {
  let round = 0;
  const model = async () => ({ role: 'assistant', content: [
    { toolUse: { name: 'read_report', toolUseId: String(++round), input: {} } }
  ] });
  const trace = [];
  await newRun(stories.draft, model, async () => {}).run(e => trace.push(e));
  assert.equal(round, MAX_TURNS);
  assert.ok(trace.some(e => e.type === 'limit'));
});
