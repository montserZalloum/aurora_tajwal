-- One-time read-only audit of the supplied snapshot's configured pricing inputs.
-- No payslip monetary output is used to derive expectations; no person IDs/names.
-- Execute with PGOPTIONS='-c default_transaction_read_only=on', own lane DB only.
SELECT jsonb_pretty(jsonb_build_object(
  'capturedAt', now(), 'database', current_database(),
  'period', '2026-07', 'provenance', 'Configured input audit, before first P-2; not workbook equality',
  'people', (SELECT jsonb_agg(x ORDER BY x->>'alias') FROM (
    SELECT jsonb_build_object(
      'alias', coalesce(substring(p.name_ar from 'E[0-9]{2}'), substring(p.name_en from 'E[0-9]{2}')),
      'hireDate', p.hire_date, 'ssEnrolled', p.ss_enrolled,
      'ssEnrolledFrom',p.ss_enrolled_from, 'ssRegisteredWage',p.ss_registered_wage,
      'contracts', (SELECT jsonb_agg(jsonb_build_object(
        'attendanceType',c.attendance_type,'payRateKind',c.pay_rate_kind,'payRate',c.pay_rate,
        'from',c.effective_from,'to',c.effective_to,'overtimeEligible',c.overtime_eligible,
        'roster', (SELECT jsonb_agg(jsonb_build_object('face',rp.face,'requiredSeconds',rp.required_seconds,
          'rosterSeconds',rp.roster_seconds,'employedDays',rp.employed_days))
          FROM rostering_projection rp WHERE rp.employment_contract_id=c.id AND rp.period='2026-07'),
        'classified', (SELECT jsonb_build_object('days',count(*),
          'actualSeconds',coalesce(sum(dc.actual_seconds),0),'basicSeconds',coalesce(sum(dc.basic_seconds),0),
          'otSeconds',coalesce(sum(dc.overtime_seconds),0),'authorizedOtSeconds',coalesce(sum(dc.authorised_overtime_seconds),0),
          'unauthorizedOtSeconds',coalesce(sum(dc.unauthorised_overtime_seconds),0),
          'restSeconds',coalesce(sum(dc.rest_day_seconds),0),'holidaySeconds',coalesce(sum(dc.holiday_seconds),0),
          'workedDays',count(*) FILTER (WHERE dc.qualifies_as_worked_day),
          'basicPositiveDays',count(*) FILTER (WHERE dc.basic_seconds>0))
          FROM day_classification dc WHERE dc.employment_contract_id=c.id
            AND dc.entry_date>='2026-07-01' AND dc.entry_date<'2026-08-01'),
        'allowances', (SELECT coalesce(jsonb_agg(jsonb_build_object('scope',ca.scope,'amount',ca.amount,
          'kind',at.kind,'prorated',at.prorated,'from',ca.valid_from,'to',ca.valid_to)), '[]'::jsonb)
          FROM contract_allowance ca JOIN allowance_type at ON at.id=ca.allowance_type_id
          WHERE ca.employment_contract_id=c.id),
        'leave', (SELECT coalesce(jsonb_agg(jsonb_build_object('kind',lt.kind,'from',lr.from_date,'to',lr.to_date,
          'days',lr.days,'status',lr.status,'cappedAtBalance',lr.capped_at_balance,'tierApplied',lr.tier_applied)), '[]'::jsonb)
          FROM leave_request lr JOIN leave_type lt ON lt.id=lr.leave_type_id
          WHERE lr.employment_contract_id=c.id AND lr.from_date<'2026-08-01' AND lr.to_date>='2026-07-01')
      )) FROM employment_contract c WHERE c.person_id=p.id AND c.status='active'
          AND c.effective_from<'2026-08-01' AND (c.effective_to IS NULL OR c.effective_to>='2026-07-01')),
      'julyInstalments', (SELECT coalesce(jsonb_agg(jsonb_build_object('amount',ai.amount,'sequence',ai.sequence,
        'advanceStatus',a.status,'recoveryStatus',a.recovery_status,'cancelled',ai.cancelled_at IS NOT NULL,
        'posted',ai.posted_payslip_line_id IS NOT NULL)), '[]'::jsonb)
        FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id
        WHERE a.person_id=p.id AND ai.due_period='2026-07')
    ) AS x FROM person p WHERE EXISTS (SELECT 1 FROM employment_contract ec
      WHERE ec.person_id=p.id AND ec.status='active' AND ec.effective_from<'2026-08-01'
      AND (ec.effective_to IS NULL OR ec.effective_to>='2026-07-01'))
  ) s),
  'activeRules', (SELECT jsonb_agg(jsonb_build_object('kind',r.kind,'template',r.template_id,
    'priority',r.priority,'scopeLevel',r.scope_level,'targeting',r.targeting,'parameters',r.parameters)
    ORDER BY r.kind,r.priority) FROM rule r JOIN rule_set rs ON rs.id=r.rule_set_id
    WHERE rs.status='active' AND r.archived_at IS NULL)
)) WHERE current_database()='tajwal_qa_gx_b1';
