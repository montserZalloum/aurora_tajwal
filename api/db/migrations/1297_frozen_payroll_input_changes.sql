-- 1297 · generic payroll input changes invalidate live calculations and explicitly
-- mark frozen payment snapshots as outdated without changing their frozen contents.

ALTER TABLE payroll_run
  ADD COLUMN input_change_at TIMESTAMPTZ;

COMMENT ON COLUMN payroll_run.input_change_at IS
  '1297: immutable history marker that an allowance or approved-leave correction changed '
  'an input represented by this run. Frozen snapshots are never edited or unfrozen; a '
  'new frozen payment sequence supersedes this marker for readiness.';

CREATE FUNCTION payroll_run_input_change_marker_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.input_change_at IS NOT NULL
     AND NEW.input_change_at IS DISTINCT FROM OLD.input_change_at THEN
    RAISE EXCEPTION 'payroll_run.input_change_at is immutable history' USING ERRCODE = 'P5004';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER payroll_run_input_change_marker_guard
  BEFORE UPDATE OF input_change_at ON payroll_run
  FOR EACH ROW EXECUTE FUNCTION payroll_run_input_change_marker_guard();

CREATE TABLE payroll_run_input_change_event (
  id                       TEXT PRIMARY KEY,
  payroll_run_id           TEXT NOT NULL REFERENCES payroll_run(id),
  source_kind              TEXT NOT NULL CHECK (source_kind IN ('allowance', 'leave_correction')),
  source_table             TEXT NOT NULL CHECK (source_table IN ('contract_allowance', 'leave_correction')),
  source_id                TEXT NOT NULL,
  operation                TEXT NOT NULL,
  employment_contract_id   TEXT NOT NULL REFERENCES employment_contract(id),
  period_ref               CHAR(7) NOT NULL CHECK (period_ref ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  changed_from             DATE NOT NULL,
  changed_to               DATE,
  actor_id                 TEXT,
  recorded_at              TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX payroll_run_input_change_event_run_idx
  ON payroll_run_input_change_event (payroll_run_id, recorded_at DESC);

CREATE FUNCTION payroll_run_input_change_event_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'payroll_run_input_change_event is append-only' USING ERRCODE = 'P5004';
END
$$;

CREATE TRIGGER payroll_run_input_change_event_immutable
  BEFORE UPDATE OR DELETE ON payroll_run_input_change_event
  FOR EACH ROW EXECUTE FUNCTION payroll_run_input_change_event_immutable();

-- One subject resolver is shared by the allowance trigger and the TS helper. `p_to` is
-- inclusive; allowance.valid_to is exclusive, so its trigger passes valid_to - 1 day.
-- The 1295 resolver remains the source of cycle participation and predecessor-chain
-- semantics. This layer expands each matching free-date cycle into its month halves and
-- excludes a half whose department accounting period has already closed.
CREATE FUNCTION payroll_input_change_resolve_subjects(
  p_legal_entity_id TEXT,
  p_contract_ids TEXT[],
  p_from DATE,
  p_to DATE
) RETURNS TABLE(
  subject_kind TEXT,
  subject_id TEXT,
  accounting_period_id TEXT,
  period_ref TEXT,
  employment_contract_id TEXT
)
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH candidates AS MATERIALIZED (
    SELECT DISTINCT ec.id AS employment_contract_id,
           ec.legal_entity_id,
           ec.department_id,
           ec.effective_from,
           ec.effective_to
      FROM employment_contract ec
      JOIN unnest(p_contract_ids) AS requested(id) ON requested.id = ec.id
     WHERE ec.legal_entity_id = p_legal_entity_id
  ), monthly AS (
    SELECT 'accounting_period'::TEXT AS subject_kind,
           ap.id AS subject_id,
           ap.id AS accounting_period_id,
           trim(ap.year_month::TEXT) AS period_ref,
           c.employment_contract_id
      FROM candidates c
      JOIN accounting_period ap
        ON ap.legal_entity_id = c.legal_entity_id
       AND ap.department_id = c.department_id
     WHERE ap.status <> 'closed'
       AND c.effective_from <
         (date_trunc('month', to_date(trim(ap.year_month::TEXT) || '-01', 'YYYY-MM-DD'))
           + INTERVAL '1 month')::DATE
       AND (c.effective_to IS NULL OR c.effective_to >
         date_trunc('month', to_date(trim(ap.year_month::TEXT) || '-01', 'YYYY-MM-DD'))::DATE)
       AND p_from <
         (date_trunc('month', to_date(trim(ap.year_month::TEXT) || '-01', 'YYYY-MM-DD'))
           + INTERVAL '1 month')::DATE
       AND (p_to IS NULL OR p_to >=
         date_trunc('month', to_date(trim(ap.year_month::TEXT) || '-01', 'YYYY-MM-DD'))::DATE)
  ), cycle_candidates AS MATERIALIZED (
    SELECT DISTINCT cycle.id AS pay_cycle_id,
           cycle.legal_entity_id,
           cycle.period_start,
           COALESCE(cycle.period_end,
             (date_trunc('month', cycle.period_start) + INTERVAL '1 month - 1 day')::DATE) AS period_end,
           c.employment_contract_id,
           c.department_id,
           c.effective_from,
           c.effective_to
      FROM candidates c
      JOIN LATERAL payroll_allowance_affected_subjects(
        'INSERT', NULL,
        jsonb_build_object(
          'legal_entity_id', c.legal_entity_id,
          'employment_contract_id', c.employment_contract_id,
          'valid_from', p_from,
          'valid_to', CASE WHEN p_to IS NULL THEN NULL ELSE p_to + 1 END,
          'voided_at', NULL
        )
      ) resolved ON resolved.subject_kind = 'pay_cycle'
      JOIN pay_cycle cycle ON cycle.id = resolved.subject_id
       AND cycle.legal_entity_id = c.legal_entity_id
     WHERE cycle.status <> 'closed'
  ), cycle_halves AS (
    SELECT 'pay_cycle'::TEXT AS subject_kind,
           cc.pay_cycle_id AS subject_id,
           ap.id AS accounting_period_id,
           to_char(months.month_start, 'YYYY-MM') AS period_ref,
           cc.employment_contract_id
      FROM cycle_candidates cc
      CROSS JOIN LATERAL generate_series(
        date_trunc('month', cc.period_start),
        date_trunc('month', cc.period_end),
        INTERVAL '1 month'
      ) AS months(month_start)
      LEFT JOIN accounting_period ap
        ON ap.legal_entity_id = cc.legal_entity_id
       AND ap.department_id = cc.department_id
       AND trim(ap.year_month::TEXT) = to_char(months.month_start, 'YYYY-MM')
     WHERE (ap.id IS NULL OR ap.status <> 'closed')
       AND cc.period_start <= LEAST(cc.period_end,
         (months.month_start + INTERVAL '1 month - 1 day')::DATE)
       AND cc.period_end >= GREATEST(cc.period_start, months.month_start::DATE)
       AND cc.employment_contract_id IS NOT NULL
       AND p_from <= LEAST(cc.period_end,
         (months.month_start + INTERVAL '1 month - 1 day')::DATE)
       AND (p_to IS NULL OR p_to >= GREATEST(cc.period_start, months.month_start::DATE))
       AND cc.effective_from <= LEAST(cc.period_end,
         (months.month_start + INTERVAL '1 month - 1 day')::DATE)
       AND (cc.effective_to IS NULL OR cc.effective_to >
         GREATEST(cc.period_start, months.month_start::DATE))
  )
  SELECT * FROM monthly
  UNION
  SELECT * FROM cycle_halves
$$;

CREATE FUNCTION payroll_lock_input_change_subjects(
  p_legal_entity_id TEXT,
  p_contract_ids TEXT[],
  p_from DATE,
  p_to DATE
) RETURNS VOID
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  -- Shared lock order for allowance writes and correction callers: all monthly/cycle-half
  -- periods sorted by id, then cycle subjects sorted by id, then contract advisory locks.
  PERFORM ap.id
    FROM accounting_period ap
    JOIN (
      SELECT DISTINCT resolved.accounting_period_id
        FROM payroll_input_change_resolve_subjects(
          p_legal_entity_id, p_contract_ids, p_from, p_to
        ) resolved
       WHERE resolved.accounting_period_id IS NOT NULL
    ) affected ON affected.accounting_period_id = ap.id
   ORDER BY ap.id
   FOR UPDATE OF ap;

  PERFORM cycle.id
    FROM pay_cycle cycle
    JOIN (
      SELECT DISTINCT resolved.subject_id
        FROM payroll_input_change_resolve_subjects(
          p_legal_entity_id, p_contract_ids, p_from, p_to
        ) resolved
       WHERE resolved.subject_kind = 'pay_cycle'
    ) affected ON affected.subject_id = cycle.id
   ORDER BY cycle.id
   FOR UPDATE OF cycle;

  PERFORM pg_advisory_xact_lock(hashtextextended('payroll:allowance:' || contracts.id, 0))
    FROM (
      SELECT DISTINCT resolved.employment_contract_id AS id
        FROM payroll_input_change_resolve_subjects(
          p_legal_entity_id, p_contract_ids, p_from, p_to
        ) resolved
       ORDER BY resolved.employment_contract_id
    ) contracts
   ORDER BY contracts.id;
END
$$;

CREATE OR REPLACE FUNCTION payroll_allowance_freshness_lock() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  old_row JSONB;
  new_row JSONB;
  changed_contract_ids TEXT[];
  changed_from DATE;
  changed_to DATE;
  changed_legal_entity_id TEXT;
BEGIN
  IF TG_OP <> 'INSERT' THEN old_row := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN new_row := to_jsonb(NEW); END IF;

  SELECT changed.legal_entity_id,
         array_agg(DISTINCT changed.employment_contract_id ORDER BY changed.employment_contract_id),
         min(changed.valid_from),
         CASE WHEN bool_or(changed.valid_to IS NULL) THEN NULL ELSE max(changed.valid_to) - 1 END
    INTO changed_legal_entity_id, changed_contract_ids, changed_from, changed_to
    FROM payroll_allowance_changed_windows(TG_OP, old_row, new_row) changed
   GROUP BY changed.legal_entity_id;
  IF changed_legal_entity_id IS NOT NULL AND COALESCE(cardinality(changed_contract_ids), 0) > 0 THEN
    PERFORM payroll_lock_input_change_subjects(
      changed_legal_entity_id, changed_contract_ids, changed_from, changed_to
    );
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$$;

CREATE FUNCTION payroll_mark_runs_for_input_change(
  p_legal_entity_id TEXT,
  p_contract_ids TEXT[],
  p_from DATE,
  p_to DATE,
  p_source_kind TEXT,
  p_source_id TEXT,
  p_operation TEXT,
  p_actor_id TEXT DEFAULT NULL
) RETURNS TABLE(run_id TEXT, frozen BOOLEAN)
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  effective_actor TEXT;
  recorded_event_count INTEGER;
  change_event_key TEXT;
BEGIN
  IF p_source_kind NOT IN ('allowance', 'leave_correction') THEN
    RAISE EXCEPTION 'unsupported payroll input change source %', p_source_kind;
  END IF;
  effective_actor := COALESCE(
    p_actor_id,
    NULLIF(current_setting('tajwal.payroll_input_actor_id', true), '')
  );
  change_event_key := NULLIF(current_setting('tajwal.payroll_input_change_event_key', true), '');
  IF change_event_key IS NULL THEN
    change_event_key := md5(clock_timestamp()::TEXT || random()::TEXT || txid_current()::TEXT || pg_backend_pid()::TEXT);
  END IF;

  PERFORM payroll_lock_input_change_subjects(
    p_legal_entity_id, p_contract_ids, p_from, p_to
  );

  RETURN QUERY
  WITH resolved AS MATERIALIZED (
    SELECT * FROM payroll_input_change_resolve_subjects(
      p_legal_entity_id, p_contract_ids, p_from, p_to
    )
  ), targets AS MATERIALIZED (
    SELECT DISTINCT r.id AS run_id,
           r.frozen,
           resolved.employment_contract_id,
           resolved.period_ref
      FROM resolved
      JOIN payroll_run r
        ON r.legal_entity_id = p_legal_entity_id
       AND ((resolved.subject_kind = 'accounting_period'
             AND r.accounting_period_id = resolved.subject_id)
         OR (resolved.subject_kind = 'pay_cycle' AND r.pay_cycle_id = resolved.subject_id))
     WHERE r.status IN ('queued', 'running', 'halted', 'completed', 'failed', 'frozen')
       AND ((r.frozen AND r.status = 'frozen' AND r.version_kind = 'payment') OR NOT r.frozen)
  ), inserted_events AS (
    INSERT INTO payroll_run_input_change_event
      (id, payroll_run_id, source_kind, source_table, source_id, operation,
       employment_contract_id, period_ref, changed_from, changed_to, actor_id)
    SELECT 'PCI' || upper(substr(md5(change_event_key || targets.run_id || p_source_kind ||
             p_source_id || p_operation || targets.employment_contract_id || targets.period_ref ||
             p_from::TEXT || COALESCE(p_to::TEXT, 'infinity')), 1, 26)),
           targets.run_id, p_source_kind,
           CASE p_source_kind WHEN 'allowance' THEN 'contract_allowance' ELSE 'leave_correction' END,
           p_source_id, p_operation,
           targets.employment_contract_id, targets.period_ref, p_from, p_to, effective_actor
      FROM targets
    ON CONFLICT (id) DO NOTHING
    RETURNING payroll_run_id
  ), updated_runs AS (
    UPDATE payroll_run r
       SET input_change_at = COALESCE(r.input_change_at, now()),
           allowance_stale_at = CASE
             WHEN p_source_kind = 'allowance' AND NOT r.frozen
               THEN COALESCE(r.allowance_stale_at, now())
             ELSE r.allowance_stale_at
           END
     WHERE r.id IN (SELECT targets.run_id FROM targets)
    RETURNING r.id, r.frozen
  )
  SELECT updated_runs.id, updated_runs.frozen FROM updated_runs;
END
$$;

CREATE OR REPLACE FUNCTION payroll_allowance_invalidate_runs() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  old_row JSONB;
  new_row JSONB;
  source_id TEXT;
  actor_id TEXT;
  previous_change_event_key TEXT;
  changed RECORD;
BEGIN
  IF TG_OP <> 'INSERT' THEN old_row := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN new_row := to_jsonb(NEW); END IF;
  source_id := COALESCE(new_row->>'id', old_row->>'id');
  actor_id := NULLIF(current_setting('tajwal.payroll_input_actor_id', true), '');
  previous_change_event_key := current_setting('tajwal.payroll_input_change_event_key', true);
  PERFORM set_config(
    'tajwal.payroll_input_change_event_key',
    md5(clock_timestamp()::TEXT || random()::TEXT || txid_current()::TEXT || pg_backend_pid()::TEXT),
    true
  );

  FOR changed IN
    SELECT * FROM payroll_allowance_changed_windows(TG_OP, old_row, new_row)
  LOOP
    PERFORM * FROM payroll_mark_runs_for_input_change(
      changed.legal_entity_id,
      ARRAY[changed.employment_contract_id],
      changed.valid_from,
      CASE WHEN changed.valid_to IS NULL THEN NULL ELSE changed.valid_to - 1 END,
      'allowance', source_id, TG_OP, actor_id
    );
  END LOOP;
  PERFORM set_config('tajwal.payroll_input_change_event_key', COALESCE(previous_change_event_key, ''), true);
  RETURN NULL;
END
$$;

COMMENT ON FUNCTION payroll_input_change_resolve_subjects(TEXT, TEXT[], DATE, DATE) IS
  '1297: shared allowance-trigger / leave-correction helper resolver. Resolves only matching department-months and participant cycle halves; closed accounting-period halves are excluded.';

COMMENT ON FUNCTION payroll_lock_input_change_subjects(TEXT, TEXT[], DATE, DATE) IS
  '1297: locks the full shared-resolver subject set in period, cycle, then contract order. Correction callers must call this before locking leave rows.';

COMMENT ON FUNCTION payroll_mark_runs_for_input_change(TEXT, TEXT[], DATE, DATE, TEXT, TEXT, TEXT, TEXT) IS
  '1297: records append-only source events and marks any affected live or frozen run. Frozen rows remain immutable; the next fresh frozen payment sequence clears the readiness blocker.';

-- Transmitted rows remain final. A successor records the difference to carry through the
-- existing human-selected, typed G-19 component flow in a later open period.
CREATE TABLE payroll_transmitted_difference (
  id                         TEXT PRIMARY KEY,
  legal_entity_id            TEXT NOT NULL REFERENCES legal_entity(id),
  person_id                  TEXT NOT NULL REFERENCES person(id),
  accounting_period_id       TEXT REFERENCES accounting_period(id),
  pay_cycle_id               TEXT REFERENCES pay_cycle(id),
  period_ref                 CHAR(7) NOT NULL CHECK (period_ref ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  old_settlement_id          TEXT NOT NULL REFERENCES settlement(id),
  transmitted_file_id        TEXT NOT NULL REFERENCES payment_file(id),
  old_net                    NUMERIC(18, 4) NOT NULL,
  new_payroll_run_id         TEXT NOT NULL REFERENCES payroll_run(id),
  new_payslip_ids            TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  new_net                    NUMERIC(18, 4) NOT NULL,
  already_carried_amount     NUMERIC(18, 4) NOT NULL DEFAULT 0,
  signed_delta               NUMERIC(18, 4) NOT NULL,
  source_event_ids           TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  status                     TEXT NOT NULL CHECK (status IN ('open', 'acknowledged', 'superseded')),
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  acknowledged_by            TEXT REFERENCES user_account(id),
  acknowledged_at            TIMESTAMPTZ,
  reason_code_id             TEXT REFERENCES reason_code(id),
  note                       TEXT,
  superseded_by              TEXT REFERENCES user_account(id),
  superseded_at              TIMESTAMPTZ,
  CONSTRAINT payroll_transmitted_difference_delta CHECK (
    signed_delta = trunc(new_net, 2) - old_net - already_carried_amount
  ),
  CONSTRAINT payroll_transmitted_difference_ack_pair CHECK (
    (status = 'open' AND acknowledged_at IS NULL AND acknowledged_by IS NULL
                      AND reason_code_id IS NULL AND note IS NULL
                      AND superseded_at IS NULL AND superseded_by IS NULL)
    OR
    (status = 'acknowledged' AND acknowledged_at IS NOT NULL
      AND superseded_at IS NULL AND superseded_by IS NULL
      AND (signed_delta = 0 OR (reason_code_id IS NOT NULL AND length(btrim(note)) >= 3)))
    OR
    (status = 'superseded' AND superseded_at IS NOT NULL
      AND acknowledged_at IS NULL AND acknowledged_by IS NULL
      AND reason_code_id IS NULL AND note IS NULL)
  ),
  CONSTRAINT payroll_transmitted_difference_once UNIQUE (old_settlement_id, new_payroll_run_id, period_ref)
);

CREATE INDEX payroll_transmitted_difference_entity_status_idx
  ON payroll_transmitted_difference (legal_entity_id, status, period_ref);

ALTER TABLE payslip_line
  ADD COLUMN payroll_transmitted_difference_id TEXT REFERENCES payroll_transmitted_difference(id);

ALTER TABLE payslip_line
  ADD CONSTRAINT payslip_line_difference_link_is_component CHECK (
    payroll_transmitted_difference_id IS NULL OR line_type = 'settlement_component'
  ) NOT VALID;

ALTER TABLE payslip_line
  VALIDATE CONSTRAINT payslip_line_difference_link_is_component;

CREATE UNIQUE INDEX payslip_line_one_transmitted_difference_link
  ON payslip_line (payroll_transmitted_difference_id)
  WHERE payroll_transmitted_difference_id IS NOT NULL
    AND adjustment_status IS DISTINCT FROM 'cancelled';

CREATE TABLE payroll_transmitted_difference_event (
  id TEXT PRIMARY KEY,
  transmitted_difference_id TEXT NOT NULL REFERENCES payroll_transmitted_difference(id),
  action TEXT NOT NULL CHECK (action IN ('created', 'auto_acknowledged', 'acknowledged', 'superseded')),
  actor_id TEXT REFERENCES user_account(id),
  reason_code_id TEXT REFERENCES reason_code(id),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE FUNCTION payroll_transmitted_difference_event_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'payroll_transmitted_difference_event is append-only' USING ERRCODE = 'P5004';
END
$$;

CREATE TRIGGER payroll_transmitted_difference_event_immutable
  BEFORE UPDATE OR DELETE ON payroll_transmitted_difference_event
  FOR EACH ROW EXECUTE FUNCTION payroll_transmitted_difference_event_immutable();

CREATE FUNCTION payroll_transmitted_difference_state_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payroll_transmitted_difference is retained history' USING ERRCODE = 'P5004';
  END IF;
  IF OLD.status NOT IN ('open', 'acknowledged') OR NEW.status NOT IN ('acknowledged', 'superseded')
     OR OLD.status = 'superseded' OR NEW.status = OLD.status THEN
    RAISE EXCEPTION 'transmitted difference has an invalid state transition' USING ERRCODE = 'P5004';
  END IF;
  IF (to_jsonb(NEW) - ARRAY[
        'status','acknowledged_by','acknowledged_at','reason_code_id','note','superseded_by','superseded_at'
      ])
       IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY[
        'status','acknowledged_by','acknowledged_at','reason_code_id','note','superseded_by','superseded_at'
      ]) THEN
    RAISE EXCEPTION 'transmitted difference source values are immutable' USING ERRCODE = 'P5004';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER payroll_transmitted_difference_state_guard
  BEFORE UPDATE OR DELETE ON payroll_transmitted_difference
  FOR EACH ROW EXECUTE FUNCTION payroll_transmitted_difference_state_guard();

CREATE FUNCTION payroll_create_transmitted_differences_for_run(p_run_id TEXT)
RETURNS SETOF TEXT LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  effective_actor TEXT;
  recorded_event_count INTEGER;
BEGIN
  effective_actor := NULLIF(current_setting('tajwal.payroll_input_actor_id', true), '');

  WITH successor AS MATERIALIZED (
    SELECT r.id, r.legal_entity_id, r.accounting_period_id, r.pay_cycle_id
      FROM payroll_run r
     WHERE r.id = p_run_id AND r.version_kind = 'payment'
       AND r.status = 'frozen' AND r.frozen = true AND r.input_change_at IS NULL
  ), predecessor AS MATERIALIZED (
    SELECT s.id AS successor_run_id, previous.id AS previous_run_id
      FROM successor s
      JOIN LATERAL (
        SELECT prior.id, prior.input_change_at
          FROM payroll_run prior
         WHERE prior.legal_entity_id = s.legal_entity_id
           AND prior.accounting_period_id IS NOT DISTINCT FROM s.accounting_period_id
           AND prior.pay_cycle_id IS NOT DISTINCT FROM s.pay_cycle_id
           AND prior.version_kind = 'payment'
           AND prior.status <> 'failed'
           AND prior.id <> s.id
         ORDER BY prior.sequence DESC, prior.id DESC
         LIMIT 1
      ) previous ON previous.input_change_at IS NOT NULL
  ), changed_halves AS MATERIALIZED (
    SELECT s.id AS run_id, s.legal_entity_id, s.accounting_period_id, s.pay_cycle_id,
           trim(e.period_ref) AS period_ref,
           array_agg(DISTINCT e.id ORDER BY e.id) AS source_event_ids
      FROM successor s
      JOIN predecessor prior ON prior.successor_run_id = s.id
      JOIN payroll_run previous ON previous.id = prior.previous_run_id
      JOIN payroll_run_input_change_event e ON e.payroll_run_id = previous.id
     GROUP BY s.id, s.legal_entity_id, s.accounting_period_id, s.pay_cycle_id, trim(e.period_ref)
  ), transmitted AS MATERIALIZED (
    SELECT DISTINCT s.id AS old_settlement_id, s.legal_entity_id, s.person_id,
           pf.id AS transmitted_file_id, s.payslip_ids
      FROM settlement s
      JOIN payment_instruction pi ON pi.settlement_id = s.id
      LEFT JOIN suspense_balance sb ON sb.id = pi.suspense_balance_id
      LEFT JOIN payment_file pf
        ON pf.id = COALESCE(pi.payment_file_id,
             CASE WHEN sb.source = 'recall' THEN sb.source_ref END)
     WHERE s.status IN ('settled', 'superseded')
       AND (pf.status = 'transmitted' OR (pf.status = 'recalled' AND sb.source = 'recall'
                                          AND sb.source_ref = pf.id))
  ), old_subjects AS MATERIALIZED (
    SELECT ch.run_id, ch.legal_entity_id, ch.accounting_period_id, ch.pay_cycle_id,
           ch.period_ref, ch.source_event_ids,
           t.old_settlement_id, t.transmitted_file_id, t.person_id,
           sum(old_slip.net)::NUMERIC(18,4) AS old_subject_net
      FROM changed_halves ch
      JOIN transmitted t ON t.legal_entity_id = ch.legal_entity_id
      JOIN payslip old_slip ON old_slip.id = ANY(t.payslip_ids)
       AND old_slip.person_id = t.person_id
       AND trim(old_slip.period_ref) = ch.period_ref
      JOIN payroll_run old_run ON old_run.id = old_slip.payroll_run_id
       AND old_run.legal_entity_id = ch.legal_entity_id
       AND old_run.accounting_period_id IS NOT DISTINCT FROM ch.accounting_period_id
       AND old_run.pay_cycle_id IS NOT DISTINCT FROM ch.pay_cycle_id
     GROUP BY ch.run_id, ch.legal_entity_id, ch.accounting_period_id, ch.pay_cycle_id,
              ch.period_ref, ch.source_event_ids, t.old_settlement_id, t.transmitted_file_id,
              t.person_id
  ), candidate_differences AS MATERIALIZED (
    SELECT old.run_id, old.legal_entity_id, old.accounting_period_id, old.pay_cycle_id,
           old.period_ref, old.source_event_ids, old.old_settlement_id,
           old.transmitted_file_id, old.person_id,
           trunc(old.old_subject_net, 2)::NUMERIC(18,4) AS old_net,
           COALESCE(array_agg(new_slip.id ORDER BY new_slip.id)
             FILTER (WHERE new_slip.id IS NOT NULL), '{}'::TEXT[]) AS new_payslip_ids,
           COALESCE(sum(new_slip.net), 0)::NUMERIC(18,4) AS new_net
      FROM old_subjects old
      LEFT JOIN payslip new_slip ON new_slip.payroll_run_id = old.run_id
       AND new_slip.legal_entity_id = old.legal_entity_id
       AND new_slip.person_id = old.person_id
       AND trim(new_slip.period_ref) = old.period_ref
     GROUP BY old.run_id, old.legal_entity_id, old.accounting_period_id, old.pay_cycle_id,
              old.period_ref, old.source_event_ids, old.old_settlement_id,
              old.transmitted_file_id, old.person_id, old.old_subject_net
  ), superseded AS (
    UPDATE payroll_transmitted_difference older
       SET status = 'superseded', superseded_at = clock_timestamp(), superseded_by = effective_actor,
           acknowledged_by = NULL, acknowledged_at = NULL, reason_code_id = NULL, note = NULL
      FROM candidate_differences candidate
     WHERE older.old_settlement_id = candidate.old_settlement_id
       AND older.period_ref = candidate.period_ref
       AND older.accounting_period_id IS NOT DISTINCT FROM candidate.accounting_period_id
       AND older.pay_cycle_id IS NOT DISTINCT FROM candidate.pay_cycle_id
       AND older.new_payroll_run_id <> candidate.run_id
       AND older.status IN ('open', 'acknowledged')
       AND NOT EXISTS (
         SELECT 1 FROM payslip_line component
          WHERE component.payroll_transmitted_difference_id = older.id
            AND component.adjustment_status IS DISTINCT FROM 'cancelled'
       )
    RETURNING older.id
  ), superseded_events AS (
    INSERT INTO payroll_transmitted_difference_event
      (id, transmitted_difference_id, action, actor_id)
    SELECT 'PTDE' || upper(substr(md5(superseded.id || 'superseded'), 1, 25)),
           superseded.id, 'superseded', effective_actor
      FROM superseded
    ON CONFLICT (id) DO NOTHING
    RETURNING transmitted_difference_id
  ), linked_carry AS MATERIALIZED (
    SELECT difference.old_settlement_id, difference.accounting_period_id, difference.pay_cycle_id,
           difference.period_ref,
           sum(difference.signed_delta)::NUMERIC(18,4) AS amount
      FROM payroll_transmitted_difference difference
      JOIN payslip_line component
        ON component.payroll_transmitted_difference_id = difference.id
       AND component.adjustment_status IS DISTINCT FROM 'cancelled'
     WHERE difference.status = 'acknowledged'
     GROUP BY difference.old_settlement_id, difference.accounting_period_id,
              difference.pay_cycle_id, difference.period_ref
  ), inserted AS (
    INSERT INTO payroll_transmitted_difference
      (id, legal_entity_id, person_id, accounting_period_id, pay_cycle_id, period_ref,
       old_settlement_id, transmitted_file_id, old_net, new_payroll_run_id,
       new_payslip_ids, new_net, already_carried_amount, signed_delta,
       source_event_ids, status, acknowledged_at)
    SELECT 'PTD' || upper(substr(md5(candidate.old_settlement_id || candidate.run_id || candidate.period_ref), 1, 27)),
           candidate.legal_entity_id, candidate.person_id, candidate.accounting_period_id,
           candidate.pay_cycle_id, candidate.period_ref, candidate.old_settlement_id,
           candidate.transmitted_file_id, candidate.old_net, candidate.run_id,
           candidate.new_payslip_ids, candidate.new_net,
           COALESCE(linked.amount, 0)::NUMERIC(18,4),
           trunc(candidate.new_net, 2) - candidate.old_net - COALESCE(linked.amount, 0),
           candidate.source_event_ids,
           CASE WHEN trunc(candidate.new_net, 2) - candidate.old_net - COALESCE(linked.amount, 0) = 0
             THEN 'acknowledged' ELSE 'open' END,
           CASE WHEN trunc(candidate.new_net, 2) - candidate.old_net - COALESCE(linked.amount, 0) = 0
             THEN clock_timestamp() ELSE NULL END
      FROM candidate_differences candidate
      LEFT JOIN linked_carry linked
        ON linked.old_settlement_id = candidate.old_settlement_id
       AND linked.accounting_period_id IS NOT DISTINCT FROM candidate.accounting_period_id
       AND linked.pay_cycle_id IS NOT DISTINCT FROM candidate.pay_cycle_id
       AND linked.period_ref = candidate.period_ref
    ON CONFLICT ON CONSTRAINT payroll_transmitted_difference_once DO NOTHING
    RETURNING id, status
  ), inserted_events AS (
    INSERT INTO payroll_transmitted_difference_event
      (id, transmitted_difference_id, action, actor_id)
    SELECT 'PTDE' || upper(substr(md5(inserted.id || inserted.status), 1, 25)),
           inserted.id,
           CASE WHEN inserted.status = 'acknowledged' THEN 'auto_acknowledged' ELSE 'created' END,
           effective_actor
      FROM inserted
    ON CONFLICT (id) DO NOTHING
    RETURNING transmitted_difference_id
  )
  SELECT count(*) INTO recorded_event_count FROM (
    SELECT transmitted_difference_id FROM superseded_events
    UNION ALL
    SELECT transmitted_difference_id FROM inserted_events
  ) recorded_events;

  -- A run can yield several people and cycle halves. Return all rows on that sequence so
  -- repeated calls are naturally idempotent and callers can report persisted decisions.
  RETURN QUERY SELECT id FROM payroll_transmitted_difference WHERE new_payroll_run_id = p_run_id;
END
$$;
