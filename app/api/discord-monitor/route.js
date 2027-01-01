import { createClient } from '@aws-amplifygen3/backend-client-js';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';
import { discordControl, discordEndpoint, discordStatus } from '../../discord-upstream.js';
import { discordWebhook } from '../../../backend/alarm/discord-client.mjs';

export const runtime = 'nodejs';
const reply = status => new Response(null, { status, headers: {
  'cache-control': 'no-store', ...(status === 429 ? { 'retry-after': '4' } : {})
} });
const timestamp = value => value == null ? null : Date.parse(value);

export async function POST(request) {
  try {
    const endpoint = discordEndpoint();
    if (!endpoint) return reply(404);
    const bearer = request.headers.get('authorization')?.match(/^Bearer ([\w.-]+)$/i)?.[1];
    if (!bearer) return reply(401);
    const payload = await request.text();
    if (payload.length > 1000) return reply(400);
    const { action, id, webhook } = JSON.parse(payload);
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id) ||
        !['enable', 'sync', 'disable', 'return', 'test', 'confirm'].includes(action)) return reply(400);
    if (action === 'enable') {
      try { discordWebhook(webhook); } catch { return reply(400); }
    }
    const url = process.env.AMPLIFY_BACKEND_URL;
    const key = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
    const user = createClient(url, key, { webTokenProvider: () => bearer });
    const { data: record, error } = await user.from('monitors').select('id,owner_id,status_source').eq('id', id).maybeSingle();
    if (error) return reply([401, 403].includes(error.status) ? 401 : 503);
    if (!record) return reply(404);
    const db = createClient(url, { awsCredentialsProvider: fromNodeProviderChain() });
    const owner = record.owner_id;
    async function mark(expected, desired, restore = null) {
      const result = await db.rpc('switch_monitor_source', {
        target_id: id, target_owner: owner, expected, desired, restore
      });
      return !result.error && result.data === true;
    }
    if (action === 'enable' && record.status_source === 'postgres' &&
        !await mark('postgres', 'discord_pending')) return reply(409);
    if (action === 'return' && ['dynamodb', 'discord_pending'].includes(record.status_source) &&
        !await mark(record.status_source, 'discord_returning')) return reply(409);
    const { data: row, error: readError } = await db.from('monitors').select(
      'owner_id,status_source,ping_token,name,created_at,last_ping_at,last_report,wait_until,offline_since,offline_reason,' +
      'interval_minutes,grace_minutes,settings_version'
    ).eq('id', id).eq('owner_id', owner).maybeSingle();
    if (readError || !row) return reply(503);
    const token = row.ping_token;
    if (action === 'return' && row.status_source === 'discord_returning') {
      const response = await discordControl(endpoint, { action: 'retire', token, owner });
      if (!response.ok && response.status !== 404) return reply(503);
      const restore = response.ok ? await response.json() : null;
      return reply(await mark('discord_returning', 'postgres', restore) ? 204 : 503);
    }
    if (action === 'confirm' && ['discord_pending', 'dynamodb'].includes(row.status_source)) {
      if (row.status_source === 'discord_pending') {
        const state = await discordStatus(endpoint, owner, token);
        if (state === undefined) return reply(503);
        if (!state?.ready || !state.masked || state.configVersion !== row.settings_version) return reply(409);
        if (!await mark('discord_pending', 'dynamodb')) return reply(409);
      }
      const response = await discordControl(endpoint, { action: 'activate', token, owner });
      return reply(response.status);
    }
    if (['enable', 'sync'].includes(action) && ['discord_pending', 'dynamodb'].includes(row.status_source)) {
      const response = await discordControl(endpoint, { action: 'configure', token, owner, config: {
        webhook: action === 'enable' ? webhook : undefined,
        name: row.name, version: row.settings_version, timeoutMs: (row.interval_minutes + row.grace_minutes) * 60000,
        createdAt: timestamp(row.created_at), lastPing: timestamp(row.last_ping_at), report: row.last_report,
        waitUntil: timestamp(row.wait_until), offlineDueAt: timestamp(row.offline_since), offlineReason: row.offline_reason
      } });
      return reply(response.status);
    }
    if (['disable', 'test'].includes(action) && row.status_source === 'dynamodb') {
      const response = await discordControl(endpoint, { action, token, owner });
      return reply(response.status);
    }
    return reply(409);
  } catch {
    return reply(503);
  }
}
