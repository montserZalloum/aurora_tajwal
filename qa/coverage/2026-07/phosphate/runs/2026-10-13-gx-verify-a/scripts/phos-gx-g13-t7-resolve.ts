import { mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/auth.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new Error('G-13 T-7 action refuses a non-gx-qa-a database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const aliasOf = (value: unknown) => typeof value === 'string' ? value.match(/E\d{2}/)?.[0] ?? null : null
const workDateOf = (row: Record<string, unknown>) => {
  const evidence = row.evidence && typeof row.evidence === 'object' ? row.evidence as Record<string, unknown> : {}
  const candidate = evidence.entry_date ?? evidence.work_date ?? row.entry_date
  return typeof candidate === 'string' ? candidate.slice(0, 10) : null
}
const itemKey = (id: string) => createHash('sha256').update(id).digest('hex').slice(0, 12)

try {
  const page = await loginAs(context, 'U-140', config)
  const queue = await t7.listQueueByKind(page, { kind: 'over_20h_span' }, { config })
  const candidates = queue.rows.filter(row => aliasOf(row.person_name_ar) === 'E04' && workDateOf(row as Record<string, unknown>) === '2026-07-02' && row.status === 'open')
  if (candidates.length !== 1) throw new Error(`G-13 expected one open E04 July 2 T-7 item, found ${candidates.length}.`)
  const id = candidates[0]!.id
  const before = await t7.openItem(page, { id }, { config })
  const controls = await t7.readResolutionControls(page, {}, { config })
  const allowed = Array.isArray(before.admissible_resolutions) ? before.admissible_resolutions.map(String) : []
  if (!allowed.includes('acknowledged') || !controls.includes('إقرار')) throw new Error('G-13 T-7 acknowledgement is not offered for the selected item.')
  const resolution = await t7.resolveItem(page, { resolution: 'acknowledged' }, { config })
  const after = await t7.openItem(page, { id }, { config })
  const safe = {
    case: 'G-13 / PD-711 T-7 resolve path', actor: 'U-140', alias: 'E04', workDate: '2026-07-02',
    itemKey: itemKey(id), personVisibleBeforeResolution: aliasOf(before.person_name_ar) === 'E04',
    admissibleResolutions: allowed, visibleControls: controls, resolutionHttpStatus: resolution.status,
    statusBefore: before.status ?? 'unknown', statusAfter: after.status ?? 'unknown',
  }
  await mkdir(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  await writeFile(`${config.runDir}/data/g13-t7-resolution.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
