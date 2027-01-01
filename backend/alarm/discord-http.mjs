import { timingSafeEqual } from 'node:crypto';
import { heartbeatHttp } from './http.mjs';

export function discordHttp(service, controlSecret, requireProxy = false) {
  const heartbeat = heartbeatHttp(service);
  const reply = (statusCode, data) => ({
    statusCode, headers: { 'cache-control': 'no-store', 'content-type': 'application/json' },
    body: data === undefined ? '' : JSON.stringify(data)
  });
  return async event => {
    const status = event.rawPath === '/status';
    const control = status || event.rawPath === '/control';
    if (!control && !requireProxy) return heartbeat(event);
    if (control && event.requestContext?.http?.method !== 'POST') return reply(404);
    const actual = Buffer.from(event.headers?.['x-heartbeat-control'] ?? '');
    const expected = Buffer.from(controlSecret ?? '');
    if (!expected.length || actual.length !== expected.length || !timingSafeEqual(actual, expected)) return reply(401);
    if (!control) return heartbeat(event);
    if (!event.body || event.body.length > 4096) return reply(400);
    try {
      const { action, token, tokens, owner, config } = JSON.parse(event.body);
      if (typeof owner !== 'string' || !owner) return reply(400);
      if (status) {
        if (action !== 'status' || !Array.isArray(tokens) || tokens.length < 1 || tokens.length > 30) return reply(400);
        const views = await Promise.allSettled(tokens.map(value => service.status(value, owner)));
        return reply(200, Object.fromEntries(views.flatMap((view, index) =>
          view.status === 'fulfilled' ? [[index, view.value ?? null]] : [])));
      }
      if (action === 'status') {
        const view = await service.status(token, owner);
        return view ? reply(200, view) : reply(404);
      }
      if (action === 'configure') return reply(await service.configure(token, owner, config));
      if (action === 'disable') return reply(await service.disable(token, owner));
      if (action === 'activate') return reply(await service.activate(token, owner));
      if (action === 'retire') {
        const snapshot = await service.retire(token, owner);
        return snapshot ? reply(200, snapshot) : reply(404);
      }
      if (action === 'test') return reply(await service.testMessage(token, owner));
      return reply(400);
    } catch {
      return reply(503);
    }
  };
}
