-- 0205 · the queue needed a way to be finished with, and INV-10 chose the better one
--
-- `drainRefreshQueue` (P2-T09b) reads `rostering_projection_refresh_queue`, refreshes the
-- (contract, period) pairs it finds, and then has to record that it is done with them.
-- Its first form deleted the consumed rows. It could not: migration 0002's default
-- privileges give the application role SELECT, INSERT, UPDATE and REFERENCES on every
-- table and never DELETE (INV-10), and `businessTables()` — what
-- `invariants/inv-10.spec.ts` asserts over — is EVERY table in `public`, deliberately, so
-- that a table added later is covered without anybody remembering to add it.
--
-- The obvious repair was a DELETE grant plus a named exception in the invariant. That is
-- the move this project exists to refuse: widening a control until the code fits through
-- it. And it was not even the better design. CONVENTIONS §3 states the alternative in one
-- line — «No hard delete. Archival is a status column.» — and a consumed marker is
-- strictly more useful than a delete here: it leaves the record that a refresh was asked
-- for and served, which is exactly what somebody debugging a stale المطلوب in phase 5 will
-- want to read.
--
-- What this cost while it was missing was not correctness — `refresh_rostering_projection`
-- is idempotent, so re-draining a row recomputes the same answer — but unbounded work: the
-- queue could only grow, and every drain re-refreshed every contract ever enqueued. P2-T09b
-- measured it at 32,605 ms against a 3,000 ms budget on the eight-crew generation test,
-- with roughly 11,400 rows that no code path could ever clear.

ALTER TABLE rostering_projection_refresh_queue
  ADD COLUMN consumed_at TIMESTAMPTZ;

-- The drain reads only what is still outstanding, so the index carries only those rows and
-- stays small no matter how long the served history grows.
CREATE INDEX rostering_projection_refresh_queue_outstanding
  ON rostering_projection_refresh_queue (enqueued_at)
  WHERE consumed_at IS NULL;

COMMENT ON COLUMN rostering_projection_refresh_queue.consumed_at IS
  'When a drain refreshed this (contract, period) and finished with it. NULL = outstanding. '
  'A status column rather than a DELETE, because the app role has no DELETE grant anywhere '
  '(INV-10) and archival-by-status is what CONVENTIONS §3 prescribes in its place (PD-96).';
