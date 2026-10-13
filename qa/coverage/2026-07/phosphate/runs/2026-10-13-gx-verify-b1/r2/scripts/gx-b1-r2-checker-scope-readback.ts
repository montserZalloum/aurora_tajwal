import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b1r2') throw new Error('R2 role readback requires the guarded QB1 R2 database.')

const result = readonlyQuery(`
  WITH july_scope AS MATERIALIZED (
    SELECT DISTINCT ec.legal_entity_id, ec.site_id
      FROM public.employment_contract ec
     WHERE ec.status = 'active'
       AND ec.effective_from <= DATE '2026-07-31'
       AND (ec.effective_to IS NULL OR ec.effective_to > DATE '2026-07-01')
  ), actors AS MATERIALIZED (
    SELECT ua.login, ua.id, ua.legal_entity_id, ua.status,
           r.code AS role_code
      FROM public.user_account ua
      LEFT JOIN LATERAL (
        SELECT role.code
          FROM public.user_role ur
          JOIN public.role ON role.id = ur.role_id
         WHERE ur.user_account_id = ua.id
           AND ur.withdrawn_at IS NULL
           AND ur.valid_from <= CURRENT_DATE
           AND (ur.valid_to IS NULL OR CURRENT_DATE < ur.valid_to)
         ORDER BY ur.valid_from DESC
         LIMIT 1
      ) r ON TRUE
     WHERE ua.login IN ('U-133', 'QA-GX-QB1-HR', 'U-140')
  ), facts AS (
    SELECT a.login,
           a.status = 'active' AS active,
           a.role_code,
           EXISTS (
             SELECT 1 FROM public.data_scope ds
              WHERE ds.user_account_id = a.id AND ds.withdrawn_at IS NULL
                AND ds.scope_kind = 'legal_entity' AND ds.scope_ref = a.legal_entity_id
                AND ds.valid_from <= CURRENT_DATE
                AND (ds.valid_to IS NULL OR CURRENT_DATE < ds.valid_to)
           ) AS matching_legal_entity_scope,
           EXISTS (
             SELECT 1 FROM public.data_scope ds
             JOIN july_scope js ON js.site_id = ds.scope_ref
              WHERE ds.user_account_id = a.id AND ds.withdrawn_at IS NULL
                AND ds.scope_kind = 'site' AND ds.valid_from <= CURRENT_DATE
                AND (ds.valid_to IS NULL OR CURRENT_DATE < ds.valid_to)
           ) AS cohort_site_scope,
           EXISTS (
             SELECT 1 FROM public.role_permission rp
             JOIN public.permission p ON p.id = rp.permission_id
             WHERE rp.role_id = (SELECT role.id FROM public.role WHERE role.code = a.role_code)
               AND p.code = 'payroll.settlement_component.write'
           ) AS component_write,
           EXISTS (
             SELECT 1 FROM public.role_permission rp
             JOIN public.permission p ON p.id = rp.permission_id
             WHERE rp.role_id = (SELECT role.id FROM public.role WHERE role.code = a.role_code)
               AND p.code = 'payroll.override.approve'
           ) AS override_approve
      FROM actors a
  )
  SELECT json_build_object(
    'database', current_database(),
    'actors', COALESCE(json_agg(json_build_object(
      'actor', CASE login WHEN 'U-133' THEN 'U-133' WHEN 'U-140' THEN 'U-140' ELSE 'QA-GX-QB1-HR' END,
      'active', active,
      'role', role_code,
      'matchingLegalEntityScope', matching_legal_entity_scope,
      'cohortSiteScope', cohort_site_scope,
      'componentWrite', component_write,
      'overrideApprove', override_approve
    ) ORDER BY login), '[]'::json)
  )::text
  FROM facts
`, { name: 'gx-b1-r2-checker-scope-readback', config })

if (!result.result) throw new Error('R2 checker-scope query returned no result.')
const parsed = JSON.parse(result.result) as { database: string; actors: Array<Record<string, unknown>> }
if (parsed.database !== config.expectedDb) throw new Error('R2 checker-scope query reached an unexpected database.')
const runDir = config.runDir
const output = {
  ...parsed,
  sqlReadbackArtifact: path.relative(runDir, result.path),
  capturedAt: new Date().toISOString(),
}
mkdirSync(path.join(runDir, 'data'), { recursive: true })
writeFileSync(path.join(runDir, 'data', 'gx-b1-r2-checker-scope-readback.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
