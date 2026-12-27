import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SchedulerClient } from '@aws-sdk/client-scheduler';
import { dynamoStore, documentClient } from './store.mjs';
import { eventBridgeScheduler } from './scheduler.mjs';
import { alarmService } from './service.mjs';
import { smtpMailer } from './mail.mjs';
import { heartbeatHttp } from './http.mjs';

const env = process.env;
const scheduler = eventBridgeScheduler(new SchedulerClient({}), {
  group: env.SCHEDULE_GROUP, targetArn: env.ALARM_ARN, roleArn: env.SCHEDULER_ROLE_ARN
});
const service = alarmService({
  scheduler, store: dynamoStore(documentClient(new DynamoDBClient({})), env.MONITOR_TABLE),
  sendMail: smtpMailer({
    host: env.SMTP_HOST, port: Number(env.SMTP_PORT), from: env.SMTP_FROM,
    username: env.SMTP_USERNAME, password: env.SMTP_PASSWORD
  })
});

export const ingress = heartbeatHttp(service, env.CONTROL_SECRET);
export const scheduled = event => service.alarm(event);
