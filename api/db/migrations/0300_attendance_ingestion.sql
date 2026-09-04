-- 0300 · attendance ingestion — batches, raw punches, cleaning actions, pairs
--
-- PRD §3.2.4, phase-3 spec §1.1. Stations A and B of the pipeline (§2.1): a punch or an
-- upload arrives, it is cleaned and paired, and the pair carries an EXACT duration in
-- seconds. Nothing here rounds. Rounding happens at station D (0301's payable layer)
-- because the raw record is potential court evidence (FR-ATT-14, AD-3).
--
-- Four tables, and the one sentence each exists for:
--
--   import_batch    one file or one pull, idempotent on the file's sha256, with the
--                   file itself retained in the object store. A second import of the
--                   same bytes is a no-op that RETURNS THE FIRST BATCH — not a second
--                   batch, and not an error. Reversal is a compensating batch
--                   (superseded_by_batch_id); a batch is never deleted (INV-10).
--   punch_event     the raw punch, append-only, partitioned monthly. The BioTime export
--                   carries NO SITE — the device serial is the only thing that can
--                   attach one, and an unknown serial fails the batch loudly rather
--                   than importing 1,560 punches into no site.
--   cleaning_action THE cleaning report. Not a summary written beside the work: one row
--                   per thing the engine did, naming the rule, the parameter value it
--                   used and the punches it touched. `no-silent-cleaning.spec.ts`
--                   asserts no punch leaves `kept` without a row here.
--   punch_pair      in, out, entry day, EXACT seconds. The entry day is the day the
--                   shift STARTED (BR-5), across midnight and across month end: ناجح's
--                   31-07 17:44 → 01-08 06:00 is 44,160 seconds on 31 July, and 9 pairs
--                   in the corpus cross the month boundary that way.
--
-- Durations are INTEGER seconds (CONVENTIONS §3, PRD-INV-5). Business dates are
-- Asia/Amman and computed in one helper; nothing here calls now()::date.
--
-- PLAN deviations from spec §1.1, recorded in DECISIONS.md rather than left in the code:
-- PD-106 (punch_event's primary key must include the partition key, so it is
-- (id, punched_at) and the natural key is a partitioned UNIQUE that also carries it),
-- PD-107 (cleaning_state is the ONLY column the app role may update on punch_event, and
-- it is enforced by a column-level grant rather than by a trigger), PD-108 (a manual
-- from-to entry creates a punch_pair with NULL event ids and non-null in_at/out_at —
-- PD-12's shape — so the CHECK is on the PAIR being complete, not on the events).

-- ------------------------------------------------------------------ import_batch

CREATE TABLE import_batch (
  id                     TEXT PRIMARY KEY,
  legal_entity_id        TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  source_kind            TEXT NOT NULL
                           CHECK (source_kind IN ('biotime_export', 'biotime_pull',
                                                  'filo_xls', 'csv_upload', 'manual')),
  -- The bytes, in the object store. AD-3: the file that produced a payroll number is
  -- retained as evidence, and `stored_object` (0008) is the ledger that says what it is.
  source_file_key        TEXT REFERENCES stored_object(key),
  source_file_name       TEXT,
  device_id              TEXT,
  site_id                TEXT REFERENCES site(id),
  imported_by            TEXT,
  imported_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- The window the file DECLARES (BioTime writes it in row 2), not the window its rows
  -- happen to span. A row outside the declared window is an L5 validation error, and
  -- the two cannot be compared if the declared one is inferred from the rows.
  window_start           DATE,
  window_end             DATE,
  -- Rows PARSED. For an overlapping re-pull that is far above what actually landed, and
  -- the number the console headlines is the second one — which lived only inside
  -- `cleaning_report` JSONB, unqueryable and unindexable.
  row_count              INTEGER NOT NULL DEFAULT 0,
  inserted_count         INTEGER NOT NULL DEFAULT 0,
  quarantined_count      INTEGER NOT NULL DEFAULT 0,
  -- `superseded` is a status because `superseded_by_batch_id` was a column with no state
  -- behind it: a reversed batch still read `completed`, and T-5's console could not filter
  -- reversals out of the list of what landed.
  status                 TEXT NOT NULL DEFAULT 'received'
                           CHECK (status IN ('received', 'parsing', 'cleaning', 'completed',
                                             'completed_with_warnings', 'failed',
                                             'superseded')),
  -- sha256 of the file. The partial UNIQUE below is the whole of §5.3.7's idempotency: a
  -- re-upload cannot create a second batch because the database will not let it, not
  -- because a service remembered to look first.
  --
  -- NULLABLE, and scoped to the legal entity, and both are corrections. A `biotime_pull`
  -- has no file to hash — and two consecutive pulls of a quiet device return identical
  -- bytes, so a NOT NULL global unique would make the SECOND pull CRASH on the constraint
  -- instead of recording «0 new punches». That is the `skipped_no_credentials` mistake in
  -- another costume: an honest outcome turned into an error. And a global unique means two
  -- sites uploading a byte-identical file get a «duplicate» pointing at the other site's
  -- batch.
  checksum               TEXT,
  -- The SUMMARY. The itemised report is cleaning_action, below.
  cleaning_report        JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- Batch-level parse warnings (L8): a mangled Latin name, an NBSP, a text date the
  -- parser recovered. A warning is never a reason to drop a punch.
  warnings               JSONB NOT NULL DEFAULT '[]'::jsonb,
  error                  TEXT,
  job_id                 TEXT,
  superseded_by_batch_id TEXT REFERENCES import_batch(id),
  CONSTRAINT import_batch_window CHECK (window_start IS NULL OR window_end IS NULL
                                        OR window_start <= window_end),
  CONSTRAINT import_batch_failed_has_reason CHECK (status <> 'failed' OR error IS NOT NULL),
  -- A file has a hash; a pull does not. Anything that arrived as bytes must carry one, so
  -- «nullable» cannot quietly become «optional» for an upload.
  CONSTRAINT import_batch_file_has_checksum CHECK (
    source_kind = 'biotime_pull' OR checksum IS NOT NULL),
  -- The FILO sheet carries no device identity at all — ten columns and not one of them is a
  -- serial (§2.3) — while `punch_event.device_serial` is NOT NULL and part of the natural
  -- key. The importer synthesises it from this batch's device, so a FILO batch without one
  -- is an importer with nothing to synthesise from.
  CONSTRAINT import_batch_filo_names_a_device CHECK (
    source_kind <> 'filo_xls' OR device_id IS NOT NULL),
  CONSTRAINT import_batch_not_self_superseded CHECK (
    superseded_by_batch_id IS NULL OR superseded_by_batch_id <> id)
);

CREATE UNIQUE INDEX import_batch_checksum_per_entity
  ON import_batch (legal_entity_id, checksum)
  WHERE checksum IS NOT NULL;

CREATE INDEX import_batch_site_status ON import_batch (site_id, status, imported_at DESC);
CREATE INDEX import_batch_device ON import_batch (device_id, imported_at DESC);

COMMENT ON TABLE import_batch IS
  'FR-ATT-1/2 and §5.3.7. One file or one pull. Idempotent on `checksum`: re-importing the '
  'same bytes returns THIS batch with result=duplicate. Reversal is a compensating batch '
  'through superseded_by_batch_id — a batch is never deleted, and neither are its punches.';
COMMENT ON COLUMN import_batch.site_id IS
  'The site the punches belong to. The BioTime export carries NO site identity (analysis '
  '§7.1): it is attached from device.site_id at import, and an unknown serial FAILS the '
  'batch. Nullable only because a csv_upload may name the site directly on the request.';
COMMENT ON COLUMN import_batch.cleaning_report IS
  'The summary counts the console renders. The report ITSELF is the cleaning_action rows: '
  'a summary is what a person reads, and a row per action is what a person can audit.';

-- ------------------------------------------------------------------- punch_event
--
-- Partitioned monthly on punched_at, exactly as 0007's phase-3 note specifies — ~80k
-- rows a month, ~1M a year (PRD §7.4), and retrofitting partitioning onto it later is a
-- downtime event on a single VPS with an HDD.
--
-- PD-106: a partitioned table's PRIMARY KEY and every UNIQUE must contain the partition
-- key. So the key is (id, punched_at) and the NATURAL key — the thing that makes a
-- re-pull of an overlapping window insert only new rows — is
-- (device_serial, raw_badge, punched_at, punch_state), which already carries it.

CREATE TABLE punch_event (
  id                     TEXT NOT NULL,
  -- CONVENTIONS §3: every scoped table carries the reserved «الشركة» dimension. Reaching it
  -- through `import_batch.site_id` was the alternative and does not work — that column is
  -- nullable, so a punch could have no reachable scope at all and §4's mandatory scope
  -- predicate would have nothing to bind to.
  legal_entity_id        TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  import_batch_id        TEXT NOT NULL REFERENCES import_batch(id),
  -- Which row of the source file produced this punch, so an L8 parse warning can point at
  -- the punch it made rather than at the file.
  source_row_no          INTEGER,
  device_serial          TEXT NOT NULL,
  device_name            TEXT,
  raw_badge              TEXT NOT NULL,
  punched_at             TIMESTAMPTZ NOT NULL,
  punch_state            TEXT NOT NULL CHECK (punch_state IN ('check_in', 'check_out')),
  -- FR-EMP-15 step 1. Already in the export, unused by the customer today, and the first
  -- step of the attribution chain the moment a site switches it on.
  work_code              TEXT,
  work_code_alias        TEXT,
  temperature            TEXT,
  mask                   TEXT,
  data_source            TEXT,
  -- §3.5 resolution, run on the ENTRY date and never on punched_at.
  person_id              TEXT REFERENCES person(id),
  resolution_status      TEXT NOT NULL DEFAULT 'unresolved'
                           CHECK (resolution_status IN ('unresolved', 'resolved',
                                                        'quarantined', 'foreign_candidate')),
  resolution_reason      TEXT
                           CHECK (resolution_reason IS NULL
                                  OR resolution_reason IN ('unknown_badge', 'ambiguous_badge',
                                                           'no_device', 'matched_identifier',
                                                           'department_string_mismatch')),
  -- The client's own department string and whatever else made us think «not ours».
  -- EVIDENCE, never a verdict (INV-8): v1.0 made this a TERMINAL state and a Tajwal
  -- employee whose department was typed differently left payroll in silence.
  foreign_evidence       JSONB,
  -- §3.5's provisional entry day: for an out-punch, the pending in-punch's date; failing
  -- that, the punch's own Asia/Amman date. Identity validity is checked against THIS.
  entry_date_provisional DATE,
  -- A punch is NEVER deleted by cleaning. Its state changes and a cleaning_action row
  -- explains it (§2.5, and `no-silent-cleaning.spec.ts`).
  cleaning_state         TEXT NOT NULL DEFAULT 'kept'
                           CHECK (cleaning_state IN ('kept', 'collapsed_duplicate',
                                                     'discarded_noise')),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id, punched_at)
) PARTITION BY RANGE (punched_at);

-- The natural key. This is what makes §2.2's overlapping re-pull safe: the scheduler asks
-- for [first of month − 1 day, first of next month + 2 days] every time so a month-crossing
-- night shift is never missed, and inserting the overlap twice must add nothing.
CREATE UNIQUE INDEX punch_event_natural_key
  ON punch_event (device_serial, raw_badge, punched_at, punch_state);

CREATE INDEX punch_event_person_day ON punch_event (person_id, entry_date_provisional)
  WHERE person_id IS NOT NULL;
CREATE INDEX punch_event_batch ON punch_event (import_batch_id);
-- `/punches/unresolved?device=&period=` filters on BOTH, and the period half was unindexed:
-- `punch_event_person_day` is partial on `person_id IS NOT NULL` and an unresolved punch has
-- none, so the query fell back to a scan of every partition in range.
CREATE INDEX punch_event_unresolved
  ON punch_event (device_serial, resolution_status, punched_at)
  WHERE resolution_status IN ('quarantined', 'foreign_candidate');

SELECT ensure_month_partitions('punch_event', 12, 12);
CREATE TABLE punch_event_default PARTITION OF punch_event DEFAULT;

COMMENT ON TABLE punch_event IS
  'The raw punch, append-only and monthly-partitioned (PRD §7.4, and 0007''s phase-3 note '
  'specifies this shape). Raw punches are immutable evidence: the application role may '
  'update SIX columns and no others — cleaning_state and the five resolution columns, which '
  'are necessarily written after the insert (PD-107) — and that is a column-level grant '
  'below, not a convention. punched_at, raw_badge, device_serial, punch_state and the raw '
  'device columns are immutable, on the partitions too (0306).';
COMMENT ON COLUMN punch_event.cleaning_state IS
  '§2.5. A punch is never deleted by cleaning — the state moves and a cleaning_action row '
  'names the rule and the parameter that moved it. C6 is why: the same state must always '
  'produce the same outcome, and the current practice credits an in-with-no-out 12 h on '
  'day 1 and 0 h on day 30 of the same month.';
COMMENT ON COLUMN punch_event.foreign_evidence IS
  'INV-8. The client''s department string («Contractors - Tejwal Housekeeping», «TOPKEY», '
  '«BMD-HESSB…») verbatim, plus whatever else the row carried. A badge that does NOT '
  'resolve becomes foreign_candidate and is queued; a badge that DOES resolve to a live '
  'person is ALWAYS resolved and raises department_string_mismatch instead.';

-- Append-only, with SIX exceptions, and the exceptions are a grant rather than a promise.
-- The app role keeps INSERT and SELECT; UPDATE is narrowed to the cleaning and resolution
-- columns, so a service that tried to move a punched_at or a raw_badge is refused by the
-- database. Migration 0306 replays this same ACL onto every partition, because a partition
-- is a table with its own privileges and the parent's REVOKE never reached it.
REVOKE UPDATE, DELETE, TRUNCATE ON punch_event FROM PUBLIC;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON punch_event FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON punch_event TO %I', app);
  EXECUTE format('GRANT UPDATE (cleaning_state, person_id, resolution_status, '
                 'resolution_reason, foreign_evidence, entry_date_provisional) '
                 'ON punch_event TO %I', app);
END
$$;

COMMENT ON COLUMN punch_event.person_id IS
  'Written by resolution (§2.4), which runs AFTER the insert because it needs the '
  'provisional entry day, which needs the neighbouring punches. So the six resolution and '
  'cleaning columns carry a column-level UPDATE grant and the other twelve do not: '
  'punched_at, raw_badge, device_serial, punch_state and the raw device columns are '
  'immutable evidence, and the database is what says so.';

-- ---------------------------------------------------------------- cleaning_action

CREATE TABLE cleaning_action (
  id               TEXT PRIMARY KEY,
  legal_entity_id  TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  import_batch_id  TEXT NOT NULL REFERENCES import_batch(id),
  -- Which pass of the batch wrote this row. `POST /imports/{id}/rerun` re-runs resolve,
  -- clean and pair over the same punches, and without this both passes' rows sit in one
  -- batch indistinguishable — so the itemised report doubles and
  -- `no-silent-cleaning.spec.ts`'s «one action per moved punch» sees two.
  run_no           INTEGER NOT NULL DEFAULT 1 CHECK (run_no >= 1),
  rule             TEXT NOT NULL
                     CHECK (rule IN ('same_state_duplicate', 'noise_pair', 'orphan',
                                     'over_20h_span', 'roster_aware_pair',
                                     'punch_state_breach', 'filo_night_repair',
                                     'manual_pair')),
  action           TEXT NOT NULL
                     CHECK (action IN ('collapsed', 'discarded', 'queued', 'flagged',
                                       'paired', 'monitored')),
  -- The parameter VALUE the engine used, not the rule id: «3 minutes» is what a person
  -- reading the report needs, and the rule set it came from may have been superseded by
  -- the time they read it.
  parameter_value  TEXT,
  rule_id          TEXT REFERENCES rule(id),
  punch_event_ids  TEXT[] NOT NULL DEFAULT '{}',
  detail           JSONB NOT NULL DEFAULT '{}'::jsonb,
  at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX cleaning_action_batch_rule ON cleaning_action (import_batch_id, run_no, rule);

COMMENT ON TABLE cleaning_action IS
  '§5.3.3 «every action is itemised in a cleaning report»: the report IS this table. One '
  'row per thing the engine did, with the rule, the parameter value and the punches. '
  'Silent correction is the failure mode this phase is built against — it is how 49 '
  'duplicate punches and 13 one-minute pairs become hours nobody can trace.';

-- -------------------------------------------------------------------- punch_pair

CREATE TABLE punch_pair (
  id                     TEXT PRIMARY KEY,
  legal_entity_id        TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  -- NULL for a manual from-to entry (PD-12): the pair is the fact, and a supervisor
  -- typing 18:00 → 06:00 produces one with no events behind it. PD-108.
  in_event_id            TEXT,
  in_event_punched_at    TIMESTAMPTZ,
  out_event_id           TEXT,
  out_event_punched_at   TIMESTAMPTZ,
  -- Denormalised so the grid, phase 4's midnight split and the geographic check read the
  -- pair rather than joining two partitions of a million rows.
  in_at                  TIMESTAMPTZ NOT NULL,
  out_at                 TIMESTAMPTZ,
  -- BR-5: the date of the first entry punch, in Asia/Amman, across month end.
  entry_date             DATE NOT NULL,
  -- EXACT (FR-ATT-14). NULL while the pair is open (an in with no out yet).
  duration_seconds       INTEGER
                           CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  -- Asia/Amman, not the session's zone. `timestamptz::date` reads the SESSION TimeZone —
  -- which is UTC here (CONVENTIONS §3) — so it would answer about the wrong midnight for
  -- every evening shift in the corpus, and Postgres refuses it in a generated column for
  -- exactly that reason: it is not immutable. `timezone(zone, timestamptz)` is.
  crosses_midnight       BOOLEAN GENERATED ALWAYS AS (
                           out_at IS NOT NULL
                           AND (out_at AT TIME ZONE 'Asia/Amman')::date
                             <> (in_at AT TIME ZONE 'Asia/Amman')::date
                         ) STORED,
  -- `manual` and `manual_pair` are two different human acts and were one value until the
  -- contracts were written against this table. `manual` is PD-12's from-to ENTRY — a
  -- supervisor types 18:00 → 06:00 and there are no punches behind it. `manual_pair` is
  -- §4's `POST /punches/pair` — a supervisor joins two REAL events the state machine could
  -- not. With one value, `punch_pair_manual_has_no_events` below made the second endpoint
  -- impossible to satisfy: it demands NULL event ids, and pairing two events is the whole
  -- point. `cleaning_action.rule` already distinguished the two ('manual_pair'); this
  -- column did not.
  pairing_method         TEXT NOT NULL
                           CHECK (pairing_method IN ('state_machine', 'roster_window',
                                                     'filo_row', 'filo_night_repair',
                                                     'manual', 'manual_pair', 'suggested',
                                                     'offline')),
  confidence             TEXT NOT NULL DEFAULT 'machine'
                           CHECK (confidence IN ('machine', 'roster_assisted', 'manual')),
  person_id              TEXT REFERENCES person(id),
  employment_contract_id TEXT REFERENCES employment_contract(id),
  import_batch_id        TEXT REFERENCES import_batch(id),
  review_item_id         TEXT,
  reason_code_id         TEXT REFERENCES reason_code(id),
  note                   TEXT,
  created_by             TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT punch_pair_order CHECK (out_at IS NULL OR out_at > in_at),
  -- An open pair has no duration; a closed one must have the EXACT difference. The
  -- database computes it so that no service can round it on the way in.
  CONSTRAINT punch_pair_duration_is_exact CHECK (
    (out_at IS NULL AND duration_seconds IS NULL)
    OR duration_seconds = EXTRACT(EPOCH FROM (out_at - in_at))::int
  ),
  -- A machine pair points at its events; a manual one does not have any. Either both
  -- halves of an event reference are present or neither is (the partition key travels
  -- with the id — PD-106).
  CONSTRAINT punch_pair_in_event_complete CHECK (
    (in_event_id IS NULL) = (in_event_punched_at IS NULL)),
  CONSTRAINT punch_pair_out_event_complete CHECK (
    (out_event_id IS NULL) = (out_event_punched_at IS NULL)),
  CONSTRAINT punch_pair_manual_has_no_events CHECK (
    pairing_method <> 'manual' OR (in_event_id IS NULL AND out_event_id IS NULL)),
  FOREIGN KEY (in_event_id, in_event_punched_at) REFERENCES punch_event (id, punched_at),
  FOREIGN KEY (out_event_id, out_event_punched_at) REFERENCES punch_event (id, punched_at)
);

-- One pair per in-punch, and one per out-punch. Two pairs claiming the same check-out is
-- how a day gets counted twice, and it is a constraint rather than a service rule.
CREATE UNIQUE INDEX punch_pair_one_per_in_event ON punch_pair (in_event_id)
  WHERE in_event_id IS NOT NULL;
CREATE UNIQUE INDEX punch_pair_one_per_out_event ON punch_pair (out_event_id)
  WHERE out_event_id IS NOT NULL;

-- A from-to entry (PD-12) has NULL event ids, so neither partial unique above touches it:
-- posting the same 18:00 → 06:00 twice doubled a man's day, and `Idempotency-Key` stops a
-- REPLAY, not a second deliberate submit.
CREATE UNIQUE INDEX punch_pair_one_manual_per_person_start
  ON punch_pair (person_id, entry_date, in_at)
  WHERE in_event_id IS NULL AND person_id IS NOT NULL;

CREATE INDEX punch_pair_person_day ON punch_pair (person_id, entry_date);
CREATE INDEX punch_pair_contract_day ON punch_pair (employment_contract_id, entry_date);
CREATE INDEX punch_pair_batch ON punch_pair (import_batch_id);

COMMENT ON TABLE punch_pair IS
  'Station B (§2.1). EXACT seconds, and the entry day is the day the shift STARTED (BR-5) '
  '— 260-odd pairs in the July corpus cross midnight and 9 cross into August. '
  'crosses_midnight is GENERATED so that «renders once, on its entry day» (§2.12) is a '
  'property of the data and not of the renderer.';
COMMENT ON COLUMN punch_pair.duration_seconds IS
  'FR-ATT-14. The CHECK computes it from the two instants, so a service cannot round on '
  'the way in. Rounding is station D and lives in one place (0301''s payable layer).';
COMMENT ON COLUMN punch_pair.pairing_method IS
  '`manual` is PD-12''s from-to entry: no events, in_at/out_at typed by a supervisor, and '
  'the same alerts and the same phase-4 midnight split as a machine pair.';
