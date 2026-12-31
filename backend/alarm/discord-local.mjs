import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { CreateTableCommand } from '@aws-sdk/client-dynamodb';
import { discordMonitorService, discordStream } from './discord-service.mjs';
import { discordHttp } from './discord-http.mjs';
import { webhookVault } from './discord-client.mjs';
import { timerScheduler } from './scheduler.mjs';
import { localDynamo, documentClient, dynamoStore } from './store.mjs';

// Local integration adapter. The production Lambda consumes real DynamoDB stream records.
const raw = localDynamo(process.env.HEARTBEAT_DYNAMODB_ENDPOINT ?? 'http://127.0.0.1:8317');
const table = process.env.HEARTBEAT_DISCORD_TABLE ?? 'heartbeat-discord-local';
try {
  await raw.send(new CreateTableCommand({
    TableName: table, BillingMode: 'PAY_PER_REQUEST',
    KeySchema: [{ AttributeName: 'key', KeyType: 'HASH' }],
    AttributeDefinitions: [{ AttributeName: 'key', AttributeType: 'S' }]
  }));
} catch (error) {
  if (error.name !== 'ResourceInUseException') throw error;
}
const db = dynamoStore(documentClient(raw), table);
let tail = Promise.resolve();
let sequence = 0;
const service = discordMonitorService({
  scheduler: timerScheduler({ automatic: true, invoke: event => service.alarm(event) }),
  store: {
    read: db.read,
    async write(row, revision) {
      const old = await db.read(row.key);
      const committed = await db.write(row, revision);
      if (committed && row.work !== old?.work) {
        const record = { dynamodb: { Keys: { key: { S: row.key } }, NewImage: { work: { S: row.work } },
          SequenceNumber: String(++sequence) } };
        tail = tail.then(async () => {
          const result = await discordStream(service)({ Records: [record] });
          if (result.batchItemFailures.length) console.error('Local Discord stream work failed');
        });
      }
      return committed;
    }
  },
  vault: webhookVault(randomBytes(32)),
  send: async () => ({ state: 'sent' })
});
const http = discordHttp(service, process.env.HEARTBEAT_DISCORD_CONTROL_SECRET, process.env.HEARTBEAT_DISCORD_PROXY === 'true');
createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 4096) { res.writeHead(413).end(); return; }
  }
  const result = await http({ body, headers: req.headers, rawPath: new URL(req.url, 'http://localhost').pathname,
    requestContext: { http: { method: req.method } } });
  res.writeHead(result.statusCode, result.headers).end(result.body);
}).listen(Number(process.env.HEARTBEAT_DISCORD_PORT ?? 8319), '127.0.0.1', () => {
  console.log('Local Discord ingress ready (loopback only, simulated receiver)');
});
