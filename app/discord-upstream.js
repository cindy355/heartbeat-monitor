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

export function discordControl(endpoint, input) {
  return fetch(new URL('/control', endpoint), {
    method: 'POST', headers: { 'content-type': 'application/json',
      'x-heartbeat-control': process.env.HEARTBEAT_DISCORD_CONTROL_SECRET },
    body: JSON.stringify(input), cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000)
  });
}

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
  if (!endpoint) return null;
  try {
    const result = await discordControl(endpoint, { action: 'status', owner, token });
    return result.ok ? await result.json() : null;
  } catch {
    return null;
  }
}
