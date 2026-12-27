import { readFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { createClient } from '@aws-amplifygen3/backend-client-js';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';
import { smtpMailer } from '../backend/alarm/mail.mjs';

const config = JSON.parse(await readFile('amplify.local.json', 'utf8'));
const endpoint = new URL(config.local.endpoint);
if (endpoint.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(endpoint.hostname)) {
  throw new Error('This worker is for the local Amplify stack only.');
}
const port = Number(process.env.HEARTBEAT_SMTP_PORT ?? 1025);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid SMTP port');
const client = createClient(endpoint.href.replace(/\/$/, ''), { awsCredentialsProvider: fromNodeProviderChain() });
const sendMail = smtpMailer({
  local: true, host: '127.0.0.1', port,
  from: 'Heartbeat Monitor <heartbeat@monitor.test>'
});

function check(result) {
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

async function scanAndSend() {
  check(await client.rpc('detect_offline_monitors'));
  for (let count = 0; count < 25; count++) {
    const [alert] = check(await client.rpc('claim_monitor_alert'));
    if (!alert) return;

    const name = alert.monitor_name.replace(/[\r\n]+/g, ' ');
    await sendMail({ name }, {
      id: alert.id, kind: alert.kind, recipient: alert.recipient, seconds: alert.seconds_silent,
      lastPing: alert.last_ping_at ? Date.parse(alert.last_ping_at) : null,
      report: alert.last_report, waitUntil: alert.wait_until, reason: alert.reason
    });
    check(await client.from('monitor_alerts').update({ sent_at: new Date().toISOString() })
      .eq('id', alert.id).eq('lease_until', alert.lease_until));
    console.log('Mailpit accepted ' + alert.kind + ' alert: ' + name);
  }
}

const scanMinutes = Number(process.env.HEARTBEAT_SCAN_MINUTES ?? 60);
if (!Number.isInteger(scanMinutes) || scanMinutes < 1 || scanMinutes > 1440) {
  throw new Error('Invalid HEARTBEAT_SCAN_MINUTES');
}
const once = process.argv.includes('--once');
do {
  try {
    await scanAndSend();
  } catch (error) {
    console.error('Alert check failed. Unsent messages will retry after their lease expires.', error.message);
    if (once) process.exitCode = 1;
  }
  if (!once) await wait(scanMinutes * 60_000);
} while (!once);
