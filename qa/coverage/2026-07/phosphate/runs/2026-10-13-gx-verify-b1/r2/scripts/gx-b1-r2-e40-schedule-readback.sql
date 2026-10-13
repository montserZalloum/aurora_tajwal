BEGIN READ ONLY;
SELECT 1 / (current_database() IN ('tajwal_qa_gx_b1_snap_final','tajwal_qa_gx_b1r2'))::integer AS exact_database_guard;
SELECT json_build_object('database',current_database(),'alias','E40','installments',
  (SELECT json_agg(json_build_object('advanceId',ai.advance_id,'sequence',ai.sequence,
    'duePeriod',ai.due_period,'amount',ai.amount::text,'migrationPosted',ai.migration_posted,
    'postedLineId',ai.posted_payslip_line_id,'pointedRunId',r.id,'pointedRunKind',r.version_kind,
    'pointedRunSequence',r.sequence,'pointedRunFrozen',r.frozen,'pointedPeriod',ap.year_month)
    ORDER BY ai.due_period,ai.sequence)
  FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id
  JOIN person owner ON owner.id=a.person_id
  LEFT JOIN payslip_line pl ON pl.id=ai.posted_payslip_line_id
  LEFT JOIN payslip ps ON ps.id=pl.payslip_id LEFT JOIN payroll_run r ON r.id=ps.payroll_run_id
  LEFT JOIN accounting_period ap ON ap.id=r.accounting_period_id
  WHERE owner.name_ar='موظف اختبار E40' AND ai.due_period IN ('2026-07','2026-08'))
)::text;
ROLLBACK;
