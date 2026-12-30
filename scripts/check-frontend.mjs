import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

export async function checkFrontend(origin) {
  const get = (path) => fetch(new URL(path, origin), {
    redirect: 'error', signal: AbortSignal.timeout(15000)
  });

  const home = await get('/');
  assert.equal(home.status, 200, 'Homepage should return HTTP 200');
  assert.ok((await home.text()).includes('Try the 45-second demo'), 'Expected the Heartbeat Monitor homepage');
  console.log('PASS: Heartbeat Monitor homepage.');

  const invalidPing = await get('/api/ping/invalid');
  assert.equal(invalidPing.status, 404, 'Malformed heartbeat should return HTTP 404');
  assert.match(invalidPing.headers.get('cache-control') ?? '', /\bno-store\b/i,
    'Heartbeat response should not be cached');
  console.log('PASS: malformed heartbeat returns an uncached 404.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [site, ...extra] = process.argv.slice(2);
    if (!site || extra.length) throw new Error('Usage: npm run qa:live -- <site-url>');
    const url = new URL(site);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
        url.pathname !== '/' || url.search || url.hash) {
      throw new Error('Provide the HTTP or HTTPS homepage URL, such as https://example.com/');
    }
    await checkFrontend(url.origin);
  } catch (error) {
    console.error('FAIL: deployed frontend check:', error.cause?.message ?? error.message);
    process.exitCode = 1;
  }
}
