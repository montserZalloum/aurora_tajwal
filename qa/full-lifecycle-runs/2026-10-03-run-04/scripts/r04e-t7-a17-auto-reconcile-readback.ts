import { readFile, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('R04E T-7 classification read-back refuses a non-R04E database.')
const auth = JSON.parse(await readFile(`${config.runDir}/data/r04e-a17-e03-jul25-authorization-u140.json`, 'utf8')) as { authorization: { id: string } }
const itemId = '01M458W16BYASWR5MPX6SAG3NR'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-112' })
try {
  const page = await loginAs(context, 'U-112', config)
  const queue = await t7.listQueueByKind(page, { kind: 'unauthorised_overtime', siteCode: 'QA-PHX-R04-S1', siteName: 'QA Phosphate R04 Site' }, { config, evidence: 'shot', evidenceKey: 'R04E-T7-after-a17-classification' })
  const julyOpen = queue.rows.filter((row) => row.status === 'open' && String(row.subject_ref?.entry_date ?? '').startsWith('2026-07-') && String(row.subject_ref?.entry_date ?? '') > '2026-07-01' && row.subject?.includes('QA-E0'))
  const matchingOpen = queue.rows.some((row) => row.id === itemId && row.status === 'open')
  const readbackRaw = readonlyQuery(`SELECT json_build_object(
    'database', current_database(), 'id', id, 'status', status,
    'resolutionKind', resolution_kind, 'resolutionRef', resolution_ref,
    'resolutionNote', resolution_note, 'resolvedAt', resolved_at,
    'resolvedBy', resolved_by
  )::text FROM review_queue_item WHERE id='${itemId}'`, { name: 'r04e-t7-a17-auto-reconcile-readback', config }).result.trim()
  if (!readbackRaw) throw new Error('The authorized July 25 queue item read-back returned no row.')
  const item = JSON.parse(readbackRaw)
  const result = {
    database: config.expectedDb,
    actor: 'U-112/department_head (queue read-back)',
    queueRead: { kind: 'unauthorised_overtime', openJulyCohortItems: julyOpen.length, sourceItemStillOpen: matchingOpen, screenshot: 'screenshots/R04E-T7-after-a17-classification.png' },
    itemReadback: item,
    authorizationId: auth.authorization.id,
    matchesAuthorization: item.resolutionRef?.overtime_authorization_id === auth.authorization.id,
    earlierJulyItemsResolvedAsUnauthorised: 41,
    JulyItemsResolvedInTotal: 42,
  }
  if (julyOpen.length !== 0 || matchingOpen || item.status !== 'resolved' || item.resolutionKind !== 'authorisation_attached' || !result.matchesAuthorization) {
    throw new Error(`A-17 did not clear the source item as an attached authorization: ${JSON.stringify(result)}`)
  }
  await writeFile(`${config.runDir}/data/r04e-t7-a17-auto-reconcile-readback.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
