import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/auth.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/actions/index.js'

const config = loadConfig()
if (!['tajwal_qa_gx_a_g03_dual', 'tajwal_qa_gx_a_g03_no_t2', 'tajwal_qa_gx_a'].includes(config.expectedDb)) {
  throw new Error('OT day triage refuses a database outside the gx lane allowlist.')
}
const date = process.env.GX_OT_DATE ?? '2026-07-06'
const aliasOf = (value: unknown) => typeof value === 'string' ? value.match(/E\d{2}/)?.[0] ?? null : null
const workDateOf = (row: Record<string, unknown>) => {
  const evidence = row.evidence && typeof row.evidence === 'object' ? row.evidence as Record<string, unknown> : {}
  const subject = row.subject_ref && typeof row.subject_ref === 'object' ? row.subject_ref as Record<string, unknown> : {}
  const candidate = evidence.entry_date ?? evidence.work_date ?? subject.entry_date ?? subject.work_date
  return typeof candidate === 'string' ? candidate.slice(0, 10) : null
}
const itemKey = (id: string) => createHash('sha256').update(id).digest('hex').slice(0, 12)
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const results: Array<Record<string, unknown>> = []
const save = async () => {
  await mkdir(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  await writeFile(`${config.runDir}/data/gx-ot-triage-${config.expectedDb}-${date}.json`, `${JSON.stringify({ database: config.expectedDb, actor: 'U-140', date, results }, null, 2)}\n`, { mode: 0o600 })
}
try {
  const page = await loginAs(context, 'U-140', config)
  const listed = await t7.listQueueByKind(page, { kind: 'unauthorised_overtime' }, { config })
  const targets = listed.rows.filter((row) => row.status === 'open' && workDateOf(row as Record<string, unknown>) === date)
  for (const row of targets) {
    const alias = aliasOf(row.person_name_ar) ?? 'UNMAPPED'
    const outcome: Record<string, unknown> = { itemKey: itemKey(row.id), alias, date, status: 'not-attempted' }
    results.push(outcome)
    try {
      const detail = await t7.openItem(page, { id: row.id }, { config })
      const detailAlias = aliasOf(detail.person_name_ar)
      const detailDate = workDateOf(detail as Record<string, unknown>)
      const admissible = Array.isArray(detail.admissible_resolutions) ? detail.admissible_resolutions.map(String) : []
      outcome.detailVerified = detailAlias === alias && detailDate === date && detail.status === 'open'
      outcome.admissibleResolutions = admissible
      if (!outcome.detailVerified || !admissible.includes('accepted_unauthorised')) {
        outcome.status = 'BLOCKED'
        outcome.reason = 'Exact queue row or written-policy resolution was not confirmed in T-7 detail.'
      } else {
        const resolved = await t7.resolveItem(page, { resolution: 'accepted_unauthorised' }, { config })
        outcome.status = resolved.status >= 200 && resolved.status < 300 ? 'PASS' : 'FAIL'
        outcome.decision = 'accepted_unauthorised'
        outcome.httpStatus = resolved.status
      }
    } catch (error) {
      const problem = error as { kind?: unknown; status?: unknown }
      outcome.status = 'BLOCKED'
      outcome.class = typeof problem.kind === 'string' ? problem.kind : 'harness'
      if (typeof problem.status === 'number') outcome.httpStatus = problem.status
    }
    await save()
  }
  await save()
  process.stdout.write(`${JSON.stringify({ database: config.expectedDb, actor: 'U-140', date, openTargets: targets.length, results })}\n`)
} finally {
  await save()
  await closeContext(context)
  await browser.close()
}
