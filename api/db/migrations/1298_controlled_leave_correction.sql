-- 1298 · Controlled correction of an approved leave when the employee genuinely worked.
-- The original decision remains historical evidence; correction movements append reversals.

CREATE TABLE leave_correction (
  id                          TEXT PRIMARY KEY,
  legal_entity_id             TEXT NOT NULL REFERENCES legal_entity(id),
  original_leave_request_id   TEXT NOT NULL REFERENCES leave_request(id),
  kind                        TEXT NOT NULL CHECK (kind IN ('cancel', 'replace')),
  status                      TEXT NOT NULL DEFAULT 'proposed'
                                CHECK (status IN ('proposed', 'approved', 'rejected', 'withdrawn')),
  reason_code_id              TEXT NOT NULL REFERENCES reason_code(id),
  note                        TEXT NOT NULL CHECK (length(btrim(note)) > 0),
  proposed_by                 TEXT NOT NULL REFERENCES user_account(id),
  proposed_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by                  TEXT REFERENCES user_account(id),
  decided_at                  TIMESTAMPTZ,
  decision_note               TEXT,
  CONSTRAINT leave_correction_decision_has_actor CHECK (
    (status = 'proposed' AND decided_by IS NULL AND decided_at IS NULL)
    OR (status <> 'proposed' AND decided_by IS NOT NULL AND decided_at IS NOT NULL)
  )
);

COMMENT ON TABLE leave_correction IS
  'PD-698 extension: an audited maker-checker proposal to supersede an approved leave after positive attendance proves the employee worked.';

CREATE UNIQUE INDEX leave_correction_one_open_per_request
  ON leave_correction (original_leave_request_id) WHERE status = 'proposed';
CREATE INDEX leave_correction_entity_status_proposed
  ON leave_correction (legal_entity_id, status, proposed_at DESC);

CREATE TABLE leave_correction_range (
  correction_id               TEXT NOT NULL REFERENCES leave_correction(id),
  ordinal                     INTEGER NOT NULL CHECK (ordinal > 0),
  from_date                   DATE NOT NULL,
  to_date                     DATE NOT NULL,
  PRIMARY KEY (correction_id, ordinal),
  CONSTRAINT leave_correction_range_dates CHECK (to_date >= from_date)
);

CREATE TABLE leave_correction_queue_item (
  leave_correction_id         TEXT NOT NULL REFERENCES leave_correction(id),
  review_queue_item_id        TEXT NOT NULL REFERENCES review_queue_item(id),
  date                        DATE NOT NULL,
  PRIMARY KEY (leave_correction_id, review_queue_item_id, date)
);

ALTER TABLE leave_request
  DROP CONSTRAINT leave_request_status_check,
  ADD CONSTRAINT leave_request_status_check
    CHECK (status IN ('requested', 'approved', 'rejected', 'cancelled', 'superseded')),
  ADD COLUMN superseded_by_correction_id TEXT REFERENCES leave_correction(id),
  ADD COLUMN supersedes_leave_request_id TEXT REFERENCES leave_request(id),
  ADD COLUMN created_by_correction_id TEXT REFERENCES leave_correction(id),
  ADD COLUMN root_leave_request_id TEXT REFERENCES leave_request(id),
  ADD COLUMN direct_grant_days_credited NUMERIC(6, 2) NOT NULL DEFAULT 0
    CHECK (direct_grant_days_credited >= 0);

UPDATE leave_request SET root_leave_request_id = id WHERE root_leave_request_id IS NULL;

CREATE INDEX leave_request_root_status_dates
  ON leave_request (root_leave_request_id, status, from_date, id);
CREATE INDEX leave_request_supersedes
  ON leave_request (supersedes_leave_request_id) WHERE supersedes_leave_request_id IS NOT NULL;

ALTER TABLE leave_balance
  ADD COLUMN leave_request_id TEXT REFERENCES leave_request(id),
  ADD COLUMN leave_correction_id TEXT REFERENCES leave_correction(id),
  ADD COLUMN leave_event_id TEXT REFERENCES leave_request(id),
  ADD COLUMN reverses_leave_balance_id TEXT REFERENCES leave_balance(id),
  ADD COLUMN unpaid_days_reversed NUMERIC(8, 2) NOT NULL DEFAULT 0
    CHECK (unpaid_days_reversed >= 0);

-- Existing approvals wrote both movements in the same transaction as decided_at. Link only
-- one-to-one matches; ambiguous rows remain unlinked and are refused for correction at runtime.
WITH candidates AS (
  SELECT lb.id AS balance_id, min(lr.id) AS request_id
    FROM leave_balance lb
    JOIN leave_request lr
      ON lr.legal_entity_id = lb.legal_entity_id
     AND lr.person_id = lb.person_id
     AND lr.leave_type_id = lb.leave_type_id
     AND lr.decided_at = lb.created_at
     AND lr.status IN ('approved', 'superseded')
   WHERE lb.source = 'request'
   GROUP BY lb.id
  HAVING count(DISTINCT lr.id) = 1
)
UPDATE leave_balance lb
   SET leave_request_id = candidates.request_id
  FROM candidates
 WHERE lb.id = candidates.balance_id;

WITH candidates AS (
  SELECT lb.id AS balance_id, min(lr.id) AS request_id
    FROM leave_balance lb
    JOIN leave_request lr
      ON lr.legal_entity_id = lb.legal_entity_id
     AND lr.person_id = lb.person_id
     AND lr.leave_type_id = lb.leave_type_id
     AND lr.decided_at = lb.created_at
     AND lr.status IN ('approved', 'superseded')
    JOIN leave_type lt ON lt.id = lr.leave_type_id AND lt.direct_grant
   WHERE lb.source = 'adjustment' AND lb.adjusted > 0
   GROUP BY lb.id
  HAVING count(DISTINCT lr.id) = 1
)
UPDATE leave_balance lb
   SET leave_request_id = candidates.request_id
  FROM candidates
 WHERE lb.id = candidates.balance_id;

UPDATE leave_balance lb
   SET leave_event_id = lr.root_leave_request_id
  FROM leave_request lr
 WHERE lr.id = lb.leave_request_id;

UPDATE leave_request lr
   SET entitlement_days_taken = lb.taken,
       unpaid_days = lb.unpaid_days
  FROM leave_balance lb
 WHERE lb.leave_request_id = lr.id AND lb.source = 'request';

UPDATE leave_request lr
   SET direct_grant_days_credited = lb.adjusted
  FROM leave_balance lb
 WHERE lb.leave_request_id = lr.id AND lb.source = 'adjustment';

CREATE INDEX leave_balance_request ON leave_balance (leave_request_id) WHERE leave_request_id IS NOT NULL;
CREATE INDEX leave_balance_correction ON leave_balance (leave_correction_id) WHERE leave_correction_id IS NOT NULL;
CREATE INDEX leave_balance_event ON leave_balance (leave_event_id, source) WHERE leave_event_id IS NOT NULL;

COMMENT ON COLUMN leave_balance.leave_request_id IS
  '1298: approved leave request that caused this immutable balance movement.';
COMMENT ON COLUMN leave_balance.leave_correction_id IS
  '1298: controlled leave correction that caused this immutable balance movement.';
COMMENT ON COLUMN leave_balance.leave_event_id IS
  '1298: root approval event; keeps a direct-grant credit single across replacement ranges.';
COMMENT ON COLUMN leave_balance.reverses_leave_balance_id IS
  '1298: original movement this appended reversal nets.';
COMMENT ON COLUMN leave_balance.unpaid_days_reversed IS
  '1298: unpaid absence days netted from a positive historical movement without a negative CHECK value.';
COMMENT ON COLUMN leave_request.direct_grant_days_credited IS
  '1298: immutable snapshot of the direct-grant adjustment the approval credited.';
