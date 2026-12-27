import { createServer } from 'node:http';
import { CreateTableCommand, waitUntilTableExists } from '@aws-sdk/client-dynamodb';
import { dynamoStore, localDynamo, documentClient } from './store.mjs';
import { timerScheduler } from './scheduler.mjs';
import { smtpMailer } from './mail.mjs';
import { alarmService } from './service.mjs';
import { heartbeatHttp } from './http.mjs';

const env = process.env;
const table = env.HEARTBEAT_TABLE ?? 'heartbeat-local';
const raw = localDynamo(env.HEARTBEAT_DYNAMODB_ENDPOINT ?? 'http://127.0.0.1:8317');
try {
  await raw.send(new CreateTableCommand({
    TableName: table, BillingMode: 'PAY_PER_REQUEST',
    KeySchema: [{ AttributeName: 'key', KeyType: 'HASH' }],
    AttributeDefinitions: [{ AttributeName: 'key', AttributeType: 'S' }]
  }));
} catch (error) {
  if (error.name !== 'ResourceInUseException') throw error;
}
await waitUntilTableExists({ client: raw, maxWaitTime: 30 }, { TableName: table });
let service;
const scheduler = timerScheduler({ automatic: true, invoke: event => service.alarm(event) });
service = alarmService({
  scheduler, store: dynamoStore(documentClient(raw), table),
  sendMail: smtpMailer({
    local: true, host: '127.0.0.1', port: Number(env.HEARTBEAT_SMTP_PORT ?? 1025),
    from: 'Heartbeat Monitor <heartbeat@monitor.test>'
  })
});
const http = heartbeatHttp(service, env.HEARTBEAT_CONTROL_SECRET ?? 'local-heartbeat-control');
createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 4096) {
      res.writeHead(413).end();
      return;
    }
  }
  const result = await http({
    body, headers: req.headers, rawPath: new URL(req.url, 'http://localhost').pathname,
    requestContext: { http: { method: req.method } }
  });
  res.writeHead(result.statusCode, result.headers).end(result.body);
}).listen(Number(env.HEARTBEAT_PORT ?? 8318), '127.0.0.1', () => {
  console.log('Local alarm ingress ready (loopback only)');
});
