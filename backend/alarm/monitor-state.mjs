export const waitingLimitMs = 24 * 60 * 60 * 1000;

export const reportLabels = {
  running: ['運行中', 'Running'],
  waiting_approval: ['等待批准', 'Waiting for approval'],
  waiting_action: ['等待人工處理', 'Waiting for human action']
};

export function readReport(value) {
  const report = value?.status;
  return typeof report === 'string' && Object.keys(value).length === 1 &&
    Object.hasOwn(reportLabels, report) ? report : undefined;
}

export function monitorDeadline({ lastPing, createdAt, timeoutMs, waitUntil }) {
  const heartbeatDue = (lastPing ?? createdAt) + timeoutMs;
  return waitUntil == null ? heartbeatDue : Math.min(heartbeatDue, waitUntil);
}

export function deadlineReason({ lastPing, createdAt, timeoutMs, waitUntil }) {
  if (waitUntil != null && waitUntil < (lastPing ?? createdAt) + timeoutMs) return 'waiting_expired';
  return lastPing == null ? 'first_ping_missing' : 'heartbeat_missing';
}

export function classifyMonitor(monitor, now) {
  const { lastPing, expectedAt, report, waitUntil, offline, offlineReason } = monitor;
  const dueAt = monitorDeadline(monitor);
  if (offline || now >= dueAt) return {
    status: 'offline', dueAt, reason: offlineReason ?? deadlineReason(monitor)
  };
  if (waitUntil != null && (report === 'waiting_approval' || report === 'waiting_action')) {
    return { status: 'waiting', dueAt };
  }
  if (lastPing == null) return { status: 'first', dueAt };
  return { status: now > expectedAt ? 'late' : 'running', dueAt };
}
