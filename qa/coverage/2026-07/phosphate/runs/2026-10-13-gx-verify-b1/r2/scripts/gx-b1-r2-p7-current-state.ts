import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b1r2') throw new Error('R2 P-7 state readback requires the guarded QB1 R2 database.')

const result = readonlyQuery(`
  WITH latest AS (
    SELECT DISTINCT ON (p.person_id) p.person_id, p.payroll_run_id
      FROM public.payslip p
      JOIN public.payroll_run r ON r.id = p.payroll_run_id
     WHERE p.period_ref = '2026-07'
     ORDER BY p.person_id, r.started_at DESC, r.id DESC
  )
  SELECT json_build_object(
    'database', current_database(),
    'components', COALESCE(json_agg(json_build_object(
      'alias', CASE WHEN p.name_ar LIKE '%E20%' THEN 'E20' WHEN p.name_ar LIKE '%E25%' THEN 'E25' ELSE 'unknown' END,
      'category', sc.name_ar,
      'amount', pl.amount::text,
      'status', pl.adjustment_status,
      'requestAmount', pl.adjustment_request->>'amount',
      'requestTargetPeriod', pl.adjustment_request->>'target_period',
      'requestReasonPresent', length(trim(pl.adjustment_request->>'reason')) >= 3,
      'proposedBy', CASE proposer.login
        WHEN 'QA-GX-QB1-HR' THEN 'QA-GX-QB1-HR'
        WHEN 'QA-GX-QB1-PAYROLL' THEN 'QA-GX-QB1-PAYROLL'
        ELSE 'other-role'
      END,
      'approvedBy', CASE approver.login
        WHEN 'QA-GX-QB1-HR' THEN 'QA-GX-QB1-HR'
        WHEN 'QA-GX-QB1-PAYROLL' THEN 'QA-GX-QB1-PAYROLL'
        WHEN 'U-133' THEN 'U-133'
        WHEN 'U-140' THEN 'U-140'
        ELSE NULL
      END,
      'runIdMatchesLatest', latest.payroll_run_id = ps.payroll_run_id
    ) ORDER BY p.name_ar, sc.name_ar), '[]'::json)
  )::text
    FROM public.payslip_line pl
    JOIN public.payslip ps ON ps.id = pl.payslip_id
    JOIN public.person p ON p.id = ps.person_id
    JOIN latest ON latest.person_id = ps.person_id AND latest.payroll_run_id = ps.payroll_run_id
    LEFT JOIN public.settlement_category sc ON sc.id = pl.settlement_category_id
    LEFT JOIN public.user_account proposer ON proposer.id = pl.adjustment_proposed_by
    LEFT JOIN public.user_account approver ON approver.id = pl.adjustment_approved_by
   WHERE ps.period_ref = '2026-07'
     AND (p.name_ar LIKE '%E20%' OR p.name_ar LIKE '%E25%')
     AND pl.line_type = 'settlement_component'
`, { name: 'gx-b1-r2-p7-current-state', config })

if (!result.result) throw new Error('R2 P-7 state query returned no result.')
const parsed = JSON.parse(result.result) as { database: string; components: Array<Record<string, unknown>> }
if (parsed.database !== config.expectedDb) throw new Error('R2 P-7 state query reached an unexpected database.')
const output = { ...parsed, sqlReadbackArtifact: path.relative(config.runDir, result.path), capturedAt: new Date().toISOString() }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true })
writeFileSync(path.join(config.runDir, 'data', 'gx-b1-r2-p7-current-state.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
