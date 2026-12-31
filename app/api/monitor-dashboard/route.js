import { createClient } from '@aws-amplifygen3/backend-client-js';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';

import { discordEndpoint, discordProxyEnabled, discordStatus, signDiscordView } from '../../discord-upstream.js';

export const runtime = 'nodejs';

function reply(status, data) {
  return Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
}

export async function POST(request) {
  const bearer = request.headers.get('authorization')?.match(/^Bearer ([\w.-]+)$/i)?.[1];
  if (!bearer) return reply(401, null);

  try {
    const url = process.env.AMPLIFY_BACKEND_URL;
    const key = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
    if (!url || !key) return reply(503, null);
    const client = createClient(url, key, { webTokenProvider: () => bearer });
    const owner = await client.from('monitors').select('owner_id').limit(1).maybeSingle();
    if (owner.error) return reply([401, 403].includes(owner.status) ? 401 : 503, null);
    if (!owner.data) return reply(200, { rows: [], alerts: [], checkedAt: null });

    const service = createClient(url, { awsCredentialsProvider: fromNodeProviderChain() });
    const { data, error } = await service.rpc('monitor_dashboard', { target_owner: owner.data.owner_id });
    if (error) return reply(503, null);
    const endpoint = discordEndpoint();
    if (!endpoint) return reply(200, data);
    const ownerId = owner.data.owner_id;
    const monitors = data.rows.filter(row => row.status_source === 'dynamodb')
      .map(row => ({ id: row.id, token: row.ping_token }));
    const rows = await Promise.all(data.rows.map(async row => {
      if (row.status_source === 'postgres') return row;
      return { ...row, discord: await discordStatus(endpoint, ownerId, row.ping_token) };
    }));
    const discordProxy = discordProxyEnabled();
    return reply(200, { ...data, rows, discordProxy, discordOrigin: discordProxy ? null : endpoint.origin,
      discordView: monitors.length ? signDiscordView(ownerId, monitors) : null });
  } catch {
    return reply(503, null);
  }
}
