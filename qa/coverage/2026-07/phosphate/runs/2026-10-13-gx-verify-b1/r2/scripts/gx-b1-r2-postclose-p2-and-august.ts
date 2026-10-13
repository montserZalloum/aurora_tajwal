import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { ProductError, HarnessError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/errors.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b1r2') throw new Error('Post-close P-2 probes require the guarded QB1 R2 clone.')
const runDir = config.runDir
const parentDir = path.resolve(runDir, '..')
const org = JSON.parse(readFileSync(path.join(parentDir, 'data/qa-org.json'), 'utf8')) as { departmentId: string }
assert.match(org.departmentId, /^[A-Za-z0-9_-]{8,64}$/)
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-GX-QB1-PAYROLL' })
const results: Record<string, unknown> = {}
let finalReadback: Record<string, unknown> | null = null
let sqlArtifact: string | null = null
try {
  const page = await loginAs(context, 'QA-GX-QB1-PAYROLL', config)
  for (const month of ['2026-07', '2026-08']) {
    const key = month === '2026-07' ? 'GX-B1-R2-P2-postclose-July' : 'GX-B1-R2-P2-August-target-period'
    try {
      const selected = await p2.selectPeriod(page, { month, scope: org.departmentId }, {
        config, evidence: 'shot', evidenceKey: `${key}-selected`,
      })
      try {
        const run = await p2.runPayroll(page, { month, scope: org.departmentId, stage: 'audit' }, {
          config, evidence: 'shot', evidenceKey: `${key}-audit-attempt`,
        })
        results[month] = {
          selection: { available: true, value: selected.value },
          outcome: 'run-created',
          runId: run.id || null,
          sequence: run.sequence ?? null,
          status: run.status,
          haltCount: run.halts.length,
        }
      } catch (error) {
        if (error instanceof ProductError) {
          const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
          const nested = payload.error && typeof payload.error === 'object' ? payload.error as Record<string, unknown> : {}
          const details = payload.details && typeof payload.details === 'object' ? payload.details as Record<string, unknown> : {}
          results[month] = {
            selection: { available: true, value: selected.value },
            outcome: 'product-refusal',
            httpStatus: error.status ?? null,
            code: payload.code ?? nested.code ?? null,
            stale: details.stale ?? null,
            missing: details.missing ?? null,
            halted: details.halted ?? null,
            unassessed: details.unassessed_days ?? details.unassessedDays ?? null,
          }
        } else if (error instanceof HarnessError) {
          results[month] = { selection: { available: true, value: selected.value }, outcome: 'ui-action-did-not-reach-api', harnessKind: error.kind }
        } else {
          results[month] = { selection: { available: true, value: selected.value }, outcome: 'unexpected-error', errorName: error instanceof Error ? error.name : 'unknown' }
        }
      }
    } catch (error) {
      if (error instanceof ProductError) {
        const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
        results[month] = { outcome: 'period-selection-refusal', errorKind: error.kind, code: payload.code ?? null }
      } else if (error instanceof HarnessError) results[month] = { outcome: 'period-selection-harness-limit', harnessKind: error.kind }
      else results[month] = { outcome: 'unexpected-error', errorName: error instanceof Error ? error.name : 'unknown' }
    }
  }

  const sql = readonlyQuery(`
    SELECT json_build_object(
      'database', current_database(),
      'periods', COALESCE((SELECT json_agg(json_build_object('month',year_month,'status',status,'snapshotRunId',snapshot_run_id,'reopenedCount',reopened_count) ORDER BY year_month)
        FROM accounting_period WHERE year_month IN ('2026-07','2026-08')), '[]'::json),
      'runs', COALESCE((SELECT json_agg(json_build_object('month',ap.year_month,'id',r.id,'kind',r.version_kind,'sequence',r.sequence,'status',r.status,'frozen',r.frozen) ORDER BY ap.year_month,r.started_at,r.id)
        FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month IN ('2026-07','2026-08')), '[]'::json),
      'runCount', (SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month IN ('2026-07','2026-08'))
    )::text
  `, { name: 'gx-b1-r2-postclose-july-august-run-readback', config })
  if (!sql.result) throw new Error('Post-close July/August run readback returned no result.')
  finalReadback = JSON.parse(sql.result) as Record<string, unknown>
  assert.equal(finalReadback.database, config.expectedDb)
  sqlArtifact = path.relative(runDir, sql.path)
} finally {
  await closeContext(context)
  await browser.close()
}

const output = {
  database: config.expectedDb,
  actor: 'QA-GX-QB1-PAYROLL',
  departmentId: org.departmentId,
  attempts: results,
  sqlReadback: finalReadback,
  sqlReadbackArtifact: sqlArtifact,
  actionsUsed: ['p2.selectPeriod', 'p2.runPayroll'],
  capturedAt: new Date().toISOString(),
}
mkdirSync(path.join(runDir, 'data'), { recursive: true })
writeFileSync(path.join(runDir, 'data', 'gx-b1-r2-postclose-p2-and-august.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
