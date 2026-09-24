-- 0407 — table-backed classification requests (PD-CLASSCOV).
--
-- Device import finishes its own stations first, then writes one request per affected
-- scope × month. The API process drains these rows in-process; pg-boss is not started in
-- this service. A pending request is the coalescing boundary. `source_ref` keeps the first
-- origin for stable API reads, while `source_refs` records every import batch that joined
-- that pending request so T-5 can show the shared request on each batch.

CREATE TABLE classification_request (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  scope_kind         TEXT NOT NULL CHECK (scope_kind IN ('department', 'contract')),
  scope_ref          TEXT NOT NULL,
  period             CHAR(7) NOT NULL
                       CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  status             TEXT NOT NULL DEFAULT 'pending'
                       CHECK (status IN ('pending', 'running', 'complete', 'failed')),
  source_kind        TEXT NOT NULL
                       CHECK (source_kind IN ('import', 'import_rerun', 'badge_reprocess',
                                              'manual', 'backfill')),
  source_ref         TEXT,
  -- Additional batch ids coalesced while this request remains pending. The primary
  -- `source_ref` remains the first origin; lookups for T-5 use this array as well.
  source_refs        TEXT[] NOT NULL DEFAULT '{}',
  attempts           INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  not_before         TIMESTAMPTZ,
  last_error_code    TEXT,
  last_error         TEXT,
  run_id             TEXT REFERENCES classification_run(id),
  requested_by       TEXT REFERENCES user_account(id),
  requested_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at         TIMESTAMPTZ,
  finished_at        TIMESTAMPTZ,

  CONSTRAINT classification_request_source_ref_list CHECK (
    (cardinality(source_refs) = 0 AND source_ref IS NULL)
    OR (source_ref IS NOT NULL AND source_ref = ANY(source_refs))),
  CONSTRAINT classification_request_finished_when_terminal CHECK (
    (status = 'pending' AND started_at IS NULL AND finished_at IS NULL)
    OR (status = 'running' AND started_at IS NOT NULL AND finished_at IS NULL)
    OR (status IN ('complete', 'failed') AND started_at IS NOT NULL AND finished_at IS NOT NULL))
);

-- Two enqueues for the same entity/scope/month join one pending row. Once claimed, a later
-- import creates a fresh pending row behind the running request.
CREATE UNIQUE INDEX classification_request_pending_scope
  ON classification_request (legal_entity_id, scope_kind, scope_ref, period)
  WHERE status = 'pending';

-- The drainer claims oldest work first; not_before is checked by the claim query.
CREATE INDEX classification_request_pending_claim
  ON classification_request (requested_at, id)
  WHERE status = 'pending';

CREATE INDEX classification_request_source_ref
  ON classification_request (legal_entity_id, source_ref, requested_at DESC)
  WHERE source_ref IS NOT NULL;
CREATE INDEX classification_request_source_refs
  ON classification_request USING GIN (source_refs);

-- Existing API consumers can add an origin to a coalesced pending row, and the drainer can
-- move rows through their lifecycle. Match 0402's classification-table grants exactly:
-- SELECT, INSERT, UPDATE, REFERENCES; no DELETE or TRUNCATE.
REVOKE ALL ON classification_request FROM PUBLIC;
DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE ALL ON classification_request FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, REFERENCES ON classification_request TO %I', app);
END
$$;

COMMENT ON TABLE classification_request IS $comment$
PD-CLASSCOV. Table-backed in-process queue for classification after import, manual
request and rollout backfill. Pending requests coalesce by legal entity, scope and period;
source_ref is the first origin and source_refs contains every batch id that joined the
pending request. The first source_kind and requested_by remain the audit attribution for the
shared request.$comment$;
COMMENT ON COLUMN classification_request.not_before IS
  'The earliest time a retry may be claimed. NULL means immediately claimable.';

-- `import` is the queue's run trigger. Rebuild the CHECK in full so the database vocabulary
-- stays explicit beside packages/contracts/src/classification/source.ts.
ALTER TABLE classification_run
  DROP CONSTRAINT classification_run_trigger_kind_check;
ALTER TABLE classification_run
  ADD CONSTRAINT classification_run_trigger_kind_check
    CHECK (trigger_kind IN ('manual', 'attendance_change', 'roster_change',
                            'authorisation_change', 'holiday_change', 'midnight_decision',
                            'payroll_run', 'rule_activation', 'import'));
