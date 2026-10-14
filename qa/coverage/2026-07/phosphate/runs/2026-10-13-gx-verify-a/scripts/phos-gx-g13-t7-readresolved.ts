import { mkdir, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/sql.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new Error('G-13 T-7 readback refuses a non-gx-qa-a database.')
const source = JSON.parse(readonlyQuery(
  "SELECT json_build_object('id',q.id,'status',q.status,'resolution',q.resolution_kind,'workDate',q.evidence->>'entry_date') FROM review_queue_item q JOIN person p ON p.id=q.person_id WHERE q.kind='over_20h_span' AND q.evidence->>'entry_date'='2026-07-02' AND q.resolution_kind='acknowledged' AND p.name_ar='موظف اختبار E04' ORDER BY q.id LIMIT 1",
  { name: 'g13-t7-resolved-item', config },
).result) as { id: string; status: string; resolution: string; workDate: string }
if (!source.id || source.status !== 'resolved' || source.resolution !== 'acknowledged') throw new Error('G-13 T-7 resolution readback is not resolved/acknowledged.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const detail = await t7.openDeepLinkedItem(page, { id: source.id }, { config })
  const alias = typeof detail.person_name_ar === 'string' ? detail.person_name_ar.match(/E\d{2}/)?.[0] ?? null : null
  const evidence = detail.evidence && typeof detail.evidence === 'object' ? detail.evidence as Record<string, unknown> : {}
  const safe = {
    case: 'G-13 / PD-711 T-7 resolution', actor: 'U-140', alias,
    workDate: typeof evidence.entry_date === 'string' ? evidence.entry_date.slice(0, 10) : source.workDate,
    UI: { status: detail.status ?? 'unknown', personVisible: alias === 'E04', detailRendered: Boolean(detail.renderedText) },
    readback: { status: source.status, resolution: source.resolution },
  }
  if (alias !== 'E04' || detail.status !== 'resolved') throw new Error('G-13 T-7 visible resolved detail did not match the verified alias/status.')
  await mkdir(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  await writeFile(`${config.runDir}/data/g13-t7-resolution.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
