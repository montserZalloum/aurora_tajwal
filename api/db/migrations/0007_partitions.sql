-- 0007 · monthly partitions, created now rather than when they hurt
--
-- PRD §7.4. audit_event, resolution_trace and (phase 3) punch_event are the three
-- tables that grow without bound: every read of person data is an audit row, every
-- resolved number is a trace, every device pull is thousands of punches. Retrofitting
-- partitioning onto any of them is a downtime event on a single 16 GB VPS with an HDD
-- (DD-2). Creating them partitioned costs nothing today, so it is done today.
--
-- Retention is DD-13: indefinite, cold-tier partitions never dropped. That is a
-- decision the customer and counsel still owe us, and it is exactly the kind of
-- decision that is cheap now and impossible later — which is why the partitions
-- exist even though nothing is dropped yet.

-- Creates the monthly range partition for `table_name` covering the month that
-- contains `month_start`. Idempotent: the maintenance job (P0-T18) calls it on a
-- schedule and must be safe to run twice on the same day.
CREATE FUNCTION create_month_partition(table_name TEXT, month_start DATE)
  RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE
  start_of_month DATE := date_trunc('month', month_start)::date;
  end_of_month   DATE := (date_trunc('month', month_start) + INTERVAL '1 month')::date;
  partition_name TEXT := format('%s_%s', table_name, to_char(start_of_month, 'YYYY_MM'));
BEGIN
  IF to_regclass(quote_ident(partition_name)) IS NOT NULL THEN
    RETURN partition_name;
  END IF;
  EXECUTE format(
    'CREATE TABLE %I PARTITION OF %I FOR VALUES FROM (%L) TO (%L)',
    partition_name, table_name, start_of_month, end_of_month
  );
  RETURN partition_name;
END
$$;

COMMENT ON FUNCTION create_month_partition IS
  'Idempotent monthly partition creation. Used by migration 0007 for the initial '
  'window and by the partition-maintenance job for the months ahead.';

-- Creates every monthly partition from `months_back` before the current month to
-- `months_ahead` after it. Returns how many it created.
CREATE FUNCTION ensure_month_partitions(table_name TEXT, months_back INT, months_ahead INT)
  RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
  cursor_month DATE := (date_trunc('month', now()) - make_interval(months => months_back))::date;
  last_month   DATE := (date_trunc('month', now()) + make_interval(months => months_ahead))::date;
  created      INT := 0;
  existed      BOOLEAN;
BEGIN
  WHILE cursor_month <= last_month LOOP
    existed := to_regclass(quote_ident(
      format('%s_%s', table_name, to_char(cursor_month, 'YYYY_MM')))) IS NOT NULL;
    PERFORM create_month_partition(table_name, cursor_month);
    IF NOT existed THEN created := created + 1; END IF;
    cursor_month := (cursor_month + INTERVAL '1 month')::date;
  END LOOP;
  RETURN created;
END
$$;

-- The initial window: current month, twelve behind, twelve ahead. Twelve months of
-- runway means the maintenance job has to fail for a year before a write is refused.
SELECT ensure_month_partitions('audit_event', 12, 12);
SELECT ensure_month_partitions('resolution_trace', 12, 12);

-- A default partition on each, as a tripwire rather than a dumping ground. Without
-- one, an insert outside the window fails and takes its whole request with it —
-- including the business write it was auditing. With one, the row lands somewhere
-- recoverable and a gate test asserts the default is EMPTY, so the maintenance job
-- having stopped shows up as a failing test rather than as silence.
CREATE TABLE audit_event_default PARTITION OF audit_event DEFAULT;
CREATE TABLE resolution_trace_default PARTITION OF resolution_trace DEFAULT;

COMMENT ON TABLE audit_event_default IS
  'Tripwire partition. It must stay empty: a row here means the partition-maintenance '
  'job has not run for over a year. Attaching a new partition that overlaps rows in a '
  'default partition fails, so a non-empty default is also a future outage.';

-- ------------------------------------------------------------------ phase 3
-- punch_event is created in phase 3 (migration 03xx). It MUST be created partitioned
-- monthly on punched_at, with a primary key that includes the partition key and the
-- same default-partition tripwire:
--
--   CREATE TABLE punch_event (
--     id TEXT NOT NULL,
--     punched_at TIMESTAMPTZ NOT NULL,
--     ...,
--     PRIMARY KEY (id, punched_at)
--   ) PARTITION BY RANGE (punched_at);
--   SELECT ensure_month_partitions('punch_event', 12, 12);
--   CREATE TABLE punch_event_default PARTITION OF punch_event DEFAULT;
--
-- Recorded here because the decision belongs to phase 0's schema baseline even
-- though the table belongs to phase 3, and because "we will partition it later" is
-- how the table ends up unpartitioned.
