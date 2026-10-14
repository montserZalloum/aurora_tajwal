import { mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/auth.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new Error('Queue inspection refuses a non-gx-qa-a database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const aliasOf = (value: unknown) => typeof value === 'string' ? value.match(/E\d{2}/)?.[0] ?? null : null
const workDateOf = (row: Record<string, unknown>) => {
  const evidence = row.evidence && typeof row.evidence === 'object' ? row.evidence as Record<string, unknown> : {}
  const candidate = evidence.entry_date ?? evidence.work_date ?? row.entry_date
  return typeof candidate === 'string' ? candidate.slice(0, 10) : null
}
const keyOf = (id: string) => createHash('sha256').update(id).digest('hex').slice(0, 12)

try {
  const page = await loginAs(context, 'U-140', config)
  const over20 = await t7.listQueueByKind(page, { kind: 'over_20h_span' }, { config })
  const over20Rows = over20.rows.map(row => ({
    itemKey: keyOf(row.id), alias: aliasOf(row.person_name_ar), workDate: workDateOf(row as Record<string, unknown>), status: row.status ?? 'unknown',
    personVisible: aliasOf(row.person_name_ar) !== null,
  }))
  const target = over20.rows.filter(row => aliasOf(row.person_name_ar) === 'E04' && workDateOf(row as Record<string, unknown>) === '2026-07-02' && row.status === 'open')
  let targetDetail: Record<string, unknown> | null = null
  let resolutionControls: string[] = []
  if (target.length === 1) {
    const detail = await t7.openItem(page, { id: target[0]!.id }, { config })
    resolutionControls = await t7.readResolutionControls(page, {}, { config })
    targetDetail = {
      itemKey: keyOf(target[0]!.id), alias: 'E04', workDate: '2026-07-02', status: detail.status ?? 'unknown',
      detailHasPerson: aliasOf(detail.person_name_ar) === 'E04', admissibleResolutions: Array.isArray(detail.admissible_resolutions) ? detail.admissible_resolutions : [],
    }
  }

  const unpaired = await t7.listQueueByKind(page, { kind: 'unpaired_punch' }, { config })
  const targetDates = ['2026-07-10', '2026-07-12', '2026-07-23']
  const e20Dates = targetDates.map(date => {
    const matched = unpaired.rows.filter(row => aliasOf(row.person_name_ar) === 'E20' && workDateOf(row as Record<string, unknown>) === date)
    return { alias: 'E20', date, itemCount: matched.length, openCount: matched.filter(row => row.status === 'open').length, personVisible: matched.length > 0 }
  })

  const safe = {
    database: config.expectedDb,
    actor: 'U-140',
    over20: { rowCount: over20.rows.length, rows: over20Rows, targetE04Jul02Count: target.length, targetDetail, resolutionControls },
    e20Unpaired: { listRowCount: unpaired.rows.length, requestedDates: e20Dates },
  }
  await mkdir(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  await writeFile(`${config.runDir}/data/initial-t7-queue-inspection.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
