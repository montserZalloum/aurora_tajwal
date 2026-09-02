-- 0105 · IAM completion: delegation, the external-user lifecycle, the identity FKs
--
-- PRD §3.2.9 and §5.8, phase-1 spec §1.5. Phase 0 built the kernel — accounts, roles,
-- permissions, dated grants, data scopes, field visibility — and deliberately left
-- `user_account.person_id` and `client_id` as plain columns, because neither `person`
-- nor `client` existed. They become real foreign keys here.
--
-- The substantial addition is external_user_link, and it exists because of a hole that
-- has nothing to do with technology: a client representative is an employee of the
-- CLIENT, not of Tajwal. No HR event in this system will ever deactivate him. An ex-
-- employee of Phosphate who has left the company keeps approving attendance sheets
-- indefinitely, and neither side notices, because on Tajwal's side nothing happened and
-- on the client's side the account is invisible.
--
-- So the account carries a clock. Every external account has a re-verification date; a
-- sponsor confirms the person still works there and the date advances; if nobody does,
-- the account lapses to `suspended` on its own. SILENCE DEACTIVATES — it does not
-- extend. The interval is per commercial contract (external_reverify_days, default 90),
-- because a client with a two-week shutdown crew and a client with a five-year contract
-- do not need the same cadence.
--
-- `delegation` is created here as a table with CRUD and nothing else. FR-WFL-2 asks for
-- rotating and dual approvers and v1.0 of the PRD gave it no mechanism at all; the
-- approval path that CONSULTS a delegation is phase 6, and station_id stays a plain
-- column until approval_station exists.

-- ------------------------------------------------- identity foreign keys
ALTER TABLE user_account
  ADD CONSTRAINT user_account_person_fk FOREIGN KEY (person_id) REFERENCES person(id);

ALTER TABLE user_account
  ADD CONSTRAINT user_account_client_fk FOREIGN KEY (client_id) REFERENCES client(id);

-- The realm law — "external requires a client, staff never accepts one" (spec §2.5) — is
-- NOT a CHECK here, deliberately. Phase 0 seeded one external account (U-171, ممثل العميل)
-- at a time when `client` did not exist, so it has no client_id, and a CHECK added now
-- would fail against any database that has been seeded. Adding it NOT VALID would be
-- worse: a constraint that is true of new rows and false of old ones is one somebody
-- validates in a year and cannot fix. The law is enforced in the invite path and pinned
-- by gates/p1/external-lifecycle.spec.ts; phase 1's own seed gives U-171 its CL-02 link.

-- ------------------------------------------- re-verification cadence, per contract
ALTER TABLE commercial_contract
  ADD COLUMN external_reverify_days INTEGER NOT NULL DEFAULT 90
    CHECK (external_reverify_days BETWEEN 1 AND 3650);

COMMENT ON COLUMN commercial_contract.external_reverify_days IS
  '§5.8 "per contract". Copied onto external_user_link.reverify_interval_days at '
  'invitation time rather than read live, so shortening the cadence on the contract does '
  'not retroactively suspend reps who were verified under the old one.';

-- ------------------------------------------------------ external user link
CREATE TABLE external_user_link (
  user_account_id         TEXT PRIMARY KEY REFERENCES user_account(id),
  client_id               TEXT NOT NULL REFERENCES client(id),
  contact_email           TEXT NOT NULL,
  sponsor_contact         TEXT,
  verified_at             TIMESTAMPTZ,
  reverify_due_at         TIMESTAMPTZ,
  reverify_interval_days  INTEGER NOT NULL DEFAULT 90
                            CHECK (reverify_interval_days BETWEEN 1 AND 3650),
  invited_by              TEXT NOT NULL,
  invited_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  invitation_token_hash   TEXT,
  invitation_expires_at   TIMESTAMPTZ,
  offboarded_at           TIMESTAMPTZ,
  offboarded_reason       TEXT,
  offboarded_by           TEXT,
  CONSTRAINT external_user_link_offboarding_has_reason
    CHECK (offboarded_at IS NULL OR offboarded_reason IS NOT NULL),
  CONSTRAINT external_user_link_verified_has_due_date
    CHECK (verified_at IS NULL OR reverify_due_at IS NOT NULL)
);

CREATE INDEX external_user_link_client ON external_user_link (client_id);

-- The lapse job's only query: who is overdue. Partial, because the answer is almost
-- always a handful of rows out of however many reps the estate accumulates.
CREATE INDEX external_user_link_due
  ON external_user_link (reverify_due_at)
  WHERE offboarded_at IS NULL;

COMMENT ON TABLE external_user_link IS
  '§5.8 CLIENT-REP LIFECYCLE. The re-verification clock is the whole point: nothing in '
  'Tajwal''s HR events can deactivate somebody else''s employee, so the account expires '
  'unless a human says otherwise. Commercial-contract expiry cascades to suspension in '
  'the same transaction as the status change, and the client''s own delegated admin can '
  'offboard a rep without going through Tajwal.';
COMMENT ON COLUMN external_user_link.invitation_token_hash IS
  'The HASH of a one-time token (72 h). The token itself is emailed and never stored — an '
  'invitation table that holds live tokens is a table whose backup grants access.';

-- ----------------------------------------------------------- delegation
CREATE TABLE delegation (
  id            TEXT PRIMARY KEY,
  from_user_id  TEXT NOT NULL REFERENCES user_account(id),
  to_user_id    TEXT NOT NULL REFERENCES user_account(id),
  scope_ref     TEXT NOT NULL,
  station_id    TEXT,
  from_date     DATE NOT NULL,
  to_date       DATE NOT NULL,
  reason        TEXT NOT NULL,
  created_by    TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at    TIMESTAMPTZ,
  revoked_by    TEXT,
  revoked_reason TEXT,
  CONSTRAINT delegation_not_to_self CHECK (from_user_id <> to_user_id),
  CONSTRAINT delegation_range CHECK (from_date <= to_date),
  CONSTRAINT delegation_revocation_has_reason
    CHECK (revoked_at IS NULL OR revoked_reason IS NOT NULL)
);

CREATE INDEX delegation_to_user ON delegation (to_user_id, from_date, to_date);
CREATE INDEX delegation_from_user ON delegation (from_user_id, from_date, to_date);

COMMENT ON TABLE delegation IS
  'FR-WFL-2. A delegation is DATED, SCOPED and LOGGED, and phase 6 will put it on the '
  'approval action so the record shows who acted FOR whom — cover for a holiday must not '
  'read afterwards as the covering manager having approved his own site. Table and CRUD '
  'only in phase 1; to_date is NOT NULL because an open-ended delegation is exactly the '
  'thing that outlives its reason.';
COMMENT ON COLUMN delegation.station_id IS
  'A plain column until phase 6 creates approval_station and adds the foreign key. NULL '
  'means the delegation covers every station in scope_ref.';
