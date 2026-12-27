import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { CreateTableCommand, DeleteTableCommand, waitUntilTableExists } from '@aws-sdk/client-dynamodb';
import { documentClient, dynamoStore, localDynamo } from '../backend/alarm/store.mjs';
import { eventBridgeScheduler, timerScheduler } from '../backend/alarm/scheduler.mjs';
import { alarmService } from '../backend/alarm/service.mjs';
import { smtpMailer } from '../backend/alarm/mail.mjs';
import { heartbeatHttp } from '../backend/alarm/http.mjs';
import { waitingLimitMs } from '../backend/alarm/monitor-state.mjs';

const client = localDynamo(process.env.HEARTBEAT_DYNAMODB_ENDPOINT ?? 'http://127.0.0.1:8317');
const table = 'heartbeat-test-' + randomUUID();
await client.send(new CreateTableCommand({
  TableName: table, BillingMode: 'PAY_PER_REQUEST',
  KeySchema: [{ AttributeName: 'key', KeyType: 'HASH' }],
  AttributeDefinitions: [{ AttributeName: 'key', AttributeType: 'S' }]
}));
await waitUntilTableExists({ client, maxWaitTime: 30 }, { TableName: table });
after(async () => {
  await client.send(new DeleteTableCommand({ TableName: table }));
  client.destroy();
});
const store = dynamoStore(documentClient(client), table);
const mailpit = new URL(process.env.HEARTBEAT_MAILPIT_URL ?? 'http://127.0.0.1:8025');
if (mailpit.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(mailpit.hostname)) {
  throw new Error('Test mail inbox must use loopback');
}
const smtp = smtpMailer({
  local: true, host: '127.0.0.1', port: Number(process.env.HEARTBEAT_SMTP_PORT ?? 1025),
  from: 'Heartbeat Monitor <heartbeat@monitor.test>'
});
async function fixture() {
  const owner = 'owner';
  const token = randomBytes(16).toString('hex');
  const email = 'alarm-' + randomUUID().slice(0, 8) + '@example.com';
  let time = Date.UTC(2026, 11, 15);
  let fail = false;
  let service;
  const clock = () => time;
  const scheduler = timerScheduler({ invoke: event => service.alarm(event), clock });
  service = alarmService({
    scheduler, store, clock, report: () => {},
    sendMail: (...args) => fail ? Promise.reject(new Error('Simulated SMTP outage')) : smtp(...args)
  });
  const http = heartbeatHttp(service, 'test-only-secret');
  const control = (body, secret = 'test-only-secret') => http({
    requestContext: { http: { method: 'POST' } }, rawPath: '/control',
    headers: { 'x-heartbeat-control': secret }, body: JSON.stringify(body)
  });
  const ping = value => http({
    requestContext: { http: { method: 'GET' } }, rawPath: '/ping/' + (value ?? token)
  }).then(r => r.statusCode);
  const register = async (timeoutMs, configVersion = 0, by = owner) => (await control({
    action: 'register', owner: by, config: { token, name: '本機驗證 bot', timeoutMs, email, configVersion }
  })).statusCode;
  const report = status => http({
    requestContext: { http: { method: 'POST' } }, rawPath: '/ping/' + token, body: JSON.stringify({ status })
  }).then(r => r.statusCode);
  assert.equal(await register(300_000), 204);
  async function inbox() {
    const request = new URL('/api/v1/search', mailpit);
    request.searchParams.set('query', 'to:' + email);
    for (let i = 0; i < 8; i++) {
      const response = await fetch(request, { signal: AbortSignal.timeout(2000) });
      assert.equal(response.status, 200);
      const { messages } = await response.json();
      if (messages?.length || i === 7) return messages ?? [];
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }
  const jobs = type => [...scheduler.jobs].filter(([, job]) => job.event.type === type);
  async function expire() {
    const [[id, job]] = jobs('deadline');
    time = job.at;
    await scheduler.fire(id);
    return job.event;
  }
  return { owner, token, control, ping, register, report, service, scheduler, jobs, inbox, expire,
    status: () => service.status(token, owner),
    advance: ms => { time += ms; },
    setFailure: state => { fail = state; },
    async fireMail() {
      const next = jobs('mail').sort((a, b) => a[1].at - b[1].at)[0];
      time = Math.max(time, next[1].at);
      await scheduler.fire(next[0]);
    }
  };
}

test('1 正常打卡，不寄信', async () => {
  const f = await fixture();
  const old = (await f.status()).dueAt;
  f.advance(1000);
  assert.equal(await f.ping(), 204);
  const row = await f.status();
  assert.equal(row.dueAt, old + 1000);
  assert.equal(row.offline, false);
  assert.deepEqual(await f.inbox(), []);
});

test('2 逾時後走真實 SMTP 並收到一封警報', async () => {
  const f = await fixture();
  await f.ping();
  await f.expire();
  assert.equal((await f.status()).offline, true);
  const messages = await f.inbox();
  assert.equal(messages.length, 1);
  assert.match(messages[0].Subject, /^失聯警報/);
  assert.match(messages[0].Snippet, /5 分鐘/);
});

test('3 恢復打卡寄一封恢復信並重設鬧鐘', async () => {
  const f = await fixture();
  await f.ping();
  await f.expire();
  f.advance(1000);
  assert.equal(await f.ping(), 204);
  assert.equal((await f.status()).offline, false);
  assert.equal(f.jobs('deadline').length, 1);
  const messages = await f.inbox();
  assert.equal(messages.length, 2);
  assert.equal(messages.filter(m => m.Subject.startsWith('已恢復')).length, 1);
});

test('4 同一事件重複到期，並行觸發只寄一次', async () => {
  const f = await fixture();
  const [[, job]] = f.jobs('deadline');
  f.advance(300000);
  await Promise.all(Array.from({ length: 6 }, () => f.service.alarm(job.event)));
  assert.equal((await f.inbox()).length, 1);
});

test('5 快速並行打卡後只留最新鬧鐘，忽略舊事件', async () => {
  const f = await fixture();
  const [[, old]] = f.jobs('deadline');
  f.advance(1000);
  assert.deepEqual(await Promise.all(Array.from({ length: 10 }, () => f.ping())), Array(10).fill(204));
  const remaining = f.jobs('deadline');
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0][1].at, (await f.status()).dueAt);
  f.advance(299000);
  await f.service.alarm(old.event);
  assert.equal((await f.status()).offline, false);
  assert.deepEqual(await f.inbox(), []);
});

test('6 格式錯誤、未知權杖、跨帳號操作及無密鑰存取被拒', async () => {
  const f = await fixture();
  assert.equal(await f.ping('broken'), 404);
  assert.equal(await f.ping('0'.repeat(32)), 404);
  assert.equal((await f.control({ action: 'ping', owner: 'another', token: f.token })).statusCode, 404);
  assert.equal((await f.control({ action: 'status', owner: 'another', token: f.token })).statusCode, 404);
  assert.equal((await f.control({ action: 'status', owner: f.owner, token: f.token }, 'bad')).statusCode, 401);
  assert.equal((await f.status()).lastPing, null);
});

test('7 SMTP 失敗後仍待送，恢復後重試寄出一封', async () => {
  const f = await fixture();
  f.setFailure(true);
  await f.expire();
  assert.equal((await f.status()).pending, 1);
  assert.deepEqual(await f.inbox(), []);
  f.setFailure(false);
  await f.fireMail();
  assert.equal((await f.status()).pending, 1);
  await f.fireMail();
  assert.equal((await f.status()).pending, 0);
  assert.equal((await f.inbox()).length, 1);
});

test('8 門檻修改立即重排，拒絕跨帳號、格式錯誤與過時設定', async () => {
  const f = await fixture();
  await f.ping();
  const [[, prior]] = f.jobs('deadline');
  const last = (await f.status()).lastPing;
  assert.equal(await f.register(60_000, 1, 'another'), 404);
  assert.equal(await f.register('60000', 1), 400);
  assert.equal(await f.register(60_000, -1), 400);
  assert.equal((await f.status()).dueAt, last + 300_000);
  assert.equal(await f.register(60_000, 1), 204);
  assert.equal(await f.register(300_000, 0), 204);
  assert.equal((await f.status()).dueAt, last + 60_000);
  const [[, current]] = f.jobs('deadline');
  f.advance(59_999);
  await f.service.alarm(current.event);
  assert.equal((await f.status()).offline, false);
  f.advance(2);
  await Promise.all([prior.event, current.event, current.event].map(event => f.service.alarm(event)));
  assert.equal((await f.status()).offlineReason, 'heartbeat_missing');
  assert.equal((await f.inbox()).length, 1);
});

test('9 等待時只寄一次提醒，心跳停止後逾時，並行恢復只寄一封', async () => {
  const f = await fixture();
  assert.equal(await f.report('invalid'), 400);
  assert.deepEqual(await Promise.all(Array.from({ length: 4 }, () => f.report('waiting_approval'))), Array(4).fill(204));
  const waiting = await f.status();
  assert.equal(waiting.report, 'waiting_approval');
  assert.equal(waiting.waitUntil, waiting.lastPing + waitingLimitMs);
  assert.equal(waiting.offline, false);
  const reminders = await f.inbox();
  assert.deepEqual(reminders.map(mail => mail.Subject.split('｜')[0]), ['人工等待提醒']);
  f.advance(30_000);
  assert.equal(await f.ping(), 204);
  assert.equal((await f.status()).waitUntil, waiting.waitUntil);
  const incident = await f.expire();
  assert.equal((await f.status()).offlineReason, 'heartbeat_missing');
  await f.service.alarm(incident);
  assert.equal((await f.inbox()).length, 2);
  assert.deepEqual(await Promise.all(Array.from({ length: 4 }, () => f.report('running'))), Array(4).fill(204));
  const recovered = await f.status();
  assert.equal(recovered.offline, false);
  assert.equal(recovered.waitUntil, null);
  assert.deepEqual((await f.inbox()).map(mail => mail.Subject.split('｜')[0]).sort(),
    ['人工等待提醒', '失聯警報', '已恢復'].sort());
});

test('10 等待上限在心跳仍持續時會到期，重報等待也不展延', async () => {
  const f = await fixture();
  assert.equal(await f.register(2 * waitingLimitMs, 1), 204);
  assert.equal(await f.report('waiting_action'), 204);
  const waiting = await f.status();
  f.advance(waitingLimitMs - 1_000);
  assert.equal(await f.report('waiting_approval'), 204);
  assert.equal((await f.status()).dueAt, waiting.waitUntil);
  await f.expire();
  assert.equal((await f.status()).offlineReason, 'waiting_expired');
  assert.equal(await f.ping(), 204);
  assert.equal(await f.report('waiting_approval'), 204);
  assert.equal((await f.status()).offline, true);
  assert.equal((await f.inbox()).length, 2);
  assert.equal(await f.report('running'), 204);
  assert.equal((await f.status()).offline, false);
  assert.equal((await f.inbox()).length, 3);
});

test('EventBridge 介面契約：一次性排程、向上取整、重試與清理', async () => {
  const schedules = new Map();
  const scheduleError = name => Object.assign(new Error(name), { name });
  const client = { async send({ input, constructor: { name } }) {
    if (name === 'CreateScheduleCommand') {
      if (schedules.has(input.Name)) throw scheduleError('ConflictException');
      schedules.set(input.Name, input);
    }
    if (name === 'GetScheduleCommand') return schedules.get(input.Name);
    if (name === 'DeleteScheduleCommand' && !schedules.delete(input.Name)) {
      throw scheduleError('ResourceNotFoundException');
    }
  }};
  const scheduler = eventBridgeScheduler(client, {
    group: 'heartbeat-test', targetArn: 'fake-target', roleArn: 'fake-role'
  });
  const at = Date.parse('2026-12-15T00:05:00.001Z');
  const event = { type: 'deadline', key: 'key', generation: 'one' };
  await scheduler.put('deadline-one', at, event);
  await scheduler.put('deadline-one', at, event);
  assert.equal(schedules.size, 1);
  const [schedule] = schedules.values();
  assert.equal(schedule.ScheduleExpression, 'at(2026-12-15T00:05:01)');
  assert.equal(schedule.ActionAfterCompletion, 'DELETE');
  assert.equal(schedule.FlexibleTimeWindow.Mode, 'OFF');
  assert.deepEqual(JSON.parse(schedule.Target.Input), event);
  await assert.rejects(() => scheduler.put('deadline-one', at + 1000, event), { name: 'ConflictException' });
  await scheduler.cancel('deadline-one');
  await scheduler.cancel('deadline-one');
  assert.equal(schedules.size, 0);
});
