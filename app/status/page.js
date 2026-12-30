import { connection } from 'next/server';
import { localizedMetadata } from '../request-language.js';
import { StatusPage } from './status-page.js';

export const generateMetadata = localizedMetadata('公開狀態頁範例', 'Sample status page');

export default async function StatusExample() {
  await connection();
  const sampledAt = Date.now();
  return <StatusPage sample monitor={{ status: 'waiting', lastPing: sampledAt - 120_000, sampledAt }} />;
}
