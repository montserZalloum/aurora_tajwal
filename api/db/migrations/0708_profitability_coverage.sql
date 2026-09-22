-- 0708 · profitability_snapshot and coverage_commitment_snapshot
--
-- Spec §1.4, §2.9, §2.10, §2.12, third meeting §4.5, R-6, R-12 and R-13 (orchestrator
-- rulings v2, 22 Sep 2026).
--
-- BOTH ARE SNAPSHOTS: a job computes a row and inserts it; nothing is edited afterwards.
-- `UNIQUE (…, computed_at)` lets the same scope/period be recomputed (a new evidence row)
-- while the earlier snapshot stays as what the report showed. Grants are SELECT/INSERT
-- alone (R-13: «REVOKE UPDATE on the snapshot tables, which are insert-only»).
--
-- EXACT PRODUCTS, NEVER TRUNCATED (R-6). The figures that are products of seconds × rates
-- — `special_month_gap`, `roster_variance`, `coverage_gap`, `gap_value`, `ot_cover_margin`
-- — are stored EXACT as NUMERIC(40,20). They are decompositions a human reads, not money a
-- document pays, so they carry no scale cut; truncating them would be a fourth truncation
-- site, which INV-6 and PD-17 forbid.
--
-- SECONDS, NOT HOURS (R-13). Spec §1.4's `declared_hours`, `delivered_hours`, `gap_hours`,
-- `ot_covered_hours`, `employed_roster_hours` land as `*_seconds` (CONVENTIONS §3).
--
-- R-12: coverage reads `client_roster_declaration.declared_headcount`, SUMMED. One row per
-- `declared_shift_code`; `mapped_pattern_id` may be NULL, and an UNMAPPED declaration makes
-- the snapshot row's `declared_seconds` NULL with a reason in its trace — NEVER zero.

-- ------------------------------------------------------------ profitability_snapshot
CREATE TABLE profitability_snapshot (
  id                  TEXT PRIMARY KEY,
  legal_entity_id     TEXT NOT NULL DEFAULT default_legal_entity_id()
                        REFERENCES legal_entity(id),
  scope_kind          TEXT NOT NULL CHECK (scope_kind IN
                        ('commercial_contract', 'work_package', 'client', 'site', 'department')),
  scope_ref           TEXT NOT NULL,
  period              CHAR(7) NOT NULL
                        CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),

  -- Sums of already-truncated line amounts: NUMERIC(18,4), the money scale (CONVENTIONS §3).
  revenue             NUMERIC(18,4) NOT NULL DEFAULT 0,
  labour_cost         NUMERIC(18,4) NOT NULL DEFAULT 0,
  non_labour_cost     NUMERIC(18,4) NOT NULL DEFAULT 0,
  -- R-6: products of seconds × rates, stored EXACT (never truncated, never rounded).
  special_month_gap   NUMERIC(40,20) NOT NULL DEFAULT 0,
  roster_variance     NUMERIC(40,20) NOT NULL DEFAULT 0,
  -- PLAN: margin = revenue − labour_cost − non_labour_cost. The other lines are
  -- EXPLANATORY decompositions with their own traces; they never add to margin twice.
  margin              NUMERIC(18,4) NOT NULL DEFAULT 0,
  -- R-6: products, stored exact. `coverage_gap` is the third meeting §4.5 line.
  coverage_gap        NUMERIC(40,20) NOT NULL DEFAULT 0,
  -- PLAN (FR-BIL-4): the cost of non-billable person-days.
  unbilled_cost       NUMERIC(18,4) NOT NULL DEFAULT 0,
  -- PLAN (§5.7.1a): correction lines posted against THIS period.
  corrections_applied NUMERIC(18,4) NOT NULL DEFAULT 0,
  cost_basis          TEXT NOT NULL DEFAULT 'gross_plus_employer_ss'
                        CHECK (cost_basis IN ('gross', 'gross_plus_employer_ss')),
  -- INV-9: lines, payslip lines and records summed, so the report states its row count.
  row_counts          JSONB NOT NULL DEFAULT '{}'::jsonb,
  invoice_ids         TEXT[] NOT NULL DEFAULT '{}',
  credit_note_ids     TEXT[] NOT NULL DEFAULT '{}',
  payroll_run_ids     TEXT[] NOT NULL DEFAULT '{}',
  computed_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  trace_id            TEXT,

  CONSTRAINT profitability_snapshot_slot
    UNIQUE (scope_kind, scope_ref, period, computed_at)
);

CREATE INDEX profitability_snapshot_scope
  ON profitability_snapshot (scope_kind, scope_ref, period, computed_at DESC);

COMMENT ON TABLE profitability_snapshot IS
  'Spec §1.4, §2.12, third meeting §4.5. One computed snapshot per scope/period at a '
  'computed_at; nothing is edited after insert. `margin = revenue − labour_cost − '
  'non_labour_cost`; `special_month_gap`, `roster_variance` and `coverage_gap` are '
  'explanatory decompositions with their own row counts and traces, never added to margin '
  'twice. The products of seconds × rates are stored EXACT as NUMERIC(40,20) (R-6).';
COMMENT ON COLUMN profitability_snapshot.special_month_gap IS
  'FR-ROS-5a(d): the payroll-face / billing-face gap posts as its own line, signed — '
  'positive when the client is billed more hours than the employee was credited (spec '
  '§2.8). Stored exact (R-6).';
COMMENT ON COLUMN profitability_snapshot.roster_variance IS
  'BR-24, §2.9: Σ over OT-covered hours of (sale OT rate − cost OT rate) × hours. The money '
  'made or lost by covering 12-hour posts with 8 h + OT labour. Stored exact (R-6).';

-- ------------------------------------------------- coverage_commitment_snapshot
CREATE TABLE coverage_commitment_snapshot (
  id                      TEXT PRIMARY KEY,
  legal_entity_id         TEXT NOT NULL DEFAULT default_legal_entity_id()
                            REFERENCES legal_entity(id),
  commercial_contract_id  TEXT NOT NULL REFERENCES commercial_contract(id),
  department_id           TEXT NOT NULL REFERENCES department(id),
  period                  CHAR(7) NOT NULL
                            CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),

  -- R-12: Σ client_roster_declaration.declared_headcount over the declared shift codes.
  declared_posts          INTEGER NOT NULL DEFAULT 0 CHECK (declared_posts >= 0),
  -- R-12: NULL when a declaration is UNMAPPED (`mapped_pattern_id IS NULL`) — a reason goes
  -- in the trace. NEVER zero: «no declared hours» and «the client declared nothing we could
  -- map» are different facts. E17: BIGINT — a contract × department × month can exceed int4.
  declared_seconds        BIGINT CHECK (declared_seconds IS NULL OR declared_seconds >= 0),
  -- From pattern assignments, billing face (spec §2.10).
  employed_heads          INTEGER NOT NULL DEFAULT 0 CHECK (employed_heads >= 0),
  employed_roster_seconds BIGINT NOT NULL DEFAULT 0 CHECK (employed_roster_seconds >= 0),
  -- Billed regular + overtime + overtime_holiday seconds.
  delivered_seconds       BIGINT NOT NULL DEFAULT 0 CHECK (delivered_seconds >= 0),
  -- Delivered hours classified overtime that sat on declared posts.
  ot_covered_seconds      BIGINT NOT NULL DEFAULT 0 CHECK (ot_covered_seconds >= 0),

  -- delivered ÷ declared; NULL when declared_seconds is NULL OR ZERO (E17: delivered ÷ 0).
  coverage_pct            NUMERIC(8,4)
                            CHECK (coverage_pct IS NULL OR coverage_pct >= 0),
  -- declared − delivered; negative = over-delivered. NULL when declared_seconds is NULL.
  gap_seconds             BIGINT,
  -- R-6: products of seconds × rates, stored EXACT.
  gap_value               NUMERIC(40,20),
  ot_cover_margin         NUMERIC(40,20),
  declaration_ids         TEXT[] NOT NULL DEFAULT '{}',
  trace_id                TEXT,
  computed_at             TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- R-12 / E17: the gap exists exactly when the declared figure does; the percentage is
  -- NULL when there is nothing to divide by (declared NULL or zero).
  CONSTRAINT coverage_commitment_declared_gate CHECK (
    (declared_seconds IS NULL AND gap_seconds IS NULL AND coverage_pct IS NULL)
    OR (declared_seconds = 0 AND gap_seconds IS NOT NULL AND coverage_pct IS NULL)
    OR (declared_seconds > 0 AND gap_seconds IS NOT NULL AND coverage_pct IS NOT NULL)),

  CONSTRAINT coverage_commitment_slot
    UNIQUE (commercial_contract_id, department_id, period, computed_at)
);

CREATE INDEX coverage_commitment_contract
  ON coverage_commitment_snapshot (commercial_contract_id, department_id, period,
                                   computed_at DESC);

COMMENT ON TABLE coverage_commitment_snapshot IS
  'Spec §1.4, §2.10, third meeting §4.5, R-12. Per (contract, department, period): '
  '`coverage_pct = delivered ÷ declared`, `gap_seconds = declared − delivered`, '
  '`gap_value` and `ot_cover_margin` as in §2.9. Answers the client''s two questions in '
  'order — «هل غطّوا اللي مطلوب في الروستر أو لا» then «أثر الفجوة على الأرباح». An unmapped '
  'declaration makes `declared_seconds` NULL with a reason in the trace, never zero (R-12). '
  'Snapshot: insert-only.';
COMMENT ON COLUMN coverage_commitment_snapshot.declared_seconds IS
  'R-12: summed from `client_roster_declaration` (one row per declared_shift_code). NULL — '
  'not zero — when a declaration''s `mapped_pattern_id` is NULL and no shift length can be '
  'resolved; the trace states the reason.';
COMMENT ON COLUMN coverage_commitment_snapshot.gap_value IS
  '§2.10, R-6: gap_seconds × regular sale rate — revenue foregone (positive) or earned '
  'beyond commitment (negative). Stored EXACT as NUMERIC(40,20).';

-- ------------------------------------------------- append-only, by privilege
-- R-13: the snapshot tables are INSERT-ONLY — SELECT and INSERT, NO UPDATE, NO DELETE. A
-- snapshot that can be edited is not a snapshot (0503's `payroll_input_snapshot` idiom).
REVOKE UPDATE, DELETE, TRUNCATE ON profitability_snapshot FROM PUBLIC;
REVOKE UPDATE, DELETE, TRUNCATE ON coverage_commitment_snapshot FROM PUBLIC;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON profitability_snapshot FROM %I', app);
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON coverage_commitment_snapshot FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON profitability_snapshot TO %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON coverage_commitment_snapshot TO %I', app);
END
$$;
