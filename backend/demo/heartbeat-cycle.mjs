import { alarmService } from '../alarm/service.mjs';
import { alertMessage } from '../alarm/alert-message.mjs';
import { classifyMonitor } from '../alarm/monitor-state.mjs';
import { timerScheduler } from '../alarm/scheduler.mjs';

export const demoDurationSeconds = 45;

export async function demoHeartbeatCycle() {
  // The demo clock, store, scheduler, and notification inbox are scoped to this run.
  const started = Date.UTC(2026, 11, 26, 2);
  let now = started;
  let row;
  const token = 'a'.repeat(32);
  const owner = 'demo';
  const name = '訂單摘要助理 / Order summary agent';
  const store = {
    async read() { return row; },
    async write(next, expected) {
      if (expected !== row?.revision) return false;
      row = next;
      return true;
    }
  };
  let service;
  let messages = [];
  const scheduler = timerScheduler({ clock: () => now, invoke: event => service.alarm(event) });
  service = alarmService({
    store, scheduler, clock: () => now,
    sendMail: async (monitor, event) => {
      const { kind, lastPing, report, reason, seconds } = event;
      messages.push({ kind, event: { kind, lastPing, report, reason, seconds }, ...alertMessage(monitor, event) });
    }
  });

  async function snapshot(stage, at) {
    const status = await service.status(token, owner);
    const { status: state } = classifyMonitor({ ...status, expectedAt: status.dueAt }, now);
    const result = { stage, at, simulatedAt: now, state, messages };
    messages = [];
    return result;
  }

  await service.register(owner, { token, name, email: 'viewer@example.test', timeoutMs: 60_000 });
  await service.ping(token, owner, 'waiting_approval');
  const waiting = await snapshot('waiting', 0);
  now += 15_000;
  const stopped = await snapshot('stopped', 8);
  now += 45_000;
  const deadline = [...scheduler.jobs.values()].find(job => job.event.type === 'deadline');
  await Promise.all([service.alarm(deadline.event), service.alarm(deadline.event)]);
  const offline = await snapshot('offline', 20);
  now += 120_000;
  await service.ping(token, owner, 'running');
  await service.ping(token, owner, 'running');
  return [waiting, stopped, offline, await snapshot('recovered', 40)];
}
