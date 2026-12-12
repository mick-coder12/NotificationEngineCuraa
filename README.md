# Architecture and Reliability Design

## 1. System Architecture and State Machine

### Component and Data Flow

1. Client (React + TanStack Query) -> POST /api/notifications -> Express API (Zod validation)
2. Express API -> INSERT notification as SCHEDULED -> MySQL
3. Express API -> Enqueue job (immediate or delayed) -> Redis / BullMQ (Delayed -> Waiting -> Active)
4. Express API -> Return 202 Accepted immediately (< 300ms) -> Client
5. Redis / BullMQ -> Deliver job -> Separate Node Worker
6. Separate Node Worker -> Read provider mode (HEALTHY / SLOW / FAIL_503) -> Redis
7. Separate Node Worker -> Send via Primary channel (and Fallback channel if Primary fails) -> Mock EMAIL & SMS Providers
8. Separate Node Worker -> Insert attempt log into delivery_attempts and update final status in notifications -> MySQL

### Notification State Machine

- New Request -> SCHEDULED (API saves to MySQL and enqueues in BullMQ, returns 202 Accepted)
- SCHEDULED -> CANCELLED (User cancels via atomic conditional SQL update; BullMQ job removed)
- SCHEDULED -> SCHEDULED (User reschedules via atomic conditional SQL update; BullMQ job replaced with new delay)
- SCHEDULED -> PROCESSING (Worker atomically claims the job when due)
- PROCESSING -> DELIVERED (Primary channel succeeds)
- PROCESSING -> DELIVERED (Primary channel fails, then Fallback channel succeeds)
- PROCESSING -> FAILED (Primary channel fails and Fallback channel fails or is not set)
### 3 Concrete Partial Failure Points
1. API crash between SQL insert and Redis enqueue: The notification is persisted as SCHEDULED in MySQL, but no BullMQ job is created (orphaned notification).
2. Worker crash after provider delivery and before SQL update: The downstream provider delivers the message, but MySQL still shows PROCESSING and BullMQ retries the stalled job.
3. Redis restart or key eviction without persistence: Delayed and waiting BullMQ jobs are lost from Redis while MySQL still records them as SCHEDULED.

## 2. Delivery Guarantees and Crash Recovery

### Post-Delivery Crash (Avoiding Duplicate Messages)
- Pass a deterministic idempotency key (notificationId:channel) in the provider API request so retries are deduplicated by the real SMS/Email provider.
- Insert an ATTEMPTING row in delivery_attempts before calling the provider. If BullMQ retries a stalled job, query the provider status by idempotency key before re-sending.

### Dual-Write and Race Safety
- Dual-Write Failure: If MySQL saves a SCHEDULED notification and the API crashes before enqueuing in Redis, that row is never picked up. In production, solve this with the Transactional Outbox Pattern: store an enqueued_at column (NULL initially) and run a periodic sweeper that enqueues any SCHEDULED rows with enqueued_at IS NULL using jobId = notification.id.
- Atomic Conditional SQL for Cancel and Reschedule: A worker can claim a job at the exact moment a user cancels or reschedules it. Running UPDATE notifications SET status = 'CANCELLED' WHERE id = ? AND status = 'SCHEDULED' (and the worker claiming PROCESSING with WHERE id = ? AND status = 'SCHEDULED') guarantees only one transition succeeds and returns 409 Conflict if already processing.

## 3. Provider Outages and Production Readiness

### Isolating Broken Providers and Redis Reliability
- Prevent a broken or slow EMAIL provider from blocking healthy SMS deliveries:
  - Queue isolation: Use separate BullMQ queues (email-queue and sms-queue) with independent worker pools so slow EMAIL jobs cannot starve SMS concurrency.
  - Timeouts and circuit breakers: Apply strict HTTP timeouts (e.g., 5s) and pause or circuit-break a channel when 5xx error rates spike, routing directly to  fallback.
- Redis settings for BullMQ reliability:
  - maxmemory-policy noeviction so Redis never silently evicts queued jobs under memory pressure.
  - Enable AOF persistence (appendonly yes, appendfsync everysec) so delayed jobs survive restarts.
  - Configure removeOnComplete and removeOnFail retention caps so completed jobs do not fill Redis memory.

### Observability 
- Structured logs, metrics, and alerts:
  - Log structured JSON with notificationId, jobId, channel, attempt, latencyMs, and error.
  - Track queue depth (waiting, delayed, failed), provider latency/5xx rates, and fallback counts.
  - Alert when any notification stays in PROCESSING for more than 60 seconds, failed jobs spike, or Redis memory crosses 80%.
- 4-hour shortcuts and cleanup plan:
  1. Single shared BullMQ queue -> split into separate per-channel queues.
  2. Direct SQL and Redis dual-write -> add a Transactional Outbox sweeper for orphaned SCHEDULED rows.
  3. 2-second dashboard polling -> replace with Server-Sent Events (SSE) or WebSockets.
