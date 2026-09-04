-- 0304 · devices, their pulls, their silence, and the travel-time matrix
--
-- A-15, A-20, phase-3 spec §1.3, §2.16, §7.7. Phase 1 deferred `device` to here in writing
-- (`person_identifier.scope_device_serial`'s own comment: «TEXT until phase 3 creates
-- `device` and adds the foreign key in its own migration»). This is that migration.
--
-- THE DEVICE REGISTRY IS WHAT GIVES A PUNCH A SITE. The BioTime export carries no site
-- identity at all (analysis §7.1) — 1,560 punches, two serials, and nothing else. So
-- `device.serial` is the join, an unknown serial FAILS the import batch, and there is no
-- path by which punches land in no site or in a guessed one.
--
-- A SILENT DEVICE IS INDISTINGUISHABLE FROM A SITE WITH NO ATTENDANCE. That sentence is
-- the whole reason `device_pull`, `device_alert_rule` and `device_alert` exist: without
-- them, a device that stopped reporting on the 3rd produces a month that looks like 28 days
-- of absence, and the first person to notice is the one being paid for 28 days. §7.7's
-- silent-since alert is the control, and runbook 2 («a device goes dark for five days
-- across a month boundary») is what somebody does about it.
--
-- NO FAKE SUCCESS. BioTime credentials are pending (PRD §11.3). A pull with no credentials
-- records `skipped_no_credentials` and raises the alert — it does not record a successful
-- pull of zero punches, which is the same row a working device with nobody at work
-- produces.
--
-- PLAN deviations: PD-114 (`travel_time_matrix` orders its pair with a CHECK rather than
-- storing both directions, so «symmetric» is a property of the key and not of two rows a
-- writer must remember to keep in step), PD-115 (`person_identifier.scope_device_serial`
-- gains its foreign key here, as phase 1 said it would).

-- ----------------------------------------------------------------------- device

CREATE TABLE device (
  id              TEXT PRIMARY KEY,
  legal_entity_id TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  serial          TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL,
  model           TEXT,
  site_id         TEXT NOT NULL REFERENCES site(id),
  location        TEXT,
  -- FR-ATT-10. Where the badge on this device comes from, which decides how a raw badge is
  -- resolved: a device-issued number, an HR-system id, or a spreadsheet somebody uploads.
  badge_source    TEXT NOT NULL DEFAULT 'device'
                    CHECK (badge_source IN ('device', 'hr_system', 'manual_upload')),
  connection      TEXT NOT NULL DEFAULT 'pull'
                    CHECK (connection IN ('pull', 'export_file', 'client_device', 'none')),
  ip              TEXT,
  poll_minutes    INTEGER NOT NULL DEFAULT 60 CHECK (poll_minutes > 0),
  -- The customer's own device is polled; a CLIENT's device (Attarat's FILO) is not ours to
  -- reach, and its export arrives as a file. `has_credentials` is what separates «we cannot
  -- reach it» from «we have not been given the password», and §2.16 refuses to conflate them.
  has_credentials BOOLEAN NOT NULL DEFAULT false,
  enrolled_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  retired_at      TIMESTAMPTZ,
  firmware        TEXT,
  notes           TEXT,
  created_by      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- A-15 needs to back-date a retirement — a device is usually entered as retired after it
  -- has already been pulled off a wall — and back-dating past enrolment is the way in.
  CONSTRAINT device_retired_after_enrolled CHECK (
    retired_at IS NULL OR retired_at >= enrolled_at)
);

CREATE INDEX device_site ON device (site_id) WHERE retired_at IS NULL;

COMMENT ON TABLE device IS
  'A-15. The registry that gives a punch its site: the BioTime export carries a serial and '
  'no site identity, so `serial` is the join and an unknown serial fails the batch. A '
  'device is retired, never deleted (INV-10) — a retired device''s punches stay attributable.';
COMMENT ON COLUMN device.has_credentials IS
  'PRD §11.3: BioTime credentials are pending. False means a scheduled pull records '
  '`skipped_no_credentials` and raises an alert. It never records a successful pull of zero '
  'punches, because that is the same row a working device at a quiet site produces.';

-- Phase 1 wrote the intent into `person_identifier.scope_device_serial`'s comment and left
-- the column loose because `device` did not exist. It exists now.
ALTER TABLE person_identifier
  ADD CONSTRAINT person_identifier_scope_device_fk
  FOREIGN KEY (scope_device_serial) REFERENCES device(serial);

ALTER TABLE import_batch
  ADD CONSTRAINT import_batch_device_fk
  FOREIGN KEY (device_id) REFERENCES device(id);

ALTER TABLE punch_event
  ADD CONSTRAINT punch_event_device_serial_fk
  FOREIGN KEY (device_serial) REFERENCES device(serial);

COMMENT ON CONSTRAINT punch_event_device_serial_fk ON punch_event IS
  'FR-ATT-1: «an unknown serial fails the batch loudly (no silent import into no site)». '
  'The foreign key is what makes «loudly» unavoidable — a parser that decided to import '
  'anyway would be refused by the database, in the same transaction, with the serial named.';

-- ------------------------------------------------------------------ device_pull

CREATE TABLE device_pull (
  id              TEXT PRIMARY KEY,
  device_id       TEXT NOT NULL REFERENCES device(id),
  started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at     TIMESTAMPTZ,
  status          TEXT NOT NULL DEFAULT 'running'
                    CHECK (status IN ('running', 'succeeded', 'failed',
                                      'skipped_no_credentials')),
  punch_count     INTEGER NOT NULL DEFAULT 0 CHECK (punch_count >= 0),
  -- §2.2: the scheduler asks for [first of month − 1 day, first of next month + 2 days] so
  -- a month-crossing night shift is never missed. The window is recorded because «what did
  -- we ask for» is the first question when a night is missing.
  window_start    TIMESTAMPTZ,
  window_end      TIMESTAMPTZ,
  error           TEXT,
  import_batch_id TEXT REFERENCES import_batch(id),
  CONSTRAINT device_pull_finished CHECK (
    status = 'running' OR finished_at IS NOT NULL),
  CONSTRAINT device_pull_failed_has_reason CHECK (
    status NOT IN ('failed', 'skipped_no_credentials') OR error IS NOT NULL),
  -- A pull that did not succeed cannot claim punches. Otherwise a failed pull that got half
  -- a window would report a count and look like a thin day.
  CONSTRAINT device_pull_count_only_on_success CHECK (
    status = 'succeeded' OR punch_count = 0)
);

CREATE INDEX device_pull_device_time ON device_pull (device_id, started_at DESC);
CREATE INDEX device_pull_last_success ON device_pull (device_id, finished_at DESC)
  WHERE status = 'succeeded';

COMMENT ON TABLE device_pull IS
  '§2.16 and §7.7: every scheduled pull reports PER DEVICE. `silent_since` is now minus the '
  'last succeeded finish, and a device silent longer than the alert rule''s silent_hours '
  'raises a device_alert. Without this table a dark device and a quiet site are the same '
  'empty month.';

-- ----------------------------------------------------- alert rules and alerts

CREATE TABLE device_alert_rule (
  id                   TEXT PRIMARY KEY,
  legal_entity_id      TEXT NOT NULL DEFAULT default_legal_entity_id()
                         REFERENCES legal_entity(id),
  site_id              TEXT REFERENCES site(id),
  silent_hours         INTEGER NOT NULL DEFAULT 6 CHECK (silent_hours > 0),
  escalates_to_role_id TEXT REFERENCES role(id),
  enabled              BOOLEAN NOT NULL DEFAULT true,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- One rule per scope: a site's own rule, or the entity-wide default (site_id NULL).
  --
  -- NULLS NOT DISTINCT, and that is the whole of it. Postgres treats two NULLs as distinct
  -- in a unique index, so a plain `UNIQUE (legal_entity_id, site_id)` admits TWO entity-wide
  -- defaults with different `silent_hours` — and which one the alert job resolves becomes
  -- row-order dependent, which is a device that alerts after six hours on Monday and after
  -- twelve on Tuesday.
  UNIQUE NULLS NOT DISTINCT (legal_entity_id, site_id)
);

CREATE TABLE device_alert (
  id               TEXT PRIMARY KEY,
  device_id        TEXT NOT NULL REFERENCES device(id),
  kind             TEXT NOT NULL
                     CHECK (kind IN ('silent', 'pull_failed', 'no_credentials',
                                     'clock_drift')),
  detail           JSONB NOT NULL DEFAULT '{}'::jsonb,
  raised_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  cleared_at       TIMESTAMPTZ,
  -- A successful pull clearing a `silent` alert and a HUMAN dismissing one while the device
  -- is still dark are different events, and the second is the one that matters. NULL with a
  -- `cleared_at` means the machine cleared it.
  cleared_by       TEXT,
  cleared_note     TEXT,
  notified_role_id TEXT REFERENCES role(id),
  CONSTRAINT device_alert_cleared_by_needs_time CHECK (
    cleared_by IS NULL OR cleared_at IS NOT NULL)
);

-- One live alert per (device, kind). A device dark for five days raises one alert, not one
-- an hour — and a queue that repeats itself is a queue people learn to ignore.
CREATE UNIQUE INDEX device_alert_one_live_per_kind
  ON device_alert (device_id, kind) WHERE cleared_at IS NULL;
CREATE INDEX device_alert_open ON device_alert (raised_at DESC) WHERE cleared_at IS NULL;

COMMENT ON TABLE device_alert IS
  'Rows plus SSE in this phase; phase 6 routes them into the notification centre (spec §8 '
  '— the `notification` table is phase 6''s). A successful pull clears the silent alert.';

-- ------------------------------------------------------------ travel_time_matrix

CREATE TABLE travel_time_matrix (
  site_a_id       TEXT NOT NULL REFERENCES site(id),
  site_b_id       TEXT NOT NULL REFERENCES site(id),
  minimum_minutes INTEGER NOT NULL CHECK (minimum_minutes >= 0),
  source          TEXT NOT NULL DEFAULT 'computed'
                    CHECK (source IN ('computed', 'edited')),
  updated_by      TEXT,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (site_a_id, site_b_id),
  -- PD-114. Symmetry as a property of the KEY: the ordered pair is the only representable
  -- one, so (A,B) and (B,A) cannot disagree because (B,A) cannot exist. A matrix stored in
  -- both directions is a matrix that drifts the first time somebody edits one cell.
  CONSTRAINT travel_time_matrix_ordered_pair CHECK (site_a_id < site_b_id)
);

COMMENT ON TABLE travel_time_matrix IS
  'A-20 / FR-ATT-5. The minimum plausible travel time between two sites. Seeded from '
  'site.geo great-circle distance ÷ 70 km/h and editable; sites absent here or without '
  'geo do not participate in the check at all (§5.3.5) — «not evaluated» and «plausible» '
  'are different answers and the queue item says which.';
COMMENT ON CONSTRAINT travel_time_matrix_ordered_pair ON travel_time_matrix IS
  'PD-114. PUT on (A,B) is readable as (B,A) because the writer orders the pair, not '
  'because a second row is kept in step. `travel-matrix-symmetric.spec.ts` writes one '
  'direction and reads the other.';

CREATE FUNCTION travel_minimum_minutes(p_site_a TEXT, p_site_b TEXT) RETURNS INTEGER
  LANGUAGE sql STABLE AS $$
    SELECT minimum_minutes FROM travel_time_matrix
     WHERE site_a_id = LEAST(p_site_a, p_site_b)
       AND site_b_id = GREATEST(p_site_a, p_site_b)
$$;

COMMENT ON FUNCTION travel_minimum_minutes(TEXT, TEXT) IS
  'Reads the matrix in either direction. NULL means the pair is not in the matrix, which '
  'the geographic check must treat as «not evaluated» and never as zero.';

-- A pull record and an alert are history: neither is edited except to finish or clear it,
-- and neither is ever deleted.
DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE DELETE, TRUNCATE ON device, device_pull, device_alert, '
                 'device_alert_rule, travel_time_matrix FROM %I', app);
END
$$;
