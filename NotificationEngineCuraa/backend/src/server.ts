import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import crypto from 'crypto';
import { z } from 'zod';
import { db } from './config/db';
import { queue, getMode, setMode, type Channel } from './config/redis';

const app = express();
app.use(cors());
app.use(express.json());

const createSchema = z.object({
  recipient: z.string().min(3),
  message: z.string().min(1),
  primaryChannel: z.enum(['EMAIL', 'SMS']),
  fallbackChannel: z.enum(['EMAIL', 'SMS']).nullable().optional(),
  delaySeconds: z.number().int().min(0).default(0),
});

const modeSchema = z.object({ mode: z.enum(['HEALTHY', 'SLOW', 'FAIL_503']) });
const rescheduleSchema = z.object({ delaySeconds: z.number().int().min(1) });

app.post('/api/notifications', async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const { recipient, message, primaryChannel, fallbackChannel = null, delaySeconds } = parsed.data;
  const id = crypto.randomUUID();
  const delayMs = delaySeconds * 1000;

  await db('notifications').insert({
    id,
    recipient,
    message,
    primary_channel: primaryChannel,
    fallback_channel: fallbackChannel === primaryChannel ? null : fallbackChannel,
    status: 'SCHEDULED',
    scheduled_at: new Date(Date.now() + delayMs),
    bullmq_job_id: id,
  });

  await queue.add('deliver', { id }, { jobId: id, delay: delayMs });
  res.status(202).json({ id, status: 'SCHEDULED' });
});

app.post('/api/notifications/burst', async (_req, res) => {
  const rows = Array.from({ length: 15 }, (_, i) => {
    const id = crypto.randomUUID();
    return {
      id,
      recipient: `user${i + 1}@test.com`,
      message: `Burst message #${i + 1}`,
      primary_channel: i % 2 === 0 ? 'EMAIL' : 'SMS',
      fallback_channel: i % 2 === 0 ? 'SMS' : 'EMAIL',
      status: 'SCHEDULED',
      scheduled_at: new Date(),
      bullmq_job_id: id,
    };
  });

  await db('notifications').insert(rows);
  await queue.addBulk(
    rows.map((r) => ({ name: 'deliver', data: { id: r.id }, opts: { jobId: r.id } }))
  );
  res.status(202).json({ queued: 15 });
});

app.get('/api/notifications', async (req, res) => {
  const { status, channel } = req.query;
  const q = db('notifications').orderBy('created_at', 'desc').limit(100);
  if (status && status !== 'ALL') q.where('status', String(status));
  if (channel && channel !== 'ALL') q.where('primary_channel', String(channel));

  const rows = await q;
  const ids = rows.map((r) => r.id);
  const attempts = ids.length
    ? await db('delivery_attempts').whereIn('notification_id', ids).orderBy('attempt_number', 'asc')
    : [];

  res.json(
    rows.map((r) => ({ ...r, attempts: attempts.filter((a) => a.notification_id === r.id) }))
  );
});

app.patch('/api/notifications/:id/cancel', async (req, res) => {
  const id = String(req.params.id);
  const row = await db('notifications').where({ id, status: 'SCHEDULED' }).first();
  if (!row) return res.status(409).json({ error: 'Not SCHEDULED' });

  const updated = await db('notifications')
    .where({ id, status: 'SCHEDULED' })
    .update({ status: 'CANCELLED' });
  if (!updated) return res.status(409).json({ error: 'Already processing' });

  const job = await queue.getJob(row.bullmq_job_id);
  if (job) await job.remove();
  res.json({ id, status: 'CANCELLED' });
});

app.patch('/api/notifications/:id/reschedule', async (req, res) => {
  const parsed = rescheduleSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid delaySeconds' });

  const id = String(req.params.id);
  const row = await db('notifications').where({ id, status: 'SCHEDULED' }).first();
  if (!row) return res.status(409).json({ error: 'Not SCHEDULED' });

  const delayMs = parsed.data.delaySeconds * 1000;
  const newJobId = `${id}-${Date.now()}`;
  const updated = await db('notifications')
    .where({ id, status: 'SCHEDULED' })
    .update({ scheduled_at: new Date(Date.now() + delayMs), bullmq_job_id: newJobId });
  if (!updated) return res.status(409).json({ error: 'Already processing' });

  const oldJob = await queue.getJob(row.bullmq_job_id);
  if (oldJob) await oldJob.remove();
  await queue.add('deliver', { id }, { jobId: newJobId, delay: delayMs });
  res.json({ id, status: 'SCHEDULED' });
});

app.get('/api/providers', async (_req, res) => {
  res.json({ EMAIL: await getMode('EMAIL'), SMS: await getMode('SMS') });
});

app.put('/api/providers/:channel', async (req, res) => {
  const ch = String(req.params.channel) as Channel;
  const parsed = modeSchema.safeParse(req.body);
  if (!['EMAIL', 'SMS'].includes(ch) || !parsed.success) {
    return res.status(400).json({ error: 'Invalid input' });
  }
  await setMode(ch, parsed.data.mode);
  res.json({ channel: ch, mode: parsed.data.mode });
});

app.get('/api/metrics', async (_req, res) => {
  const counts = await queue.getJobCounts('waiting', 'delayed', 'active', 'completed', 'failed');
  res.json(counts);
});

app.listen(process.env.PORT || 4000, () => console.log('API running on http://localhost:4000'));