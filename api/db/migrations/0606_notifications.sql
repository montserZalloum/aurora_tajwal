-- 0606 · notification — the only channel (spec §1.4, PRD §6.7 N-1 line 2212), PD-456
--
-- "In-system notifications are the ONLY channel (§4.11 rules out email dependency)."
-- Partitioned monthly on created_at like audit_event/resolution_trace/punch_event
-- (PRD §7.4, 0007's idiom): it grows like an audit table (every escalation tick can
-- write one) and every read of person data is audited too, so the same retrofitting
-- argument applies.
--
-- PD-456 (implemented here): Postgres requires the partition key inside every UNIQUE
-- constraint, so `UNIQUE (dedupe_key)` cannot live on a table partitioned by
-- created_at. Dedupe is therefore a side table, notification_dedupe, inserted in the
-- same transaction as the notification row; the router (P6-T08) inserts the dedupe
-- row FIRST and skips the whole write on conflict.
--
-- Privilege ordering matters here and departs from 0300's (punch_event's) history on
-- purpose: 0300 called ensure_month_partitions() BEFORE narrowing punch_event's own
-- ACL, so every partition it created inherited the WRONG (full-UPDATE) default
-- privilege, and 0306 had to sweep every existing partition to fix it retroactively.
-- align_partition_privileges() (0306) now runs on every create_month_partition() call
-- and copies the PARENT's CURRENT ACL onto the partition — so narrowing notification's
-- own grants BEFORE calling ensure_month_partitions() means every partition is correct
-- from the moment it is created, with no later sweep required.

CREATE TABLE notification (
  id                 TEXT NOT NULL,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  recipient_user_id  TEXT NOT NULL REFERENCES user_account(id),
  kind               TEXT NOT NULL CHECK (kind IN (
                        'assignment', 'escalation', 'rejection', 'close_state_change',
                        'device_silent', 'sla_breach', 'reverification_due',
                        'reverification_lapsed', 'delegation_started', 'delegation_ended',
                        'client_approval_pending', 'batch_completed', 'close_target_alert',
                        'invitation')),
  severity           TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
  title_ar           TEXT NOT NULL,
  body_ar            TEXT NOT NULL,
  entity_type        TEXT,
  entity_id          TEXT,
  link               TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at            TIMESTAMPTZ,
  dedupe_key         TEXT NOT NULL,
  source_ref         JSONB,
  PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

CREATE INDEX notification_recipient
  ON notification (recipient_user_id, read_at, created_at DESC);

COMMENT ON TABLE notification IS
  'Spec §1.4 (PRD §6.7 N-1, line 2212; requirements §4.11). The fourteen kinds §2.11''s '
  'router produces, in-system delivery only — no mail transport dependency in '
  'api/package.json (M10 greps for one). Partitioned monthly on created_at; read_at is '
  'the only column the application role may UPDATE.';
COMMENT ON COLUMN notification.dedupe_key IS
  'PD-456: prevents the escalation job from re-notifying the same breach every 15 '
  'minutes — key = kind + entity + recipient + day. Cannot be UNIQUE on this table '
  '(the partition key must be in every unique constraint); notification_dedupe below '
  'is the side table that carries the uniqueness instead.';

-- Append-only with one exception: read_at, a column-level GRANT. No DELETE ever
-- (INV-10). Set BEFORE ensure_month_partitions() — see the header.
REVOKE UPDATE, DELETE, TRUNCATE ON notification FROM PUBLIC;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON notification FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON notification TO %I', app);
  EXECUTE format('GRANT UPDATE (read_at) ON notification TO %I', app);
END
$$;

-- Current month + 12 ahead — the same runway 0007 gives audit_event/resolution_trace,
-- and the same window api/src/platform/jobs/partition-maintenance.ts's
-- RUNWAY_MONTHS_AHEAD (= 12) walks from offset 0, so the job never finds a hole in a
-- freshly migrated database.
SELECT ensure_month_partitions('notification', 0, 12);

CREATE TABLE notification_default PARTITION OF notification DEFAULT;

-- create_month_partition() aligns privileges for the partitions ensure_month_partitions
-- above just created; the DEFAULT partition is created directly (0007's idiom) and
-- needs the same alignment call by hand.
SELECT align_partition_privileges('notification_default', 'notification');

COMMENT ON TABLE notification_default IS
  'Tripwire partition (0007''s idiom). Must stay empty: a row here means the '
  'partition-maintenance job has not run for over a year.';

-- ------------------------------------------------------------- notification_dedupe
CREATE TABLE notification_dedupe (
  dedupe_key       TEXT PRIMARY KEY,
  notification_id  TEXT NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL
);

COMMENT ON TABLE notification_dedupe IS
  'PD-456. The uniqueness a partitioned notification table cannot carry itself. '
  'notification_id is a bare TEXT (no FK): notification''s primary key is composite '
  '(id, created_at), so a single-column reference to it does not exist. The router '
  '(P6-T08) inserts this row FIRST, in the same transaction as the notification row, '
  'and skips the whole write on a dedupe_key conflict.';
