-- 0306 · a partition is a table, and INV-10 was only ever enforced on the parent
--
-- FOUND IN PHASE 3, PRESENT SINCE PHASE 0, DEMONSTRATED BEFORE IT WAS FIXED:
--
--     SET ROLE tajwal_app;
--     UPDATE audit_event            SET action = 'x';   -- refused (good)
--     UPDATE audit_event_2026_07    SET action = 'x';   -- ALLOWED
--
-- `audit_event`, `resolution_trace` and `punch_event` are this system's three append-only
-- tables (0002's own header names them), and all three are partitioned monthly. Each
-- migration revokes UPDATE and DELETE on the PARENT — and Postgres checks privileges on the
-- table the statement NAMES. A partition is a table with its own ACL, so
-- `UPDATE audit_event_2026_07 …` never consults the parent's grants at all.
--
-- The ACL on every partition comes from 0002's `ALTER DEFAULT PRIVILEGES … GRANT SELECT,
-- INSERT, UPDATE, REFERENCES ON TABLES`, which is deliberate and right for ordinary tables
-- and is exactly wrong here: `create_month_partition` creates a table, so the partition is
-- granted full-column UPDATE, including every month the maintenance job creates from now on.
--
-- WHY NOTHING CAUGHT IT. `invariants/inv-10.spec.ts` asserts over `businessTables()`
-- (`api/test/setup.ts`), whose query carries `AND c.relispartition = false` — deliberately,
-- so the suite talks about tables rather than about storage. The one place that exclusion is
-- wrong is the one place the privilege actually lives. The test was not weak; it was reading
-- the wrong list, and both halves of that sentence had to be true for this to survive three
-- phases.
--
-- THE FIX IS A REPLAY, NOT A RULE. Rather than hard-coding «revoke UPDATE on partitions of
-- these three tables» — which the next append-only table would have to remember to join —
-- `align_partition_privileges` copies the PARENT's own ACL for the application role onto the
-- partition, table grants and COLUMN grants alike. So `punch_event`'s six-column UPDATE
-- (PD-107) reaches its partitions as six columns, `audit_event`'s nothing reaches them as
-- nothing, and a table that is not append-only is unaffected. The parent stays the single
-- statement of what may be written.

CREATE FUNCTION align_partition_privileges(partition_name TEXT, parent_name TEXT)
  RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  owner_name TEXT;
  item       RECORD;
BEGIN
  SELECT pg_get_userbyid(c.relowner) INTO owner_name
    FROM pg_class c WHERE c.oid = parent_name::regclass;

  -- EVERY GRANTEE, not `current_setting('tajwal.app_role')`. That setting exists only inside
  -- the migration runner's own session (it is passed with the connection, not stored on the
  -- database), and this function is called at RUNTIME by the partition-maintenance job — so a
  -- version that read it would apply cleanly in the migration and then raise «unrecognized
  -- configuration parameter» on the first of the month, which is the worst possible time and
  -- the least likely to be noticed. Reading the parent's own ACL needs no configuration at
  -- all, and it is the more correct rule besides: a partition should mirror its parent for
  -- whoever holds privileges on it, not for one role somebody remembered to name.
  FOR item IN
    SELECT DISTINCT pg_get_userbyid(a.grantee) AS grantee
      FROM pg_class c
      CROSS JOIN LATERAL aclexplode(c.relacl) AS a
     WHERE c.oid = partition_name::regclass
       AND pg_get_userbyid(a.grantee) <> owner_name
  LOOP
    EXECUTE format('REVOKE ALL ON %I FROM %I', partition_name, item.grantee);
  END LOOP;

  FOR item IN
    SELECT pg_get_userbyid(a.grantee) AS grantee, a.privilege_type
      FROM pg_class c
      CROSS JOIN LATERAL aclexplode(c.relacl) AS a
     WHERE c.oid = parent_name::regclass
       AND pg_get_userbyid(a.grantee) <> owner_name
  LOOP
    EXECUTE format('GRANT %s ON %I TO %I', item.privilege_type, partition_name, item.grantee);
  END LOOP;

  -- Column-level grants are a SECOND acl, on pg_attribute, and a table with no table-level
  -- UPDATE and six updatable columns is exactly the shape PD-107 chose for punch_event.
  -- Replaying only the table ACL would silently make its partitions unwritable by the
  -- resolver, which fails LOUDLY and would have been found — but the reverse (replaying only
  -- columns) fails silently, so both are replayed here.
  FOR item IN
    SELECT att.attname, pg_get_userbyid(a.grantee) AS grantee, a.privilege_type
      FROM pg_attribute att
      CROSS JOIN LATERAL aclexplode(att.attacl) AS a
     WHERE att.attrelid = parent_name::regclass
       AND att.attnum > 0
       AND NOT att.attisdropped
       AND pg_get_userbyid(a.grantee) <> owner_name
  LOOP
    EXECUTE format('GRANT %s (%I) ON %I TO %I',
                   item.privilege_type, item.attname, partition_name, item.grantee);
  END LOOP;
END
$$;

COMMENT ON FUNCTION align_partition_privileges(TEXT, TEXT) IS
  'Copies a partitioned table''s own privileges for the application role onto one of its '
  'partitions, table grants and COLUMN grants alike. Called by create_month_partition, so '
  'every month the maintenance job creates inherits the parent''s answer to «what may be '
  'written here» instead of 0002''s default for an ordinary table.';

-- `create_month_partition` gains one line. It is otherwise 0007's function verbatim,
-- including its idempotency: the maintenance job calls it on a schedule and it must be safe
-- to run twice on the same day. The alignment runs on EVERY call, not only when the
-- partition is new, so running the job once repairs a partition somebody granted by hand.
CREATE OR REPLACE FUNCTION create_month_partition(table_name TEXT, month_start DATE)
  RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE
  start_of_month DATE := date_trunc('month', month_start)::date;
  end_of_month   DATE := (date_trunc('month', month_start) + INTERVAL '1 month')::date;
  partition_name TEXT := format('%s_%s', table_name, to_char(start_of_month, 'YYYY_MM'));
BEGIN
  IF to_regclass(quote_ident(partition_name)) IS NULL THEN
    EXECUTE format(
      'CREATE TABLE %I PARTITION OF %I FOR VALUES FROM (%L) TO (%L)',
      partition_name, table_name, start_of_month, end_of_month
    );
  END IF;
  PERFORM align_partition_privileges(partition_name, table_name);
  RETURN partition_name;
END
$$;

-- Repair every partition that already exists — the twelve months behind and twelve ahead
-- that 0007 created for `audit_event` and `resolution_trace`, the same window 0300 created
-- for `punch_event`, and the three DEFAULT partitions, which are tables too and were granted
-- the same way.
DO $$
DECLARE part RECORD;
BEGIN
  FOR part IN
    SELECT child.relname AS partition_name, parent.relname AS parent_name
      FROM pg_inherits i
      JOIN pg_class child  ON child.oid  = i.inhrelid
      JOIN pg_class parent ON parent.oid = i.inhparent
      JOIN pg_namespace n  ON n.oid = parent.relnamespace
     WHERE n.nspname = 'public'
       -- pg_inherits carries partitioned INDEXES too, and `REVOKE ALL ON <index>` is an
       -- error, not a no-op. Tables and partitioned tables only.
       AND child.relkind IN ('r', 'p')
  LOOP
    PERFORM align_partition_privileges(part.partition_name, part.parent_name);
  END LOOP;
END
$$;
