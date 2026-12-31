import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SchedulerClient } from '@aws-sdk/client-scheduler';
import { documentClient, dynamoStore } from './store.mjs';
import { eventBridgeScheduler } from './scheduler.mjs';
import { discordMonitorService, discordStream } from './discord-service.mjs';
import { discordSender, webhookVault } from './discord-client.mjs';
import { discordHttp } from './discord-http.mjs';

const env = process.env;
const service = discordMonitorService({
  store: dynamoStore(documentClient(new DynamoDBClient({})), env.DISCORD_TABLE),
  scheduler: eventBridgeScheduler(new SchedulerClient({}), {
    group: env.DISCORD_SCHEDULE_GROUP, targetArn: env.DISCORD_WORKER_ARN,
    roleArn: env.DISCORD_SCHEDULER_ROLE, deadLetterArn: env.DISCORD_DLQ_ARN
  }),
  vault: webhookVault(Buffer.from(env.DISCORD_VAULT_KEY ?? '', 'base64')),
  send: discordSender()
});

export const ingress = discordHttp(service, env.DISCORD_CONTROL_SECRET, env.DISCORD_REQUIRE_PROXY === 'true');
export const worker = event => {
  if (event.Records) return discordStream(service)(event);
  if (event.type === 'reconcile' && /^[0-9a-f]{64}$/.test(event.key)) return service.reconcile(event.key);
  return service.alarm(event);
};
