-- 0298 · the refresh queue grows a consumer dimension (P3-T00a, carried-forward item 30)
--
-- 0205 gave `rostering_projection_refresh_queue` a single `consumed_at`, and that was
-- right for the one consumer that existed: `drainRefreshQueue` reads every outstanding
-- (contract, period), refreshes the projection for them, and marks them served.
--
-- Phase 3 is the second consumer. `attendance_record.out_of_roster` is «no work day of
-- this contract's roster covers this date» (spec §1.2), so a roster change makes existing
-- attendance rows stale in exactly the same (contract, period) pairs the five enqueue
-- triggers already write. Phase 4's classification will be the third.
--
-- With ONE column, whichever module drains first hides the row from the other — and it
-- hides it SILENTLY, because a projection refresh and a stale `out_of_roster` fail in
-- completely different places weeks apart. Phase 2's own handoff named this before phase 3
-- opened: «one nullable column, so whichever module drains first hides the row from the
-- other. Do not let two modules share one column.»
--
-- TWO WAYS WERE OPEN and the handoff put the choice here. Phase 3 could grow its own five
-- triggers over `pattern_assignment`, `transition_day_override`, `pattern_day`,
-- `special_period_adjustment` and the holiday path — no coupling, and five more statement
-- triggers whose `months_in_range` expansion has to stay in step with 0201's forever. Or
-- the queue grows a consumer dimension and stays the ONE place that knows what dirtied
-- what. This file is the second: the enqueue side is untouched, and only the CONSUMPTION
-- side learns that there is more than one reader.
--
-- `consumed_at` is DROPPED rather than kept and reinterpreted. A column that means «served
-- to the projection» while a table beside it means «served to consumer X» is the shared
-- column again, one release later and harder to see. Its values are carried into the new
-- table under the consumer that wrote them, so nothing is lost: a row served before this
-- migration reads as served by `rostering_projection` and by nobody else, which is exactly
-- what was true.

CREATE TABLE rostering_refresh_consumer (
  name          TEXT PRIMARY KEY,
  description   TEXT NOT NULL,
  registered_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE rostering_refresh_consumer IS
  'Who drains the refresh queue. A registry rather than a free TEXT column, so that a '
  'typo in a consumer name is a foreign-key error at the first drain rather than a '
  'consumer that appears to have nothing outstanding forever.';

INSERT INTO rostering_refresh_consumer (name, description) VALUES
  ('rostering_projection',
   'operations/rostering — recomputes rostering_projection for the pair (P2-T09b).'),
  ('attendance_out_of_roster',
   'operations/attendance — refreshes attendance_record.out_of_roster for the pair, '
   'because out_of_roster reads the same roster walk the projection does (P3, spec §1.2).');

CREATE TABLE rostering_refresh_consumption (
  employment_contract_id TEXT NOT NULL,
  period                 CHAR(7) NOT NULL,
  consumer               TEXT NOT NULL REFERENCES rostering_refresh_consumer(name),
  consumed_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (employment_contract_id, period, consumer),
  FOREIGN KEY (employment_contract_id, period)
    REFERENCES rostering_projection_refresh_queue (employment_contract_id, period)
);

CREATE INDEX rostering_refresh_consumption_consumer
  ON rostering_refresh_consumption (consumer, employment_contract_id, period);

COMMENT ON TABLE rostering_refresh_consumption IS
  'One row per (queue pair, consumer) that has finished with it. Outstanding-for-a-consumer '
  'is the ANTI-JOIN: queue rows with no consumption row for that consumer. Still a status '
  'row and never a DELETE — the app role has no DELETE grant anywhere (INV-10, PD-96), and '
  'the served history is what somebody debugging a stale number wants to read.';

-- Carry 0205's marks forward under the consumer that made them, then drop the column and
-- its partial index. Order matters: the index depends on the column.
INSERT INTO rostering_refresh_consumption (employment_contract_id, period, consumer, consumed_at)
SELECT employment_contract_id, period, 'rostering_projection', consumed_at
  FROM rostering_projection_refresh_queue
 WHERE consumed_at IS NOT NULL
ON CONFLICT DO NOTHING;

DROP INDEX rostering_projection_refresh_queue_outstanding;
ALTER TABLE rostering_projection_refresh_queue DROP COLUMN consumed_at;

-- No replacement index is created: 0201 already carries
-- `rostering_projection_refresh_queue_enqueued` on (enqueued_at), and the anti-join's
-- other side is `rostering_refresh_consumption`'s primary key. 0205's partial index was
-- the only thing that depended on the dropped column.

COMMENT ON TABLE rostering_projection_refresh_queue IS
  'Dirty (contract, period) pairs, written by 0201''s five statement triggers. `reason` '
  'names the table whose change dirtied it, because "why is this month being recomputed" is '
  'the first question anybody asks of a queue and the answer is otherwise unrecoverable. '
  'A pair is outstanding FOR A CONSUMER until that consumer writes its '
  'rostering_refresh_consumption row (0298) — there is more than one reader from phase 3 on.';
