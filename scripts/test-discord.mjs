import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { CreateTableCommand, DeleteTableCommand } from '@aws-sdk/client-dynamodb';
import { dynamoStore, documentClient, localDynamo, tokenKey } from '../backend/alarm/store.mjs';
import { timerScheduler } from '../backend/alarm/scheduler.mjs';
import { discordMonitorService, discordStream } from '../backend/alarm/discord-service.mjs';
import { discordSender, discordWebhook, webhookVault } from '../backend/alarm/discord-client.mjs';
import { discordHttp } from '../backend/alarm/discord-http.mjs';

const raw = localDynamo(process.env.HEARTBEAT_DYNAMODB_ENDPOINT ?? 'http://127.0.0.1:8317');
const table = 'heartbeat-discord-qa-' + randomUUID();
const db = dynamoStore(documentClient(raw), table);
const hook = 'https://discord.com/api/webhooks/' + '1'.repeat(18) + '/' + 'a'.repeat(60);
const originalFetch = globalThis.fetch;
let discordRequests = 0;
let amplifyRequests = 0;
let responseStatus = 200;
const server = createServer(async (req, res) => {
  if (req.url === '/amplify') {
    amplifyRequests++;
    res.writeHead(500).end();
    return;
  }
  try {
    let text = '';
    for await (const chunk of req) text += chunk;
    const body = JSON.parse(text);
    assert.deepEqual(body.allowed_mentions, { parse: [] });
    assert.ok(body.content.length <= 1950);
    discordRequests++;
    res.writeHead(responseStatus, { 'retry-after': '1' }).end();
  } catch {
    res.writeHead(500).end();
  }
});
let origin;
before(async () => {
  await raw.send(new CreateTableCommand({
    TableName: table, BillingMode: 'PAY_PER_REQUEST',
    KeySchema: [{ AttributeName: 'key', KeyType: 'HASH' }],
    AttributeDefinitions: [{ AttributeName: 'key', AttributeType: 'S' }]
  }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = 'http://127.0.0.1:' + server.address().port;
  process.env.AMPLIFY_BACKEND_URL = origin + '/amplify';
  globalThis.fetch = (url, options) => {
    // A call from the worker to any unaudited destination fails the isolation test.
    if (String(url) !== origin + '/discord') {
      amplifyRequests++;
      throw new Error('Unexpected outbound call');
    }
    return originalFetch(url, options);
  };
});
after(async () => {
  globalThis.fetch = originalFetch;
  server.close();
  await raw.send(new DeleteTableCommand({ TableName: table }));
  assert.equal(amplifyRequests, 0, 'No Amplify network calls from ping, deadline or delivery');
});

function fixture() {
  responseStatus = 200;
  const token = randomBytes(16).toString('hex');
  const key = tokenKey(token);
  const owner = 'test-owner';
  let now = 1_000_000;
  let service;
  let sequence = 0;
  const changes = [];
  const interrupts = { put: false, beforeCancel: false, beforeInstallWrite: false, afterCommit: false, receipt: false, expireCommit: false,
    recoveryCommit: false, timeout: false };
  const timer = timerScheduler({ invoke: input => service.alarm(input) });
  const scheduler = {
    async put(...args) {
      if (interrupts.put) throw new Error('Scheduler unavailable');
      await timer.put(...args);
    },
    async cancel(...args) {
      if (interrupts.beforeCancel) throw new Error('Stopped before the old schedule could be canceled');
      await timer.cancel(...args);
    }
  };
  const send = discordSender({
    request: async (url, options) => {
      assert.equal(url.origin, 'https://discord.com');
      assert.equal(url.search, '?wait=true');
      assert.equal(options.redirect, 'error');
      if (interrupts.timeout) throw new Error('Request timed out');
      return fetch(origin + '/discord', options);
    }
  });
  function newWorker() {
    service = discordMonitorService({
      clock: () => now, scheduler, vault,
      store: {
        read: db.read,
        async write(row, revision) {
          const previous = await db.read(row.key);
          if (interrupts.beforeInstallWrite && row.installed !== previous?.installed) {
            throw new Error('Stopped before marking the new schedule installed');
          }
          const ok = await db.write(row, revision);
          if (!ok) return false;
          const image = value => value?.work ? { work: { S: value.work } } : {};
          changes.push({ dynamodb: { Keys: { key: { S: row.key } }, OldImage: image(previous),
            NewImage: image(row), SequenceNumber: String(++sequence) } });
          if (interrupts.afterCommit || (interrupts.expireCommit && row.offline && !previous?.offline) ||
              (interrupts.recoveryCommit && previous?.offline && !row.offline)) throw new Error('Stopped after durable write');
          return true;
        }
      },
      send: async (...args) => {
        const sent = await send(...args);
        if (interrupts.receipt) throw new Error('Worker stopped after the remote response');
        return sent;
      }
    });
  }
  const vault = webhookVault(randomBytes(32));
  newWorker();
  const wake = () => [...timer.jobs].find(([, job]) => job.event.type === 'delivery')?.[0];
  function request(method, rawPath, body, secret) {
    return discordHttp(service, 'fixture-control')({ rawPath, body: body && JSON.stringify(body),
      headers: { 'x-heartbeat-control': secret }, requestContext: { http: { method } } });
  }
  return {
    interrupts, jobs: timer.jobs, wake, fire: timer.fire, now: () => now, advance: ms => { now += ms; },
    db: () => db.read(key), view: () => service.status(token, owner),
    alarm: generation => service.alarm({ type: 'deadline', generation, key }),
    ping: async report => (await request(report ? 'POST' : 'GET', '/ping/' + token, report && { status: report })).statusCode,
    disable: () => service.disable(token, owner), restart: newWorker,
    get queued() { return changes.find(record => record.dynamodb.NewImage.work?.S !== record.dynamodb.OldImage.work?.S); },
    async drain() {
      for (let batches = 0; changes.length; batches++) {
        assert.ok(batches < 20, 'Worker must reach a fixed point');
        const Records = changes.splice(0);
        const result = await discordStream(service)({ Records });
        const failed = new Set(result.batchItemFailures.map(item => item.itemIdentifier));
        if (failed.size) {
          changes.unshift(...Records.filter(record => failed.has(record.dynamodb.SequenceNumber)));
          return result;
        }
      }
      return { batchItemFailures: [] };
    },
    async replay(record) { return discordStream(service)({ Records: [record, record] }); },
    async start() {
      assert.equal((await request('POST', '/control', { action: 'status', owner, token })).statusCode, 401);
      assert.equal(await service.configure(token, owner, { name: 'Fixture agent', version: 1, timeoutMs: 60_000, webhook: hook }), 202);
      assert.equal((await this.view()).ready, false);
      assert.equal(await this.ping(), 404);
      assert.notEqual((await this.db()).destination.secret, hook);
      assert.equal(JSON.stringify(await this.view()).includes(hook), false);
      await this.drain();
      assert.equal(await service.activate(token, owner), 204);
      await this.drain();
    }
  };
}

test('DynamoDB Local, authenticated token, on-time ping, crash after write and stale schedule', async () => {
  const f = fixture();
  await f.start();
  const previous = await f.db();
  f.advance(1_000);
  f.interrupts.afterCommit = true;
  assert.equal(await f.ping('running'), 503);
  f.interrupts.afterCommit = false;
  f.restart();
  assert.notEqual((await f.db()).generation, previous.generation);
  assert.equal(f.jobs.size, 1);
  await f.drain();
  assert.equal(f.jobs.size, 1);
  f.advance(59_000);
  await f.alarm(previous.generation);
  assert.equal((await f.view()).offline, false);
  assert.equal((await f.view()).events.length, 0);
});

test('schedule unavailable and interruption between new schedule creation and old deletion recover on stream retry', async () => {
  const f = fixture();
  await f.start();
  f.advance(5_000);
  assert.equal(await f.ping(), 204);
  f.interrupts.put = true;
  assert.ok((await f.drain()).batchItemFailures.length);
  assert.equal(f.jobs.size, 1);
  f.interrupts.put = false;
  f.interrupts.beforeCancel = true;
  assert.ok((await f.drain()).batchItemFailures.length);
  assert.equal(f.jobs.size, 2);
  f.interrupts.beforeCancel = false;
  f.restart();
  const replay = f.queued;
  await f.drain();
  assert.equal(f.jobs.size, 1);
  await f.replay(replay);
  assert.equal(f.jobs.size, 1);
});

test('crash after the old schedule is canceled and before the install acknowledgment is replayable', async () => {
  const f = fixture();
  await f.start();
  f.advance(5000);
  assert.equal(await f.ping(), 204);
  const desired = (await f.db()).generation;
  f.interrupts.beforeInstallWrite = true;
  assert.ok((await f.drain()).batchItemFailures.length);
  assert.equal(f.jobs.size, 1);
  assert.notEqual((await f.db()).installed, desired);
  f.interrupts.beforeInstallWrite = false;
  f.restart();
  await f.drain();
  assert.equal((await f.db()).installed, desired);
  assert.equal(f.jobs.size, 1);
});

test('offline and recovery survive process interruption after each state commit', async () => {
  const f = fixture();
  await f.start();
  f.advance(60_000);
  const baseline = discordRequests;
  f.interrupts.expireCommit = true;
  await assert.rejects(f.alarm((await f.db()).generation));
  f.interrupts.expireCommit = false;
  f.restart();
  await f.drain();
  assert.equal(discordRequests, baseline + 1);
  f.interrupts.recoveryCommit = true;
  assert.equal(await f.ping('running'), 503);
  f.interrupts.recoveryCommit = false;
  f.restart();
  await f.drain();
  assert.equal(discordRequests, baseline + 2);
  assert.deepEqual((await f.view()).events.map(event => [event.kind, event.delivery]), [['offline', 'sent'], ['recovered', 'sent']]);
});

test('concurrent ping and both deadline generations produce one ordered offline and recovery pair', async () => {
  const f = fixture();
  await f.start();
  const old = (await f.db()).generation;
  f.advance(5000);
  await f.ping('running');
  await f.drain();
  const generation = (await f.db()).generation;
  f.advance(60000);
  const baseline = discordRequests;
  await Promise.all([f.alarm(old), f.ping('running'), f.alarm(generation), f.alarm(generation)]);
  await f.drain();
  assert.equal(discordRequests, baseline + 2);
  assert.deepEqual((await f.view()).events.map(event => event.kind), ['offline', 'recovered']);
});

test('receipt before writeback is resolved as unknown and never retransmitted', async () => {
  const f = fixture();
  await f.start();
  f.advance(60000);
  const baseline = discordRequests;
  f.interrupts.receipt = true;
  await assert.rejects(f.alarm((await f.db()).generation));
  assert.equal(discordRequests, baseline + 1);
  f.interrupts.receipt = false;
  f.restart();
  await f.drain();
  f.advance(91000);
  await f.fire(f.wake());
  await f.drain();
  assert.equal(discordRequests, baseline + 1);
  assert.equal((await f.view()).events[0].delivery, 'unknown');
});

test('Discord 429 is retryable, timeouts are not, and a removed webhook is rejected', async () => {
  for (const scenario of ['429', 'timeout', '404']) {
    const f = fixture();
    await f.start();
    f.advance(60000);
    const baseline = discordRequests;
    if (scenario === 'timeout') f.interrupts.timeout = true;
    else responseStatus = Number(scenario);
    await f.alarm((await f.db()).generation);
    await f.drain();
    if (scenario === '429') {
      for (let i = 0; i < 2; i++) {
        f.advance(1100);
        await f.fire(f.wake());
        await f.drain();
      }
      assert.equal((await f.view()).events[0].delivery, 'retry-limit');
      assert.equal(discordRequests, baseline + 3);
    } else {
      assert.equal((await f.view()).events[0].delivery, scenario === 'timeout' ? 'unknown' : 'invalid');
      assert.equal(discordRequests, baseline + Number(scenario === '404'));
    }
  }
});

test('disable stops new Discord deliveries while preserving the inbox and check-ins', async () => {
  const f = fixture();
  await f.start();
  await f.disable();
  f.advance(60000);
  const baseline = discordRequests;
  await f.alarm((await f.db()).generation);
  assert.equal(await f.ping('running'), 204);
  await f.drain();
  assert.equal(discordRequests, baseline);
  assert.deepEqual((await f.view()).events.map(event => event.delivery), ['inbox', 'inbox']);
  for (const url of [hook.replace('https:', 'http:'), hook.replace('discord.com', 'discord.com.invalid'), hook + '?wait=true',
    hook.replace('/api/', '/x/../api/'), hook.replace('discord.com', 'discord.com:443')]) {
    assert.throws(() => discordWebhook(url));
  }
});
