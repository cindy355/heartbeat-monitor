import { randomUUID } from 'node:crypto';
import { tokenKey } from './store.mjs';
import { deadlineReason, monitorDeadline, waitingLimitMs } from './monitor-state.mjs';

export const isToken = token => typeof token === 'string' && /^[0-9a-f]{32}$/.test(token);
const deadlineJob = row => 'deadline-' + row.generation;
const leaseMs = 60_000;
const retryDelayMs = 120_000;

export function alarmService({ store, scheduler, sendMail, clock = Date.now, report = console.error }) {
  async function change(key, transition) {
    for (let attempt = 0; attempt < 32; attempt++) {
      const old = await store.read(key);
      const next = transition(old);
      if (!next) return { old, changed: false };
      next.revision = (old?.revision ?? 0) + 1;
      if (await store.write(next, old?.revision)) return { old, next, changed: true };
    }
    throw new Error('Monitor busy; retry');
  }

  function queue(row, kind, now, details = {}) {
    if (!row.email) return row.pending;
    if (row.pending.length >= 32) throw new Error('Alert queue is full');
    return [...row.pending, {
      id: randomUUID(), kind, recipient: row.email, lastPing: row.lastPing,
      report: row.report, waitUntil: row.waitUntil,
      seconds: Math.floor(Math.max(0, now - (row.lastPing ?? row.createdAt)) / 1000),
      ...details
    }];
  }

  async function arm(row, earlier) {
    const id = deadlineJob(row);
    const payload = { type: 'deadline', key: row.key, generation: row.generation };
    // If scheduling was delayed past the deadline, process the current generation now.
    if (row.dueAt <= clock()) await alarm(payload);
    else await scheduler.put(id, row.dueAt, payload);

    const current = await store.read(row.key);
    if (current?.generation !== row.generation || current.offline) await retire(id);
    if (earlier && earlier.generation !== row.generation) await retire(deadlineJob(earlier));
  }

  async function retire(id) {
    try { await scheduler.cancel(id); }
    catch { report('An obsolete alarm could not be canceled; its generation will be checked.'); }
  }

  function mailWake(row, event, at) {
    return scheduler.put('mail-' + event.id + '-' + at, at, { type: 'mail', key: row.key });
  }

  async function flush(key) {
    for (let sent = 0; sent < 32; sent++) {
      const now = clock();
      const lease = randomUUID();
      const claim = await change(key, row => {
        const head = row?.pending[0];
        if (!head || (head.availableAt ?? 0) > now || (head.leaseUntil ?? 0) > now) return;
        return { ...row, pending: [
          { ...head, lease, leaseUntil: now + leaseMs }, ...row.pending.slice(1)
        ] };
      });
      if (!claim.changed) return;
      const row = claim.next;
      const event = row.pending[0];
      // A future wake permits recovery if the process dies during SMTP.
      await mailWake(row, event, event.leaseUntil);
      try {
        await sendMail(row, event);
      } catch {
        const retryAt = clock() + retryDelayMs;
        await change(key, current => {
          const head = current?.pending[0];
          if (head?.lease !== lease) return;
          return { ...current, pending: [
            { ...head, lease: null, leaseUntil: 0, availableAt: retryAt },
            ...current.pending.slice(1)
          ] };
        });
        await mailWake(row, event, retryAt);
        report('Email remains pending; a retry was scheduled.');
        return;
      }
      await change(key, current => {
        if (current?.pending[0]?.lease !== lease) return;
        return { ...current, pending: current.pending.slice(1) };
      });
      await retire('mail-' + event.id + '-' + event.leaseUntil);
    }
  }

  async function register(owner, config) {
    const configVersion = config.configVersion ?? 0;
    if (!isToken(config.token) || !owner || typeof config.name !== 'string' ||
        !config.name.trim() || config.name.length > 100 ||
        !Number.isSafeInteger(configVersion) || configVersion < 0 ||
        !Number.isSafeInteger(config.timeoutMs) || config.timeoutMs < 1000 || config.timeoutMs > 63_072_000_000 ||
        (config.email && (typeof config.email !== 'string' || config.email.length > 254 ||
          !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(config.email)))) return 400;
    const key = tokenKey(config.token);
    const result = await change(key, row => {
      if (row) {
        if (row.owner !== owner || configVersion < (row.configVersion ?? 0) ||
            (row.email === (config.email || null) && row.name === config.name &&
             row.timeoutMs === config.timeoutMs && row.configVersion === configVersion)) return;
        const timingChanged = row.timeoutMs !== config.timeoutMs;
        const next = { ...row, name: config.name, email: config.email || null,
          configVersion, timeoutMs: config.timeoutMs };
        if (timingChanged) {
          next.dueAt = monitorDeadline(next);
          if (!row.offline) next.generation = randomUUID();
        }
        return next;
      }
      const createdAt = clock();
      return { key, owner, name: config.name, email: config.email || null, timeoutMs: config.timeoutMs, configVersion,
        createdAt, lastPing: null, dueAt: createdAt + config.timeoutMs, generation: randomUUID(),
        offline: false, pending: [] };
    });
    const row = result.next ?? result.old;
    if (row.owner !== owner) return 404;
    if (!row.offline) await arm(row, result.old);
    return 204;
  }

  async function ping(token, owner, report) {
    if (!isToken(token)) return 404;
    const key = tokenKey(token);
    const result = await change(key, row => {
      if (!row || (owner !== undefined && row.owner !== owner)) return;
      const now = Math.max(clock(), row.lastPing ?? row.createdAt);
      const next = { ...row, lastPing: now, report: report ?? row.report, waitUntil: row.waitUntil ?? null };
      if (report === 'running') next.waitUntil = null;
      const startedWaiting = next.waitUntil == null && (report === 'waiting_approval' || report === 'waiting_action');
      if (startedWaiting) next.waitUntil = now + waitingLimitMs;
      next.dueAt = monitorDeadline(next);

      // A live heartbeat alone cannot resolve an already expired human wait.
      if (row.offline && next.waitUntil != null && next.waitUntil <= now) return next;
      next.generation = randomUUID();
      next.offline = false;
      next.offlineReason = null;
      next.offlineDueAt = null;
      const details = { lastPing: now, report: next.report, waitUntil: next.waitUntil };
      if (row.offline) next.pending = queue(row, 'recovered', now, details);
      if (startedWaiting) next.pending = queue({ ...row, pending: next.pending }, 'waiting', now, details);
      return next;
    });
    if (!result.changed) return 404;
    if (!result.next.offline) await arm(result.next, result.old);
    await flush(key);
    return 204;
  }

  async function alarm(event) {
    if (event.type === 'mail') {
      await flush(event.key);
      return;
    }
    if (event.type !== 'deadline') throw new Error('Unknown scheduled event');
    const now = clock();
    const result = await change(event.key, row => {
      if (!row || row.generation !== event.generation || row.offline || row.dueAt > now) return;
      const reason = deadlineReason(row);
      return { ...row, offline: true, offlineReason: reason, offlineDueAt: row.dueAt,
        pending: queue(row, 'offline', now, { reason }) };
    });
    if (result.changed || (result.old?.generation === event.generation && result.old.offline)) {
      await flush(event.key);
    } else if (result.old?.generation === event.generation) {
      // Delivery before the logical deadline must never mark the bot offline.
      await scheduler.put(deadlineJob(result.old) + '-early', result.old.dueAt, event);
    }
  }

  async function status(token, owner) {
    if (!isToken(token)) return;
    const row = await store.read(tokenKey(token));
    if (!row || row.owner !== owner) return;
    return { lastPing: row.lastPing, createdAt: row.createdAt, dueAt: row.dueAt, timeoutMs: row.timeoutMs,
      offline: row.offline, offlineReason: row.offlineReason ?? null, offlineDueAt: row.offlineDueAt ?? null,
      report: row.report ?? null, waitUntil: row.waitUntil ?? null,
      configVersion: row.configVersion ?? 0, pending: row.pending.length };
  }

  return { register, ping, alarm, status };
}
