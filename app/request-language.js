import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { languageCookie, preferredLanguage, productName } from './language.mjs';

export const requestLanguage = cache(async () => {
  const [stored, request] = await Promise.all([cookies(), headers()]);
  return preferredLanguage(stored.get(languageCookie)?.value, request.get('accept-language') ?? '');
});

export function localizedMetadata(zh, en, options) {
  return async () => ({
    ...options,
    title: ((await requestLanguage()) === 'zh-Hant' ? zh : en) + ' · ' + productName
  });
}
