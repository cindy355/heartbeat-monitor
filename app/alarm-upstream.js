export function alarmEndpoint() {
  const value = process.env.HEARTBEAT_ALARM_URL;
  if (!value) return null;
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.username || url.password || url.pathname !== '/' ||
      (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))) {
    throw new Error('Invalid alarm endpoint');
  }
  return url;
}

export function alarmControl(endpoint, input) {
  const secret = process.env.HEARTBEAT_CONTROL_SECRET;
  if (!secret) throw new Error('Alarm control is not configured');
  return fetch(new URL('/control', endpoint), {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-heartbeat-control': secret },
    body: JSON.stringify(input), redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(12000)
  });
}
