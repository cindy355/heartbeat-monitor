import { CreateScheduleCommand, DeleteScheduleCommand, GetScheduleCommand } from '@aws-sdk/client-scheduler';
import { createHash } from 'node:crypto';

export function eventBridgeScheduler(client, { group, targetArn, roleArn, deadLetterArn }) {
  const name = id => 'hb-' + createHash('sha256').update(id).digest('hex').slice(0, 48);
  return {
    async put(id, at, event) {
      // Round up so Scheduler cannot be asked to run before the actual deadline.
      const utc = new Date(Math.ceil(at / 1000) * 1000).toISOString().slice(0, 19);
      try {
        await client.send(new CreateScheduleCommand({
          Name: name(id), GroupName: group, ScheduleExpression: 'at(' + utc + ')',
          ScheduleExpressionTimezone: 'UTC', FlexibleTimeWindow: { Mode: 'OFF' },
          ActionAfterCompletion: 'DELETE',
          Target: { Arn: targetArn, RoleArn: roleArn, Input: JSON.stringify(event),
            RetryPolicy: { MaximumRetryAttempts: 3, MaximumEventAgeInSeconds: 300 },
            ...(deadLetterArn ? { DeadLetterConfig: { Arn: deadLetterArn } } : {}) }
        }));
      } catch (error) {
        if (error.name !== 'ConflictException') throw error;
        // Another invocation may have created this immutable event already.
        const existing = await client.send(new GetScheduleCommand({ Name: name(id), GroupName: group }));
        if (existing.Target?.Input !== JSON.stringify(event) ||
            existing.ScheduleExpression !== 'at(' + utc + ')') throw error;
      }
    },
    async cancel(id) {
      try {
        await client.send(new DeleteScheduleCommand({ Name: name(id), GroupName: group }));
      } catch (error) {
        if (error.name !== 'ResourceNotFoundException') throw error;
      }
    }
  };
}

export function timerScheduler({ clock = Date.now, automatic = false, invoke, onError = console.error }) {
  const jobs = new Map();
  function cancel(id) {
    clearTimeout(jobs.get(id)?.timer);
    jobs.delete(id);
  }
  async function fire(id) {
    const job = jobs.get(id);
    if (!job) return;
    cancel(id);
    await invoke(job.event);
  }
  return {
    jobs, fire,
    async put(id, at, event) {
      if (jobs.has(id)) return;
      const job = { at, event };
      jobs.set(id, job);
      if (automatic) {
        const wake = () => {
          const left = at - clock();
          if (left > 0) job.timer = setTimeout(wake, Math.min(left, 2 ** 31 - 1));
          else void fire(id).catch(onError);
        };
        wake();
      }
    },
    async cancel(id) { cancel(id); }
  };
}
