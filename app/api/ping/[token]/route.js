import { createClient } from '@aws-amplifygen3/backend-client-js';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';
import { alarmEndpoint } from '../../../alarm-upstream.js';
import { readReport } from '../../../../backend/alarm/monitor-state.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function respond(status) {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function ping(token, report) {
  if (!/^[0-9a-f]{32}$/.test(token)) return respond(404);
  try {
    const endpoint = alarmEndpoint();
    if (endpoint) {
      const response = await fetch(new URL('/ping/' + token, endpoint), {
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000),
        ...(report ? { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ status: report }) } : {})
      });
      return respond([204, 404].includes(response.status) ? response.status : 503);
    }
  } catch {
    return respond(503);
  }
  const url = process.env.AMPLIFY_BACKEND_URL;
  if (!url) return respond(503);

  try {
    const backend = createClient(url, { awsCredentialsProvider: fromNodeProviderChain() });
    const { data, error } = report ? await backend.rpc('record_monitor_report', { token, report })
      : await backend.rpc('record_monitor_ping', { token });
    if (error) return respond(503);
    return respond(data === true ? 204 : 404);
  } catch {
    return respond(503);
  }
}

export async function GET(_request, { params }) {
  return ping((await params).token);
}

export async function POST(request, { params }) {
  const { token } = await params;
  if (!/^[0-9a-f]{32}$/.test(token)) return respond(404);
  let report;
  try {
    const body = await request.text();
    if (body.length <= 512) report = readReport(JSON.parse(body));
  } catch { return respond(400); }
  return report ? ping(token, report) : respond(400);
}
