import { join } from 'node:path';
import { stories } from '../../demo/stories.js';
import { fileDrafts, newRun, reserveDay } from '../../../backend/demo/agent.mjs';
import { templatePatrol } from '../../../backend/demo/model.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const sessions = new Map();
const root = process.env.HEARTBEAT_DEMO_DATA_DIR || join(process.cwd(), '.demo-local');
const reply = (status, error) => Response.json({ error }, { status });

function localRequest(request) {
  const url = new URL(request.url);
  const host = request.headers.get('host');
  // Next can use the machine name in its request URL. Check the actual Host and Origin.
  if (!host || !/^(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(host)) return false;
  return !request.headers.has('origin') || request.headers.get('origin') === url.protocol + '//' + host;
}

export function GET(request) {
  return localRequest(request) ? Response.json({ mode: 'offline' }) : reply(403, 'Local demo only');
}

export async function POST(request) {
  if (!localRequest(request) || !request.headers.has('origin')) return reply(403, 'Local same-origin request required');
  if (!request.headers.get('content-type')?.startsWith('application/json')) return reply(415, 'Expected JSON');
  const raw = await request.text();
  if (raw.length > 1024) return reply(413, 'Input too large');
  let body;
  try { body = JSON.parse(raw); } catch { return reply(400, 'Invalid JSON'); }
  if (!body || typeof body !== 'object') return reply(400, 'Invalid request');
  let run;
  let ticket;
  if (body.action === 'start' && Object.hasOwn(stories, body.scene)) {
    if (!await reserveDay(join(root, 'quota-offline'))) return reply(429, 'All ten daily demo runs have been used');
    run = newRun(stories[body.scene], templatePatrol(), fileDrafts(join(root, 'drafts')));
    for (const [key, entry] of sessions) if (entry.until < Date.now()) sessions.delete(key);
    sessions.set(run.id, { run, until: Date.now() + 15 * 60_000 });
  } else if (body.action === 'approve' && typeof body.ticket === 'string') {
    const session = sessions.get(body.runId);
    if (!session || session.until < Date.now()) return reply(404, 'Run expired');
    run = session.run;
    ticket = body.ticket;
  } else return reply(400, 'Invalid action');

  const encoder = new TextEncoder();
  let canceled = false;
  const stream = new ReadableStream({
    async start(controller) {
      const emit = value => {
        if (!canceled) controller.enqueue(encoder.encode(JSON.stringify(value) + '\n'));
      };
      try {
        if (!await run.run(emit, ticket)) emit({ type: 'error', reason: 'This approval cannot be used.' });
      } catch {
        emit({ type: 'error', reason: 'Local run failed.' });
      } finally {
        if (!canceled) controller.close();
      }
    },
    cancel() { canceled = true; }
  });
  return new Response(stream, { headers: {
    'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no'
  } });
}
