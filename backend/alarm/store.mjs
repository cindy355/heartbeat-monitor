import { createHash } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';

export const tokenKey = token => createHash('sha256').update(token).digest('hex');

export function dynamoStore(client, table) {
  return {
    async read(key) {
      const { Item } = await client.send(new GetCommand({
        TableName: table, Key: { key }, ConsistentRead: true
      }));
      return Item;
    },
    async write(item, expected) {
      try {
        await client.send(new PutCommand({
          TableName: table, Item: item,
          ConditionExpression: expected === undefined ? 'attribute_not_exists(#key)' : 'revision = :expected',
          ExpressionAttributeNames: expected === undefined ? { '#key': 'key' } : undefined,
          ExpressionAttributeValues: expected === undefined ? undefined : { ':expected': expected }
        }));
        return true;
      } catch (error) {
        if (error.name === 'ConditionalCheckFailedException') return false;
        throw error;
      }
    }
  };
}

export function localDynamo(endpoint) {
  const url = new URL(endpoint);
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname)) {
    throw new Error('DynamoDB Local must be on loopback.');
  }
  return new DynamoDBClient({
    endpoint, region: 'us-east-1', credentials: { accessKeyId: 'local', secretAccessKey: 'local' }
  });
}

export const documentClient = raw => DynamoDBDocumentClient.from(raw, {
  marshallOptions: { removeUndefinedValues: true }
});

export function alarmChanges(store) {
  return async function change(key, transition) {
    for (let attempt = 0; attempt < 32; attempt++) {
      const old = await store.read(key);
      const next = transition(old);
      if (!next) return { old, changed: false };
      next.revision = (old?.revision ?? 0) + 1;
      if (await store.write(next, old?.revision)) return { old, next, changed: true };
    }
    throw new Error('Monitor busy; retry');
  };
}
