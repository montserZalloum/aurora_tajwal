import { readFile, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('R04E T-7 authorization resolution refuses a non-R04E database.')
const auth = JSON.parse(await readFile(`${config.runDir}/data/r04e-a17-e03-jul25-authorization-u140.json`, 'utf8')) as { authorization: { id: string; status: number; requestedBy: string; authorisedBy: string } }
const itemId = '01M458W16BYASWR5MPX6SAG3NR'
if (auth.authorization.status !== 201 || !auth.authorization.id || auth.authorization.requestedBy === auth.authorization.authorisedBy) throw new Error('A distinct-requester A-17 authorization is not ready for T-7.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-112' })
try {
  const page = await loginAs(context, 'U-112', config)
  const before = await t7.listQueueByKind(page, { kind: 'unauthorised_overtime', siteCode: 'QA-PHX-R04-S1', siteName: 'QA Phosphate R04 Site' }, { config, evidence: 'shot', evidenceKey: 'R04E-T7-before-authorised-resolution' })
  const item = before.rows.find((row) => row.id === itemId && row.status === 'open')
  if (!item || !item.subject?.includes('QA-E03') || item.subject_ref?.entry_date !== '2026-07-25') throw new Error('Expected the source-supported QA-E03 2026-07-25 item to remain open before T-7 resolution.')
  const detail = await t7.openItem(page, { id: itemId }, { config })
  const result = await t7.attachAuthorisation(page, { authorisationId: auth.authorization.id }, { config, evidence: 'shot', evidenceKey: 'R04E-T7-authorised-jul25-resolution' })
  if (result.status < 200 || result.status >= 300) throw new Error(`T-7 authorization resolution returned HTTP ${result.status}.`)
  const after = await t7.listQueueByKind(page, { kind: 'unauthorised_overtime', siteCode: 'QA-PHX-R04-S1', siteName: 'QA Phosphate R04 Site' }, { config, evidence: 'shot', evidenceKey: 'R04E-T7-after-authorised-resolution' })
  const julyOpen = after.rows.filter((row) => row.status === 'open' && String(row.subject_ref?.entry_date ?? '').startsWith('2026-07-') && String(row.subject_ref?.entry_date ?? '') > '2026-07-01' && row.subject?.includes('QA-E0'))
  const resolution = result.json as { resolution_kind?: string; resolution_ref?: string; status?: string; [key: string]: unknown }
  const output = {
    database: config.expectedDb,
    actor: 'U-112/department_head',
    item: { id: itemId, alias: 'QA-E03', date: '2026-07-25', statusBefore: item.status },
    authorizationId: auth.authorization.id,
    detailReadback: { id: detail.id, status: detail.status, evidence: detail.evidence },
    resolution: { status: result.status, body: resolution },
    julyOpenCountAfter: julyOpen.length,
    julyOpenAfter: julyOpen,
    earlierJulyUnauthorisedCount: 41,
    finalJulyResolutionCount: 42,
    screenshots: ['screenshots/R04E-T7-before-authorised-resolution.png', 'screenshots/R04E-T7-authorised-jul25-resolution.png', 'screenshots/R04E-T7-after-authorised-resolution.png'],
  }
  if (julyOpen.length !== 0) throw new Error(`T-7 post-read still has ${julyOpen.length} open July cohort items.`)
  if (resolution.resolution_ref && resolution.resolution_ref !== auth.authorization.id) throw new Error('T-7 resolved the July 25 item against a different authorization.')
  await writeFile(`${config.runDir}/data/r04e-t7-authorized-july-resolution.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
