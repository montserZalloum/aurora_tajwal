-- Independent payroll oracle inputs only. Run against the immutable pre-P2 QB1 snapshot.
-- No payslip/run/settlement tables are read. No person or contract IDs/names are emitted.
-- Example:
--   PGOPTIONS='-c default_transaction_read_only=on' psql "$SNAPSHOT_DSN" -X -v ON_ERROR_STOP=1 -f this-file
WITH target AS MATERIALIZED (
  SELECT p.id AS person_id,
         coalesce(substring(p.name_ar from 'E[0-9]{2}'), substring(p.name_en from 'E[0-9]{2}')) AS alias,
         p.hire_date,
         p.ss_enrolled,
         p.ss_enrolled_from,
         p.ss_registered_wage,
         c.id AS contract_id,
         c.attendance_type,
         c.pay_rate_kind,
         c.pay_rate,
         c.effective_from,
         c.effective_to,
         c.overtime_eligible
    FROM person p
    JOIN employment_contract c ON c.person_id=p.id
   WHERE coalesce(substring(p.name_ar from 'E[0-9]{2}'), substring(p.name_en from 'E[0-9]{2}'))
           = ANY(ARRAY['E04','E05','E12','E16','E18','E20','E25','E27','E37','E39','E40'])
     AND c.site_id='01M4KNA4WYMXDANX13CJ1AN29N'
     AND c.status='active'
     AND c.effective_from<'2026-08-01'::date
     AND (c.effective_to IS NULL OR c.effective_to>='2026-07-01'::date)
)
SELECT jsonb_pretty(jsonb_build_object(
  'database', current_database(),
  'capturedAt', now(),
  'month', '2026-07',
  'provenance', 'Immutable QB1 pre-P2 source inputs; raw day classifications plus dated roster, allowance and advance inputs. No payroll outputs read.',
  'people', (
    SELECT coalesce(jsonb_agg(person_json ORDER BY alias), '[]'::jsonb)
      FROM (
        SELECT t.alias,
               jsonb_build_object(
                 'alias', t.alias,
                 'hireDate', t.hire_date,
                 'ssEnrolled', t.ss_enrolled,
                 'ssEnrolledFrom', t.ss_enrolled_from,
                 'ssRegisteredWage', t.ss_registered_wage::text,
                 'contract', jsonb_build_object(
                   'attendanceType', t.attendance_type,
                   'payRateKind', t.pay_rate_kind,
                   'payRate', t.pay_rate::text,
                   'effectiveFrom', t.effective_from,
                   'effectiveTo', t.effective_to,
                   'overtimeEligible', t.overtime_eligible,
                   'payrollRequiredSeconds', (
                     SELECT rp.required_seconds::text
                       FROM rostering_projection rp
                      WHERE rp.employment_contract_id=t.contract_id
                        AND rp.period='2026-07'
                        AND rp.face='payroll'
                      LIMIT 1
                   ),
                   'days', (
                     SELECT coalesce(jsonb_agg(jsonb_build_object(
                       'date', d.day_date,
                       'rosterDayKind', ro.day_kind,
                       'patternSeconds', coalesce(ro.seconds,0),
                       'hasRecord', dc.attendance_record_id IS NOT NULL,
                       'qualifiesAsWorkedDay', coalesce(dc.qualifies_as_worked_day,false),
                       'actualSeconds', coalesce(dc.actual_seconds,0),
                       'basicSeconds', coalesce(dc.basic_seconds,0),
                       'restDaySeconds', coalesce(dc.rest_day_seconds,0),
                       'holidaySeconds', coalesce(dc.holiday_seconds,0),
                       'unauthorisedOvertimeSeconds', coalesce(dc.unauthorised_overtime_seconds,0),
                       'classificationRuleSetVersion', dc.rule_set_version,
                       'classifierVersion', dc.classifier_version,
                       'classificationSource', dc.classification_source,
                       'approvedLeaveCountsTowardRest', coalesce(lv.counts_toward_rest_week,false)
                     ) ORDER BY d.day_date), '[]'::jsonb)
                       FROM generate_series(
                         greatest(t.effective_from,'2026-07-01'::date),
                         least(coalesce(t.effective_to-1,'2026-07-31'::date),'2026-07-31'::date),
                         interval '1 day'
                       ) AS d(day_date)
                       LEFT JOIN LATERAL (
                         SELECT pd.day_kind, pd.seconds
                           FROM pattern_assignment pa
                           JOIN pattern_day pd ON pd.roster_pattern_id=pa.roster_pattern_id
                                                AND pd.date=d.day_date::date
                          WHERE pa.employment_contract_id=t.contract_id
                            AND pa.valid_from<=d.day_date::date
                            AND (pa.valid_to IS NULL OR pa.valid_to>d.day_date::date)
                          ORDER BY pa.valid_from DESC
                          LIMIT 1
                       ) ro ON true
                       LEFT JOIN LATERAL (
                         SELECT dc0.attendance_record_id, dc0.qualifies_as_worked_day,
                                dc0.actual_seconds, dc0.basic_seconds, dc0.rest_day_seconds,
                                dc0.holiday_seconds, dc0.unauthorised_overtime_seconds,
                                dc0.rule_set_version, dc0.classifier_version,
                                dc0.classification_source
                           FROM day_classification dc0
                          WHERE dc0.employment_contract_id=t.contract_id
                            AND dc0.entry_date=d.day_date::date
                          ORDER BY dc0.computed_at DESC
                          LIMIT 1
                       ) dc ON true
                       LEFT JOIN LATERAL (
                         SELECT lr.counts_toward_rest_week
                           FROM leave_request lr
                          WHERE lr.employment_contract_id=t.contract_id
                            AND lr.status='approved'
                            AND lr.from_date<=d.day_date::date
                            AND lr.to_date>=d.day_date::date
                          ORDER BY lr.decided_at DESC NULLS LAST
                          LIMIT 1
                       ) lv ON true
                   ),
                 'leaveRequests', (
                   SELECT coalesce(jsonb_agg(jsonb_build_object(
                     'from', lr.from_date, 'to', lr.to_date, 'days', lr.days,
                     'status', lr.status, 'countsTowardRestWeek', lr.counts_toward_rest_week
                   ) ORDER BY lr.from_date), '[]'::jsonb)
                     FROM leave_request lr
                    WHERE lr.employment_contract_id=t.contract_id
                      AND lr.from_date<'2026-08-01'::date
                      AND lr.to_date>='2026-07-01'::date
                 ),
                 'personalAndOtherAllowanceWindows', (
                   SELECT coalesce(jsonb_agg(jsonb_build_object(
                     'scope', ca.scope,
                     'amount', ca.amount::text,
                     'validFrom', ca.valid_from,
                     'validTo', ca.valid_to,
                     'allowanceTypeIdPresent', ca.allowance_type_id IS NOT NULL
                   ) ORDER BY ca.valid_from, ca.scope), '[]'::jsonb)
                     FROM contract_allowance ca
                     JOIN employment_contract ac ON ac.id=ca.employment_contract_id
                    WHERE ac.person_id=t.person_id
                      AND ca.valid_from<='2026-07-31'::date
                      AND (ca.valid_to IS NULL OR ca.valid_to>'2026-07-01'::date)
                 ),
                 'julyAdvanceInstallments', (
                   SELECT coalesce(jsonb_agg(jsonb_build_object(
                     'amount', ai.amount::text,
                     'sequence', ai.sequence,
                     'duePeriod', ai.due_period,
                     'cancelled', ai.cancelled_at IS NOT NULL,
                     'posted', ai.posted_payslip_line_id IS NOT NULL,
                     'advanceStatus', a.status,
                     'recoveryStatus', a.recovery_status
                   ) ORDER BY ai.sequence), '[]'::jsonb)
                     FROM advance_installment ai
                     JOIN advance a ON a.id=ai.advance_id
                    WHERE a.person_id=t.person_id AND ai.due_period='2026-07'
                 )
               )
               ) AS person_json
          FROM target t
      ) people_rows
  ),
  'activeRuleInputs', (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'kind', r.kind, 'priority', r.priority, 'scopeLevel', r.scope_level,
      'targeting', r.targeting, 'parameters', r.parameters
    ) ORDER BY r.kind, r.priority), '[]'::jsonb)
      FROM rule r
      JOIN rule_set rs ON rs.id=r.rule_set_id
     WHERE rs.status='active'
       AND r.archived_at IS NULL
       AND r.kind IN ('pay_model','rest_day_multiplier','rest_proration','ot_authorization','ss_policy','ss_allocation','income_tax')
  )
)) AS independent_source_inputs;
