# Campus Notifications Microservice — System Design


## Stage 1 — API Design

### Design Philosophy
RESTful APIs with JSON payloads, Bearer token authentication, and WebSocket support for real-time delivery. All endpoints are versioned under `/api/v1`.

---

### Endpoints

#### 1. Send a Notification

```
POST /api/v1/notifications
```

**Headers:**
```
Authorization: Bearer <token>
Content-Type: application/json
```

**Request Body:**
```json
{
  "type": "Placement",
  "message": "TCS Drive scheduled for 5th May",
  "targetAudience": "all" | "branch:CSE" | "studentID:1042",
  "priority": 1,
  "scheduledAt": "2026-05-05T09:00:00Z"
}
```

**Response `201 Created`:**
```json
{
  "success": true,
  "notificationID": "ntf_abc123",
  "message": "Notification queued successfully"
}
```

---

#### 2. Get Notifications for a Student

```
GET /api/v1/notifications?studentID=1042&limit=10&isRead=false
```

**Headers:**
```
Authorization: Bearer <token>
```

**Response `200 OK`:**
```json
{
  "total": 48,
  "unread": 12,
  "notifications": [
    {
      "ID": "ntf_abc123",
      "Type": "Placement",
      "Message": "TCS Drive scheduled for 5th May",
      "Timestamp": "2026-05-02 10:30:00",
      "isRead": false,
      "priority": 1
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
  "studentID": 1042,
  "topNotifications": [
    {
      "rank": 1,
      "ID": "ntf_abc123",
      "Type": "Placement",
      "Message": "TCS Drive scheduled for 5th May",
      "Timestamp": "2026-05-02 10:30:00",
      "priorityScore": 100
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
  "isRead": true
}
```

---

#### 5. Mark All as Read

```
PATCH /api/v1/notifications/read-all?studentID=1042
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

---

### Real-Time Notification Mechanism

**Chosen Approach: WebSocket (Socket.IO)**

```
WS  wss://campus-api.example.com/notifications
```

**Connection Flow:**
1. Client connects with JWT in query param: `?token=<jwt>`
2. Server authenticates and joins the student to their room: `student_<id>`
3. When a new notification is created, server emits to that room

**Server Emit (to client):**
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

**Fallback:** SSE (Server-Sent Events) for clients that don't support WebSocket.

---

### JSON Schema (OpenAPI-style)

```yaml
Notification:
  type: object
  required: [ID, Type, Message, Timestamp]
  properties:
    ID:
      type: string
      example: "ntf_abc123"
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
    priority:
      type: integer
      minimum: 1
      maximum: 10
```

---

## Stage 2 — Database Design

### Chosen Database: PostgreSQL (Relational / SQL)

**Why PostgreSQL?**
| Factor | Reasoning |
|--------|-----------|
| Structured data | Notifications have a fixed, well-defined schema |
| Complex queries | Need filtering by `studentID`, `type`, `isRead`, sorting by `createdAt` |
| ACID transactions | Critical for marking-read operations to be consistent |
| Indexing | Composite B-tree indexes drastically speed up filtered reads |
| Horizontal scaling | Read replicas + connection pooling (PgBouncer) handle scale |
| JSON support | `JSONB` column can store flexible metadata without schema migration |

> **Why not NoSQL?** MongoDB is great for unstructured data, but our notification schema is rigid and relational (students ↔ notifications). SQL joins and indexes are more appropriate here.

---

### Schema

```sql
-- Students table (minimal, assumed to exist in the ERP)
CREATE TABLE students (
    id          BIGINT PRIMARY KEY,
    name        VARCHAR(200) NOT NULL,
    branch      VARCHAR(100),
    email       VARCHAR(200) UNIQUE NOT NULL
);

-- Notification definitions (the actual notification content)
CREATE TABLE notifications (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    type         VARCHAR(50) NOT NULL CHECK (type IN ('Placement', 'Result', 'Event', 'General')),
    message      TEXT NOT NULL,
    priority     SMALLINT NOT NULL DEFAULT 5 CHECK (priority BETWEEN 1 AND 10),
    metadata     JSONB,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    scheduled_at TIMESTAMPTZ
);

-- Per-student notification delivery records
CREATE TABLE student_notifications (
    id              BIGSERIAL PRIMARY KEY,
    student_id      BIGINT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    notification_id UUID NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
    is_read         BOOLEAN NOT NULL DEFAULT FALSE,
    read_at         TIMESTAMPTZ,
    delivered_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (student_id, notification_id)
);
```

---

### Indexes

```sql
-- Fast lookup: all notifications for a student, unread, newest first
CREATE INDEX idx_sn_student_unread_created
    ON student_notifications (student_id, is_read, delivered_at DESC);

-- Fast lookup: notifications by type + recency (for type-filtered views)
CREATE INDEX idx_notif_type_created
    ON notifications (type, created_at DESC);

-- For placement notifications in last 7 days
CREATE INDEX idx_notif_type_created_brin
    ON notifications USING BRIN (created_at)
    WHERE type = 'Placement';
```

---

### Key Queries

**Get unread notifications for a student (sorted by recency):**
```sql
SELECT n.id, n.type, n.message, n.priority, n.created_at, sn.is_read
FROM student_notifications sn
JOIN notifications n ON n.id = sn.notification_id
WHERE sn.student_id = 1042
  AND sn.is_read = FALSE
ORDER BY n.created_at DESC
LIMIT 10;
```

**Students who received placement notifications in last 7 days:**
```sql
SELECT DISTINCT s.id, s.name, s.email
FROM student_notifications sn
JOIN notifications n ON n.id = sn.notification_id
JOIN students s ON s.id = sn.student_id
WHERE n.type = 'Placement'
  AND n.created_at >= NOW() - INTERVAL '7 days';
```

---

### Scaling Strategy

| Problem | Solution |
|---------|----------|
| Read-heavy traffic | PostgreSQL Read Replicas (AWS RDS Multi-AZ) |
| Connection spikes | PgBouncer connection pooling |
| Hot rows (is_read updates) | Partial updates on indexed columns, avoid full-row locks |
| Very large tables | Partition `notifications` by month using `RANGE` partitioning on `created_at` |
| Cache hot reads | Redis cache on top of DB (see Stage 4) |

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
| **`SELECT *`** | Fetches all columns including large `message` TEXT and `metadata` JSONB, increasing I/O |
| **No composite index** | Without an index on `(studentID, isRead, createdAt)`, PostgreSQL does a full sequential scan |
| **Sequential scan** | With millions of rows, this reads every row to filter by `studentID` |
| **No `LIMIT`** | Returns unbounded result set — even 50,000 unread rows crash the UI |
| **Single-column indexes don't help** | An index on just `studentID` is partially helpful, but the DB still re-scans to filter `isRead` and sort |

---

### What to Improve

**Step 1 — Fix the query:**
```sql
-- Before (bad)
SELECT * FROM notifications
WHERE studentID = 1042 AND isRead = false
ORDER BY createdAt DESC;

-- After (optimized)
SELECT id, type, message, created_at
FROM student_notifications sn
JOIN notifications n ON n.id = sn.notification_id
WHERE sn.student_id = 1042
  AND sn.is_read = FALSE
ORDER BY n.created_at DESC
LIMIT 20 OFFSET 0;   -- paginate!
```

**Step 2 — Add a composite index:**
```sql
CREATE INDEX idx_sn_student_unread_created
    ON student_notifications (student_id, is_read, delivered_at DESC);
```

**Step 3 — Use `EXPLAIN ANALYZE` to verify:**
```sql
EXPLAIN ANALYZE
SELECT id, type, message, created_at
FROM student_notifications sn
JOIN notifications n ON n.id = sn.notification_id
WHERE sn.student_id = 1042
  AND sn.is_read = FALSE
ORDER BY n.created_at DESC
LIMIT 20;
```
Expected plan: **Index Scan** (not Seq Scan) → O(log n) instead of O(n).

---

### Cost Implications

| Scenario | Seq Scan Cost | Index Scan Cost |
|----------|--------------|----------------|
| 1M rows, 1K unread for student | ~8,000 ms | ~5 ms |
| Cloud DB (AWS RDS) | High IOPS billed | Minimal IOPS |
| Memory | Huge buffer cache churn | Only reads relevant pages |

---

### Should We Index All Columns?

**No.** Indexes have write-overhead (each INSERT/UPDATE also updates the index B-tree):
- Index `(student_id, is_read, created_at)` — **YES** (high-frequency read filter)
- Index `type` alone — **Only if** filtering by type is a common standalone query
- Index `message` — **Never** for TEXT columns (use Full-Text Search `GIN` index if needed)
- Index `id` — Already primary key

**Rule:** Index columns that appear in `WHERE` + `ORDER BY` + `JOIN ON` clauses of your hottest queries.

---

### Query for Students with Placement Notifications in Last 7 Days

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

> Notifications are fetched from DB on **every page load**, causing DB overload.

---

### Root Cause

Every student opening their dashboard fires a DB query. With 10,000 concurrent students = 10,000 simultaneous DB queries per second — well beyond what a typical RDS instance handles.

---

### Solution Stack

#### 1. Redis Cache Layer (Primary Fix)

```
Client → API Server → Redis Cache → DB (cache miss only)
```

**Cache Key Design:**
```
notifications:student:{studentID}:unread:top10
```

**TTL:** 60 seconds (notifications rarely change per minute)

**Cache Invalidation Strategy:**
- When a new notification is sent → `DEL notifications:student:{id}:*`
- When student marks read → `DEL notifications:student:{id}:*`
- Use Redis pub/sub to propagate invalidation across API nodes

**Cache Hit Rate:** ~90%+ for active students (same student reloads dashboard multiple times)

---

#### 2. Pagination + Lazy Loading

Instead of loading ALL notifications:
```
GET /api/v1/notifications?studentID=1042&limit=10&cursor=<last_id>
```
- Load 10 at a time; fetch more on scroll
- Dramatically reduces DB row transfer volume

---

#### 3. Background Pre-computation (Fan-out on Write)

When a new notification is broadcasted:
1. Immediately push to a **message queue** (Redis Streams / BullMQ)
2. Worker pre-computes each student's top-10 list and writes to Redis
3. Student's next page load reads from Redis (instant)

This moves computation cost to **write time** (background), not read time.

---

#### 4. Read Replicas

Route all `SELECT` queries to read replicas; only `INSERT/UPDATE/DELETE` hit the primary. Distributes read load linearly with replica count.

---

### Tradeoffs

| Solution | Benefit | Tradeoff |
|----------|---------|----------|
| Redis Cache | 100x faster reads | Stale data (TTL lag), extra infra |
| Pagination | Minimal DB load per request | Requires client-side scroll logic |
| Fan-out on Write | Zero read latency | Expensive for mass broadcasts (10K students) |
| Read Replicas | Linear read scaling | Replication lag (~ms), higher infra cost |

---

## Stage 5 — System Design Fix

### Original (Broken) Pseudocode

```python
function notify_all(student_ids, message):
    for student_id in student_ids:
        send_email(student_id, message)       # I/O, can fail
        save_to_db(student_id, message)       # might not run if email failed
        push_to_app(student_id, message)      # might not run if DB failed
```

---

### Problems Identified

| Problem | Impact |
|---------|--------|
| **Sequential per-student** | 10,000 students × 3 operations = 30,000 sequential I/O calls. Takes minutes. |
| **No error handling** | A single email failure (SMTP timeout) stops all remaining students |
| **Not atomic** | Email sends but DB save fails → student gets email but notification never appears in app |
| **No retry logic** | Transient failures (network blip) permanently drop notifications |
| **Tight coupling** | Email, DB, and push are all in the same function; failure of one blocks others |
| **No observability** | No logging of which students succeeded/failed |

---

### Redesigned System

```
Admin triggers notify_all
         │
         ▼
  [Message Queue] ──── job per student ────▶ [Worker Pool]
  (Redis Streams /                                │
   BullMQ)                                ┌───────┼──────────┐
                                          ▼       ▼          ▼
                                     save_to_db  send_email  push_to_app
                                     (primary)   (async)     (async)
                                          │
                                     [Retry on failure]
                                          │
                                     [Dead Letter Queue]
                                     (for manual review)
```

**Redesigned pseudocode:**

```python
function notify_all(student_ids, message):
    for student_id in student_ids:
        enqueue_job({
            "student_id": student_id,
            "message": message,
            "type": "notification"
        })
    log(f"Enqueued {len(student_ids)} notification jobs")

# Worker (runs independently, many in parallel)
function process_notification_job(job):
    student_id = job.student_id
    message    = job.message

    try:
        # Step 1: Persist to DB first (source of truth)
        save_to_db(student_id, message)

        # Step 2: Async side-effects (non-blocking, retried independently)
        enqueue_email_job(student_id, message)
        enqueue_push_job(student_id, message)

        log("success", student_id)

    except Exception as e:
        log("error", student_id, e)
        raise e  # BullMQ auto-retries with backoff
```

---

### Should DB Save + Email Be Atomic?

**Short answer: No — and here's why:**

| Approach | Problem |
|----------|---------|
| DB + Email in same transaction | Email is an external I/O — you can't roll back a sent email. Distributed transactions (2PC) are fragile and slow. |
| **Recommended: DB first, email async** | DB is the system of truth. Email is a side-effect. If email fails → retry email job. DB is already consistent. |

**Pattern used:** *Transactional Outbox Pattern*
1. `save_to_db()` also writes an "email_pending" event to an `outbox` table (same DB transaction → atomic)
2. A separate worker reads the outbox and sends emails
3. On success, marks outbox row as sent; on failure, retries with exponential backoff

This guarantees: **email is sent if and only if DB save succeeded**.

---

### Retry & Reliability

```javascript
// BullMQ job config
{
  attempts: 3,
  backoff: { type: 'exponential', delay: 2000 },
  removeOnComplete: 100,
  removeOnFail: 500   // keep failed jobs for inspection
}
```

Failed jobs → **Dead Letter Queue** → alerts to ops team → manual replay.

---

