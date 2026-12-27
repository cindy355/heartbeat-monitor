import { timingSafeEqual } from 'node:crypto';
import { readReport } from './monitor-state.mjs';

function authorized(expected, actual) {
  if (!expected || !actual) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(actual);
  return a.length === b.length && timingSafeEqual(a, b);
}
const reply = (statusCode, object) => ({
  statusCode, headers: { 'cache-control': 'no-store', 'content-type': 'application/json' },
  body: object ? JSON.stringify(object) : ''
});

export function heartbeatHttp(service, controlSecret) {
  return async function http(event) {
    try {
      const method = event.requestContext?.http?.method;
      const path = event.rawPath;
      if ((method === 'GET' || method === 'POST') && path?.startsWith('/ping/')) {
        // The private bearer URL is how headless bots authenticate.
        let report;
        if (method === 'POST') {
          if (!event.body || event.body.length > 512) return reply(400);
          try { report = readReport(JSON.parse(event.body)); } catch { return reply(400); }
          if (!report) return reply(400);
        }
        return reply(await service.ping(path.slice(6), undefined, report));
      }
      if (method !== 'POST' || path !== '/control') return reply(404);
      if (!authorized(controlSecret, event.headers?.['x-heartbeat-control'])) return reply(401);
      if (!event.body || event.body.length > 4096) return reply(400);
      let input;
      try { input = JSON.parse(event.body); } catch { return reply(400); }
      if (!input || typeof input.owner !== 'string' || !input.owner) return reply(400);
      if (input.action === 'register' && input.config && typeof input.config === 'object') {
        return reply(await service.register(input.owner, input.config));
      }
      if (input.action === 'status') {
        const status = await service.status(input.token, input.owner);
        return status ? reply(200, status) : reply(404);
      }
      if (input.action === 'ping') return reply(await service.ping(input.token, input.owner));
      return reply(400);
    } catch {
      return reply(503);
    }
  };
}
