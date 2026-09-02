-- 0006 · the rules engine: templates, rule sets, rules, tags, traces, reports
--
-- PRD §4 and requirements §9.4. This is the module every later phase resolves
-- against, so the guarantees are structural:
--
--   Guardrail 1  every template parameter has a default, so a rule set is never
--                partially specified. Enforced by the seed and the completeness check.
--   Guardrail 2  rule sets are versioned and effective-dated, NEVER edited in place.
--                INV-15 is a trigger, not a convention.
--   Guardrail 3  activation requires a dry-run report and a clean completeness
--                report for the same version hash.
--   Guardrail 4  four ready-made site profiles; a new site starts from the nearest.
--
-- Layer 3 is an ENUMERATED template, never a free formula. A free formula is a
-- second programming language with no tests, no review and no author.

-- --------------------------------------------------------------- templates
CREATE TABLE rule_template (
  id                            TEXT PRIMARY KEY,
  kind                          TEXT NOT NULL,
  code                          TEXT NOT NULL,
  name_ar                       TEXT NOT NULL,
  template_version              INTEGER NOT NULL CHECK (template_version >= 1),
  parameter_schema              JSONB NOT NULL,
  implementation_key            TEXT NOT NULL,
  supersedes_template_id        TEXT REFERENCES rule_template(id),
  compatible_with_snapshots_from DATE,
  created_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (kind, code, template_version)
);

COMMENT ON TABLE rule_template IS
  'Versioned and never mutated. A new template version is a NEW row; an activated '
  'rule set keeps pointing at the version it was activated against, so a template '
  'change cannot retroactively alter a number that has already been paid. Removing '
  'a version requires proving no non-draft set references it.';
COMMENT ON COLUMN rule_template.parameter_schema IS
  'JSON Schema generated from the Zod schema in packages/contracts/src/rules/templates/. '
  'Every field is required and carries a default (guardrail 1); the seed asserts it.';
COMMENT ON COLUMN rule_template.implementation_key IS
  'Which evaluator runs this template. In P0 only pay_model.monthly resolves to a real '
  'one; every other key resolves to NotImplementedTemplate, which the completeness '
  'check treats as present and the dry run reports as skipped — never as zero.';

-- --------------------------------------------------------------- rule sets
CREATE TABLE rule_set (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  name               TEXT NOT NULL,
  kind               TEXT NOT NULL DEFAULT 'system' CHECK (kind IN ('system', 'site_profile')),
  status             TEXT NOT NULL DEFAULT 'draft'
                       CHECK (status IN ('draft', 'dry_run_ready', 'active', 'superseded', 'retired')),
  version            INTEGER NOT NULL CHECK (version >= 1),
  version_hash       TEXT,
  effective_from     DATE,
  effective_to       DATE,
  forked_from_id     TEXT REFERENCES rule_set(id),
  superseded_by      TEXT REFERENCES rule_set(id),
  dry_run_report_id  TEXT,
  completeness_report_id TEXT,
  created_by         TEXT NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  activated_by       TEXT,
  activated_at       TIMESTAMPTZ,

  CONSTRAINT rule_set_active_is_dated
    CHECK (status NOT IN ('active', 'superseded') OR effective_from IS NOT NULL),
  CONSTRAINT rule_set_activated_is_attributed
    CHECK (status NOT IN ('active', 'superseded')
           OR (activated_by IS NOT NULL AND activated_at IS NOT NULL)),
  -- Guardrail 3: nothing becomes active without a dry run behind it.
  CONSTRAINT rule_set_activation_needs_dry_run
    CHECK (status NOT IN ('active', 'superseded') OR dry_run_report_id IS NOT NULL)
);

-- At most one active system rule set per legal entity at a time.
CREATE UNIQUE INDEX rule_set_one_active_system
  ON rule_set (legal_entity_id) WHERE status = 'active' AND kind = 'system';

CREATE INDEX rule_set_status ON rule_set (kind, status, version DESC);

COMMENT ON COLUMN rule_set.version_hash IS
  'Hash of the set''s rules and their parameters. Activation requires a dry-run report '
  'and a zero-error completeness report computed for THIS hash — otherwise a report '
  'from before the last edit would authorise a set nobody checked.';

-- ------------------------------------------------------------------- rules
--
-- scope_level is DECLARED by the author and VALIDATED on save: it must equal the most
-- specific scope attribute present in targeting, so a rule carrying a person condition
-- is scope_level = person and cannot be filed lower to duck a conflict.
CREATE TABLE rule (
  id           TEXT PRIMARY KEY,
  rule_set_id  TEXT NOT NULL REFERENCES rule_set(id) ON DELETE RESTRICT,
  kind         TEXT NOT NULL CHECK (kind IN (
                 'pay_model', 'rest_proration', 'ph_multiplier', 'rest_day_multiplier',
                 'holiday_allowance', 'ot_rule', 'ot_authorization', 'rounding',
                 'allowance_proration', 'ss_policy', 'ss_allocation', 'leave_policy',
                 'qualifying_day', 'grace_policy', 'transition_day', 'midnight_ph',
                 'billing_recognition', 'billing_ot', 'fingerprint_exempt_policy',
                 'queue_sla', 'correction_policy', 'income_tax', 'eos',
                 'classification_source')),
  targeting    JSONB NOT NULL,
  priority     INTEGER NOT NULL DEFAULT 0,
  -- system 0 · client 1 · commercial_contract 2 · site 3 · department 4
  -- period 5 · person 6 · record 7
  scope_level  INTEGER NOT NULL CHECK (scope_level BETWEEN 0 AND 7),
  template_id  TEXT NOT NULL REFERENCES rule_template(id) ON DELETE RESTRICT,
  parameters   JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes        TEXT,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  archived_at  TIMESTAMPTZ
);

CREATE INDEX rule_set_kind  ON rule (rule_set_id, kind) WHERE archived_at IS NULL;
CREATE INDEX rule_targeting ON rule USING gin (targeting jsonb_path_ops);

COMMENT ON TABLE rule IS
  'No UNIQUE (rule_set_id, kind, targeting, priority). Two identical rules are an '
  'AMBIGUITY the completeness check reports with both ids and the cohort, not a '
  'constraint error at save time — the author needs to see which cohort it breaks.';

-- ------------------------------------------------------- INV-15, as a trigger
-- Guardrail 2: an activated rule set is immutable. The only columns activate() may
-- move on a non-draft set are the lifecycle ones; its rules may not change at all.
CREATE FUNCTION rule_set_is_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('draft', 'dry_run_ready') THEN
    RETURN NEW;
  END IF;
  IF ROW(NEW.legal_entity_id, NEW.name, NEW.kind, NEW.version, NEW.version_hash,
         NEW.forked_from_id, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     ROW(OLD.legal_entity_id, OLD.name, OLD.kind, OLD.version, OLD.version_hash,
         OLD.forked_from_id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION
      'rule_set % is % and immutable (INV-15); fork it instead', OLD.id, OLD.status
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER rule_set_freeze
  BEFORE UPDATE ON rule_set
  FOR EACH ROW EXECUTE FUNCTION rule_set_is_frozen();

CREATE FUNCTION rule_is_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_status TEXT;
BEGIN
  SELECT status INTO parent_status FROM rule_set
   WHERE id = COALESCE(NEW.rule_set_id, OLD.rule_set_id);
  IF parent_status NOT IN ('draft', 'dry_run_ready') THEN
    RAISE EXCEPTION
      'rule set % is % — its rules are immutable (INV-15); fork it instead',
      COALESCE(NEW.rule_set_id, OLD.rule_set_id), parent_status
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END
$$;

CREATE TRIGGER rule_freeze
  BEFORE INSERT OR UPDATE OR DELETE ON rule
  FOR EACH ROW EXECUTE FUNCTION rule_is_frozen();

-- -------------------------------------------------------------------- tags
CREATE TABLE tag (
  id              TEXT PRIMARY KEY,
  legal_entity_id TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  code            TEXT NOT NULL UNIQUE,
  name_ar         TEXT NOT NULL,
  description     TEXT,
  applies_to      TEXT[] NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  retired_at      TIMESTAMPTZ,
  CONSTRAINT tag_applies_to_is_closed
    CHECK (applies_to <@ ARRAY['person', 'contract', 'record', 'department']::text[]
           AND cardinality(applies_to) > 0)
);

COMMENT ON COLUMN tag.applies_to IS
  'Third meeting §5.4: contract is a first-class target, because a person with two '
  'concurrent contracts can be tagged differently on each. Attendance type is a '
  'mandatory column on the contract and is never a tag.';

CREATE TABLE tag_membership (
  id           TEXT PRIMARY KEY,
  tag_id       TEXT NOT NULL REFERENCES tag(id),
  subject_kind TEXT NOT NULL CHECK (subject_kind IN ('person', 'contract', 'record', 'department')),
  subject_ref  TEXT NOT NULL,
  valid_from   DATE NOT NULL,
  valid_to     DATE,
  granted_by   TEXT NOT NULL,
  reason       TEXT,
  CONSTRAINT tag_membership_valid_range CHECK (valid_to IS NULL OR valid_from < valid_to)
);

-- Dated membership, so a rule that targets a tag resolves as-of a date rather than
-- as-of "now" — which is what makes recomputing a closed month reproducible (AD-2).
ALTER TABLE tag_membership ADD CONSTRAINT tag_membership_no_overlap
  EXCLUDE USING gist (
    tag_id WITH =, subject_kind WITH =, subject_ref WITH =,
    daterange(valid_from, valid_to, '[)') WITH &&
  );

CREATE INDEX tag_membership_subject ON tag_membership (subject_kind, subject_ref);

-- ------------------------------------------------------------ site profiles
CREATE TABLE site_profile (
  id              TEXT PRIMARY KEY,
  legal_entity_id TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  code            TEXT NOT NULL UNIQUE,
  name_ar         TEXT NOT NULL,
  description     TEXT,
  rule_set_id     TEXT NOT NULL REFERENCES rule_set(id),
  cloned_from_id  TEXT REFERENCES site_profile(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE site_profile IS
  'Guardrail 4. A profile IS a rule_set of kind = site_profile whose rules target the '
  'placeholder site $PROFILE. clone() copies the set; apply(profile, site) — phase 1, '
  'once `site` exists — copies its rules into the successor draft with the real site '
  'and then runs the normal fork -> dry run -> activate path.';

-- ------------------------------------------------------------------ traces
-- §4.5: not logging. A first-class, queryable, retained structure, partitioned
-- monthly from creation and append-only. The id is a ULID whose time prefix matches
-- the partition key, so GET /traces/{id} reaches one partition (spec §2.3).
CREATE TABLE resolution_trace (
  id              TEXT NOT NULL,
  computed_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  subject_ref     JSONB NOT NULL,
  produced_value  JSONB NOT NULL,
  steps           JSONB NOT NULL,
  rule_set_id     TEXT NOT NULL,
  rule_set_version INTEGER NOT NULL,
  legal_entity_id TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  PRIMARY KEY (id, computed_at)
) PARTITION BY RANGE (computed_at);

CREATE INDEX resolution_trace_subject ON resolution_trace USING gin (subject_ref jsonb_path_ops);

-- ----------------------------------------------------------------- reports
CREATE TABLE completeness_report (
  id            TEXT PRIMARY KEY,
  rule_set_id   TEXT NOT NULL REFERENCES rule_set(id),
  version_hash  TEXT NOT NULL,
  ran_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  ran_by        TEXT NOT NULL,
  cohort_count  INTEGER NOT NULL DEFAULT 0,
  error_count   INTEGER NOT NULL DEFAULT 0,
  warning_count INTEGER NOT NULL DEFAULT 0,
  rows          JSONB NOT NULL DEFAULT '[]'::jsonb,
  acknowledged_warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  acknowledged_by TEXT,
  acknowledged_at TIMESTAMPTZ
);

CREATE INDEX completeness_report_set ON completeness_report (rule_set_id, ran_at DESC);

COMMENT ON COLUMN completeness_report.rows IS
  'Each row is {severity, code, kind, cohort, rules[], parameter?, message_ar, fix_link}. '
  'fix_link is the A-10 deep link (third meeting §4.3): a report that tells you a cohort '
  'is uncovered without taking you to the rule is a report nobody acts on.';

CREATE TABLE dry_run_report (
  id            TEXT PRIMARY KEY,
  rule_set_id   TEXT NOT NULL REFERENCES rule_set(id),
  version_hash  TEXT NOT NULL,
  period        TEXT NOT NULL,
  ran_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  ran_by        TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'running'
                  CHECK (status IN ('running', 'complete', 'failed')),
  row_count     INTEGER NOT NULL DEFAULT 0,
  rows          JSONB NOT NULL DEFAULT '[]'::jsonb,
  summary       JSONB NOT NULL DEFAULT '{}'::jsonb,
  skipped       JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE INDEX dry_run_report_set ON dry_run_report (rule_set_id, ran_at DESC);

COMMENT ON COLUMN dry_run_report.skipped IS
  'Templates with no implementation yet are reported here as skipped. Never as a zero '
  'difference: "no change" and "not computed" are different answers and only one of '
  'them is safe to activate on.';

ALTER TABLE rule_set
  ADD CONSTRAINT rule_set_dry_run_report_fk
    FOREIGN KEY (dry_run_report_id) REFERENCES dry_run_report(id),
  ADD CONSTRAINT rule_set_completeness_report_fk
    FOREIGN KEY (completeness_report_id) REFERENCES completeness_report(id);

-- ------------------------------------------------- append-only, by privilege
REVOKE UPDATE, DELETE, TRUNCATE ON resolution_trace FROM PUBLIC;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON resolution_trace FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON resolution_trace TO %I', app);
  -- Templates are seeded, never written at runtime: a template created by a request
  -- is a free formula wearing a template's clothes.
  EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON rule_template FROM %I', app);
  EXECUTE format('GRANT SELECT ON rule_template TO %I', app);
END
$$;
