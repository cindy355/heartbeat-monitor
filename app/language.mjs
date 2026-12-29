export const languageCookie = 'heartbeat-language';

export function preferredLanguage(saved, acceptLanguage = '') {
  if (saved === 'en' || saved === 'zh-Hant') return saved;
  const preferred = acceptLanguage.split(',').map(entry => {
    const [tag, ...parameters] = entry.trim().split(';');
    const weight = parameters.map(parameter => parameter.trim()).find(parameter => /^q=/i.test(parameter));
    return { tag, quality: weight ? Number(weight.slice(2)) : 1 };
  }).filter(({ tag, quality }) => tag && quality > 0 && quality <= 1)
    .sort((a, b) => b.quality - a.quality)[0]?.tag;
  return /^zh(?:-|$)/i.test(preferred ?? '') ? 'zh-Hant' : 'en';
}

export function dateTime(language, value, timeZone) {
  return new Intl.DateTimeFormat(language === 'zh-Hant' ? 'zh-TW' : 'en-US', {
    dateStyle: 'medium', timeStyle: 'medium', timeZone
  }).format(new Date(value));
}

export const productName = 'Heartbeat Monitor';
