import { discordEndpoint, discordStatus, readDiscordView } from '../../discord-upstream.js';

export const runtime = 'nodejs';

export async function POST(request) {
  try {
    const endpoint = discordEndpoint();
    if (!endpoint) return new Response(null, { status: 404 });
    const view = readDiscordView(request.headers.get('x-heartbeat-view'));
    if (!view) return new Response(null, { status: 401 });
    const updates = await Promise.all(view.monitors.map(async ({ id, token }) => [
      id, await discordStatus(endpoint, view.owner, token)
    ]));
    return Response.json(Object.fromEntries(updates), { headers: { 'cache-control': 'no-store' } });
  } catch {
    return new Response(null, { status: 503 });
  }
}
