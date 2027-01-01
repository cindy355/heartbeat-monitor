import assert from 'node:assert/strict';
import { test } from 'node:test';
import { POST } from '../app/api/discord-view/route.js';
import { mergeDiscordPoll, mergeDiscordSnapshot } from '../app/discord-dashboard-state.js';
import { signDiscordView } from '../app/discord-upstream.js';
import { discordHttp } from '../backend/alarm/discord-http.mjs';
import { discordMonitorService } from '../backend/alarm/discord-service.mjs';

const active = { active: true, ready: true, pending: 0 };
const monitors = [{ id: 'first', token: 'present' }, { id: 'second', token: 'missing' }, { id: 'third', token: 'error' },
  ...Array.from({ length: 27 }, (_, index) => ({ id: `other-${index}`, token: `present-${index}` }))];

test('signed refresh batches status reads and distinguishes missing rows from failed reads', async t => {
  const previousUrl = process.env.HEARTBEAT_DISCORD_URL;
  const previousSecret = process.env.HEARTBEAT_DISCORD_CONTROL_SECRET;
  process.env.HEARTBEAT_DISCORD_URL = 'https://example.test';
  process.env.HEARTBEAT_DISCORD_CONTROL_SECRET = 'local-test-secret';
  t.after(() => {
    if (previousUrl === undefined) delete process.env.HEARTBEAT_DISCORD_URL;
    else process.env.HEARTBEAT_DISCORD_URL = previousUrl;
    if (previousSecret === undefined) delete process.env.HEARTBEAT_DISCORD_CONTROL_SECRET;
    else process.env.HEARTBEAT_DISCORD_CONTROL_SECRET = previousSecret;
  });
  const worker = discordHttp({ async status(token, owner) {
    assert.equal(owner, 'synthetic-owner');
    if (token === 'error') throw new Error('Temporary read failure');
    if (token.startsWith('present')) return active;
  } }, 'local-test-secret', true);
  let statusCode = 200;
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.pathname, '/status');
    assert.equal(JSON.parse(options.body).tokens.length, 30);
    if (statusCode !== 200) return new Response(null, { status: statusCode });
    const result = await worker({ rawPath: url.pathname, headers: options.headers, body: options.body,
      requestContext: { http: { method: options.method } } });
    return new Response(result.body, { status: result.statusCode });
  });
  const request = () => new Request('https://app.example.test/api/discord-view', { method: 'POST',
    headers: { 'x-heartbeat-view': signDiscordView('synthetic-owner', monitors) } });
  assert.deepEqual(await (await POST(request())).json(), Object.fromEntries(monitors
    .filter(({ token }) => token !== 'error').map(({ id, token }) => [id, token === 'missing' ? null : active])));
  assert.equal(fetch.mock.callCount(), 1);
  for (statusCode of [429, 503, 404]) assert.deepEqual(await (await POST(request())).json(), {});
});

test('the status route requires the control secret and rejects a mutation', async () => {
  const worker = discordHttp({}, 'local-test-secret', true);
  const request = { rawPath: '/status', body: JSON.stringify({ action: 'test', owner: 'synthetic-owner' }),
    requestContext: { http: { method: 'POST' } } };
  assert.equal((await worker(request)).statusCode, 401);
  assert.equal((await worker({ ...request, headers: { 'x-heartbeat-control': 'local-test-secret' } })).statusCode, 400);
});

test('dashboard and poll preserve a confirmed state through an incomplete refresh', () => {
  const row = { id: 'first', ping_token: 'present', status_source: 'dynamodb' };
  const confirmed = mergeDiscordSnapshot([], [{ ...row, discord: active }], 100);
  const [fromDashboard] = mergeDiscordSnapshot(confirmed, [row], 200);
  const [fromPoll] = mergeDiscordPoll(confirmed, {}, 200);
  assert.deepEqual(fromDashboard, { ...row, discord: active, discordCheckedAt: 100, discordStale: true });
  assert.deepEqual(fromPoll, fromDashboard);
  assert.equal(mergeDiscordPoll([fromPoll], { first: null }, 300)[0].discord, null);
  assert.deepEqual(mergeDiscordSnapshot(confirmed, [{ ...row, ping_token: 'changed' }], 200),
    [{ ...row, ping_token: 'changed' }]);
});

test('confirming activation again succeeds without a second write', async t => {
  const owner = 'synthetic-owner';
  let row = { owner, revision: 3, hasSchedule: true };
  const write = t.mock.fn(async (next, expected) => {
    assert.equal(expected, row.revision);
    row = next;
    return true;
  });
  const service = discordMonitorService({ store: { read: async () => ({ ...row }), write } });
  const token = 'a'.repeat(32);
  assert.equal(await service.activate(token, owner), 204);
  assert.equal(await service.activate(token, owner), 204);
  assert.equal(await service.activate(token, 'another-owner'), 409);
  assert.equal(write.mock.callCount(), 1);
  assert.equal(row.revision, 4);
});
