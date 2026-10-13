BEGIN READ ONLY;
WITH cohort_contracts AS MATERIALIZED (
  SELECT DISTINCT ec.id, ec.legal_entity_id, ec.site_id, s.client_id
    FROM public.employment_contract ec
    JOIN public.site s ON s.id = ec.site_id
   WHERE ec.status = 'active'
     AND ec.effective_from <= DATE '2026-07-31'
     AND (ec.effective_to IS NULL OR ec.effective_to > DATE '2026-07-01')
), coverage AS (
  SELECT *
    FROM public.classification_coverage(
      (SELECT array_agg(id) FROM cohort_contracts),
      DATE '2026-07-01', DATE '2026-07-31'
    )
), actors AS MATERIALIZED (
  SELECT CASE ua.login
           WHEN 'QA-GX-QB1-PAYROLL' THEN 'payroll'
           WHEN 'QA-GX-QB1-HR' THEN 'hr'
           WHEN 'U-140' THEN 'project_manager'
         END AS actor,
         ua.id, ua.legal_entity_id, ua.status,
         active_role.code AS role_code
    FROM public.user_account ua
    LEFT JOIN LATERAL (
      SELECT r.code
        FROM public.user_role ur
        JOIN public.role r ON r.id = ur.role_id
       WHERE ur.user_account_id = ua.id
         AND ur.withdrawn_at IS NULL
         AND ur.valid_from <= CURRENT_DATE
         AND (ur.valid_to IS NULL OR CURRENT_DATE < ur.valid_to)
       ORDER BY ur.valid_from DESC
       LIMIT 1
    ) active_role ON TRUE
   WHERE ua.login IN ('QA-GX-QB1-PAYROLL', 'QA-GX-QB1-HR', 'U-140')
), actor_evidence AS (
  SELECT a.actor, a.role_code, a.status = 'active' AS active,
         EXISTS (
           SELECT 1 FROM public.data_scope ds
            WHERE ds.user_account_id = a.id AND ds.withdrawn_at IS NULL
              AND ds.scope_kind = 'legal_entity' AND ds.scope_ref = a.legal_entity_id
              AND ds.valid_from <= CURRENT_DATE
              AND (ds.valid_to IS NULL OR CURRENT_DATE < ds.valid_to)
         ) AS legal_entity_scope,
         EXISTS (
           SELECT 1 FROM public.data_scope ds
           JOIN cohort_contracts cc ON ds.scope_ref = cc.client_id
            WHERE ds.user_account_id = a.id AND ds.withdrawn_at IS NULL
              AND ds.scope_kind = 'client' AND ds.valid_from <= CURRENT_DATE
              AND (ds.valid_to IS NULL OR CURRENT_DATE < ds.valid_to)
         ) AS cohort_client_scope,
         EXISTS (
           SELECT 1 FROM public.data_scope ds
           JOIN cohort_contracts cc ON ds.scope_ref = cc.site_id
            WHERE ds.user_account_id = a.id AND ds.withdrawn_at IS NULL
              AND ds.scope_kind = 'site' AND ds.valid_from <= CURRENT_DATE
              AND (ds.valid_to IS NULL OR CURRENT_DATE < ds.valid_to)
         ) AS cohort_site_scope,
         jsonb_build_object(
           'runCompute', EXISTS (SELECT 1 FROM public.role_permission rp JOIN public.permission p ON p.id = rp.permission_id WHERE rp.role_id = (SELECT id FROM public.role WHERE code = a.role_code) AND p.code = 'payroll.run.compute'),
           'runFreeze', EXISTS (SELECT 1 FROM public.role_permission rp JOIN public.permission p ON p.id = rp.permission_id WHERE rp.role_id = (SELECT id FROM public.role WHERE code = a.role_code) AND p.code = 'payroll.run.freeze'),
           'componentWrite', EXISTS (SELECT 1 FROM public.role_permission rp JOIN public.permission p ON p.id = rp.permission_id WHERE rp.role_id = (SELECT id FROM public.role WHERE code = a.role_code) AND p.code = 'payroll.settlement_component.write'),
           'overrideApprove', EXISTS (SELECT 1 FROM public.role_permission rp JOIN public.permission p ON p.id = rp.permission_id WHERE rp.role_id = (SELECT id FROM public.role WHERE code = a.role_code) AND p.code = 'payroll.override.approve'),
           'closePropose', EXISTS (SELECT 1 FROM public.role_permission rp JOIN public.permission p ON p.id = rp.permission_id WHERE rp.role_id = (SELECT id FROM public.role WHERE code = a.role_code) AND p.code = 'payroll.period.propose_close'),
           'closeApprove', EXISTS (SELECT 1 FROM public.role_permission rp JOIN public.permission p ON p.id = rp.permission_id WHERE rp.role_id = (SELECT id FROM public.role WHERE code = a.role_code) AND p.code = 'payroll.period.approve_close'),
           'periodReopen', EXISTS (SELECT 1 FROM public.role_permission rp JOIN public.permission p ON p.id = rp.permission_id WHERE rp.role_id = (SELECT id FROM public.role WHERE code = a.role_code) AND p.code = 'payroll.period.reopen')
         ) AS permissions
    FROM actors a
)
SELECT jsonb_build_object(
  'database', current_database(),
  'migration1282Installed', to_regprocedure('public.classification_coverage_facts(text[],date,date)') IS NOT NULL,
  'coverage', (SELECT jsonb_build_object(
    'contracts', count(*), 'records', coalesce(sum(records),0),
    'classified', coalesce(sum(classified),0), 'missing', coalesce(sum(missing),0),
    'stale', coalesce(sum(stale),0), 'halted', coalesce(sum(halted),0),
    'clientFinalPreserved', coalesce(sum(client_final_preserved),0)
  ) FROM coverage),
  'actors', (SELECT coalesce(jsonb_agg(jsonb_build_object(
    'actor', actor, 'role', role_code, 'active', active,
    'legalEntityScope', legal_entity_scope,
    'cohortClientScope', cohort_client_scope,
    'cohortSiteScope', cohort_site_scope,
    'permissions', permissions
  ) ORDER BY actor), '[]'::jsonb) FROM actor_evidence)
)::text;
ROLLBACK;
