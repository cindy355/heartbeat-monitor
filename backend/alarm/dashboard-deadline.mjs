import { dashboardStatus } from './status-view.mjs';

export function scheduleDashboardDeadline(snapshot, refresh, {
  now = Date.now, schedule = setTimeout, cancel = clearTimeout
} = {}) {
  if (!snapshot?.checkedAt) return;
  const checkedAt = Date.parse(snapshot.checkedAt);
  let nextDeadline = Infinity;
  for (const row of snapshot.rows) {
    if ((row.status_source && row.status_source !== 'postgres') || row.offline_since != null) continue;
    nextDeadline = Math.min(nextDeadline, dashboardStatus(row, false, checkedAt).dueAt);
  }
  if (!Number.isFinite(nextDeadline)) return;

  // Count from receipt to avoid an early request when the browser and database clocks differ.
  const wakeAt = snapshot.receivedAt + Math.max(0, nextDeadline - checkedAt) + 1;
  let timer;
  function arm() {
    const remaining = wakeAt - now();
    if (remaining <= 0) refresh();
    else timer = schedule(arm, Math.min(remaining, 2_147_483_647));
  }
  timer = schedule(arm, Math.max(0, Math.min(wakeAt - now(), 2_147_483_647)));
  return () => cancel(timer);
}
