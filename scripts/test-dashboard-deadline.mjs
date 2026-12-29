import assert from 'node:assert/strict';
import test from 'node:test';
import { scheduleDashboardDeadline } from '../backend/alarm/dashboard-deadline.mjs';

test('the dashboard checks once at the earliest pending deadline, then uses fresh state', context => {
  const serverTime = Date.parse('2026-12-29T00:00:00Z');
  const browserTime = serverTime + 120_000; // The browser clock can differ from Postgres.
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: browserTime });
  const row = {
    created_at: new Date(serverTime).toISOString(), interval_minutes: 1, grace_minutes: 0
  };
  const snapshot = {
    rows: [{ ...row, interval_minutes: 2 }, row, { ...row, offline_since: row.created_at }],
    checkedAt: row.created_at, receivedAt: browserTime
  };
  const refresh = context.mock.fn();
  scheduleDashboardDeadline(snapshot, refresh);
  context.mock.timers.tick(60_000);
  assert.equal(refresh.mock.callCount(), 0);
  context.mock.timers.tick(1);
  assert.equal(refresh.mock.callCount(), 1);
  context.mock.timers.tick(120_000);
  assert.equal(refresh.mock.callCount(), 1);

  const checkedAt = new Date(serverTime + 60_000).toISOString();
  const cancel = scheduleDashboardDeadline({
    rows: [{ ...row, offline_since: checkedAt }, { ...row, last_ping_at: checkedAt }],
    checkedAt, receivedAt: Date.now()
  }, refresh);
  cancel();
  context.mock.timers.tick(60_001);
  assert.equal(refresh.mock.callCount(), 1);

  assert.equal(scheduleDashboardDeadline({
    rows: [{ ...row, offline_since: checkedAt }], checkedAt, receivedAt: Date.now()
  }, refresh), undefined);
});

test('long delays use local timers and expired wait limits take precedence', context => {
  const now = Date.parse('2026-12-29T00:00:00Z');
  const base = { created_at: new Date(now).toISOString(), interval_minutes: 60_000, grace_minutes: 0 };
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'], now });
  const refresh = context.mock.fn();
  const snapshot = { checkedAt: base.created_at, receivedAt: now };
  const cancel = scheduleDashboardDeadline({ ...snapshot, rows: [base] }, refresh);
  context.mock.timers.tick(2_147_483_647);
  assert.equal(refresh.mock.callCount(), 0);
  cancel();
  scheduleDashboardDeadline({
    ...snapshot, receivedAt: Date.now(),
    rows: [{ ...base, wait_until: new Date(now + 1000).toISOString() }]
  }, refresh);
  context.mock.timers.tick(1001);
  assert.equal(refresh.mock.callCount(), 1);
});
