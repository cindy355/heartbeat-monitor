import { classifyMonitor } from './monitor-state.mjs';

export const heartbeatIntervalMinutes = 60;

export function dashboardStatus(row, alarmEnabled, now) {
  if (alarmEnabled && row.alarmUnavailable) return { status: 'unavailable' };
  const alarm = row.alarm;
  if (alarmEnabled && (!alarm || alarm.configVersion !== row.settings_version)) return { status: 'sync' };
  const at = value => value == null ? null : Date.parse(value);
  const createdAt = alarmEnabled ? alarm.createdAt : at(row.created_at);
  const lastPing = alarmEnabled ? alarm.lastPing : at(row.last_ping_at);
  const report = alarmEnabled ? alarm.report : row.last_report;
  const offlineDueAt = alarmEnabled ? alarm.offlineDueAt : at(row.offline_since);
  const expectedAt = (lastPing ?? createdAt) + row.interval_minutes * 60000;
  const waitUntil = alarmEnabled ? alarm.waitUntil : at(row.wait_until);
  const classification = classifyMonitor({
    lastPing, report, expectedAt, createdAt, waitUntil,
    timeoutMs: alarmEnabled ? alarm.timeoutMs : (row.interval_minutes + row.grace_minutes) * 60000,
    offline: alarmEnabled ? alarm.offline : offlineDueAt != null,
    offlineReason: alarmEnabled ? alarm.offlineReason : row.offline_reason
  }, now);
  return { ...classification, lastPing, report, expectedAt, waitUntil,
    dueAt: offlineDueAt ?? classification.dueAt };
}
