import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../../../tools/e2e/config.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../../tools/e2e/auth.js'
import { listQueueByKind } from '../../../../../../../../tools/e2e/actions/t7.js'
import { HarnessError } from '../../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b1r2') throw new HarnessError('CONFIGURATION', 'G-35 T-7 readback requires the guarded R2 QA database.')
const actor = process.env.TAJWAL_E2E_G35_ACTOR?.trim()
if (!actor || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(actor)) throw new HarnessError('CONFIGURATION', 'Set TAJWAL_E2E_G35_ACTOR to a verified owning role login.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
let queue: Awaited<ReturnType<typeof listQueueByKind>> | undefined
try {
  const page = await loginAs(context, actor, config)
  queue = await listQueueByKind(page, { kind: 'unpaired_punch', siteName: 'الفوسفات — الشيدية' }, { config, evidence: 'none' })
} finally {
  await closeContext(context)
  await browser.close()
}

if (!queue) throw new HarnessError('AUTOMATION', 'T-7 readback did not return a queue response.')
const observations = queue.rows.map((row) => {
  const candidateText = [row.person_name_ar, row.subject].filter((value): value is string => typeof value === 'string').join(' ')
  const alias = candidateText.match(/\bE\d{2}\b/)?.[0] ?? null
  const evidenceDate = row.evidence && typeof row.evidence === 'object' && typeof row.evidence['date'] === 'string'
    ? row.evidence['date']
    : null
  const date = typeof row['date'] === 'string' ? row['date'] : evidenceDate
  return { alias, date, status: typeof row.status === 'string' ? row.status : null }
}).filter((row) => row.alias !== null)

const output = {
  database: config.expectedDb,
  actorRole: 'authorized-scoped-project-manager',
  action: 't7.listQueueByKind',
  kind: 'unpaired_punch',
  site: 'Phosphate cohort site',
  liveRows: queue.rows.length,
  cohortRows: observations,
  fixtureDisposition: {
    discarded: 14,
    orphanOutDiscarded: 5,
    unpairedInDiscarded: 9,
    sourceOwnerReasonPersisted: false,
    source: '2026-10-13-gx-verify-b1/data/gx-b1-stage-a-fixture-disposition.json',
  },
  interpretation: 'The product readback shows only currently open queue rows. Stage-A disposed these strays as QA fixtures; that disposition is not source-owner evidence. G-35 remains CLIENT-INPUT, with no fixture records reintroduced or source decisions manufactured.',
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/gx-b1-r2-g35-t7-queue-readback.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS g35-t7-queue-readback ${JSON.stringify({ liveRows: output.liveRows, cohortRows: observations.length })}\n`)
