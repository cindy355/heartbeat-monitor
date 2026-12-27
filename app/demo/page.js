import { demoHeartbeatCycle } from '../../backend/demo/heartbeat-cycle.mjs';
import { HeartbeatDemo } from './heartbeat-demo.js';

export const dynamic = 'force-static';
export const metadata = { title: '三分鐘心跳展示 · Heartbeat Monitor' };

export default async function DemoPage() {
  return <HeartbeatDemo steps={await demoHeartbeatCycle()} />;
}
