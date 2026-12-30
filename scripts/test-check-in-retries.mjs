import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { checkInCurlOptions } from '../backend/alarm/check-in-curl.mjs';
import { discordHttp } from '../backend/alarm/discord-http.mjs';
import { discordMonitorService } from '../backend/alarm/discord-service.mjs';
import { timerScheduler } from '../backend/alarm/scheduler.mjs';
import { tokenKey } from '../backend/alarm/store.mjs';

const curl = process.platform === 'win32' ? 'curl.exe' : 'curl';
const exec = promisify(execFile);
const minute = 60_000;

test('zero grace does not promise retries past the monitor deadline', () => {
  assert.ok(!checkInCurlOptions(0).includes('--retry'));
});

for (const count of [10, 30]) {
  test(`${count} simultaneous curl check-ins succeed within grace without false alarms`, async () => {
    const owner = 'retry-qa';
    const rows = new Map();
    let seededAt = Date.now() - minute;
    const clock = () => seededAt ?? Date.now();
    const scheduler = timerScheduler({ clock, invoke: event => service.alarm(event) });
    const service = discordMonitorService({
      store: {
        async read(key) { return rows.get(key); },
        async write(next, expected) {
          if (rows.get(next.key)?.revision !== expected) return false;
          rows.set(next.key, next);
          return true;
        }
      },
      scheduler, clock, send: async () => assert.fail('The synthetic monitors have no Discord destination')
    });
    const tokens = Array.from({ length: count }, (_, i) => (i + 1).toString(16).padStart(32, '0'));
    for (const [i, token] of tokens.entries()) {
      assert.equal(await service.configure(token, owner, { name: 'Agent ' + i, version: 1, timeoutMs: 2 * minute }), 202);
      await service.reconcile(tokenKey(token));
      assert.equal(await service.activate(token, owner), 204);
      assert.equal(await service.ping(token, owner, 'running'), 204);
      await service.reconcile(tokenKey(token));
    }
    const previousDeadlines = [...scheduler.jobs.values()].map(job => job.event);
    const oldDeadline = seededAt + 2 * minute;
    seededAt = null;
    const http = discordHttp(service);
    const attempts = new Map();
    const faults = new Set();
    let throttled = 0;
    let allowance = 4;
    let lastRefill = performance.now();
    const server = createServer(async (req, res) => {
      const now = performance.now();
      allowance = Math.min(4, allowance + (now - lastRefill) / 1000);
      lastRefill = now;
      if (allowance < 1) {
        throttled++;
        res.writeHead(429).end();
        return;
      }
      allowance--;
      const token = req.url.split('/').at(-1);
      const previous = attempts.get(token) ?? 0;
      attempts.set(token, previous + 1);
      if (count === 10 && previous === 0 && token === tokens[0]) {
        faults.add('503');
        res.writeHead(503).end();
        return;
      }
      if (count === 10 && previous === 0 && token === tokens[1]) {
        faults.add('timeout');
        return;
      }
      const result = await http({ rawPath: req.url, requestContext: { http: { method: req.method } } });
      res.writeHead(result.statusCode, result.headers).end(result.body);
    });
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    try {
      const origin = 'http://127.0.0.1:' + server.address().port;
      const launch = Date.now();
      const result = await Promise.all(tokens.map(token => exec(curl, [
        ...checkInCurlOptions(1), '--silent', '--show-error', '--noproxy', '*',
        '--write-out', '%{http_code}', origin + '/ping/' + token
      ], { timeout: 59_000 })));
      assert.ok(result.every(({ stdout }) => stdout === '204') && Date.now() < oldDeadline);
      assert.ok(throttled > 0, 'The test must exercise Gateway-like throttling');
      if (count === 10) assert.deepEqual([...faults].sort(), ['503', 'timeout']);
      seededAt = oldDeadline;
      await Promise.all(previousDeadlines.map(event => service.alarm(event)));
      for (const token of tokens) {
        const row = await service.status(token, owner);
        assert.ok(row.lastPing >= launch && row.dueAt > oldDeadline && !row.offline);
        assert.deepEqual(row.events, []);
      }
      console.log(`${count}/${count} accepted; ${throttled} initial/retry HTTP 429s; ${((Date.now() - launch) / 1000).toFixed(1)}s; no false timeout`);
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  });
}
