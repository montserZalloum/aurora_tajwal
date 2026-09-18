-- 0605 · close_policy — owner and timing are configured, never hard-coded (PD-455)
--
-- Spec §1.3 (FR-WFL-5, PRD §5.5.9 line 1834). "The payroll accountant proposes the
-- close, finance/HR approves it — with a target day-of-month that raises an ALERT, NOT
-- A LOCK." department_id NULL = the legal entity's default; a department row overrides
-- it, the payroll_setting (0500)/close_target_day fallback the brief names for a NULL
-- target_day_of_month.
--
-- PD-455: segregation of propose_close/approve_close is asserted in the matrix (no
-- base role holds both — api/test/authz/matrix.ts, P6-T01b's file), not only here; this
-- CHECK is the schema half — a policy naming the same role for both is refused at the
-- row, in addition to whatever the service does with the 422.

CREATE TABLE close_policy (
  id                    TEXT PRIMARY KEY,
  legal_entity_id       TEXT NOT NULL DEFAULT default_legal_entity_id()
                          REFERENCES legal_entity(id),
  department_id         TEXT REFERENCES department(id),
  proposer_role_id      TEXT NOT NULL REFERENCES role(id),
  approver_role_id      TEXT NOT NULL REFERENCES role(id),
  -- NULL means "fall back to payroll_setting.close_target_day" (0500) — a service
  -- reading, not a schema default, so a policy can explicitly opt back into the
  -- legal-entity default after having overridden it.
  target_day_of_month   INTEGER
                          CHECK (target_day_of_month IS NULL OR target_day_of_month BETWEEN 1 AND 28),
  alert_days_before     INTEGER NOT NULL DEFAULT 2 CHECK (alert_days_before >= 0),
  working_hours_only    BOOLEAN NOT NULL DEFAULT false,
  valid_from            DATE NOT NULL,
  valid_to              DATE,
  CONSTRAINT close_policy_proposer_ne_approver CHECK (proposer_role_id <> approver_role_id),
  CONSTRAINT close_policy_valid_range CHECK (valid_to IS NULL OR valid_from < valid_to)
);

-- PD-39's half-open convention: at most one policy per (entity, department) live on
-- any given day. coalesce(department_id, '') so two entity-wide (NULL) policies still
-- collide, the same idiom `data_scope`/`commercial_contract` use for a nullable key.
ALTER TABLE close_policy ADD CONSTRAINT close_policy_no_overlap
  EXCLUDE USING gist (
    legal_entity_id WITH =,
    coalesce(department_id, '') WITH =,
    daterange(valid_from, valid_to, '[)') WITH &&
  );

CREATE INDEX close_policy_department ON close_policy (department_id, valid_from);

COMMENT ON TABLE close_policy IS
  'Spec §1.3 (FR-WFL-5, PRD §5.5.9 line 1834), PD-455. Owner and timing are configured '
  'in the system: the proposer role, the approver role (never the same one — CHECK, '
  'and the matrix asserts no base role holds both), a target day-of-month that is an '
  'ALERT and never a lock, and a working_hours_only switch reserved but shipped false '
  '(spec §2.6).';
COMMENT ON COLUMN close_policy.target_day_of_month IS
  'NULL falls back to payroll_setting.close_target_day (0500) — a service-layer read, '
  'not a column default, so a NULL here is a deliberate "use the entity default" '
  'rather than an unset value.';
COMMENT ON COLUMN close_policy.working_hours_only IS
  'Spec §2.6: SLA hours are calendar hours; this switch is reserved and ships false — '
  'the PRD does not define working hours for this system.';
