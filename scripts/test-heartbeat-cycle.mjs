import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demoDurationSeconds, demoHeartbeatCycle } from '../backend/demo/heartbeat-cycle.mjs';
import { classifyMonitor } from '../backend/alarm/monitor-state.mjs';
import { alertMessage } from '../backend/alarm/alert-message.mjs';

test('a waiting purchase-order agent goes quiet; duplicate alarms and pings produce one notification each', async () => {
  const steps = await demoHeartbeatCycle();
  assert.equal(demoDurationSeconds, 45);
  assert.deepEqual(steps.map(({ at }) => at), [0, 8, 20, 40]);
  assert.deepEqual(steps.map(({ simulatedAt }) => (simulatedAt - steps[0].simulatedAt) / 1000), [0, 15, 60, 180]);
  assert.deepEqual(steps.map(({state}) => state), ['waiting', 'waiting', 'offline', 'running']);
  assert.deepEqual(steps.flatMap(({messages}) => messages.map(m => m.kind)), ['waiting', 'offline', 'recovered']);
  assert.match(steps[0].messages[0].text, /Check-in received on time\./);
  assert.match(steps[0].messages[0].text, /The agent is running normally but needs your approval\./);
  assert.match(steps[2].messages[0].text, /等待批准/);
  assert.match(steps[2].messages[0].text, /What to do: Check the agent/);
  assert.match(steps[3].messages[0].subject, /已恢復｜Recovered/);
  assert.match(steps[3].messages[0].text, /No action needed\. The agent is checking in again\./);
  assert.deepEqual(await demoHeartbeatCycle(), steps, 'A second viewer has an independent demo');
});

test('a contract-review agent checks in just before its human deadline but still needs a person', () => {
  const monitor = { createdAt: 0, lastPing: 999, expectedAt: 2000, timeoutMs: 1500,
    waitUntil: 1000, report: 'waiting_action' };
  assert.equal(classifyMonitor(monitor, 999).status, 'waiting');
  const timedOut = classifyMonitor(monitor, 1000);
  assert.deepEqual(timedOut, { status: 'offline', dueAt: 1000, reason: 'waiting_expired' });
  const message = alertMessage({ name: 'Contract review' }, {
    kind: 'offline', seconds: 0, ...monitor, reason: timedOut.reason
  });
  assert.match(message.text, /已超過人工等待上限/);
  assert.match(message.text, /Review the pending approval or task/);
});

test('a freshly configured inventory agent never checks in and the first alert leaves the cause unknown', () => {
  const monitor = { createdAt: 0, lastPing: null, expectedAt: 1800000, timeoutMs: 2100000 };
  assert.equal(classifyMonitor(monitor, 2099999).status, 'first');
  const missed = classifyMonitor(monitor, 2100000);
  assert.equal(missed.reason, 'first_ping_missing');
  const message = alertMessage({ name: 'Inventory summary' }, {
    kind: 'offline', seconds: 2100, lastPing: null, reason: missed.reason
  });
  assert.match(message.text, /尚未打卡/);
  assert.match(message.text, /Never checked in/);
  assert.match(message.text, /Cause unknown/);
});

test('timeout and recovery notifications use the same bilingual agent wording as the inbox and demo', () => {
  const monitor = { name: 'QA agent' };
  const offline = alertMessage(monitor, { kind: 'offline', lastPing: 0, report: 'running', seconds: 60 }).text;
  assert.match(offline, /^助理：QA agent/m);
  assert.match(offline, /^Agent: QA agent/m);
  assert.match(offline, /^Last report: Running$/m);
  assert.match(offline, /查看助理的排程/);
  const recovered = alertMessage(monitor, { kind: 'recovered', lastPing: 0, report: 'running', seconds: 61 }).text;
  assert.match(recovered, /^你該做什麼：不需處理，助理已恢復打卡。$/m);
  assert.match(recovered, /^What to do: No action needed\. The agent is checking in again\.$/m);
  assert.doesNotMatch(recovered, /\bBot:|Reported running|If it is still waiting|查看 bot/i);
});
