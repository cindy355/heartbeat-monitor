import assert from 'node:assert/strict';

const base = new URL(process.env.HEARTBEAT_TEST_FRONTEND);
const cases = [
  ['/', /<title>Heartbeat Monitor<\/title>/, /<title>AI 助理心跳監控 · Heartbeat Monitor<\/title>/,
    'Try the 45-second demo', '試玩 45 秒展示'],
  ['/demo', /<title>45-second demo · Heartbeat Monitor<\/title>/,
    /<title>45 秒展示 · Heartbeat Monitor<\/title>/,
    'Simulate a missed check-in and recovery', '模擬失聯與恢復'],
  ['/status', /<title>Sample status page · Heartbeat Monitor<\/title>/,
    /<title>公開狀態頁範例 · Heartbeat Monitor<\/title>/, 'Order summary agent', '訂單摘要助理'],
  ['/demo/patrol', /<title>Agent patrol demo · Heartbeat Monitor<\/title>/,
    /<title>助理巡檢展示 · Heartbeat Monitor<\/title>/, 'Choose a story', '選故事']
];

for (const [path, enTitle, zhTitle, enCopy, zhCopy] of cases) {
  for (const [headers, language, title, copy] of [
    [{ 'accept-language': 'fr-FR, zh-TW;q=0.8' }, 'en', enTitle, enCopy],
    [{ 'accept-language': 'zh-TW' }, 'zh-Hant', zhTitle, zhCopy],
    [{ 'accept-language': 'zh-TW', cookie: 'heartbeat-language=en' }, 'en', enTitle, enCopy],
    [{ 'accept-language': 'en-US', cookie: 'heartbeat-language=zh-Hant' }, 'zh-Hant', zhTitle, zhCopy]
  ]) {
    const response = await fetch(new URL(path, base), { headers, signal: AbortSignal.timeout(15000) });
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, new RegExp('<html lang="' + language + '"'));
    assert.match(html, title);
    assert.ok(html.includes(copy), path + ' should render ' + copy);
    assert.match(html, /<button[^>]+lang="en"[^>]*>English<\/button>/);
    assert.match(html, /<button[^>]+lang="zh-Hant"[^>]*>中文<\/button>/);
    if (path === '/') assert.ok(html.indexOf(copy) < html.indexOf('<form'), 'The demo CTA should come before the sign-up form');
    if (path === '/status') {
      assert.match(html, language === 'en' ? /Sample data from a fictional agent/ : /範例資料/);
      const checkIn = html.match(/<time dateTime="([^"]+)"[^>]*>([^<]+)<\/time>/);
      assert.ok(checkIn, 'The sample includes a relative check-in');
      assert.equal(checkIn[2], new Intl.RelativeTimeFormat(language).format(-2, 'minute'));
      assert.ok(Math.abs(Date.now() - Date.parse(checkIn[1]) - 120_000) < 15_000);
    }
  }
}
for (const [language, copy] of [['en', 'Page not found'], ['zh-Hant', '找不到頁面']]) {
  const response = await fetch(new URL('/not-a-route', base), { headers: { 'accept-language': language } });
  assert.equal(response.status, 404);
  assert.ok((await response.text()).includes(copy));
}
console.log('PASS: both languages render on the server with matching titles and html lang, saved preference, and localized 404s.');
