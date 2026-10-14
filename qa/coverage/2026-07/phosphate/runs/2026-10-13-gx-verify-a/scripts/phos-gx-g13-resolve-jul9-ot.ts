import { mkdir, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/auth.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new Error('G-13 resolution refuses a non-gx-qa-a database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const date = '2026-07-09'
const aliasOf = (value: unknown) => typeof value === 'string' ? value.match(/E\d{2}/)?.[0] ?? null : null
const dateOf = (row: Record<string, unknown>) => {
  const subject = row.subject_ref && typeof row.subject_ref === 'object' ? row.subject_ref as Record<string, unknown> : {}
  const evidence = row.evidence && typeof row.evidence === 'object' ? row.evidence as Record<string, unknown> : {}
  const value = subject.entry_date ?? evidence.entry_date ?? evidence.work_date ?? row.entry_date
  return typeof value === 'string' ? value.slice(0, 10) : null
}

try {
  const page = await loginAs(context, 'U-140', config)
  const queue = await t7.listQueueByKind(page, { kind: 'unauthorised_overtime' }, { config })
  const rows = queue.rows.filter(row => row.status === 'open' && dateOf(row as Record<string, unknown>) === date)
  const aliases = rows.map(row => aliasOf(row.person_name_ar)).sort()
  if (rows.length !== 2 || aliases.join(',') !== 'E04,E12') throw new Error('July 9 remaining open prerequisite rows no longer match the readback state.')
  const validated: Array<{ row: typeof rows[number]; alias: string }> = []
  for (const row of rows) {
    const alias = aliasOf(row.person_name_ar)
    if (!alias) throw new Error('T-7 row has no expected alias.')
    const detail = await t7.openItem(page, { id: row.id }, { config })
    const evidence = detail.evidence ?? {}
    if (detail.status !== 'open' || evidence.policy !== 'required' || evidence.policy_note !== 'no_authorisation' || !detail.admissible_resolutions.includes('accepted_unauthorised')) {
      throw new Error(`T-7 July 9 decision rule or admissible resolution differs for ${alias}.`)
    }
    validated.push({ row, alias })
  }
  const results: Array<Record<string, unknown>> = []
  for (const { row, alias } of validated) {
    const current = await t7.openItem(page, { id: row.id }, { config })
    const controls = await t7.readResolutionControls(page, {}, { config })
    if (current.id !== row.id || aliasOf(current.person_name_ar) !== alias || current.status !== 'open' ||
        !current.admissible_resolutions.includes('accepted_unauthorised') || !controls.some(label => label.includes('قبول غير مفوَّض'))) {
      throw new Error(`T-7 July 9 row changed before resolution for ${alias}.`)
    }
    const result = await t7.resolveItem(page, { resolution: 'accepted_unauthorised' }, { config })
    if (result.status < 200 || result.status >= 300) throw new Error(`T-7 resolution returned HTTP ${result.status} for ${alias}.`)
    results.push({ alias, date, decision: 'accepted_unauthorised', policy: 'required/no_authorisation', httpStatus: result.status })
  }
  const safe = { case: 'G-13 T-7 prerequisite triage', actor: 'U-140', results }
  await mkdir(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  await writeFile(`${config.runDir}/data/g13-jul9-ot-resolution.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
