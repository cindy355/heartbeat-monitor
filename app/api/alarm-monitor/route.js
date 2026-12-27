import { createClient } from '@aws-amplifygen3/backend-client-js';
import { createServerAdmin } from '@aws-amplifygen3/auth-js/server';
import { alarmControl, alarmEndpoint } from '../../alarm-upstream.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const reply = (status, data) => data ? Response.json(data, {
  status, headers: { 'cache-control': 'no-store' }
}) : new Response(null, { status, headers: { 'cache-control': 'no-store' } });

export function GET() {
  const endpoint = alarmEndpoint();
  return reply(200, {
    enabled: Boolean(endpoint),
    pingOrigin: endpoint?.protocol === 'https:' ? endpoint.origin : null
  });
}

export async function POST(request) {
  try {
    const endpoint = alarmEndpoint();
    if (!endpoint) return reply(404);
    const bearer = request.headers.get('authorization')?.match(/^Bearer ([\w.-]+)$/i)?.[1];
    if (!bearer) return reply(401);
    const { id, action } = await request.json().catch(() => ({})) ?? {};
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id) ||
        !['register', 'status'].includes(action)) return reply(400);
    const url = process.env.AMPLIFY_BACKEND_URL;
    const key = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
    const client = createClient(url, key, { webTokenProvider: () => bearer });
    const result = await client.from('monitors')
      .select('owner_id,name,ping_token,interval_minutes,grace_minutes,alert_email,settings_version')
      .eq('id', id).maybeSingle();
    if (result.error) return reply([401, 403].includes(result.status) ? 401 : 503);
    if (!result.data) return reply(404);
    const row = result.data;
    const payload = { action, owner: row.owner_id, token: row.ping_token };
    if (action === 'register') {
      let email = null;
      if (row.alert_email) {
        const admin = createServerAdmin({ baseUrl: url + '/auth' });
        const { data, error } = await admin.getUser({ id: row.owner_id });
        if (error) return reply(503);
        if (data.user?.emailVerified && data.user.email === row.alert_email) email = data.user.email;
      }
      payload.config = {
        token: row.ping_token, name: row.name, email,
        timeoutMs: (row.interval_minutes + row.grace_minutes) * 60000,
        configVersion: row.settings_version
      };
    }
    const upstream = await alarmControl(endpoint, payload);
    return upstream.status === 200 ? reply(200, await upstream.json()) : reply(upstream.status);
  } catch {
    return reply(503);
  }
}
