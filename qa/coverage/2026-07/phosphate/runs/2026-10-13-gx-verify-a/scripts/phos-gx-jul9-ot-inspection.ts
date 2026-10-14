import { mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/auth.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new Error('T-7 inspection refuses a non-gx-qa-a database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const aliasOf = (value: unknown) => typeof value === 'string' ? value.match(/E\d{2}/)?.[0] ?? null : null
const workDateOf = (row: Record<string, unknown>) => {
  const evidence = row.evidence && typeof row.evidence === 'object' ? row.evidence as Record<string, unknown> : {}
  const subject = row.subject_ref && typeof row.subject_ref === 'object' ? row.subject_ref as Record<string, unknown> : {}
  const date = evidence.entry_date ?? evidence.work_date ?? subject.entry_date ?? row.entry_date
  return typeof date === 'string' ? date.slice(0, 10) : null
}
const itemKey = (id: string) => createHash('sha256').update(id).digest('hex').slice(0, 12)

try {
  const page = await loginAs(context, 'U-140', config)
  const queue = await t7.listQueueByKind(page, { kind: 'unauthorised_overtime' }, { config })
  const rows = queue.rows.filter(row => workDateOf(row as Record<string, unknown>) === '2026-07-09' && row.status === 'open')
  let detail: Record<string, unknown> | null = null
  let controls: string[] = []
  if (rows.length) {
    const item = await t7.openItem(page, { id: rows[0]!.id }, { config })
    controls = await t7.readResolutionControls(page, {}, { config })
    detail = { alias: aliasOf(item.person_name_ar), workDate: workDateOf(item as Record<string, unknown>), admissibleResolutions: Array.isArray(item.admissible_resolutions) ? item.admissible_resolutions : [] }
  }
  const safe = {
    case: 'G-13 readiness prerequisite review', actor: 'U-140', kind: 'unauthorised_overtime', date: '2026-07-09',
    rows: rows.map(row => ({ itemKey: itemKey(row.id), alias: aliasOf(row.person_name_ar), workDate: workDateOf(row as Record<string, unknown>), status: row.status })),
    firstDetail: detail, visibleControls: controls,
  }
  await mkdir(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  await writeFile(`${config.runDir}/data/jul9-unauthorised-overtime.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
