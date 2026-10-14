import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/config.js'
import { HarnessError, ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/errors.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/sql.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new Error('Over-20 July review refuses a non-main gx-qa-a database.')
const aliasOf = (value: unknown) => typeof value === 'string' ? value.match(/E\d{2}/)?.[0] ?? null : null
const workDateOf = (row: Record<string, unknown>) => {
  const evidence = row.evidence && typeof row.evidence === 'object' ? row.evidence as Record<string, unknown> : {}
  const subject = row.subject_ref && typeof row.subject_ref === 'object' ? row.subject_ref as Record<string, unknown> : {}
  const candidate = evidence.entry_date ?? evidence.work_date ?? subject.entry_date ?? subject.work_date
  return typeof candidate === 'string' ? candidate.slice(0, 10) : null
}
const itemKey = (id: string) => createHash('sha256').update(id).digest('hex').slice(0, 12)
const outcomes: Array<Record<string, unknown>> = []
const save = async (readback?: unknown) => {
  await mkdir(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  await writeFile(`${config.runDir}/data/g13-over20-t7-resolutions.json`, `${JSON.stringify({
    case: 'G-13 / PD-711 real T-7 over-20 review and acknowledgment',
    database: config.expectedDb,
    actor: 'U-140',
    rows: outcomes,
    ...(readback ? { sqlReadback: readback } : {}),
  }, null, 2)}\n`, { mode: 0o600 })
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const listed = await t7.listQueueByKind(page, { kind: 'over_20h_span' }, { config })
  const targets = listed.rows.filter((row) => row.status === 'open' && (workDateOf(row as Record<string, unknown>) ?? '') >= '2026-07-01' && (workDateOf(row as Record<string, unknown>) ?? '') <= '2026-07-31')
  for (const row of targets) {
    const id = String(row.id ?? '')
    const date = workDateOf(row as Record<string, unknown>)
    const alias = aliasOf(row.person_name_ar)
    const outcome: Record<string, unknown> = {
      itemKey: itemKey(id),
      date,
      alias,
      listPersonVisible: Boolean(row.person_name_ar),
      status: 'not-attempted',
    }
    outcomes.push(outcome)
    if (!id || !date || !alias) {
      Object.assign(outcome, { status: 'BLOCKED', class: 'uncertain', reason: 'T-7 list did not provide one open July row with a work date and cohort alias.' })
      await save()
      continue
    }
    try {
      const detail = await t7.openItem(page, { id }, { config })
      const detailAlias = aliasOf(detail.person_name_ar)
      const detailDate = workDateOf(detail as Record<string, unknown>)
      const admissible = Array.isArray(detail.admissible_resolutions) ? detail.admissible_resolutions.map(String) : []
      outcome.detailVerified = detail.status === 'open' && detailAlias === alias && detailDate === date
      outcome.admissibleResolutions = admissible
      if (!outcome.detailVerified) {
        Object.assign(outcome, { status: 'BLOCKED', class: 'uncertain', reason: 'T-7 detail did not preserve the exact open alias/date row.' })
      } else if (!admissible.includes('acknowledged')) {
        Object.assign(outcome, { status: 'BLOCKED', class: 'uncertain', reason: 'The exact real-source span did not offer the written-rule acknowledgment path.' })
      } else {
        const resolved = await t7.resolveItem(page, { resolution: 'acknowledged' }, { config })
        Object.assign(outcome, { status: resolved.status >= 200 && resolved.status < 300 ? 'PASS' : 'FAIL', decision: 'acknowledged', httpStatus: resolved.status })
      }
    } catch (error) {
      const classified = error instanceof ProductError ? 'product' : error instanceof HarnessError ? 'harness' : 'uncertain'
      Object.assign(outcome, {
        status: 'NON_PASS',
        class: classified,
        errorKind: error instanceof HarnessError || error instanceof ProductError ? error.kind : error instanceof Error ? error.name : 'UnknownError',
        httpStatus: error instanceof ProductError ? error.status ?? null : null,
      })
    }
    await save()
  }
  const result = readonlyQuery(`
    SELECT json_build_object(
      'openCount', count(*) FILTER (WHERE status = 'open'),
      'resolvedCount', count(*) FILTER (WHERE status = 'resolved'),
      'acknowledgedCount', count(*) FILTER (WHERE status = 'resolved' AND resolution_kind = 'acknowledged')
    )::text
    FROM review_queue_item
    WHERE kind = 'over_20h_span'
      AND (evidence->>'entry_date')::date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31'
  `, { name: 'g13-over20-queue-readback', config })
  const sqlReadback = JSON.parse(result.result.trim()) as Record<string, unknown>
  await save(sqlReadback)
  process.stdout.write(`${JSON.stringify({
    case: 'G-13 / PD-711 real T-7 over-20 review and acknowledgment',
    database: config.expectedDb,
    actor: 'U-140',
    listedJulyOpenRows: targets.length,
    passRows: outcomes.filter((row) => row.status === 'PASS').length,
    nonPassRows: outcomes.filter((row) => row.status !== 'PASS').length,
    sqlReadback,
  })}\n`)
} finally {
  await save()
  await closeContext(context)
  await browser.close()
}
