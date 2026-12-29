import { localizedMetadata } from '../request-language.js';
import { StatusPage } from './status-page.js';

export const generateMetadata = localizedMetadata('公開狀態頁範例', 'Sample status page');

export default function StatusExample() {
  return <StatusPage sample monitor={{ status: 'waiting', lastPing: Date.UTC(2026, 11, 26, 2) }} />;
}
