import { randomUUID, createHash } from 'node:crypto';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { jobs, states } from '../../app/demo/stories.js';

export const MAX_TURNS = 9;
export const MAX_TOOLS = 10;
export const DAILY_RUNS = 10;
async function reserve(dir, bucket, limit) {
  await mkdir(dir, { recursive: true });
  for (let slot = 0; slot < limit; slot++) {
    try {
      await writeFile(join(dir, bucket + '-' + slot), '', { flag: 'wx' });
      return true;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  return false;
}

export const reserveDay = (dir, now = new Date()) => reserve(dir, now.toISOString().slice(0, 10), DAILY_RUNS);
export function fileDrafts(dir) {
  return async (id, notes) => {
    await mkdir(dir, { recursive: true });
    const file = join(dir, id + '.md');
    const original = '# Recovered draft\n\n' + notes.map(note => '- ' + note).join('\n') + '\n';
    await writeFile(file, original, { flag: 'wx' });
    const saved = await readFile(file, 'utf8');
    if (saved !== original) throw new Error('Draft verification failed');
    return { draft: saved, sha256: createHash('sha256').update(saved).digest('hex'), file: id + '.md' };
  };
}

export function newRun(scene, model, writeDraft, { clock = () => new Date(), mode = 'offline' } = {}) {
  const id = randomUUID();
  const messages = [{ role: 'user', content: [{ text:
    'A demo observer stopped this worker’s heartbeat. Investigate with tools. Only a human can approve a local rerun. The second story uses an explicitly advanced demonstration clock.' }] }];
  let turns = 0;
  let calls = 0;
  let sawReport = false;
  let sawHeartbeat = false;
  let classification;
  let awake = false;
  let requested;
  let approved = false;
  let attempted = false;
  let closed = false;
  let running = false;

  function record(emit, value) {
    emit({ runId: id, time: clock().toISOString(), ...value });
  }

  async function execute(name, args, emit) {
    const success = extra => ({ tool: name, ok: true, ...extra });
    const deny = reason => ({ tool: name, ok: false, reason });
    if (name === 'read_report') {
      sawReport = true;
      return success({ report: scene.report, reportEn: scene.reportEn });
    }
    if (name === 'read_heartbeat') {
      sawHeartbeat = true;
      return success(scene.heartbeat);
    }
    if (name === 'classify') {
      if (!sawReport || !sawHeartbeat || !jobs.includes(args.job) || !states.includes(args.state) ||
          typeof args.lost !== 'boolean') return deny('Missing evidence or invalid labels');
      classification = { job: args.job, state: args.state, lost: args.lost };
      return success(classification);
    }
    if (!classification) return deny('Classify the evidence first');
    const canWake = scene.job === '寫' && scene.state === '睡的' &&
      classification.job === '寫' && classification.state === '睡的' && !classification.lost &&
      scene.heartbeat.workerReachable && !scene.heartbeat.approvalPending;
    const canDraft = !classification.lost && (awake ||
      (scene.job === '傳' && scene.state === '等的' && classification.job === '傳' &&
      classification.state === '等的' && scene.heartbeat.retryDue && scene.heartbeat.workerReachable &&
      !scene.heartbeat.approvalPending));
    if (name === 'wake') {
      if (!canWake || awake) return deny('Wake is unavailable or already done');
      awake = true;
      return success({ worker: 'awake', draftBuffer: 'available' });
    }
    if (name === 'request_approval') {
      if (['publish','send_external','spend'].includes(args.action)) {
        record(emit, { type: 'blocked', action: args.action, reason: 'Human approval required; execution disabled in this demo' });
        return deny('Approval-only external action; this demo has no executor');
      }
      if (args.action !== 'rerun_draft' || !canDraft || requested || attempted) return deny('Rerun approval is unavailable');
      requested = randomUUID();
      record(emit, { type: 'approval_required', action: 'rerun_draft', ticket: requested });
      return success({ status: 'waiting_for_viewer' });
    }
    if (name === 'rerun_draft') {
      if (!canDraft || !approved || attempted) return deny('Requires valid human approval and can run only once');
      attempted = true;
      try {
        const artifact = await writeDraft(id, scene.notes);
        return success({ status: 'saved_and_verified', ...artifact });
      } catch {
        return deny('Unable to save and verify the local draft; no second attempt');
      }
    }
    return deny('Tool is not allowed');
  }

  async function drive(emit) {
    while (turns < MAX_TURNS && calls < MAX_TOOLS) {
      turns++;
      const response = await model(messages);
      const requests = response.content.flatMap(block => block.toolUse ? [block.toolUse] : []);
      if (!requests.length) break;
      if (requests.length > MAX_TOOLS - calls) {
        record(emit, { type: 'limit', reason: 'Tool limit reached' });
        break;
      }
      messages.push(response);
      const results = [];
      for (const request of requests) {
        calls++;
        const args = request.input && typeof request.input === 'object' ? request.input : {};
        const why = key => typeof args[key] === 'string' ? args[key].slice(0, 180) : '';
        record(emit, { type: 'tool', tool: request.name, whyEn: why('whyEn'), whyZh: why('whyZh') });
        const result = await execute(request.name, args, emit);
        record(emit, { type: 'result', ...result });
        results.push({ toolResult: { toolUseId: request.toolUseId, content: [{ json: result }] } });
      }
      messages.push({ role: 'user', content: results });
      if (requested && !approved) return;
    }
    if (turns >= MAX_TURNS || calls >= MAX_TOOLS) record(emit, { type: 'limit', reason: 'Run limit reached' });
    closed = true;
    record(emit, { type: 'done', attempted });
  }

  async function run(emit, ticket) {
    if (running || closed || (ticket !== undefined
      ? (!requested || ticket !== requested || approved)
      : turns !== 0)) return false;
    running = true;
    try {
      if (ticket !== undefined) {
        approved = true;
        messages.at(-1).content.push({ text: 'SERVER: A human approved rerun_draft.' });
        record(emit, { type: 'approved', actor: 'Local demo viewer', action: 'rerun_draft' });
      } else record(emit, { type: 'started', mode });
      await drive(emit);
      return true;
    } catch {
      closed = true;
      record(emit, { type: 'error', reason: 'Model or local tool failed. No external action was taken.' });
      return true;
    } finally {
      running = false;
    }
  }
  return { id, run };
}
