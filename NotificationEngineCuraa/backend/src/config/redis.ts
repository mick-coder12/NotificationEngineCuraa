import IORedis from 'ioredis';
import { Queue } from 'bullmq';

export const redisConn = {
  host: process.env.REDIS_HOST || '127.0.0.1',
  port: Number(process.env.REDIS_PORT || 6379),
  maxRetriesPerRequest: null,
};

export const redis = new IORedis(redisConn);
export const QUEUE_NAME = 'notifications';
export const queue = new Queue(QUEUE_NAME, { connection: redisConn });

export type Channel = 'EMAIL' | 'SMS';
export type Mode = 'HEALTHY' | 'SLOW' | 'FAIL_503';

export async function getMode(ch: Channel): Promise<Mode> {
  const v = await redis.get(`mode:${ch}`);
  return v === 'SLOW' || v === 'FAIL_503' ? v : 'HEALTHY';
}

export async function setMode(ch: Channel, mode: Mode) {
  await redis.set(`mode:${ch}`, mode);
}