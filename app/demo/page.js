import { demoHeartbeatCycle } from '../../backend/demo/heartbeat-cycle.mjs';
import { localizedMetadata } from '../request-language.js';
import { HeartbeatDemo } from './heartbeat-demo.js';

export const generateMetadata = localizedMetadata('三分鐘心跳展示', '3-minute heartbeat demo');
const demo = demoHeartbeatCycle();

export default async function DemoPage() {
  return <HeartbeatDemo steps={await demo} />;
}
