import { createHmac, timingSafeEqual } from 'node:crypto';

export function discordEndpoint() {
  const value = process.env.HEARTBEAT_DISCORD_URL;
  if (!value || !process.env.HEARTBEAT_DISCORD_CONTROL_SECRET) return null;
  const url = new URL(value);
  if (url.pathname !== '/' || url.username || url.password || url.search || url.hash ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))) {
    throw new Error('Invalid Discord worker endpoint');
  }
  return url;
}

export const discordProxyEnabled = () => process.env.HEARTBEAT_DISCORD_PROXY === 'true';

export function discordPing(endpoint, token, report) {
  const headers = { 'x-heartbeat-control': process.env.HEARTBEAT_DISCORD_CONTROL_SECRET };
  return fetch(new URL('/ping/' + token, endpoint), {
    headers, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000),
    ...(report ? { method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ status: report }) } : {})
  });
}

function discordRequest(endpoint, path, input) {
  return fetch(new URL(path, endpoint), {
    method: 'POST', headers: { 'content-type': 'application/json',
      'x-heartbeat-control': process.env.HEARTBEAT_DISCORD_CONTROL_SECRET },
    body: JSON.stringify(input), cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000)
  });
}

export const discordControl = (endpoint, input) => discordRequest(endpoint, '/control', input);

const maxAge = 60 * 60 * 1000;
const signature = value => createHmac('sha256', process.env.HEARTBEAT_DISCORD_CONTROL_SECRET).update(value).digest();

export function signDiscordView(owner, monitors) {
  const value = Buffer.from(JSON.stringify({ owner, monitors, expires: Date.now() + maxAge })).toString('base64url');
  return value + '.' + signature(value).toString('base64url');
}

export function readDiscordView(input) {
  if (typeof input !== 'string' || input.length > 12000 || !/^[\w-]+\.[\w-]+$/.test(input)) return null;
  const [value, encoded] = input.split('.');
  const actual = Buffer.from(encoded, 'base64url');
  const expected = signature(value);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  const view = JSON.parse(Buffer.from(value, 'base64url'));
  return view.expires > Date.now() ? view : null;
}

export async function discordStatus(endpoint, owner, token) {
  return (await discordStatuses(endpoint, owner, [{ id: 0, token }]))[0];
}

export async function discordStatuses(endpoint, owner, monitors) {
  const batches = [];
  if (!endpoint) return {};
  for (let offset = 0; offset < monitors.length; offset += 30) batches.push(monitors.slice(offset, offset + 30));
  const updates = await Promise.all(batches.map(async batch => {
    try {
      const result = await discordRequest(endpoint, '/status', { action: 'status', owner, tokens: batch.map(row => row.token) });
      if (result.status !== 200) return [];
      const views = await result.json();
      return batch.flatMap(({ id }, index) => Object.hasOwn(views, index) ? [[id, views[index]]] : []);
    } catch {
      return [];
    }
  }));
  return Object.fromEntries(updates.flat());
}
