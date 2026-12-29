import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export function discordWebhook(value) {
  // Validate the literal URL so normalizing dot segments cannot conceal an unexpected path.
  if (typeof value !== 'string' || value !== value.trim() || !/^https:\/\/discord\.com\/api\/webhooks\/\d{17,20}\/[A-Za-z0-9_-]{40,120}$/.test(value)) {
    throw new Error('Invalid Discord webhook');
  }
  return new URL(value);
}

export function webhookVault(key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('Invalid Discord secret configuration');
  return {
    seal(value, monitorKey) {
      const url = discordWebhook(value);
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from(monitorKey));
      const payload = Buffer.concat([cipher.update(url.href, 'utf8'), cipher.final()]);
      return { secret: Buffer.concat([iv, cipher.getAuthTag(), payload]).toString('base64url'),
        masked: 'discord.com/api/webhooks/…' + url.pathname.split('/')[3].slice(-4) + '/••••' };
    },
    open(value, monitorKey) {
      const packed = Buffer.from(value, 'base64url');
      const decipher = createDecipheriv('aes-256-gcm', key, packed.subarray(0, 12));
      decipher.setAAD(Buffer.from(monitorKey));
      decipher.setAuthTag(packed.subarray(12, 28));
      return Buffer.concat([decipher.update(packed.subarray(28)), decipher.final()]).toString('utf8');
    }
  };
}

export function discordSender({ request = fetch, timeoutMs = 8000 } = {}) {
  return async (url, text) => {
    const target = discordWebhook(url);
    target.searchParams.set('wait', 'true');
    try {
      const response = await request(target, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content: text.slice(0, 1950), allowed_mentions: { parse: [] } })
      });
      if (response.ok) return { state: 'sent' };
      if (response.status === 429) {
        const seconds = Number(response.headers.get('retry-after'));
        return { state: 'retry', delay: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 60_000 };
      }
      if ([401, 403, 404, 410].includes(response.status)) return { state: 'invalid' };
      if ([400, 413, 415, 422].includes(response.status)) return { state: 'rejected' };
      return { state: 'unknown' };
    } catch {
      return { state: 'unknown' };
    }
  };
}
