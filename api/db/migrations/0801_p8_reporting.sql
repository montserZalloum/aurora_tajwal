-- 0801 · Phase 8 reporting contracts, stored runs and one-time print tokens (spec §1.2; R-1, R-10–R-13, R-18, R-19, A-2, A-11, A-12).

CREATE TABLE semantic_field (
  id TEXT PRIMARY KEY,
  root TEXT NOT NULL CHECK (root IN ('person','employment_contract','attendance_day','classified_day','payslip','billing_line','advance','exception_ledger','profitability','coverage_commitment','roster_assignment','fixed:profitability','fixed:roster_variance','fixed:special_period_gap','fixed:exceptions_ledger','fixed:ss_coverage_exceptions','fixed:advances_reconciliation','fixed:opening_balance_reconciliation','fixed:cleaning_report','fixed:cross_statement_duplicates','fixed:payroll_version_diff','fixed:coverage_commitment','fixed:hire_date_coverage','fixed:eos_accrual','fixed:payslip_statement','fixed:audit_timeline','fixed:monthly_statement')),
  key TEXT NOT NULL CHECK (key ~ '^[a-z_][a-z0-9_]*$'),
  label_ar TEXT NOT NULL,
  label_en TEXT NOT NULL,
  data_type TEXT NOT NULL CHECK (data_type IN ('text','enum','bool','date','instant','int','hours','money','decimal','ratio')),
  measure BOOLEAN NOT NULL DEFAULT false,
  summable BOOLEAN NOT NULL DEFAULT false,
  source_expr TEXT NOT NULL CHECK (source_expr ~ '^[a-z_][a-z0-9_]*$'),
  visibility_entity TEXT,
  visibility_field TEXT,
  scope_kind TEXT CHECK (scope_kind IS NULL OR scope_kind IN ('legal_entity','client','site','department','work_package')),
  enum_source TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  deprecated_at TIMESTAMPTZ,
  CONSTRAINT semantic_field_visibility_pair CHECK ((visibility_entity IS NULL) = (visibility_field IS NULL)),
  CONSTRAINT semantic_field_root_key_unique UNIQUE (root, key)
);
COMMENT ON TABLE semantic_field IS 'Curated report field allowlist; runtime never writes it (Phase 8 spec §1.2; R-10).';
COMMENT ON COLUMN semantic_field.id IS 'Stable semantic field key (Phase 8 spec §1.2; R-10).';
COMMENT ON COLUMN semantic_field.root IS 'Allowlisted read-model root, including code-owned fixed runner roots (Phase 8 spec §1.2; R-10, A-11).';
COMMENT ON COLUMN semantic_field.key IS 'Definition-facing snake-case field key (Phase 8 spec §1.2; R-10).';
COMMENT ON COLUMN semantic_field.label_ar IS 'Arabic field label (Phase 8 spec §1.2; R-10).';
COMMENT ON COLUMN semantic_field.label_en IS 'English field label (Phase 8 spec §1.2; R-10).';
COMMENT ON COLUMN semantic_field.data_type IS 'Closed wire type including non-summable ratios (Phase 8 spec §1.2; R-10).';
COMMENT ON COLUMN semantic_field.measure IS 'Whether the field is an aggregate measure (Phase 8 spec §1.2; R-10).';
COMMENT ON COLUMN semantic_field.summable IS 'Whether the field can be totaled without misleading results (Phase 8 spec §1.2; R-10).';
COMMENT ON COLUMN semantic_field.source_expr IS 'Bare column name exposed by the T03 read model (Phase 8 spec §1.2; R-10).';
COMMENT ON COLUMN semantic_field.visibility_entity IS 'Field-visibility entity protecting this value (Phase 8 spec §1.2; R-10).';
COMMENT ON COLUMN semantic_field.visibility_field IS 'Field-visibility field protecting this value (Phase 8 spec §1.2; R-10).';
COMMENT ON COLUMN semantic_field.scope_kind IS 'Optional scope dimension used by the semantic field (Phase 8 spec §1.2; R-10).';
COMMENT ON COLUMN semantic_field.enum_source IS 'Optional lookup source for enum values (Phase 8 spec §1.2; R-10).';
COMMENT ON COLUMN semantic_field.sort_order IS 'Stable field order in the designer (Phase 8 spec §1.2; R-10).';
COMMENT ON COLUMN semantic_field.deprecated_at IS 'Timestamp after which authors no longer see this field (Phase 8 spec §1.2; R-10).';
DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE INSERT, UPDATE ON semantic_field FROM %I', app);
END
$$;

CREATE TABLE report_template (
  id TEXT PRIMARY KEY,
  legal_entity_id TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  key TEXT NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]*$'),
  name_ar TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('fixed','authored')),
  root TEXT NOT NULL,
  definition JSONB NOT NULL,
  layout JSONB,
  version INTEGER NOT NULL CHECK (version > 0),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','retired')),
  owner_id TEXT NOT NULL REFERENCES user_account(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at TIMESTAMPTZ,
  superseded_by TEXT REFERENCES report_template(id),
  review_state TEXT NOT NULL CHECK (review_state IN ('reviewed','unreviewed','awaiting_customer_layout')),
  CONSTRAINT report_template_entity_key_version_unique UNIQUE (legal_entity_id,key,version)
);
CREATE UNIQUE INDEX report_template_one_published_per_key
  ON report_template (legal_entity_id,key) WHERE status = 'published';
CREATE INDEX report_template_catalog ON report_template (legal_entity_id,kind,status,review_state,key);
COMMENT ON TABLE report_template IS 'Versioned fixed and authored reporting definitions (Phase 8 spec §1.2; R-11, A-12).';
COMMENT ON COLUMN report_template.id IS 'Stable report template key (Phase 8 spec §1.2; R-1).';
COMMENT ON COLUMN report_template.legal_entity_id IS 'Tenant boundary for the template (Phase 8 spec §1.2; R-1).';
COMMENT ON COLUMN report_template.key IS 'Stable runner or authored template key (Phase 8 spec §1.2; R-11).';
COMMENT ON COLUMN report_template.name_ar IS 'Arabic catalog name (Phase 8 spec §1.2; R-11).';
COMMENT ON COLUMN report_template.kind IS 'Fixed code runner or authored definition (Phase 8 spec §1.2; R-11).';
COMMENT ON COLUMN report_template.root IS 'Semantic root used to check permissions and visibility (Phase 8 spec §1.2; R-10).';
COMMENT ON COLUMN report_template.definition IS 'Validated JSON report definition (Phase 8 spec §1.2; R-10).';
COMMENT ON COLUMN report_template.layout IS 'Optional printable layout, including customer statement layout (Phase 8 spec §1.2; R-11).';
COMMENT ON COLUMN report_template.version IS 'Immutable published version number (Phase 8 spec §1.2; A-12).';
COMMENT ON COLUMN report_template.status IS 'Draft, published or retired catalog state (Phase 8 spec §1.2; A-12).';
COMMENT ON COLUMN report_template.owner_id IS 'Seed or authoring account that owns the template (Phase 8 spec §1.2; R-11).';
COMMENT ON COLUMN report_template.created_at IS 'Template creation instant (Phase 8 spec §1.2; R-1).';
COMMENT ON COLUMN report_template.published_at IS 'Publication instant (Phase 8 spec §1.2; R-1).';
COMMENT ON COLUMN report_template.superseded_by IS 'Successor version key (Phase 8 spec §1.2; R-1).';
COMMENT ON COLUMN report_template.review_state IS 'Customer review or layout readiness state (Phase 8 spec §1.2; R-11).';

CREATE TABLE client_template_binding (
  commercial_contract_id TEXT NOT NULL REFERENCES commercial_contract(id),
  legal_entity_id TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  kind TEXT NOT NULL CHECK (kind IN ('payslip_statement','monthly_statement')),
  report_template_id TEXT NOT NULL REFERENCES report_template(id),
  valid_from DATE NOT NULL,
  valid_to DATE,
  CONSTRAINT client_template_binding_pk PRIMARY KEY (commercial_contract_id,kind,valid_from),
  CONSTRAINT client_template_binding_range CHECK (valid_to IS NULL OR valid_to > valid_from)
);
COMMENT ON TABLE client_template_binding IS 'Effective-dated client statement layout binding (Phase 8 spec §1.2; R-11).';
COMMENT ON COLUMN client_template_binding.commercial_contract_id IS 'Commercial contract receiving this statement layout (Phase 8 spec §1.2; R-11).';
COMMENT ON COLUMN client_template_binding.legal_entity_id IS 'Tenant boundary for the layout binding (Phase 8 spec §1.2; R-1).';
COMMENT ON COLUMN client_template_binding.kind IS 'Statement kind bound to the contract (Phase 8 spec §1.2; R-11).';
COMMENT ON COLUMN client_template_binding.report_template_id IS 'Template supplying the statement layout (Phase 8 spec §1.2; R-11).';
COMMENT ON COLUMN client_template_binding.valid_from IS 'Inclusive start date for this layout version (Phase 8 spec §1.2; R-11).';
COMMENT ON COLUMN client_template_binding.valid_to IS 'Exclusive end date for this layout version (Phase 8 spec §1.2; PD-39).';

CREATE TABLE report_schedule (
  id TEXT PRIMARY KEY,
  template_id TEXT NOT NULL REFERENCES report_template(id),
  legal_entity_id TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  cadence TEXT NOT NULL CHECK (cadence IN ('daily','weekly','monthly_on_close','monthly_on_day')),
  anchor_time TIME NOT NULL,
  anchor_day INTEGER,
  params JSONB NOT NULL DEFAULT '{}'::jsonb,
  recipients TEXT[] NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  next_run_at TIMESTAMPTZ NOT NULL,
  last_run_id TEXT,
  created_by TEXT NOT NULL REFERENCES user_account(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  paused_by TEXT REFERENCES user_account(id),
  CONSTRAINT report_schedule_anchor_day CHECK ((cadence = 'monthly_on_day' AND anchor_day BETWEEN 1 AND 28) OR (cadence <> 'monthly_on_day' AND anchor_day IS NULL))
);
CREATE INDEX report_schedule_due ON report_schedule (next_run_at) WHERE active;
COMMENT ON TABLE report_schedule IS 'Creator-scoped scheduled report requests and notification recipients (Phase 8 spec §1.2; R-18).';
COMMENT ON COLUMN report_schedule.id IS 'Stable schedule key (Phase 8 spec §1.2; R-1).';
COMMENT ON COLUMN report_schedule.template_id IS 'Template fired by this schedule (Phase 8 spec §1.2; R-1).';
COMMENT ON COLUMN report_schedule.legal_entity_id IS 'Tenant boundary for the schedule (Phase 8 spec §1.2; R-1).';
COMMENT ON COLUMN report_schedule.cadence IS 'Closed schedule cadence vocabulary (Phase 8 spec §1.2; R-18).';
COMMENT ON COLUMN report_schedule.anchor_time IS 'Local schedule wall-clock time (Phase 8 spec §1.2; R-18).';
COMMENT ON COLUMN report_schedule.anchor_day IS 'Day of month for monthly_on_day schedules (Phase 8 spec §1.2; R-18).';
COMMENT ON COLUMN report_schedule.params IS 'Saved report parameters (Phase 8 spec §1.2; R-18).';
COMMENT ON COLUMN report_schedule.recipients IS 'In-system user account ids notified when a run finishes (Phase 8 spec §1.2; R-18).';
COMMENT ON COLUMN report_schedule.active IS 'Whether the scheduler may start this schedule (Phase 8 spec §1.2; R-18).';
COMMENT ON COLUMN report_schedule.next_run_at IS 'Next scheduled instant (Phase 8 spec §1.2; R-18).';
COMMENT ON COLUMN report_schedule.last_run_id IS 'Most recent run created by this schedule (Phase 8 spec §1.2; R-18).';
COMMENT ON COLUMN report_schedule.created_by IS 'Creator whose scope snapshot runs use (Phase 8 spec §1.2; A-2).';
COMMENT ON COLUMN report_schedule.created_at IS 'Schedule creation instant (Phase 8 spec §1.2; R-18).';
COMMENT ON COLUMN report_schedule.paused_by IS 'Actor who most recently paused the schedule (Phase 8 spec §1.2; R-18).';

CREATE TABLE report_run (
  id TEXT PRIMARY KEY,
  template_id TEXT NOT NULL REFERENCES report_template(id),
  template_version INTEGER NOT NULL,
  legal_entity_id TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  requested_by TEXT NOT NULL REFERENCES user_account(id),
  trigger TEXT NOT NULL CHECK (trigger IN ('manual','scheduled','preview')),
  schedule_id TEXT,
  period_ref TEXT,
  params JSONB NOT NULL DEFAULT '{}'::jsonb,
  scope_snapshot JSONB NOT NULL,
  queued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','succeeded','failed','partial')),
  row_count INTEGER CHECK (row_count IS NULL OR row_count >= 0),
  totals JSONB,
  error TEXT,
  export_keys JSONB,
  trace_id TEXT,
  CONSTRAINT report_run_schedule_period_unique UNIQUE (schedule_id,period_ref)
);
ALTER TABLE report_run ADD CONSTRAINT report_run_schedule_fk FOREIGN KEY (schedule_id) REFERENCES report_schedule(id);
CREATE INDEX report_run_entity_requested ON report_run (legal_entity_id,requested_by,queued_at DESC);
COMMENT ON TABLE report_run IS 'Immutable scope snapshot and outcome for a report execution (Phase 8 spec §1.2; R-12, A-2).';
COMMENT ON COLUMN report_run.id IS 'Stable report run key (Phase 8 spec §1.2; R-1).';
COMMENT ON COLUMN report_run.template_id IS 'Template version executed by the run (Phase 8 spec §1.2; R-1).';
COMMENT ON COLUMN report_run.template_version IS 'Published template version captured at execution (Phase 8 spec §1.2; R-1).';
COMMENT ON COLUMN report_run.legal_entity_id IS 'Tenant boundary for the run (Phase 8 spec §1.2; R-1).';
COMMENT ON COLUMN report_run.requested_by IS 'Principal whose request or schedule created the run (Phase 8 spec §1.2; A-2).';
COMMENT ON COLUMN report_run.trigger IS 'Manual, scheduled or preview trigger (Phase 8 spec §1.2; R-2).';
COMMENT ON COLUMN report_run.schedule_id IS 'Schedule that created a scheduled run, when present (Phase 8 spec §1.2; A-2).';
COMMENT ON COLUMN report_run.period_ref IS 'Schedule period key; monthly close uniqueness is per schedule and period (Phase 8 spec §1.2; A-2).';
COMMENT ON COLUMN report_run.params IS 'Parameters used to produce this run (Phase 8 spec §1.2; R-1).';
COMMENT ON COLUMN report_run.scope_snapshot IS 'Required creator scope evidence rehydrated by every run drain (Phase 8 spec §1.2; A-2).';
COMMENT ON COLUMN report_run.queued_at IS 'Queue instant (Phase 8 spec §1.2; R-2).';
COMMENT ON COLUMN report_run.started_at IS 'Execution start instant (Phase 8 spec §1.2; R-2).';
COMMENT ON COLUMN report_run.finished_at IS 'Execution finish instant (Phase 8 spec §1.2; R-2).';
COMMENT ON COLUMN report_run.status IS 'Run queue and completion state (Phase 8 spec §1.2; R-2).';
COMMENT ON COLUMN report_run.row_count IS 'Full filtered result count, not the page size (Phase 8 spec §1.2; R-2).';
COMMENT ON COLUMN report_run.totals IS 'Full-set totals with per-total row counts (Phase 8 spec §1.2; R-2).';
COMMENT ON COLUMN report_run.error IS 'Stable failure code or explanation (Phase 8 spec §1.2; A-2).';
COMMENT ON COLUMN report_run.export_keys IS 'Stored object keys produced by exporters (Phase 8 spec §1.2; R-13).';
COMMENT ON COLUMN report_run.trace_id IS 'Request trace identifier (Phase 8 spec §1.2; R-1).';

CREATE TABLE report_run_row (
  run_id TEXT NOT NULL REFERENCES report_run(id),
  seq INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  data JSONB NOT NULL,
  PRIMARY KEY (run_id,seq,created_at)
) PARTITION BY RANGE (created_at);
SELECT ensure_month_partitions('report_run_row',12,12);
CREATE TABLE report_run_row_default PARTITION OF report_run_row DEFAULT;
CREATE INDEX report_run_row_page ON report_run_row (run_id,seq);
COMMENT ON TABLE report_run_row IS 'Stored projected result rows, monthly partitioned and capped by the runner (Phase 8 spec §1.2; R-19).';
COMMENT ON COLUMN report_run_row.run_id IS 'Owning report run (Phase 8 spec §1.2; R-19).';
COMMENT ON COLUMN report_run_row.seq IS 'Stable row sequence within the stored run (Phase 8 spec §1.2; R-19).';
COMMENT ON COLUMN report_run_row.created_at IS 'Monthly partition key and row storage instant (Phase 8 spec §1.2; R-19).';
COMMENT ON COLUMN report_run_row.data IS 'Already projected, visibility-filtered row payload (Phase 8 spec §1.2; R-10, R-19).';
COMMENT ON TABLE report_run_row_default IS 'Partition maintenance tripwire for report rows outside the rolling window (Phase 8 spec §1.2; R-19).';

ALTER TABLE report_schedule ADD CONSTRAINT report_schedule_last_run_fk FOREIGN KEY (last_run_id) REFERENCES report_run(id);

CREATE TABLE print_token (
  token_hash TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES report_run(id),
  legal_entity_id TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + INTERVAL '60 seconds',
  consumed_at TIMESTAMPTZ
);
COMMENT ON TABLE print_token IS 'Single-use short-lived token for in-process PDF data consumption (Phase 8 spec §1.3; R-13).';
COMMENT ON COLUMN print_token.token_hash IS 'SHA-256 token hash; raw token is never stored (Phase 8 spec §1.3; R-13).';
COMMENT ON COLUMN print_token.run_id IS 'Run whose data may be consumed once (Phase 8 spec §1.3; R-13).';
COMMENT ON COLUMN print_token.legal_entity_id IS 'Tenant boundary for token consumption (Phase 8 spec §1.3; R-13).';
COMMENT ON COLUMN print_token.expires_at IS 'Token expiry, defaulting to sixty seconds after creation (Phase 8 spec §1.3; R-13).';
COMMENT ON COLUMN print_token.consumed_at IS 'First successful consume instant; non-null tokens cannot be consumed again (Phase 8 spec §1.3; R-13).';
