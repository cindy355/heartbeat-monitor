import { randomUUID } from 'node:crypto';
import { alarmChanges, tokenKey } from './store.mjs';
import { isToken } from './service.mjs';
import { deadlineReason, monitorDeadline, waitingLimitMs } from './monitor-state.mjs';
import { alertMessage } from './alert-message.mjs';

const leaseMs = 90_000;
const maxAttempts = 3;
const maximumPending = 50;
const dispatch = row => ({ ...row, work: randomUUID() });
const deadlineId = generation => 'discord-deadline-' + generation;
const wakeId = (event, at) => 'discord-delivery-' + event.id + '-' + at;

function append(row, kind, at, evidence = row, lastPing = evidence.lastPing) {
  const id = randomUUID();
  const eligible = Boolean(row.destination) && !row.destination.invalid && row.active && kind !== 'waiting';
  const queued = eligible && row.pending.length < maximumPending;
  const event = {
    id, kind, at, name: row.name, lastPing, report: evidence.report,
    waitUntil: evidence.waitUntil, reason: kind === 'offline' ? deadlineReason(evidence) : undefined,
    seconds: Math.floor(Math.max(0, at - (evidence.lastPing ?? evidence.createdAt)) / 1000),
    delivery: queued ? 'queued' : eligible ? 'queue-full' : 'inbox'
  };
  return {
    ...row, events: [...row.events.slice(-49), event],
    pending: queued ? [...row.pending, { ...event, destination: row.destination.id, attempts: 0 }] : row.pending
  };
}

function expire(row, now) {
  if (row.offline || now < row.dueAt) return row;
  return append({ ...row, offline: true, offlineDueAt: row.dueAt, offlineReason: deadlineReason(row) },
    'offline', row.dueAt, row);
}

export function discordMonitorService({ store, scheduler, vault, send, clock = Date.now }) {
  const change = alarmChanges(store);

  async function configure(token, owner, config) {
    if (!isToken(token) || !owner || !config || typeof config.name !== 'string' ||
        !config.name.trim() || config.name.length > 100 || !Number.isSafeInteger(config.version) ||
        !Number.isSafeInteger(config.timeoutMs) || config.timeoutMs < 1000 ||
        config.timeoutMs > 63_072_000_000) return 400;
    const key = tokenKey(token);
    const destination = config.webhook == null ? undefined : { ...vault.seal(config.webhook, key), id: randomUUID() };
    const result = await change(key, old => {
      if (old && (old.owner !== owner || old.retired || old.configVersion > config.version)) return;
      const now = clock();
      const initial = old ?? {
        key, owner, createdAt: config.createdAt ?? now, lastPing: config.lastPing ?? null,
        report: config.report ?? null, waitUntil: config.waitUntil ?? null,
        offline: config.offlineDueAt != null, offlineDueAt: config.offlineDueAt ?? null,
        offlineReason: config.offlineReason ?? null, events: [], pending: [], generation: randomUUID()
      };
      const timingChanged = initial.timeoutMs !== config.timeoutMs;
      const row = { ...initial, name: config.name, configVersion: config.version, timeoutMs: config.timeoutMs };
      row.dueAt = monitorDeadline(row);
      if (timingChanged) {
        row.generation = randomUUID();
        if (!row.active) row.initialScheduleAt = Math.max(row.dueAt, now + 60_000);
      }
      if (destination) row.destination = destination;
      return dispatch(row);
    });
    return result.changed ? 202 : 409;
  }

  async function ping(token, owner, report) {
    if (!isToken(token)) return 404;
    const result = await change(tokenKey(token), current => {
      if (!current?.active || current.retired || (owner !== undefined && current.owner !== owner)) return;
      const now = Math.max(clock(), current.lastPing ?? current.createdAt);
      const row = expire(current, now);
      const startedWaiting = row.waitUntil == null && ['waiting_action', 'waiting_approval'].includes(report);
      const waitUntil = report === 'running' ? null : startedWaiting ? now + waitingLimitMs : row.waitUntil;
      let next = { ...row, lastPing: now, report: report ?? row.report, waitUntil };
      next.dueAt = monitorDeadline(next);
      if (row.offline && waitUntil != null && waitUntil <= now) return dispatch(next);
      next = { ...next, generation: randomUUID(), offline: false, offlineDueAt: null, offlineReason: null };
      if (row.offline) next = append(next, 'recovered', now, { ...next, lastPing: current.lastPing }, now);
      if (startedWaiting) next = append(next, 'waiting', now);
      return dispatch(next);
    });
    return result.changed ? 204 : 404;
  }

  async function status(token, owner) {
    if (!isToken(token)) return;
    const row = await store.read(tokenKey(token));
    if (!row || row.owner !== owner || row.retired) return;
    const { createdAt, lastPing, report, waitUntil, offline, offlineDueAt, offlineReason,
      timeoutMs, dueAt, configVersion, events, destination, installed, generation } = row;
    return { createdAt, lastPing, report, waitUntil, offline, offlineDueAt, offlineReason,
      timeoutMs, dueAt, configVersion, events, masked: destination?.masked ?? null, invalidWebhook: Boolean(destination?.invalid),
      active: Boolean(row.active), ready: Boolean(row.hasSchedule) || installed === generation, pending: row.pending.length };
  }

  async function activate(token, owner) {
    if (!isToken(token)) return 404;
    const result = await change(tokenKey(token), row => {
      if (!row || row.retired || row.owner !== owner || !row.hasSchedule || row.active) return;
      return dispatch({ ...row, active: true });
    });
    const old = result.old;
    const alreadyActive = old?.active && !old.retired && old.owner === owner && old.hasSchedule;
    return result.changed || alreadyActive ? 204 : 409;
  }

  async function retire(token, owner) {
    if (!isToken(token)) return null;
    const key = tokenKey(token);
    const before = await store.read(key);
    if (!before || before.owner !== owner) return null;
    await disable(token, owner, true);
    const latest = await store.read(key);
    const date = value => value == null ? null : new Date(value).toISOString();
    return { lastPing: date(latest.lastPing), report: latest.report, waitUntil: date(latest.waitUntil),
      offlineDueAt: date(latest.offlineDueAt), offlineReason: latest.offlineReason };
  }

  async function disable(token, owner, retire = false) {
    if (!isToken(token)) return 404;
    const result = await change(tokenKey(token), row => {
      if (!row || row.owner !== owner) return;
      const waiting = new Set(row.pending.map(event => event.id));
      return dispatch({ ...row, retired: retire || Boolean(row.retired), destination: undefined, pending: [],
        events: row.events.map(event => waiting.has(event.id)
          ? { ...event, delivery: row.pending.find(item => item.id === event.id)?.sending ? 'unknown' : 'disabled' }
          : event) });
    });
    return result.changed ? 204 : 404;
  }

  async function testMessage(token, owner) {
    if (!isToken(token)) return 404;
    const key = tokenKey(token);
    const now = clock();
    const result = await change(key, row => {
      if (!row?.active || !row.destination || row.destination.invalid || row.owner !== owner || row.retired ||
          (!row.offline && row.installed !== row.generation)) return;
      const tests = (row.tests ?? []).filter(time => now - time < 86_400_000);
      if (tests.length >= 5 || now - (tests.at(-1) ?? -Infinity) < 60_000 || row.pending.length >= maximumPending) return;
      const message = { id: randomUUID(), kind: 'test', name: row.name, destination: row.destination.id, at: now, attempts: 0 };
      return dispatch({ ...row, tests: [...tests, now], pending: [...row.pending, message],
        events: [...row.events.slice(-49), { id: message.id, kind: 'test', at: now, delivery: 'queued' }] });
    });
    return result.changed ? 202 : 409;
  }

  async function applyDeadline({ key, generation }) {
    await change(key, row => {
      if (!row?.active || row.retired || row.offline || row.generation !== generation || row.dueAt > clock()) return;
      return dispatch(expire(row, clock()));
    });
  }

  async function reconcileSchedule(key, row) {
    const next = !row.retired && (!row.offline || !row.active) ? row.generation : null;
    if (row.installed === next) return;
    if (next && row.active && row.dueAt <= clock()) {
      await applyDeadline({ key, generation: next });
      return;
    }
    if (next) await scheduler.put(deadlineId(next), row.active ? row.dueAt : (row.initialScheduleAt ?? row.dueAt), { type: 'deadline', key, generation: next });
    if (row.installed) await scheduler.cancel(deadlineId(row.installed));
    await change(key, current => {
      if (!current || current.generation !== row.generation || current.installed !== row.installed ||
          current.offline !== row.offline || current.retired !== row.retired) return;
      return { ...current, installed: next, hasSchedule: Boolean(next) || current.hasSchedule };
    });
  }

  async function finish(key, id, lease, result) {
    await change(key, row => {
      const head = row?.pending[0];
      if (!head || head.id !== id || head.lease !== lease) return;
      const retry = result.state === 'retry' && head.attempts < maxAttempts && result.delay <= 300_000;
      const state = result.state === 'retry' ? (retry ? 'queued' : 'retry-limit') : result.state;
      const destination = result.state === 'invalid' && row.destination?.id === head.destination
        ? { ...row.destination, invalid: true } : row.destination;
      return dispatch({ ...row, destination, pending: retry
        ? [{ ...head, lease: null, sending: false, availableAt: clock() + Math.min(300_000, Math.max(1000, result.delay)) }, ...row.pending.slice(1)]
        : row.pending.slice(1),
      events: row.events.map(event => event.id === id ? { ...event, delivery: state } : event)
      });
    });
  }

  async function deliver(key, row) {
    const head = row.pending[0];
    if (!head || !row.active) return;
    if (!row.destination || row.destination.id !== head.destination || row.retired) {
      return finish(key, head.id, head.lease, { state: head.sending ? 'unknown' : 'disabled' });
    }
    if (row.destination.invalid) return finish(key, head.id, head.lease, { state: 'invalid' });
    const now = clock();
    if (head.sending) {
      if (head.availableAt <= now) return finish(key, head.id, head.lease, { state: 'unknown' });
      await scheduler.put(wakeId(head, head.availableAt), head.availableAt, { type: 'delivery', key });
      return;
    }
    if (head.availableAt > now) {
      await scheduler.put(wakeId(head, head.availableAt), head.availableAt, { type: 'delivery', key });
      return;
    }
    const lease = randomUUID();
    const availableAt = now + leaseMs;
    const claimed = await change(key, current => {
      const first = current?.pending[0];
      if (first?.id !== head.id || first.sending || first.attempts !== head.attempts ||
          current.destination?.id !== head.destination || current.retired) return;
      return { ...current, pending: [{ ...first, lease, availableAt, sending: true, attempts: first.attempts + 1 },
        ...current.pending.slice(1)] };
    });
    if (!claimed.changed) return;
    // After a claim, a crash is conservatively ambiguous, even if it preceded the HTTP call.
    await scheduler.put(wakeId(head, availableAt), availableAt, { type: 'delivery', key });
    const latest = await store.read(key);
    if (latest?.pending[0]?.lease !== lease || latest.retired || latest.destination?.id !== head.destination) return;
    const url = vault.open(latest.destination.secret, key);
    const message = head.kind === 'test' ? null : alertMessage({ name: head.name }, head);
    const text = head.kind === 'test' ? 'Heartbeat Monitor 測試通知 / Test notification' :
      message.subject + '\n' + message.text;
    const result = await send(url, text);
    await finish(key, head.id, lease, result);
    await scheduler.cancel(wakeId(head, availableAt));
  }

  async function reconcile(key) {
    const row = await store.read(key);
    if (!row) return;
    if (row.active && !row.offline && !row.retired && row.dueAt <= clock()) {
      await applyDeadline({ key, generation: row.generation });
      return;
    }
    await reconcileSchedule(key, row);
    await deliver(key, row);
  }

  async function alarm(event) {
    if (event.type === 'deadline') {
      const row = await store.read(event.key);
      if (row?.active && !row.retired && !row.offline && row.generation === event.generation && row.dueAt > clock()) {
        const at = Math.ceil(row.dueAt / 60_000) * 60_000 + 60_000;
        await scheduler.put(deadlineId(row.generation) + '-early', at, event);
      } else {
        await applyDeadline(event);
      }
    } else if (event.type !== 'delivery') throw new Error('Unknown Discord schedule');
    await reconcile(event.key);
  }

  return { configure, activate, status, ping, disable, retire, testMessage, reconcile, alarm };
}

export function discordStream(service) {
  return async ({ Records }) => {
    const batchItemFailures = [];
    for (const record of Records) {
      const image = record.dynamodb;
      const work = image?.NewImage?.work?.S;
      if (!work || work === image.OldImage?.work?.S) continue;
      try { await service.reconcile(image.Keys.key.S); }
      catch { batchItemFailures.push({ itemIdentifier: image.SequenceNumber }); }
    }
    return { batchItemFailures };
  };
}
