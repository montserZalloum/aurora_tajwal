import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { a17 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('A-17 runner refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-R03-OT-AUTH' })
try {
  const page = await loginAs(context, 'QA-R03-OT-AUTH', config)
  const authorization = await a17.createPersonDayAuthorization(page, {
    siteName: 'QA Phosphate R03 Site', departmentName: 'QA Phosphate R03 Operations',
    personAlias: 'QA-E03', date: '2026-07-25', hoursCeiling: '6.25',
    reasonText: 'تفويض إضافي تجريبي', requesterId: '01M3S79GV6KDVJ4C381HXPA1XS',
    note: 'DERIVED Run 03: authorise only the real 2026-07-25 source overtime interval; requester QA-R03-OT-REQ differs from authoriser QA-R03-OT-AUTH.',
    attachmentPath: '/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/attachments/QA-E03-OT-auth-2026-07-25.pdf',
  }, { config, evidence: 'full', evidenceKey: 'B-A17-E03-2026-07-25-distinct-requester-authoriser' })
  if (authorization.status < 200 || authorization.status >= 300 || !authorization.id) {
    throw new Error(`A-17 UI action did not return a saved authorization: ${JSON.stringify({ status: authorization.status, id: authorization.id })}`)
  }
  const result = {
    actor: 'QA-R03-OT-AUTH',
    requester: 'QA-R03-OT-REQ',
    requesterDifferentFromAuthoriser: authorization.requestedBy !== authorization.authorisedBy,
    authorizationId: authorization.id,
    status: authorization.status,
    scopeKind: authorization.scopeKind,
    fromDate: authorization.fromDate,
    toDate: authorization.toDate,
    hoursCeiling: authorization.hoursCeiling,
  }
  writeFileSync('/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03/data/a17-e03-jul25.json', `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
