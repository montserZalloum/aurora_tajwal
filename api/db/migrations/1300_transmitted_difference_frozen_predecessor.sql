-- G-82: find the latest marked frozen payment sequence, even when computed or failed
-- sequences were allocated between it and the fresh successor.
-- A linked P-7 component is copied with each run version. Keep one link per payslip while
-- allowing the immutable historical copies to retain their common difference reference.
DROP INDEX IF EXISTS payslip_line_one_transmitted_difference_link;
CREATE UNIQUE INDEX payslip_line_one_transmitted_difference_link
  ON payslip_line (payroll_transmitted_difference_id)
  WHERE payroll_transmitted_difference_id IS NOT NULL
    AND adjustment_status IS DISTINCT FROM 'cancelled'
    AND adjustment_id = id;
CREATE UNIQUE INDEX payslip_line_one_transmitted_difference_link_per_version
  ON payslip_line (payroll_transmitted_difference_id, payslip_id)
  WHERE payroll_transmitted_difference_id IS NOT NULL
    AND adjustment_status IS DISTINCT FROM 'cancelled';

CREATE OR REPLACE FUNCTION payroll_transmitted_difference_state_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payroll_transmitted_difference is retained history' USING ERRCODE = 'P5004';
  END IF;
  -- Identity merges repoint the person key on retained money history. This is the only
  -- source-column update permitted; state transitions and every other source value remain
  -- guarded by the original checks below.
  IF NEW.person_id IS DISTINCT FROM OLD.person_id
     AND (to_jsonb(NEW) - 'person_id') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'person_id') THEN
    RETURN NEW;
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

COMMENT ON FUNCTION payroll_transmitted_difference_state_guard() IS
  '1297/1300: retained money history only permits state transitions, plus a person_id-only repoint by identity merge.';

CREATE OR REPLACE FUNCTION payroll_create_transmitted_differences_for_run(p_run_id TEXT)
RETURNS SETOF TEXT LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  effective_actor TEXT;
  recorded_event_count INTEGER;
BEGIN
  effective_actor := NULLIF(current_setting('tajwal.payroll_input_actor_id', true), '');

  WITH successor AS MATERIALIZED (
    SELECT r.id, r.legal_entity_id, r.accounting_period_id, r.pay_cycle_id, r.sequence
      FROM payroll_run r
     WHERE r.id = p_run_id AND r.version_kind = 'payment'
       AND r.status = 'frozen' AND r.frozen = true AND r.input_change_at IS NULL
  ), predecessor AS MATERIALIZED (
    SELECT s.id AS successor_run_id, previous.id AS previous_run_id
      FROM successor s
      JOIN LATERAL (
        SELECT prior.id
          FROM payroll_run prior
         WHERE prior.legal_entity_id = s.legal_entity_id
           AND prior.accounting_period_id IS NOT DISTINCT FROM s.accounting_period_id
           AND prior.pay_cycle_id IS NOT DISTINCT FROM s.pay_cycle_id
           AND prior.version_kind = 'payment'
           AND prior.status = 'frozen' AND prior.frozen = true
           AND prior.input_change_at IS NOT NULL
           AND prior.sequence < s.sequence
         ORDER BY prior.sequence DESC, prior.id DESC
         LIMIT 1
      ) previous ON true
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
    SELECT linked.old_settlement_id, linked.accounting_period_id, linked.pay_cycle_id,
           linked.period_ref,
           sum(linked.signed_delta)::NUMERIC(18,4) AS amount
      FROM (
        SELECT DISTINCT difference.id, difference.old_settlement_id,
               difference.accounting_period_id, difference.pay_cycle_id,
               difference.period_ref, difference.signed_delta
          FROM payroll_transmitted_difference difference
          JOIN payslip_line component
            ON component.payroll_transmitted_difference_id = difference.id
           AND component.adjustment_status IS DISTINCT FROM 'cancelled'
         WHERE difference.status = 'acknowledged'
      ) linked
     GROUP BY linked.old_settlement_id, linked.accounting_period_id,
              linked.pay_cycle_id, linked.period_ref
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
