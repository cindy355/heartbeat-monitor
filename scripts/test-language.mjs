import assert from 'node:assert/strict';
import { test } from 'node:test';
import { preferredLanguage, dateTime } from '../app/language.mjs';

test('saved choice overrides the highest-priority browser language', () => {
  assert.equal(preferredLanguage('en', 'zh-TW'), 'en');
  assert.equal(preferredLanguage('zh-Hant', 'ja'), 'zh-Hant');
  assert.equal(preferredLanguage('fr', 'zh-CN'), 'zh-Hant');
  assert.equal(preferredLanguage(null, 'ja, zh-TW;q=0.8'), 'en');
  assert.equal(preferredLanguage(null, 'en;q=0.5, ZH-hk;q=0.9'), 'zh-Hant');
  assert.equal(preferredLanguage(null, 'zh;q=0, en;q=0.1'), 'en');
  assert.equal(preferredLanguage(null), 'en');
});

test('UTC status timestamps preserve the instant and change date formatting', () => {
  const value = '2026-12-26T02:05:09.000Z';
  assert.match(dateTime('en', value, 'UTC'), /Dec 26, 2026.*2:05:09 AM/);
  assert.match(dateTime('zh-Hant', value, 'UTC'), /2026.*12.*26.*2:05:09/);
});
