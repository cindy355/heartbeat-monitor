import { createClient } from '@aws-amplifygen3/backend-client-js';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';
import { notFound } from 'next/navigation';
import { alarmControl, alarmEndpoint } from '../../alarm-upstream.js';
import { discordEndpoint, discordStatus } from '../../discord-upstream.js';
import { dashboardStatus } from '../../../backend/alarm/status-view.mjs';
import { localizedMetadata } from '../../request-language.js';
import { StatusPage } from '../status-page.js';

export const dynamic = 'force-dynamic';
export const generateMetadata = localizedMetadata('公開狀態', 'Public status page', { robots: { index: false, follow: false } });

async function findStatus(id) {
  const url = process.env.AMPLIFY_BACKEND_URL;
  if (!url) throw new Error('Backend unavailable');
  const backend = createClient(url, { awsCredentialsProvider: fromNodeProviderChain() });
  const { data: row, error } = await backend.from('monitors').select(
    'name,owner_id,ping_token,created_at,last_ping_at,interval_minutes,grace_minutes,' +
    'last_report,wait_until,offline_since,offline_reason,settings_version,status_source'
  ).eq('public_id', id).maybeSingle();
  if (error) throw error;
  if (!row) return null;
  if (row.status_source === 'dynamodb') {
    const state = await discordStatus(discordEndpoint(), row.owner_id, row.ping_token);
    if (!state?.active) return { name: row.name, status: 'unavailable' };
    const { status, lastPing } = dashboardStatus({ ...row, alarm: state }, true, Date.now());
    return { name: row.name, status, lastPing };
  }
  if (row.status_source !== 'postgres') return { name: row.name, status: 'unavailable' };
  const endpoint = alarmEndpoint();
  if (endpoint) {
    try {
      const response = await alarmControl(endpoint, {
        action: 'status', owner: row.owner_id, token: row.ping_token
      });
      if (response.ok) row.alarm = await response.json();
      else if (response.status !== 404) row.alarmUnavailable = true;
    } catch {
      row.alarmUnavailable = true;
    }
  }
  const { status, lastPing } = dashboardStatus(row, Boolean(endpoint), Date.now());
  return { name: row.name, status, lastPing };
}

export default async function PublicStatus({ params }) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)) notFound();
  let monitor;
  try {
    monitor = await findStatus(id);
  } catch {
    return <StatusPage monitor={{ status: 'unavailable' }} />;
  }
  if (!monitor) notFound();
  return <StatusPage monitor={monitor} />;
}
