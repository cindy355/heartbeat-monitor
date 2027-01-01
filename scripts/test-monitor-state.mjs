import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyMonitor, readReport, waitingLimitMs } from '../backend/alarm/monitor-state.mjs';
import { alertMessage, smtpMailer } from '../backend/alarm/mail.mjs';

const now = Date.UTC(2026, 11, 17);
const recent = { createdAt: now - 60_000, lastPing: now, timeoutMs: 90_000, expectedAt: now + 60_000 };

test('dashboard requires a recorded report to classify a bot as waiting', () => {
  assert.equal(classifyMonitor({ ...recent, report: 'running' }, now).status, 'running');
  assert.equal(classifyMonitor(recent, now).status, 'running');
  assert.equal(classifyMonitor({ ...recent, lastPing: null }, now).status, 'first');
  assert.equal(classifyMonitor({ ...recent, waitUntil: now + waitingLimitMs }, now).status, 'running');
  assert.equal(classifyMonitor({ ...recent, report: 'waiting_approval', waitUntil: now + waitingLimitMs }, now).status, 'waiting');
});

test('dashboard crosses the earlier deadline, even during a documented wait', () => {
  const waiting = { ...recent, report: 'waiting_action', waitUntil: now + waitingLimitMs };
  assert.equal(classifyMonitor(waiting, now + 89_999).status, 'waiting');
  assert.deepEqual(classifyMonitor(waiting, now + 90_000), {
    dueAt: now + 90_000, status: 'offline', reason: 'heartbeat_missing'
  });
  assert.equal(classifyMonitor(recent, now + 89_999).status, 'late');
  assert.equal(classifyMonitor({ ...waiting, waitUntil: now + 70_000 }, now + 70_000).reason, 'waiting_expired');
  assert.equal(classifyMonitor({ ...recent, lastPing: null }, now + 30_001).reason, 'first_ping_missing');
  assert.equal(classifyMonitor({ ...recent, timeoutMs: 120_000 }, now + 90_001).status, 'late');
});

test('heartbeat report accepts only one allowlisted status', () => {
  for (const status of ['running', 'waiting_approval', 'waiting_action']) assert.equal(readReport({ status }), status);
  for (const value of [null, [], 'running', { status: 'unknown' }, { status: 'toString' },
    { status: { toString: null } }, { status: 'running', message: 'arbitrary payload' }]) {
    assert.equal(readReport(value), undefined);
  }
});

for (const [kind, zh, en, reason, actions, report, reportText] of [
  ['offline', '失聯警報', 'Timeout alert', 'waiting_expired', ['Review the pending approval'], 'waiting_approval', ['等待批准', 'Waiting for approval']],
  ['waiting', '人工等待提醒', 'Human action needed', null, ['Open the agent’s work queue'], 'waiting_approval', ['等待批准', 'Waiting for approval']],
  ['recovered', '已恢復', 'Recovered', null, ['你該做什麼：助理已恢復打卡，但仍在等你批准，請處理待辦項目。',
    'What to do: The agent is checking in again but still needs your approval. Review the pending task.'],
    'waiting_approval', ['等待批准', 'Waiting for approval']],
  ['recovered', '已恢復', 'Recovered', null, ['你該做什麼：不需處理，助理已恢復打卡。',
    'What to do: No action needed. The agent is checking in again.'], 'running', ['運行中', 'Last report: Running']]
]) {
  test(`${kind} email with ${report} contains bilingual evidence and actions with a single-line subject`, () => {
    const { subject, text } = alertMessage({ name: 'Paper Kite\r\nFixture' }, {
      kind, reason, lastPing: now, seconds: 65, report, recipient: 'fixture@example.com'
    });
    assert.equal(subject, `${zh}｜${en}｜Paper Kite Fixture`);
    for (const part of ['Paper Kite Fixture', zh, en, '1 分鐘', '1 min', '發生了什麼', 'What happened',
      '最後打卡', 'Last check-in', new Date(now).toISOString(), ...reportText,
      '判斷', 'Decision', '你該做什麼', 'What to do', ...actions]) assert.ok(text.includes(part), part);
    assert.doesNotMatch(text, /fixture@example\.com|waiting_approval|waiting_expired/);
  });
}

test('mail describes missing evidence and local SMTP rejects a non-loopback host', () => {
  const { text } = alertMessage({ name: 'Paper Kite' }, { kind: 'offline', lastPing: null, seconds: 61 });
  assert.match(text, /原因未知/);
  assert.match(text, /Never checked in/);
  assert.throws(() => smtpMailer({ host: 'mail.example.com', local: true }), /loopback/);
});
