import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { t1, t2 } from '../../../../../../tools/e2e/actions/index.js'
import {
  ALIAS,
  evidenceStep,
  loadPrivateTarget,
  loadSensitiveIdentifiers,
  saveJson,
} from './g88-support.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = config.expectedDb
const actor = 'QA-GDPC-G88-SUPERVISOR'
const date = '2026-06-01'
if (config.expectedDb !== database || config.apiPort !== 3763 || config.appPort !== 4963) {
  throw new Error('G-88 June T-2 acceptance requires the guarded GDP-QAC clone and assigned ports.')
}
const target = await loadPrivateTarget(config)
const sensitive = await loadSensitiveIdentifiers(config, target)
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const acceptance = await evidenceStep({
    page, config, actor, screen: 'T-2', action: 'Accept S002’s June 1 roster suggestion',
    expected: 'The supervisor accepts the visible out-of-roster attendance suggestion so the June 1 daily sheet can proceed.',
    evidenceKey: 'g88-june-first-roster-acceptance', identifiers: sensitive,
    fn: () => t1.acceptOutOfRosterViaDailySheet(page, {
      date, siteName: target.site, departmentName: target.department,
      personId: target.personId, contractId: target.contractId,
    }, { config, evidence: 'none' }),
  }) as { status: number; acceptedVisible: boolean; contractId: string }
  const readiness = await evidenceStep({
    page, config, actor, screen: 'T-2', action: 'Verify June 1 readiness after roster acceptance',
    expected: 'The T-2 day no longer reports out_of_roster_not_accepted.',
    evidenceKey: 'g88-june-first-roster-readiness', identifiers: sensitive, fullTrace: false,
    fn: () => t2.readDailySheetReadiness(page, { date, site: target.site, department: target.department, allowEmpty: true }, { config, evidence: 'none' }),
  }) as Record<string, unknown>
  const blockers = Array.isArray(readiness.blockers) ? (readiness.blockers as Array<Record<string, unknown>>).map((item) => ({
    kind: item.kind,
    day: item.day,
    description: item.description,
  })) : []
  const pass = acceptance.status === 200 && acceptance.acceptedVisible && acceptance.contractId === target.contractId
    && readiness.ready === true
  const result = {
    database,
    alias: ALIAS,
    actor,
    date,
    acceptance: { httpStatus: acceptance.status, acceptedVisible: acceptance.acceptedVisible, contractMatched: acceptance.contractId === target.contractId },
    readiness: { ready: readiness.ready, blockers, signDisabled: readiness.signDisabled, signReason: readiness.signReason },
    result: pass ? 'PASS' : 'BLOCKED',
    classification: pass ? 'PASS' : 'environment/setup',
  }
  saveJson(config, 'g88-june-first-roster-accept.json', result)
  process.stdout.write(`${result.result} G-88 T-2: out-of-roster acceptance status; readiness=${String(readiness.ready)}.\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
