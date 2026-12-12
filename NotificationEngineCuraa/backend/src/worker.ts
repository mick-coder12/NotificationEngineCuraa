import 'dotenv/config';
import { Worker } from 'bullmq';
import { db } from './config/db.ts';
import { redisConn, QUEUE_NAME, getMode, Channel } from './config/redis.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function mockSend(ch: Channel) {
  const mode = await getMode(ch);
  const start = Date.now();
  if (mode === 'HEALTHY') {
    await sleep(300);
    return { ok: true, latency: Date.now() - start, error: null };
  }
  if (mode === 'SLOW') {
    await sleep(2500);
    return { ok: true, latency: Date.now() - start, error: null };
  }
  await sleep(200);
  return { ok: false, latency: Date.now() - start, error: `${ch} 503 Service Unavailable` };
}

new Worker(
  QUEUE_NAME,
  async (job) => {
    const { id } = job.data as { id: string };

    // Atomic claim prevents delivering cancelled jobs
    const claimed = await db('notifications')
      .where({ id, status: 'SCHEDULED' })
      .update({ status: 'PROCESSING' });
    if (!claimed) return;

    const notif = await db('notifications').where({ id }).first();
    const channels: Channel[] = notif.fallback_channel
      ? [notif.primary_channel, notif.fallback_channel]
      : [notif.primary_channel];

    for (let i = 0; i < channels.length; i++) {
      const ch = channels[i];
      const res = await mockSend(ch);

      await db('delivery_attempts').insert({
        notification_id: id,
        channel: ch,
        attempt_number: i + 1,
        status: res.ok ? 'SUCCESS' : 'FAILED',
        latency_ms: res.latency,
        error_message: res.error,
      });

      if (res.ok) {
        await db('notifications').where({ id }).update({ status: 'DELIVERED', delivered_channel: ch });
        return;
      }
    }

    await db('notifications').where({ id }).update({ status: 'FAILED' });
    throw new Error(`Delivery failed for ${id}`);
  },
  {
    connection: redisConn,
    concurrency: 5,
    limiter: { max: 5, duration: 1000 },
  }
);

console.log('Worker running...');
