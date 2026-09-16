-- 0405 · the refresh queue's third consumer: classification (P4-FIX-12c, spec §2.9)
--
-- 0298 gave `rostering_projection_refresh_queue` a consumer dimension and 0309 gave every
-- pair a `generation`, so a pair is outstanding FOR A CONSUMER until that consumer marks the
-- generation it actually read (`projections/drain.ts`'s anti-join). Two consumers exist:
-- `rostering_projection` (the drain itself) and `attendance_out_of_roster` (P3, PD-150).
--
-- Phase 4's classification is the third, and it is exactly the reader 0298's header named
-- in advance: a day_classification's roster input is the same `roster_day()` walk the
-- projection and `out_of_roster` read (`spec.md` §2.2, §2.9), so a write that changes the
-- roster changes what a classified day MEANS for the very same (contract, period) pairs
-- 0201's five enqueue triggers already record. Nothing on the enqueue side changes: the
-- five statement triggers stay the one place that knows what dirtied what, and the
-- classification consumer learns about it the way the other two do.
--
-- WHY A BACKFILL AND NOT JUST THE REGISTRY ROW. The queue is a durable log, never deleted
-- (INV-10): by the time this migration runs on a real database it holds every pair the
-- five triggers have ever enqueued, outstanding for a consumer that did not exist until
-- now. Without the backfill, the FIRST roster write after deploy would find that whole
-- backlog outstanding for `classification` and reclassify months or years of history inside
-- one operator's request. So every pair already on file is marked consumed at the
-- generation it currently carries — the honest statement «this consumer has seen the queue
-- as it stands» — and only a pair dirtied AFTER this migration is outstanding for it. The
-- migration runner checksums applied files, so this file is never edited after merge; a
-- later correction is another migration in this phase's range.
--
-- `consumed_generation` (0309) is set to the queue row's own `generation`, not left at its
-- DEFAULT 1: a pair already at generation 7 must not read as outstanding the moment the
-- row exists. This is the same INSERT the seed's own final step performs for the same
-- reason (`db/seed/refresh-consumers.ts`): a seeded estate's roster generation enqueues
-- pairs while no Nest process is running, so nothing drains them and the seed marks them
-- consumed itself rather than making the first click reclassify the whole demo database.

-- The registry row first: `rostering_refresh_consumption.consumer` is a foreign key, and
-- 0298's own comment says a typo must be an error at the first drain rather than a consumer
-- that appears to have nothing outstanding forever.
INSERT INTO rostering_refresh_consumer (name, description) VALUES
  ('classification',
   'operations/classification — reclassifies the pair''s attendance records, because the '
   'roster comparison identity reads the same roster walk (phase-4 spec §2.2, §2.9).')
ON CONFLICT (name) DO NOTHING;

-- Then the backfill: every pair on file is already served, as of its current generation.
-- `consumed_at` takes its DEFAULT now(), which is what it means — «this consumer was
-- caught up at deploy».
INSERT INTO rostering_refresh_consumption
  (employment_contract_id, period, consumer, consumed_generation)
SELECT q.employment_contract_id, q.period, 'classification', q.generation
  FROM rostering_projection_refresh_queue q
ON CONFLICT (employment_contract_id, period, consumer) DO NOTHING;

COMMENT ON TABLE rostering_refresh_consumption IS
  'One row per (queue pair, consumer) that has finished with it, at the queue generation it '
  'read. Outstanding-for-a-consumer is the ANTI-JOIN: queue rows whose generation is greater '
  'than that consumer''s consumed_generation (0309, PD-281). Still a status row and never a '
  'DELETE — the app role has no DELETE grant anywhere (INV-10, PD-96), and the served history '
  'is what somebody debugging a stale number wants to read. Three consumers since 0405: '
  'rostering_projection, attendance_out_of_roster, classification.';
