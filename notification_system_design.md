# Campus Notifications Microservice — System Design

---

## Stage 1 — API Design

### Design Philosophy

RESTful APIs with JSON payloads, Bearer token authentication, and WebSocket support for real-time delivery. All endpoints are versioned under `/api/v1`. Notifications are typed (`Placement`, `Result`, `Event`) and support targeted delivery to individual students, branches, or all students.

---

### Core Actions the Platform Supports

1. Send a notification (targeted or broadcast)
2. Fetch all notifications for a student (paginated)
3. Fetch top-N priority notifications for a student
4. Mark a single notification as read
5. Mark all notifications as read
6. Delete a notification
7. Real-time push when a new notification arrives

---

### Endpoints

#### 1. Send a Notification

```
POST /api/v1/notifications
```

**Headers:**
```
Authorization: Bearer <admin_token>
Content-Type: application/json
```

**Request Body:**
```json
{
  "type": "Placement",
  "message": "TCS Drive scheduled for 5th May",
  "targetAudience": "all",
  "scheduledAt": "2026-05-05T09:00:00Z"
}
```

> `targetAudience` accepts: `"all"` | `"branch:CSE"` | `"studentID:1042"`
> `scheduledAt` is optional — omit for immediate delivery

**Response `201 Created`:**
```json
{
  "success": true,
  "notificationID": "ntf_abc123",
  "message": "Notification queued successfully"
}
```

---

#### 2. Get Notifications for a Student (Paginated)

```
GET /api/v1/notifications?studentID=1042&limit=10&page=1&isRead=false
```

**Headers:**
```
Authorization: Bearer <token>
```

**Response `200 OK`:**
```json
{
  "success": true,
  "total": 48,
  "unread": 12,
  "page": 1,
  "limit": 10,
  "notifications": [
    {
      "ID": "ntf_abc123",
      "Type": "Placement",
      "Message": "TCS Drive scheduled for 5th May",
      "Timestamp": "2026-05-02 10:30:00",
      "isRead": false
    }
  ]
}
```

---

#### 3. Get Top-N Priority Notifications

```
GET /api/v1/notifications/top?studentID=1042&limit=10
```

**Response `200 OK`:**
```json
{
  "success": true,
  "studentID": 1042,
  "total": 20,
  "returned": 10,
  "scoringFormula": "typeWeight x 1000 + recencyBonus",
  "topNotifications": [
    {
      "rank": 1,
      "ID": "27138ec4-0c0b-4cf2-99e2-1f57ea10adf0",
      "Type": "Placement",
      "Message": "PayPal Holdings Inc. hiring",
      "Timestamp": "2026-05-02 05:04:03",
      "priorityScore": 100020
    }
  ]
}
```

---

#### 4. Mark Notification as Read

```
PATCH /api/v1/notifications/:id/read
```

**Headers:**
```
Authorization: Bearer <token>
```

**Response `200 OK`:**
```json
{
  "success": true,
  "notificationID": "ntf_abc123",
  "isRead": true,
  "readAt": "2026-05-02T11:00:00Z"
}
```

---

#### 5. Mark All Notifications as Read

```
PATCH /api/v1/notifications/read-all
```

**Request Body:**
```json
{ "studentID": "1042" }
```

**Response `200 OK`:**
```json
{
  "success": true,
  "markedCount": 12
}
```

---

#### 6. Delete a Notification

```
DELETE /api/v1/notifications/:id
```

**Response `200 OK`:**
```json
{
  "success": true,
  "deleted": "ntf_abc123"
}
```

> Deletion cascades — removes the notification and all student delivery records linked to it via `ON DELETE CASCADE`.

---

### Real-Time Notification Mechanism

**Chosen Approach: WebSocket (Socket.IO) with SSE fallback**

```
WSS  wss://campus-api.example.com/notifications
```

**Connection Flow:**
1. Student logs in → client connects to WebSocket with JWT: `?token=<jwt>`
2. Server validates token → joins student to room `student_<id>`
3. On disconnect → client auto-reconnects with exponential backoff
4. On JWT expiry → client calls `POST /api/v1/auth/refresh` to get a new token and reconnects

**Server Emit (to client room):**
```json
{
  "event": "new_notification",
  "data": {
    "ID": "ntf_abc123",
    "Type": "Placement",
    "Message": "TCS Drive scheduled for 5th May",
    "Timestamp": "2026-05-02 10:30:00"
  }
}
```

**Fallback — SSE (Server-Sent Events):**
For clients that do not support WebSocket (older browsers, some mobile webviews):
```
GET /api/v1/notifications/stream?studentID=1042
Accept: text/event-stream
```
Server holds the connection open and pushes events as `data:` lines. One-directional but lighter than WebSocket — sufficient for notification delivery.

**Why WebSocket over polling?**
- Polling every 5s = 10,000 students x 12 requests/min = 120,000 DB hits/min
- WebSocket = 0 DB hits until an actual notification arrives
- Push model eliminates unnecessary load entirely

---

### JSON Schema (OpenAPI-style)

```yaml
Notification:
  type: object
  required: [ID, Type, Message, Timestamp]
  properties:
    ID:
      type: string
      format: uuid
      example: "27138ec4-0c0b-4cf2-99e2-1f57ea10adf0"
    Type:
      type: string
      enum: [Placement, Result, Event, General]
    Message:
      type: string
      maxLength: 500
    Timestamp:
      type: string
      format: date-time
    isRead:
      type: boolean
      default: false
    priorityScore:
      type: integer
      description: "Computed as typeWeight x 1000 + recencyBonus (0-999)"
```

---

## Stage 2 — Database Design

### Chosen Database: PostgreSQL (Relational / SQL)

**Why PostgreSQL?**

| Factor | Reasoning |
|--------|-----------|
| Structured data | Notifications have a fixed, well-defined schema |
| Complex queries | Filter by `studentID`, `type`, `isRead`, sort by `createdAt` |
| ACID transactions | Marking-read must never be partial |
| Composite indexes | B-tree indexes on `(student_id, is_read, created_at)` give O(log n) reads |
| Horizontal scaling | Read replicas + PgBouncer connection pooling |
| JSONB support | Flexible metadata per notification type without schema migration |

**Why not MongoDB?** Our schema is rigid and relational — students have notifications, notifications have types. SQL joins and partial indexes outperform document scans for our query patterns.

---

### Schema

```sql
-- Students (assumed to exist in the ERP system)
CREATE TABLE students (
    id      BIGINT PRIMARY KEY,
    name    VARCHAR(200) NOT NULL,
    branch  VARCHAR(100),
    email   VARCHAR(200) UNIQUE NOT NULL
);

-- Notification content (one row per unique notification broadcast)
CREATE TYPE notification_type AS ENUM ('Placement', 'Result', 'Event', 'General');

CREATE TABLE notifications (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    type         notification_type NOT NULL,
    message      TEXT NOT NULL,
    metadata     JSONB,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    scheduled_at TIMESTAMPTZ
);

-- Per-student delivery records (one row per student per notification)
CREATE TABLE student_notifications (
    id              BIGSERIAL PRIMARY KEY,
    student_id      BIGINT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    notification_id UUID   NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
    is_read         BOOLEAN NOT NULL DEFAULT FALSE,
    read_at         TIMESTAMPTZ,
    delivered_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (student_id, notification_id)
);

-- Outbox table for reliable email/push delivery (Transactional Outbox Pattern)
CREATE TABLE notification_outbox (
    id              BIGSERIAL PRIMARY KEY,
    student_id      BIGINT NOT NULL,
    notification_id UUID NOT NULL,
    channel         VARCHAR(20) NOT NULL CHECK (channel IN ('email', 'push')),
    status          VARCHAR(20) NOT NULL DEFAULT 'pending',
    attempts        SMALLINT NOT NULL DEFAULT 0,
    last_attempted  TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

> **Why split `notifications` and `student_notifications`?**
> A broadcast to 50,000 students storing one row per student in a single table duplicates the message text 50,000 times. The split design stores the message once and references it — saving ~95% storage and making content updates atomic.

---

### Indexes

```sql
-- Primary hot path: student's unread notifications, newest first
CREATE INDEX idx_sn_student_unread_delivered
    ON student_notifications (student_id, is_read, delivered_at DESC);

-- Partial index: only unread rows — much smaller, faster for unread queries
CREATE INDEX idx_sn_unread_only
    ON student_notifications (student_id, delivered_at DESC)
    WHERE is_read = FALSE;

-- Notification type + recency (for type-filtered queries)
CREATE INDEX idx_notif_type_created
    ON notifications (type, created_at DESC);

-- Outbox: pending jobs for the delivery worker
CREATE INDEX idx_outbox_pending
    ON notification_outbox (status, created_at)
    WHERE status = 'pending';
```

> **Why a partial index on `is_read = FALSE`?**
> As students read notifications, the unread set shrinks. A partial index only covers unread rows — it stays small and fast even as the full table grows to millions of rows.

> **Note on BRIN indexes:** BRIN indexes are only effective on physically ordered, append-only data (like log tables with monotonically increasing timestamps). They do not support filtered `WHERE` clauses at index definition time in a meaningful way for our query patterns. Composite B-tree indexes are the correct and effective choice here.

---

### Key Queries

**Get unread notifications for a student:**
```sql
SELECT n.id, n.type, n.message, n.created_at, sn.is_read
FROM student_notifications sn
JOIN notifications n ON n.id = sn.notification_id
WHERE sn.student_id = 1042
  AND sn.is_read = FALSE
ORDER BY n.created_at DESC
LIMIT 20;
```

**Students who received Placement notifications in last 7 days:**
```sql
SELECT
    s.id         AS student_id,
    s.name,
    s.email,
    n.message,
    n.created_at AS sent_at
FROM student_notifications sn
JOIN notifications n ON n.id = sn.notification_id
JOIN students      s ON s.id = sn.student_id
WHERE n.type       = 'Placement'
  AND n.created_at >= NOW() - INTERVAL '7 days'
ORDER BY n.created_at DESC;
```

---

### Scaling Strategy

| Problem | Solution |
|---------|----------|
| Read-heavy traffic | PostgreSQL Read Replicas — all SELECTs routed to replicas |
| Connection spikes | PgBouncer (pool size = `max_connections / num_app_nodes`) |
| Hot rows on `is_read` | Partial index on unread rows only; batch mark-read operations |
| Table growth (5M+ rows) | RANGE partition `student_notifications` by `delivered_at` monthly |
| Old data | Archive notifications older than 6 months to `notifications_archive` |
| Cache hot reads | Redis cache layer (see Stage 4) |

---

## Stage 3 — Query Optimization

### Original Query

```sql
SELECT * FROM notifications
WHERE studentID = 1042 AND isRead = false
ORDER BY createdAt DESC;
```

---

### Why Is It Slow?

| Issue | Explanation |
|-------|-------------|
| `SELECT *` | Fetches all columns including large `message` TEXT and `metadata` JSONB — wastes I/O |
| No composite index | Without `(studentID, isRead, createdAt)`, Postgres does a full sequential scan across 5M rows |
| Sequential scan | O(n) cost — reads every row before filtering |
| No `LIMIT` | Unbounded result set — could return thousands of rows, crashing both DB and client |
| Stale statistics | If `ANALYZE` has not been run recently, the planner picks the wrong execution plan entirely |

---

### Fixed Query

```sql
SELECT n.id, n.type, n.message, n.created_at
FROM student_notifications sn
JOIN notifications n ON n.id = sn.notification_id
WHERE sn.student_id = 1042
  AND sn.is_read = FALSE
ORDER BY n.created_at DESC
LIMIT 20 OFFSET 0;
```

**Supporting index:**
```sql
CREATE INDEX idx_sn_unread_only
    ON student_notifications (student_id, delivered_at DESC)
    WHERE is_read = FALSE;
```

**Verify with EXPLAIN ANALYZE:**
```sql
EXPLAIN (ANALYZE, BUFFERS)
SELECT n.id, n.type, n.message, n.created_at
FROM student_notifications sn
JOIN notifications n ON n.id = sn.notification_id
WHERE sn.student_id = 1042
  AND sn.is_read = FALSE
ORDER BY n.created_at DESC
LIMIT 20;
```

Expected plan: `Index Scan` on `idx_sn_unread_only` — O(log n) instead of O(n).

Run `ANALYZE student_notifications;` periodically to keep planner statistics fresh.

Use `pg_stat_statements` to identify slow queries in production:
```sql
SELECT query, mean_exec_time, calls
FROM pg_stat_statements
ORDER BY mean_exec_time DESC
LIMIT 10;
```

---

### Cost Comparison

| Scenario | Seq Scan | Index Scan |
|----------|----------|------------|
| 5M rows, 1K unread for student | ~8,000 ms | ~3 ms |
| AWS RDS | High IOPS billed | Minimal IOPS |
| Memory | Full buffer cache churn | Only reads relevant pages |

---

### Should We Index All Columns?

**No — this is actively harmful.**

Every index must be updated on every `INSERT`, `UPDATE`, and `DELETE`. Indexing every column slows all writes, wastes disk, and the planner may ignore low-selectivity indexes anyway.

| Column | Index? | Reason |
|--------|--------|--------|
| `(student_id, is_read, created_at)` | Yes | Primary hot-path query |
| `(type, created_at)` | Yes | Placement-in-7-days query |
| `message` | Never | TEXT column; use GIN full-text index only if search is needed |
| `id` | Already PK | Automatic |

---

### Query: Students with Placement Notifications in Last 7 Days

```sql
SELECT
    s.id         AS student_id,
    s.name,
    s.email,
    n.message,
    n.created_at AS sent_at
FROM student_notifications sn
JOIN notifications n ON n.id = sn.notification_id
JOIN students      s ON s.id = sn.student_id
WHERE n.type       = 'Placement'
  AND n.created_at >= NOW() - INTERVAL '7 days'
ORDER BY n.created_at DESC;
```

---

## Stage 4 — Performance Improvement

### Problem

Notifications are fetched from DB on every page load. With 50,000 students and frequent reloads, this generates tens of thousands of DB queries per minute — far beyond what a single Postgres instance handles.

---

### Solution Stack

#### 1. Redis Cache Layer (Primary Fix)

```
Client -> API Server -> Redis -> DB (only on cache miss)
```

**Cache key design:**
```
notifications:student:{studentID}:unread:top10
```

**TTL:** 60 seconds

**Invalidation strategy:**
- New notification created → `DEL notifications:student:{id}:*`
- Student marks read → `DEL notifications:student:{id}:*`
- Use Redis pub/sub to propagate invalidation across all API nodes in a cluster

Expected cache hit rate: 90%+ for active students who reload frequently.

---

#### 2. Cursor-based Pagination

```
GET /api/v1/notifications?studentID=1042&limit=10&cursor=<last_delivered_at>
```

Load 10 at a time, fetch next page on scroll. Cursor-based avoids the `OFFSET` performance cliff at high page numbers.

---

#### 3. Fan-out on Write (Pre-computation)

When a broadcast notification is created:
1. Enqueue one job per student into BullMQ
2. Worker pre-computes each student's top-10 and writes result to Redis
3. Student's page load reads from Redis — zero DB hit

**Honest tradeoff:** Fan-out is expensive for 50,000 students (50,000 queue jobs per broadcast). This is acceptable because broadcasts are rare (a few per day) while reads happen constantly — the write cost is amortized across thousands of reads per student.

---

#### 4. Read Replicas

Route all `SELECT` queries to Postgres read replicas. Only `INSERT`/`UPDATE`/`DELETE` hit the primary. Read capacity scales linearly with replica count. Replication lag is typically under 10ms — acceptable for notifications.

---

### Tradeoffs Summary

| Solution | Benefit | Tradeoff |
|----------|---------|----------|
| Redis Cache | ~100x faster reads | Stale data up to TTL, extra infrastructure |
| Cursor Pagination | Minimal DB load per request | Client must track cursor state |
| Fan-out on Write | Zero read latency | Expensive at 50K students per broadcast |
| Read Replicas | Linear read scaling | Replication lag, higher infra cost |

**Recommended combination:** Redis cache + cursor pagination + read replicas. Fan-out on write added only if cache-miss latency is still unacceptable under load testing.

---

## Stage 5 — System Design Fix

### Original (Broken) Pseudocode

```python
function notify_all(student_ids, message):
    for student_id in student_ids:
        send_email(student_id, message)
        save_to_db(student_id, message)
        push_to_app(student_id, message)
```

---

### Problems Identified

| Problem | Impact |
|---------|--------|
| Sequential per-student | 50,000 students x 3 I/O ops = 150,000 sequential calls. At 100ms each = 4+ hours |
| No error handling | Email fails for student 20,000 → loop crashes → remaining 30,000 get nothing |
| Not atomic | Email sent but DB save fails → student has email but no in-app record |
| No retry logic | Any transient failure permanently drops the notification |
| Tight coupling | Failure of one operation blocks the others for that student |
| No idempotency | Job restart after crash → already-processed students get duplicate notifications |
| No observability | No logging → impossible to know which students received vs failed |

---

### Should DB Save + Email Be Atomic?

**No — and this distinction matters.**

Email is external I/O outside your DB transaction boundary. You cannot roll back a sent email. Two-phase commit (2PC) across DB and SMTP is theoretically possible but fragile, slow, and unsupported by most providers.

**Correct approach:** DB save first (rollbackable, guaranteed). Email is a side-effect — send asynchronously after DB commit. If email fails, retry from the DB record. DB is always the source of truth.

**Pattern used: Transactional Outbox**

```sql
-- Inside the same transaction as save_to_db:
INSERT INTO notification_outbox (student_id, notification_id, channel, status)
VALUES (1042, 'ntf_abc123', 'email', 'pending');
-- COMMIT — notification row and outbox row saved atomically
```

A dedicated worker reads pending outbox rows and sends emails. On success → `status = 'sent'`. On failure → retries with exponential backoff. This guarantees: **email is sent if and only if the DB save succeeded.**

---

### Redesigned System

```
Admin clicks "Notify All"
         |
         v
  API enqueues 50,000 jobs instantly (non-blocking, admin gets immediate response)
         |
         v
  [BullMQ + Redis Queue]
         |
         v  (20 parallel workers)
  +------------------------------------------+
  |  For each student:                        |
  |  1. save_to_db()         <- first         |
  |  2. write outbox row     <- atomic        |
  |  3. push_to_app()        <- best effort   |
  +------------------------------------------+
         |
  [Outbox Worker] reads pending rows -> sends email -> marks sent
         |
  [Dead Letter Queue] <- failed after 3 retries -> ops alert -> manual replay
```

**Revised pseudocode:**

```python
function notify_all(student_ids, message):
    for student_id in student_ids:
        enqueue_job({
            student_id,
            message,
            idempotency_key: hash(student_id + message)
        })
    log(f"Enqueued {len(student_ids)} jobs")

function process_job(job):
    if already_processed(job.idempotency_key):
        return  # prevent duplicates on retry

    try:
        save_to_db(job.student_id, job.message)     # source of truth first
        write_outbox(job.student_id, job.message)   # atomic with above
        push_to_app(job.student_id, job.message)    # best effort
        mark_processed(job.idempotency_key)
        log("success", job.student_id)
    except Exception as e:
        log("error", job.student_id, e)
        raise RetryableError(e)                     # BullMQ retries automatically
```

**BullMQ job configuration:**
```javascript
{
  attempts: 3,
  backoff: { type: 'exponential', delay: 2000 },
  removeOnComplete: 100,
  removeOnFail: 500
}
```

---

## Stage 6 — Priority Notifications

### Algorithm

Notifications are ranked using a weighted priority score combining type importance and recency:

```
priority_score = type_weight x 1000 + recency_bonus
```

**Type weights (Placement > Result > Event > General):**

| Type | Weight |
|------|--------|
| Placement | 100 |
| Result | 60 |
| Event | 30 |
| General | 10 |

**Recency bonus (0-999):**
```javascript
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const recencyBonus = Math.max(0, Math.floor((1 - ageMs / MAX_AGE_MS) * 999));
```

- Newer = higher bonus (up to 999)
- Capped at 999 so recency **never overrides type priority** — a Result can never outscore a Placement regardless of how recent it is
- Notifications older than 30 days get bonus = 0

**Tie-breaking:** Within identical scores, sort by `Timestamp` descending (newer wins).

**Time complexity:** O(n log n) for sort — efficient for any realistic notification volume.

**Maintaining top-10 efficiently as new notifications arrive:**
Use a min-heap of size 10. For each incoming notification, compute its score. If score > heap minimum, replace the minimum and re-heapify. Cost: O(n log 10) = O(n) — constant overhead regardless of total notification count.

---

### Actual Output (Live Run — May 2, 2026)

```
======================================================================
       TOP 10 PRIORITY NOTIFICATIONS
======================================================================

Rank  1 | Type: Placement  | Score: 100020 | ID: 27138ec4-0c0b-4cf2-99e2-1f57ea10adf0
         "PayPal Holdings Inc. hiring"
         2026-05-02 05:04:03

Rank  2 | Type: Placement  | Score: 100018 | ID: 9fcaba98-c833-48ff-87b8-5b5041a63fab
         "Eli Lilly and Company hiring"
         2026-05-02 04:04:51

Rank  3 | Type: Placement  | Score: 100017 | ID: 85043a3b-3271-4635-86b1-82d7f4f68181
         "Broadcom Inc. hiring"
         2026-05-02 04:03:57

Rank  4 | Type: Placement  | Score: 100012 | ID: eca5115d-81ce-4b1c-89da-b2f8143fdbf0
         "Meta Platforms Inc. hiring"
         2026-05-01 23:35:03

Rank  5 | Type: Placement  | Score: 100011 | ID: 6ecb3c52-d256-4699-9b6b-277cfc558f3b
         "PayPal Holdings Inc. hiring"
         2026-05-01 21:34:15

Rank  6 | Type: Placement  | Score: 100007 | ID: def907cf-5719-4392-9588-7b4166eba148
         "Meta Platforms Inc. hiring"
         2026-05-01 10:05:15

Rank  7 | Type: Placement  | Score: 100004 | ID: e4fe3e86-cb42-4ce0-931a-b718a6363dc4
         "Alphabet Inc. Class C hiring"
         2026-05-01 08:34:57

Rank  8 | Type: Placement  | Score: 100002 | ID: dcdd2036-95e3-4773-ae95-b406502f06ed
         "Booking Holdings Inc. hiring"
         2026-05-01 07:04:33

Rank  9 | Type: Result     | Score: 60015 | ID: 55e2979d-32cb-41ab-96cb-31ab22c443f4
         "internal"
         2026-05-02 03:03:21

Rank 10 | Type: Result     | Score: 60010 | ID: 1eed0be5-80cf-41b4-a4f3-0e5708b88c17
         "end-sem"
         2026-05-01 20:04:45

----------------------------------------------------------------------
   Total notifications fetched : 20
   Notifications returned      : 10
======================================================================
```

![Priority Notifications Output](./notification_app_be/screenshots/Screenshot%201.png)
------------------------------------------------------------
![JSON Output](./notification_app_be/screenshots/Screenshot%202.png)
> Output verified against the live evaluation API. All 8 Placement notifications correctly rank above Result notifications confirming type priority is never overridden by recency. See `notification_app_be/index.js` for full implementation logic, and view the raw output in `notification_app_be/output.json`.