BEGIN READ ONLY;
WITH latest AS (
 SELECT pr.* FROM payroll_run pr JOIN user_account u ON u.id=pr.computed_by
 WHERE u.login='QA-B2-PAYROLL' AND pr.version_kind='audit' ORDER BY pr.started_at DESC LIMIT 1
), people AS (
 SELECT id, substring(name_ar from 'E[0-9]{2}') AS alias FROM person
 WHERE created_at <= '2026-10-13T13:58:38.998229+00:00' AND name_ar ~ 'E[0-9]{2}'
), money_values AS (
 SELECT p.alias, count(ps.id) AS slip_count, array_agg(DISTINCT ps.status) FILTER (WHERE ps.id IS NOT NULL) AS statuses,
 CASE WHEN count(ps.id)>0 AND bool_and(ps.status IN ('computed','approved','settled')) THEN sum(ps.net)::text ELSE NULL END AS system_net,
 sum(ps.gross)::text AS contract_gross, sum(ps.deductions)::text AS contract_deductions,
 (SELECT json_agg(json_build_object('kind',q.line_type,'amount',q.amount_sum,'seconds',q.seconds_sum)) FROM (
   SELECT pl.line_type,sum(pl.amount)::text AS amount_sum,sum(pl.quantity_seconds) AS seconds_sum
   FROM payslip_line pl JOIN payslip s ON s.id=pl.payslip_id JOIN latest l ON l.id=s.payroll_run_id
   WHERE s.person_id=p.id GROUP BY pl.line_type
 ) q) AS lines
 FROM people p LEFT JOIN payslip ps ON ps.person_id=p.id AND ps.payroll_run_id=(SELECT id FROM latest)
 GROUP BY p.id,p.alias
)
SELECT json_build_object('database',current_database(),'capturedAt',now(),
 'activeRuleEffective',(SELECT min(effective_from) FROM rule_set WHERE status='active'),
 'run',(SELECT json_build_object('sequence',sequence,'status',status,'ruleSetVersion',rule_set_version,'progressDone',progress_done,'progressTotal',progress_total,'haltCount',jsonb_array_length(halt_reasons),'actor','QA-B2-PAYROLL') FROM latest),
 'values',(SELECT json_agg(json_build_object('alias',alias,'slipCount',slip_count,'statuses',statuses,'systemNetBeforeSettlement',system_net,'contractGross',contract_gross,'contractDeductions',contract_deductions,'lines',lines,'excelEqualityExcluded',alias IN ('E04','E05','E20','E25','E37','E39'),'ownerQuestionNoVerdict',alias IN ('E27','E18','E12')) ORDER BY alias) FROM money_values));
ROLLBACK;
