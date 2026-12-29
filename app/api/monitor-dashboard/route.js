import { createClient } from '@aws-amplifygen3/backend-client-js';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';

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
    return error ? reply(503, null) : reply(200, data);
  } catch {
    return reply(503, null);
  }
}
