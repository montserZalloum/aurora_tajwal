import { p5 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../tools/e2e/auth.js'
import { config, nowInAmman, personFor, saveShot, writeData } from './gdp-helpers.js'

const alias = 'D01'
const person = personFor(alias)
const hrLogin = process.env.GDP_HR_PROPOSER_LOGIN
const unauthorizedLogin = process.env.GDP_ATTENDANCE_LOGIN
if (!hrLogin || !unauthorizedLogin) throw new Error('P-5 permission-check actor aliases are missing.')
const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: hrLogin })
const unauthorizedContext = await createContext(browser, { config, userId: unauthorizedLogin })
try {
  const hrPage = await loginAs(hrContext, hrLogin, config)
  const unauthorizedPage = await loginAs(unauthorizedContext, unauthorizedLogin, config)
  const requests = await p5.readRequests(hrPage, { person: person.jobNumber, asOf: '2026-05-31' }, { config, evidence: 'none' })
  const approved = requests.find((request) => request.status === 'approved' && request.leaveType === 'إجازة سنوية')
  if (!approved) throw new Error('No approved annual request is available for a read-only action-visibility check.')
  const proposer = await p5.inspectRequestActions(hrPage, { person: person.jobNumber, requestId: approved.requestId, asOf: '2026-05-31' }, { config, evidence: 'none' })
  const screenshots = [await saveShot(hrPage, person, 'correction-permission-proposer')]
  let unauthorized: Record<string, unknown>
  try {
    const actions = await p5.inspectRequestActions(unauthorizedPage, { person: person.jobNumber, requestId: approved.requestId, asOf: '2026-05-31' }, { config, evidence: 'none' })
    unauthorized = { status: actions.status, correctionActionVisible: actions.buttonLabels.includes('تصحيح إجازة معتمدة'), buttonCount: actions.buttonLabels.length }
    screenshots.push(await saveShot(unauthorizedPage, person, 'correction-permission-without-proposer-role'))
  } catch (error) {
    unauthorized = { screenAccess: 'unavailable-or-refused', errorName: error instanceof Error ? error.name : 'unknown' }
  }
  const result = { observedAt: nowInAmman(), baselineRequest: { alias, type: approved.leaveType, status: approved.status },
    proposer: { status: proposer.status, correctionActionVisible: proposer.buttonLabels.includes('تصحيح إجازة معتمدة'),
      buttonCount: proposer.buttonLabels.length }, unauthorized, screenshots }
  writeData('correction-permission-visibility', result)
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(hrContext)
  await closeContext(unauthorizedContext)
  await browser.close()
  const { rmSync } = await import('node:fs')
  rmSync(authStatePath(hrLogin, config), { force: true })
  rmSync(authStatePath(unauthorizedLogin, config), { force: true })
}
