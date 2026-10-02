import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { a9 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const privateDir = '/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03'
const config = loadConfig()
const authConfig = { ...config, runDir: privateDir }
const evidenceConfig = { ...config, runDir }
const browser = await launchBrowser(config)
const context = await createContext(browser, { config: authConfig, userId: 'U-104' })
const out: Record<string, unknown> = { actor: 'U-104', ruleSet: 'QA-R03-PHOSPHATE-SHIFTS', period: '2026-07', startedAt: new Date().toISOString() }
try {
  const page = await loginAs(context, 'U-104', authConfig)
  try {
    const result = await a9.dryRun(page, { ruleSet: 'QA-R03-PHOSPHATE-SHIFTS', period: '2026-07' }, { config: evidenceConfig })
    const json = result.json as Record<string, any>
    const summary = json.summary as Record<string, any> | undefined
    out.result = {
      status: result.status,
      rowCount: json.rowCount,
      summary: summary ? {
        evaluated_subjects: summary.evaluated_subjects,
        changed_subjects: summary.changed_subjects,
        skipped_kinds: summary.skipped_kinds,
        skipped_subject_count: Array.isArray(summary.skipped_subjects) ? summary.skipped_subjects.length : undefined,
        effective_from: summary.effective_from,
        period_before_effective: summary.period_before_effective,
        period_before_effective_message: summary.period_before_effective_message,
        evaluated_contracts: summary.evaluated_contracts,
        affected_contracts: summary.affected_contracts,
        unaffected_contracts: summary.unaffected_contracts,
        net_payroll_delta: summary.net_payroll_delta,
        reprocessing: summary.reprocessing,
        not_previewable_count: Array.isArray(summary.not_previewable) ? summary.not_previewable.length : undefined,
        employee_delta_count: Array.isArray(summary.employee_deltas) ? summary.employee_deltas.length : undefined,
      } : undefined,
      identitiesOmitted: true,
    }
  } catch (error) {
    out.error = { name: (error as Error).name, message: (error as Error).message, kind: (error as { kind?: string }).kind, status: (error as { status?: number }).status }
  }
  await mkdir(path.join(runDir, 'data'), { recursive: true })
  await writeFile(path.join(runDir, 'data', 'a9-july-dryrun.json'), `${JSON.stringify(out, null, 2)}\n`)
  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
