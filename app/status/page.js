import { StatusPage } from './status-page.js';

export const metadata = { title: '公開狀態頁範例 · Heartbeat Monitor' };

export default function StatusExample() {
  return <StatusPage sample monitor={{ name: '訂單摘要助理', status: 'waiting', lastPing: Date.UTC(2026, 11, 26, 2) }} />;
}
