-- 1295 · recurring allowance changes invalidate only affected, non-frozen payroll runs.
--
-- The marker is orthogonal to payroll_run.status. A fresh calculation in a new run
-- sequence clears the condition; frozen and closed snapshots remain historical facts.

ALTER TABLE payroll_run
  ADD COLUMN allowance_stale_at TIMESTAMPTZ;

ALTER TABLE payroll_input_snapshot
  ADD COLUMN allowance_fingerprint TEXT;

CREATE INDEX pay_cycle_participation_contract_scope
  ON pay_cycle_participation (employment_contract_id, legal_entity_id, person_id, pay_cycle_id);

COMMENT ON COLUMN payroll_run.allowance_stale_at IS
  'G-82: non-NULL means a recurring allowance changed after this run''s calculation. The '
  'lifecycle status is unchanged; a new run sequence must capture the current allowance '
  'fingerprint before the result can be frozen or otherwise relied on.';

COMMENT ON COLUMN payroll_input_snapshot.allowance_fingerprint IS
  'G-82: SHA-256 fingerprint of all contract_allowance rows whose effective windows overlap '
  'the exact payroll input windows represented by this immutable snapshot. NULL only on '
  'legacy snapshots created before migration 1295.';

-- Old/new rows are converted to the effective windows whose payroll inputs can change.
-- A boundary-only edit invalidates the symmetric difference, not the common portion.
CREATE FUNCTION payroll_allowance_changed_windows(
  operation TEXT,
  old_row JSONB,
  new_row JSONB
) RETURNS TABLE(
  legal_entity_id TEXT,
  employment_contract_id TEXT,
  valid_from DATE,
  valid_to DATE
)
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  WITH values_by_side AS (
    SELECT operation,
           old_row->>'legal_entity_id' AS old_legal_entity_id,
           old_row->>'employment_contract_id' AS old_contract_id,
           old_row->>'allowance_type_id' AS old_allowance_type_id,
           old_row->>'scope' AS old_scope,
           (old_row->>'amount')::NUMERIC AS old_amount,
           old_row->>'reason_code_id' AS old_reason_code_id,
           (old_row->>'valid_from')::DATE AS old_valid_from,
           (old_row->>'valid_to')::DATE AS old_valid_to,
           old_row IS NOT NULL AND old_row->>'voided_at' IS NULL AS old_active,
           new_row->>'legal_entity_id' AS new_legal_entity_id,
           new_row->>'employment_contract_id' AS new_contract_id,
           new_row->>'allowance_type_id' AS new_allowance_type_id,
           new_row->>'scope' AS new_scope,
           (new_row->>'amount')::NUMERIC AS new_amount,
           new_row->>'reason_code_id' AS new_reason_code_id,
           (new_row->>'valid_from')::DATE AS new_valid_from,
           (new_row->>'valid_to')::DATE AS new_valid_to,
           new_row IS NOT NULL AND new_row->>'voided_at' IS NULL AS new_active
  ), flags AS (
    SELECT *,
           operation = 'UPDATE' AND (
             old_legal_entity_id IS DISTINCT FROM new_legal_entity_id
             OR old_contract_id IS DISTINCT FROM new_contract_id
             OR old_allowance_type_id IS DISTINCT FROM new_allowance_type_id
             OR old_scope IS DISTINCT FROM new_scope
             OR old_amount IS DISTINCT FROM new_amount
             OR old_reason_code_id IS DISTINCT FROM new_reason_code_id
             OR old_active IS DISTINCT FROM new_active
           ) AS price_changed,
           old_valid_from IS DISTINCT FROM new_valid_from
             OR old_valid_to IS DISTINCT FROM new_valid_to AS date_changed
      FROM values_by_side
  )
  SELECT old_legal_entity_id, old_contract_id, old_valid_from, old_valid_to
    FROM flags
   WHERE old_contract_id IS NOT NULL AND old_active
     AND (operation = 'DELETE' OR (operation = 'UPDATE' AND price_changed))
  UNION ALL
  SELECT new_legal_entity_id, new_contract_id, new_valid_from, new_valid_to
    FROM flags
   WHERE new_contract_id IS NOT NULL AND new_active
     AND (operation = 'INSERT' OR (operation = 'UPDATE' AND price_changed))
  UNION ALL
  SELECT old_legal_entity_id, old_contract_id, old_valid_from,
         LEAST(old_valid_to, new_valid_from)
    FROM flags
   WHERE operation = 'UPDATE' AND NOT price_changed AND date_changed
     AND old_active AND new_active AND old_valid_from < new_valid_from
  UNION ALL
  SELECT old_legal_entity_id, old_contract_id,
         GREATEST(old_valid_from, new_valid_to), old_valid_to
    FROM flags
   WHERE operation = 'UPDATE' AND NOT price_changed AND date_changed
     AND old_active AND new_active AND new_valid_to IS NOT NULL
     AND (old_valid_to IS NULL OR old_valid_to > new_valid_to)
  UNION ALL
  SELECT new_legal_entity_id, new_contract_id, new_valid_from,
         LEAST(new_valid_to, old_valid_from)
    FROM flags
   WHERE operation = 'UPDATE' AND NOT price_changed AND date_changed
     AND old_active AND new_active AND new_valid_from < old_valid_from
  UNION ALL
  SELECT new_legal_entity_id, new_contract_id,
         GREATEST(new_valid_from, old_valid_to), new_valid_to
    FROM flags
   WHERE operation = 'UPDATE' AND NOT price_changed AND date_changed
     AND old_active AND new_active AND old_valid_to IS NOT NULL
     AND (new_valid_to IS NULL OR new_valid_to > old_valid_to)
$$;

-- Resolve just the payroll subjects that can consume these allowance windows. For
-- cycles, recursion starts at the changed contract and walks only to its predecessor
-- participation roots; the forward participant expansion then reaches the changed
-- contract only for those candidate cycles. This avoids scanning every cycle roster.
CREATE FUNCTION payroll_allowance_affected_subjects(
  operation TEXT,
  old_row JSONB,
  new_row JSONB
) RETURNS TABLE(subject_kind TEXT, subject_id TEXT)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH RECURSIVE changed_allowance AS (
    SELECT * FROM payroll_allowance_changed_windows(operation, old_row, new_row)
  ), monthly_subjects AS (
    SELECT DISTINCT 'accounting_period'::TEXT AS subject_kind, ap.id AS subject_id
      FROM changed_allowance a
      JOIN employment_contract ec
        ON ec.id = a.employment_contract_id
       AND ec.legal_entity_id = a.legal_entity_id
      JOIN accounting_period ap
        ON ap.legal_entity_id = ec.legal_entity_id
       AND ap.department_id = ec.department_id
     WHERE ap.status <> 'closed'
       AND ec.effective_from <
         (date_trunc('month', to_date(trim(ap.year_month) || '-01', 'YYYY-MM-DD')) + INTERVAL '1 month')::DATE
       AND (ec.effective_to IS NULL OR ec.effective_to >
         date_trunc('month', to_date(trim(ap.year_month) || '-01', 'YYYY-MM-DD'))::DATE)
       AND a.valid_from <
         (date_trunc('month', to_date(trim(ap.year_month) || '-01', 'YYYY-MM-DD')) + INTERVAL '1 month')::DATE
       AND (a.valid_to IS NULL OR a.valid_to >
         date_trunc('month', to_date(trim(ap.year_month) || '-01', 'YYYY-MM-DD'))::DATE)
  ), changed_contracts AS (
    SELECT DISTINCT a.legal_entity_id, a.employment_contract_id
      FROM changed_allowance a
  ), contract_ancestors AS (
    SELECT changed.legal_entity_id,
           changed.employment_contract_id AS changed_contract_id,
           ec.person_id,
           ec.id AS contract_id,
           ec.supersedes_contract_id,
           ARRAY[ec.id] AS path
      FROM changed_contracts changed
      JOIN employment_contract ec
        ON ec.id = changed.employment_contract_id
       AND ec.legal_entity_id = changed.legal_entity_id
    UNION ALL
    SELECT ancestor.legal_entity_id,
           ancestor.changed_contract_id,
           predecessor.person_id,
           predecessor.id,
           predecessor.supersedes_contract_id,
           ancestor.path || predecessor.id
      FROM contract_ancestors ancestor
      JOIN employment_contract current_contract
        ON current_contract.id = ancestor.contract_id
       AND current_contract.legal_entity_id = ancestor.legal_entity_id
       AND current_contract.person_id = ancestor.person_id
      JOIN employment_contract predecessor
        ON predecessor.id = current_contract.supersedes_contract_id
       AND predecessor.legal_entity_id = ancestor.legal_entity_id
       AND predecessor.person_id = ancestor.person_id
     WHERE NOT predecessor.id = ANY(ancestor.path)
  ), candidate_participants AS (
    SELECT DISTINCT cycle.id AS pay_cycle_id,
           cycle.legal_entity_id,
           pp.person_id,
           changed.employment_contract_id AS changed_contract_id,
           a.valid_from AS allowance_valid_from,
           a.valid_to AS allowance_valid_to,
           cycle.period_start,
           COALESCE(
             cycle.period_end,
             (date_trunc('month', cycle.period_start) + INTERVAL '1 month - 1 day')::DATE
           ) AS period_end,
           pp.employment_contract_id AS root_contract_id
      FROM changed_allowance a
      JOIN changed_contracts changed
        ON changed.legal_entity_id = a.legal_entity_id
       AND changed.employment_contract_id = a.employment_contract_id
      JOIN employment_contract changed_ec
        ON changed_ec.id = changed.employment_contract_id
       AND changed_ec.legal_entity_id = changed.legal_entity_id
      JOIN contract_ancestors ancestor
        ON ancestor.legal_entity_id = changed.legal_entity_id
       AND ancestor.changed_contract_id = changed.employment_contract_id
      JOIN pay_cycle_participation pp
        ON pp.employment_contract_id = ancestor.contract_id
       AND pp.legal_entity_id = ancestor.legal_entity_id
       AND pp.person_id = ancestor.person_id
      JOIN pay_cycle cycle
        ON cycle.id = pp.pay_cycle_id
       AND cycle.legal_entity_id = pp.legal_entity_id
     WHERE cycle.status <> 'closed'
       AND changed_ec.effective_from <= COALESCE(
         cycle.period_end,
         (date_trunc('month', cycle.period_start) + INTERVAL '1 month - 1 day')::DATE
       )
       AND (changed_ec.effective_to IS NULL OR changed_ec.effective_to > cycle.period_start)
       AND a.valid_from <= COALESCE(
         cycle.period_end,
         (date_trunc('month', cycle.period_start) + INTERVAL '1 month - 1 day')::DATE
       )
       AND (a.valid_to IS NULL OR a.valid_to > cycle.period_start)
  ), participant_chain(
    pay_cycle_id, legal_entity_id, person_id, changed_contract_id,
    allowance_valid_from, allowance_valid_to, period_start, period_end,
    root_contract_id, employment_contract_id, path
  ) AS (
    SELECT candidate.pay_cycle_id,
           candidate.legal_entity_id,
           candidate.person_id,
           candidate.changed_contract_id,
           candidate.allowance_valid_from,
           candidate.allowance_valid_to,
           candidate.period_start,
           candidate.period_end,
           candidate.root_contract_id,
           root.id,
           ARRAY[root.id]
      FROM candidate_participants candidate
      JOIN employment_contract root
        ON root.id = candidate.root_contract_id
       AND root.legal_entity_id = candidate.legal_entity_id
       AND root.person_id = candidate.person_id
    UNION ALL
    SELECT chain.pay_cycle_id,
           chain.legal_entity_id,
           chain.person_id,
           chain.changed_contract_id,
           chain.allowance_valid_from,
           chain.allowance_valid_to,
           chain.period_start,
           chain.period_end,
           chain.root_contract_id,
           successor.id,
           chain.path || successor.id
      FROM participant_chain chain
      JOIN employment_contract successor
        ON successor.supersedes_contract_id = chain.employment_contract_id
       AND successor.legal_entity_id = chain.legal_entity_id
       AND successor.person_id = chain.person_id
       AND successor.effective_from <= chain.period_end
     WHERE NOT successor.id = ANY(chain.path)
  ), cycle_subjects AS (
    SELECT DISTINCT 'pay_cycle'::TEXT AS subject_kind, chain.pay_cycle_id AS subject_id
      FROM participant_chain chain
      JOIN employment_contract changed_ec
        ON changed_ec.id = chain.changed_contract_id
       AND changed_ec.legal_entity_id = chain.legal_entity_id
       AND changed_ec.person_id = chain.person_id
      CROSS JOIN LATERAL generate_series(
        date_trunc('month', chain.period_start),
        date_trunc('month', chain.period_end),
        INTERVAL '1 month'
      ) AS months(month_start)
     WHERE chain.employment_contract_id = chain.changed_contract_id
       AND changed_ec.effective_from <= LEAST(
         chain.period_end,
         (months.month_start + INTERVAL '1 month - 1 day')::DATE
       )
       AND (changed_ec.effective_to IS NULL OR changed_ec.effective_to >
         GREATEST(chain.period_start, months.month_start::DATE))
       AND chain.allowance_valid_from <= LEAST(
         chain.period_end,
         (months.month_start + INTERVAL '1 month - 1 day')::DATE
       )
       AND (chain.allowance_valid_to IS NULL OR chain.allowance_valid_to >
         GREATEST(chain.period_start, months.month_start::DATE))
  )
  SELECT subject_kind, subject_id FROM monthly_subjects
  UNION
  SELECT subject_kind, subject_id FROM cycle_subjects
$$;

-- Every path takes the same order: affected accounting periods, affected cycles, then
-- allowance contract advisory locks. Start/compute/freeze/snapshot use subject → contract.
CREATE FUNCTION payroll_allowance_freshness_lock() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  old_row JSONB;
  new_row JSONB;
BEGIN
  IF TG_OP <> 'INSERT' THEN old_row := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN new_row := to_jsonb(NEW); END IF;

  PERFORM ap.id
    FROM accounting_period ap
    JOIN (
      SELECT DISTINCT subject_id
        FROM payroll_allowance_affected_subjects(TG_OP, old_row, new_row)
       WHERE subject_kind = 'accounting_period'
    ) affected ON affected.subject_id = ap.id
   ORDER BY ap.id
   FOR UPDATE OF ap;

  PERFORM cycle.id
    FROM pay_cycle cycle
    JOIN (
      SELECT DISTINCT subject_id
        FROM payroll_allowance_affected_subjects(TG_OP, old_row, new_row)
       WHERE subject_kind = 'pay_cycle'
    ) affected ON affected.subject_id = cycle.id
   ORDER BY cycle.id
   FOR UPDATE OF cycle;

  PERFORM pg_advisory_xact_lock(hashtextextended('payroll:allowance:' || contracts.contract_id, 0))
    FROM (
      SELECT DISTINCT employment_contract_id AS contract_id
        FROM payroll_allowance_changed_windows(TG_OP, old_row, new_row)
       ORDER BY contract_id
    ) contracts
   ORDER BY contracts.contract_id;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$$;

CREATE FUNCTION payroll_allowance_invalidate_runs() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  old_row JSONB;
  new_row JSONB;
BEGIN
  IF TG_OP <> 'INSERT' THEN old_row := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN new_row := to_jsonb(NEW); END IF;

  WITH affected AS MATERIALIZED (
    SELECT * FROM payroll_allowance_affected_subjects(TG_OP, old_row, new_row)
  )
  UPDATE payroll_run run
     SET allowance_stale_at = COALESCE(run.allowance_stale_at, now())
   WHERE run.allowance_stale_at IS NULL
     AND run.frozen = false
     AND run.status IN ('queued', 'running', 'halted', 'completed', 'failed')
     AND (
       (run.accounting_period_id IS NOT NULL AND EXISTS (
         SELECT 1 FROM affected
          WHERE subject_kind = 'accounting_period'
            AND subject_id = run.accounting_period_id
       ))
       OR
       (run.accounting_period_id IS NULL AND run.pay_cycle_id IS NOT NULL AND EXISTS (
         SELECT 1 FROM affected
          WHERE subject_kind = 'pay_cycle'
            AND subject_id = run.pay_cycle_id
       ))
     );

  RETURN NULL;
END
$$;

COMMENT ON FUNCTION payroll_allowance_changed_windows(TEXT, JSONB, JSONB) IS
  'G-82: derives the old/new effective windows whose payroll input fingerprints can change.';

COMMENT ON FUNCTION payroll_allowance_affected_subjects(TEXT, JSONB, JSONB) IS
  'G-82: resolves only affected legal-entity periods and cycle participant halves; cycle recursion is anchored on the changed contract chain.';

COMMENT ON FUNCTION payroll_allowance_freshness_lock() IS
  'G-82: serializes allowance writes with start, compute, freeze and snapshot using subject rows before ordered contract advisory locks.';

COMMENT ON FUNCTION payroll_allowance_invalidate_runs() IS
  'G-82: marks overlapping monthly department runs and selected free-date cycle halves stale, preserving frozen or closed snapshots.';

CREATE TRIGGER contract_allowance_freshness_lock
  BEFORE INSERT OR UPDATE OR DELETE ON contract_allowance
  FOR EACH ROW EXECUTE FUNCTION payroll_allowance_freshness_lock();

CREATE TRIGGER contract_allowance_invalidate_runs
  AFTER INSERT OR UPDATE OR DELETE ON contract_allowance
  FOR EACH ROW EXECUTE FUNCTION payroll_allowance_invalidate_runs();
