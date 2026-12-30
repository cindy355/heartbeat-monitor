import { demoDurationSeconds, demoHeartbeatCycle } from '../../backend/demo/heartbeat-cycle.mjs';
import { localizedMetadata } from '../request-language.js';
import { HeartbeatDemo } from './heartbeat-demo.js';

export const generateMetadata = localizedMetadata('45 秒展示', '45-second demo');
const demo = demoHeartbeatCycle();

export default async function DemoPage() {
  return <HeartbeatDemo steps={await demo} duration={demoDurationSeconds} />;
}
