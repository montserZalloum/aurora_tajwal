import { mkdir, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/auth.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new Error('G-13 follow-up triage refuses a non-gx-qa-a database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const queue = await t7.listQueueByKind(page, { kind: 'unauthorised_overtime' }, { config })
  const rows = queue.rows.filter(row => row.status === 'open' && row.subject_ref && typeof row.subject_ref === 'object' &&
    (row.subject_ref as Record<string, unknown>).entry_date === '2026-07-09' && typeof row.person_name_ar === 'string' && row.person_name_ar.includes('E04'))
  if (rows.length !== 1) throw new Error(`Expected one remaining E04 July 9 T-7 item; found ${rows.length}.`)
  const row = rows[0]!
  const detail = await t7.openItem(page, { id: row.id }, { config })
  const evidence = detail.evidence ?? {}
  const controls = await t7.readResolutionControls(page, {}, { config })
  if (detail.id !== row.id || detail.status !== 'open' || evidence.policy !== 'required' || evidence.policy_note !== 'no_authorisation' ||
      !detail.admissible_resolutions.includes('accepted_unauthorised') || !controls.some(label => label.includes('قبول غير مفوَّض'))) {
    throw new Error('Remaining E04 July 9 T-7 detail no longer matches the reviewed decision.')
  }
  const result = await t7.resolveItem(page, { resolution: 'accepted_unauthorised' }, { config })
  if (result.status < 200 || result.status >= 300) throw new Error(`T-7 resolution returned HTTP ${result.status}.`)
  const safe = { case: 'G-13 T-7 remaining July 9 prerequisite', actor: 'U-140', alias: 'E04', date: '2026-07-09', policy: 'required/no_authorisation', decision: 'accepted_unauthorised', httpStatus: result.status }
  await mkdir(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  await writeFile(`${config.runDir}/data/g13-jul9-ot-resolution-followup.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
