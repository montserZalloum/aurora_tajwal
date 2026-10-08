import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/nav.js'
import { a17 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('A-17 authorization runner refuses any database but R04e.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const usersResponse = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return url.pathname === '/api/users' && url.searchParams.get('realm') === 'staff'
  })
  await gotoScreen(page, 'A-17', {}, { config })
  const directoryResponse = await usersResponse
  const directory = await directoryResponse.json() as { rows?: Array<{ id: string; login: string; status: string }> }
  const requester = directory.rows?.find((row) => row.login === 'U-112' && row.status === 'active')
  if (directoryResponse.status() !== 200 || !requester) {
    throw new Error(`The A-17 staff directory did not show an active U-112 requester (HTTP ${directoryResponse.status()}).`)
  }
  const authorization = await a17.createPersonDayAuthorization(page, {
    siteName: 'QA Phosphate R04 Site',
    departmentName: 'QA Phosphate R04 Operations',
    personAlias: 'QA-E03',
    date: '2026-07-25',
    hoursCeiling: '6.25',
    reasonText: 'اختبار QA R03 للعمل الإضافي',
    requesterId: requester.id,
    note: 'QA-only authorization from the synthetic R03 source for QA-E03 on 2026-07-25, capped at 6.25 hours. U-112 is the distinct active staff requester; U-140 is the approving session.',
    attachmentPath: '/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/attachments/QA-E03-OT-auth-2026-07-25.pdf',
  }, { config, evidence: 'shot', evidenceKey: 'r04e-a17-e03-jul25-authorization-u140' })
  if (authorization.status < 200 || authorization.status >= 300 || !authorization.id) {
    throw new Error(`A-17 UI action did not return a saved authorization: ${JSON.stringify({ status: authorization.status, id: authorization.id })}`)
  }
  const result = {
    database: config.expectedDb,
    actor: 'U-140/project_manager (authoriser session)',
    requester: 'U-112/active staff (distinct requester)',
    requesterAccountId: requester.id,
    directoryRead: { method: 'GET', url: directoryResponse.url(), status: directoryResponse.status(), activeStaffRows: directory.rows?.length ?? 0 },
    source: 'private-r03/attachments/QA-E03-OT-auth-2026-07-25.pdf; synthetic QA-only, 2026-07-25, 6.25-hour cap',
    requesterDifferentFromAuthoriser: authorization.requestedBy !== authorization.authorisedBy,
    authorization,
    screenshot: 'screenshots/r04e-a17-e03-jul25-authorization-u140.png',
  }
  await writeFile(`${config.runDir}/data/r04e-a17-e03-jul25-authorization-u140.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
