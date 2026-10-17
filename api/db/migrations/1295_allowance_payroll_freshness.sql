-- 1295 · recurring allowance changes invalidate only affected, non-frozen payroll runs.
--
-- The marker is orthogonal to payroll_run.status: callers keep the lifecycle status and
-- must recompute into a new sequence before relying on a marked run. Frozen and closed
-- snapshots remain historical facts.

ALTER TABLE payroll_run
  ADD COLUMN allowance_stale_at TIMESTAMPTZ;

ALTER TABLE payroll_input_snapshot
  ADD COLUMN allowance_fingerprint TEXT;

COMMENT ON COLUMN payroll_run.allowance_stale_at IS
  'G-82: non-NULL means a recurring allowance changed after this run''s calculation. The '
  'lifecycle status is unchanged; a new run sequence must capture the current allowance '
  'fingerprint before the result can be frozen or otherwise relied on.';

COMMENT ON COLUMN payroll_input_snapshot.allowance_fingerprint IS
  'G-82: SHA-256 fingerprint of all contract_allowance rows whose effective windows overlap '
  'the exact payroll input windows represented by this immutable snapshot. NULL only on '
  'legacy snapshots created before migration 1295.';

-- Start/compute/freeze acquire this same per-contract transaction lock before reading
-- allowance inputs. The BEFORE trigger must run before an allowance mutation is applied;
-- the AFTER trigger then marks affected runs while that lock is still held. This closes
-- both sides of the compute/write race without freezing or mutating an outdated snapshot.
CREATE FUNCTION payroll_allowance_freshness_lock() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  old_contract_id TEXT;
  new_contract_id TEXT;
  contract_id TEXT;
BEGIN
  IF TG_OP <> 'INSERT' THEN old_contract_id := OLD.employment_contract_id; END IF;
  IF TG_OP <> 'DELETE' THEN new_contract_id := NEW.employment_contract_id; END IF;

  FOR contract_id IN
    SELECT DISTINCT ids.contract_id
      FROM unnest(ARRAY[old_contract_id, new_contract_id]) AS ids(contract_id)
     WHERE ids.contract_id IS NOT NULL
     ORDER BY ids.contract_id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('payroll:allowance:' || contract_id, 0));
  END LOOP;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$$;

CREATE FUNCTION payroll_allowance_invalidate_runs() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  old_legal_entity_id TEXT;
  old_contract_id TEXT;
  old_allowance_type_id TEXT;
  old_scope TEXT;
  old_amount NUMERIC;
  old_reason_code_id TEXT;
  old_valid_from DATE;
  old_valid_to DATE;
  old_active BOOLEAN := false;
  new_legal_entity_id TEXT;
  new_contract_id TEXT;
  new_allowance_type_id TEXT;
  new_scope TEXT;
  new_amount NUMERIC;
  new_reason_code_id TEXT;
  new_valid_from DATE;
  new_valid_to DATE;
  new_active BOOLEAN := false;
  price_changed BOOLEAN := false;
  date_changed BOOLEAN := false;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    old_legal_entity_id := OLD.legal_entity_id;
    old_contract_id := OLD.employment_contract_id;
    old_allowance_type_id := OLD.allowance_type_id;
    old_scope := OLD.scope;
    old_amount := OLD.amount;
    old_reason_code_id := OLD.reason_code_id;
    old_valid_from := OLD.valid_from;
    old_valid_to := OLD.valid_to;
    old_active := OLD.voided_at IS NULL;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    new_legal_entity_id := NEW.legal_entity_id;
    new_contract_id := NEW.employment_contract_id;
    new_allowance_type_id := NEW.allowance_type_id;
    new_scope := NEW.scope;
    new_amount := NEW.amount;
    new_reason_code_id := NEW.reason_code_id;
    new_valid_from := NEW.valid_from;
    new_valid_to := NEW.valid_to;
    new_active := NEW.voided_at IS NULL;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    price_changed :=
      old_legal_entity_id IS DISTINCT FROM new_legal_entity_id
      OR old_contract_id IS DISTINCT FROM new_contract_id
      OR old_allowance_type_id IS DISTINCT FROM new_allowance_type_id
      OR old_scope IS DISTINCT FROM new_scope
      OR old_amount IS DISTINCT FROM new_amount
      OR old_reason_code_id IS DISTINCT FROM new_reason_code_id
      OR old_active IS DISTINCT FROM new_active;
    date_changed := old_valid_from IS DISTINCT FROM new_valid_from
      OR old_valid_to IS DISTINCT FROM new_valid_to;
  END IF;

  WITH RECURSIVE changed_allowance AS (
    -- Creation, deletion, void/unvoid, and a price/scope/owner amendment invalidate
    -- each active row's whole effective window. A boundary-only edit changes the
    -- symmetric difference of the old and new half-open windows, so months entirely
    -- inside their common window stay fresh.
    SELECT old_legal_entity_id AS legal_entity_id,
           old_contract_id AS employment_contract_id,
           old_valid_from AS valid_from,
           old_valid_to AS valid_to
     WHERE old_contract_id IS NOT NULL
       AND old_active
       AND (TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND price_changed))
    UNION
    SELECT new_legal_entity_id, new_contract_id, new_valid_from, new_valid_to
     WHERE new_contract_id IS NOT NULL
       AND new_active
       AND (TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND price_changed))
    UNION ALL
    SELECT old_legal_entity_id, old_contract_id, old_valid_from,
           LEAST(old_valid_to, new_valid_from)
     WHERE TG_OP = 'UPDATE' AND NOT price_changed AND date_changed
       AND old_active AND new_active
       AND old_valid_from < new_valid_from
    UNION ALL
    SELECT old_legal_entity_id, old_contract_id,
           GREATEST(old_valid_from, new_valid_to), old_valid_to
     WHERE TG_OP = 'UPDATE' AND NOT price_changed AND date_changed
       AND old_active AND new_active
       AND new_valid_to IS NOT NULL
       AND (old_valid_to IS NULL OR old_valid_to > new_valid_to)
    UNION ALL
    SELECT new_legal_entity_id, new_contract_id, new_valid_from,
           LEAST(new_valid_to, old_valid_from)
     WHERE TG_OP = 'UPDATE' AND NOT price_changed AND date_changed
       AND old_active AND new_active
       AND new_valid_from < old_valid_from
    UNION ALL
    SELECT new_legal_entity_id, new_contract_id,
           GREATEST(new_valid_from, old_valid_to), new_valid_to
     WHERE TG_OP = 'UPDATE' AND NOT price_changed AND date_changed
       AND old_active AND new_active
       AND old_valid_to IS NOT NULL
       AND (new_valid_to IS NULL OR new_valid_to > old_valid_to)
  ),
  monthly_affected AS (
    SELECT DISTINCT r.id
      FROM payroll_run r
      JOIN accounting_period ap ON ap.id = r.accounting_period_id
      JOIN employment_contract ec
        ON ec.department_id = ap.department_id
       AND ec.legal_entity_id = ap.legal_entity_id
      JOIN changed_allowance a
        ON a.employment_contract_id = ec.id
       AND a.legal_entity_id = ec.legal_entity_id
     WHERE r.pay_cycle_id IS NULL
       AND r.legal_entity_id = ap.legal_entity_id
       AND r.frozen = false
       AND r.status IN ('queued', 'running', 'halted', 'completed', 'failed')
       AND ap.status <> 'closed'
       AND ec.effective_from < (date_trunc('month', to_date(trim(ap.year_month) || '-01', 'YYYY-MM-DD')) + INTERVAL '1 month')::date
       AND (ec.effective_to IS NULL OR ec.effective_to > date_trunc('month', to_date(trim(ap.year_month) || '-01', 'YYYY-MM-DD'))::date)
       AND a.valid_from < (date_trunc('month', to_date(trim(ap.year_month) || '-01', 'YYYY-MM-DD')) + INTERVAL '1 month')::date
       AND (a.valid_to IS NULL OR a.valid_to > date_trunc('month', to_date(trim(ap.year_month) || '-01', 'YYYY-MM-DD'))::date)
  ),
  cycle_bounds AS (
    SELECT c.id,
           c.legal_entity_id,
           c.period_start,
           COALESCE(
             c.period_end,
             (date_trunc('month', c.period_start) + INTERVAL '1 month - 1 day')::date
           ) AS period_end
      FROM pay_cycle c
     WHERE c.status <> 'closed'
  ),
  participant_chain AS (
    SELECT cb.id AS pay_cycle_id,
           cb.legal_entity_id,
           ec.id AS employment_contract_id,
           ec.person_id,
           ec.supersedes_contract_id,
           ARRAY[ec.id] AS path,
           cb.period_start,
           cb.period_end
      FROM cycle_bounds cb
      JOIN pay_cycle_participation pp
        ON pp.pay_cycle_id = cb.id
       AND pp.legal_entity_id = cb.legal_entity_id
      JOIN employment_contract ec
        ON ec.id = pp.employment_contract_id
       AND ec.legal_entity_id = pp.legal_entity_id
       AND ec.person_id = pp.person_id
    UNION ALL
    SELECT chain.pay_cycle_id,
           chain.legal_entity_id,
           successor.id,
           successor.person_id,
           successor.supersedes_contract_id,
           chain.path || successor.id,
           chain.period_start,
           chain.period_end
      FROM participant_chain chain
      JOIN employment_contract successor
        ON successor.supersedes_contract_id = chain.employment_contract_id
       AND successor.legal_entity_id = chain.legal_entity_id
       AND successor.person_id = chain.person_id
       AND successor.effective_from <= chain.period_end
     WHERE NOT successor.id = ANY(chain.path)
  ),
  cycle_halves AS (
    SELECT chain.pay_cycle_id,
           chain.legal_entity_id,
           chain.employment_contract_id,
           chain.person_id,
           GREATEST(chain.period_start, months.month_start::date) AS half_start,
           LEAST(chain.period_end, (months.month_start + INTERVAL '1 month - 1 day')::date) AS half_end
      FROM participant_chain chain
      CROSS JOIN LATERAL generate_series(
        date_trunc('month', chain.period_start),
        date_trunc('month', chain.period_end),
        INTERVAL '1 month'
      ) AS months(month_start)
  ),
  cycle_affected AS (
    SELECT DISTINCT r.id
      FROM payroll_run r
      JOIN cycle_bounds cb ON cb.id = r.pay_cycle_id AND cb.legal_entity_id = r.legal_entity_id
      JOIN cycle_halves half ON half.pay_cycle_id = cb.id
      JOIN employment_contract ec
        ON ec.id = half.employment_contract_id
       AND ec.legal_entity_id = half.legal_entity_id
       AND ec.person_id = half.person_id
      JOIN changed_allowance a
        ON a.employment_contract_id = ec.id
       AND a.legal_entity_id = ec.legal_entity_id
     WHERE r.accounting_period_id IS NULL
       AND r.frozen = false
       AND r.status IN ('queued', 'running', 'halted', 'completed', 'failed')
       AND ec.effective_from < (half.half_end + 1)::date
       AND (ec.effective_to IS NULL OR ec.effective_to > half.half_start)
       AND a.valid_from < (half.half_end + 1)::date
       AND (a.valid_to IS NULL OR a.valid_to > half.half_start)
  )
  UPDATE payroll_run r
     SET allowance_stale_at = COALESCE(r.allowance_stale_at, now())
    WHERE r.allowance_stale_at IS NULL
      AND r.id IN (SELECT id FROM monthly_affected UNION SELECT id FROM cycle_affected);

  RETURN NULL;
END
$$;

COMMENT ON FUNCTION payroll_allowance_freshness_lock() IS
  'G-82: serializes allowance table writes with run snapshot, compute and freeze transactions '
  'using the same transaction advisory lock as the application freshness helpers.';

COMMENT ON FUNCTION payroll_allowance_invalidate_runs() IS
  'G-82: marks overlapping monthly department runs and selected free-date cycle participant '
  'halves stale, preserving legal-entity/person/contract scope and skipping frozen or closed snapshots.';

CREATE TRIGGER contract_allowance_freshness_lock
  BEFORE INSERT OR UPDATE OR DELETE ON contract_allowance
  FOR EACH ROW EXECUTE FUNCTION payroll_allowance_freshness_lock();

CREATE TRIGGER contract_allowance_invalidate_runs
  AFTER INSERT OR UPDATE OR DELETE ON contract_allowance
  FOR EACH ROW EXECUTE FUNCTION payroll_allowance_invalidate_runs();
