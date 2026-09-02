-- 0008 · platform tables: idempotency, stored objects
--
-- Added beyond the four migrations tasks.md names for phase 0, because the phase-0
-- spec §1.1 lists these as platform concerns and CONVENTIONS §3 asks for one concern
-- per migration. The phase range (0001-0099) has room; P0-T06's override trigger
-- becomes 0009.

-- --------------------------------------------------------------- idempotency
-- CONVENTIONS §4: every mutating endpoint accepts an Idempotency-Key. A replay with
-- the same key and the same body returns the STORED response — not a second side
-- effect. A replay with a different body is a 422, because the same key meaning two
-- different requests is a client bug that would otherwise be silently rewarded.
--
-- Offline replay (POST /api/sync/outbox, phase 3) depends on this entirely: a field
-- supervisor's phone re-sending a week of captures must not double it.
CREATE TABLE idempotency_key (
  key             TEXT NOT NULL,
  actor_id        TEXT NOT NULL,
  method          TEXT NOT NULL,
  path            TEXT NOT NULL,
  request_hash    TEXT NOT NULL,
  response_status INTEGER,
  response_body   JSONB,
  trace_id        TEXT,
  state           TEXT NOT NULL DEFAULT 'in_flight'
                    CHECK (state IN ('in_flight', 'complete')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at    TIMESTAMPTZ,
  PRIMARY KEY (key, actor_id)
);

CREATE INDEX idempotency_key_created ON idempotency_key (created_at);

COMMENT ON COLUMN idempotency_key.state IS
  'in_flight is claimed before the handler runs, so two concurrent replays of the '
  'same key cannot both execute; the loser waits for or reads the stored response.';

-- ------------------------------------------------------------ object store
-- PD-2: no MinIO on a single VPS. Files go to a local volume behind an ObjectStore
-- interface, on a disk separate from the database's (third meeting §5.5), and this
-- table is the ledger of what is out there. Phase 3 uses it for
-- overtime_authorization.document_key and import files.
CREATE TABLE stored_object (
  key             TEXT PRIMARY KEY,
  bucket          TEXT NOT NULL,
  sha256          TEXT NOT NULL,
  size_bytes      BIGINT NOT NULL CHECK (size_bytes >= 0),
  content_type    TEXT NOT NULL,
  original_name   TEXT,
  uploaded_by     TEXT NOT NULL,
  uploaded_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  legal_entity_id TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id)
);

CREATE INDEX stored_object_bucket ON stored_object (bucket, uploaded_at DESC);
CREATE INDEX stored_object_sha    ON stored_object (sha256);
