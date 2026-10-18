import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { t2, t16 } from '../../../../../../tools/e2e/actions/index.js'
import {
  ALIAS,
  TARGET_ADVANCE_VOUCHER,
  evidenceStep,
  loadPrivateTarget,
  loadSensitiveIdentifiers,
  readback,
  saveJson,
} from './g88-support.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = config.expectedDb
const supervisor = 'QA-GDPC-G88-SUPERVISOR'
const departmentHead = 'QA-GDPC-G88-DEPARTMENT-HEAD'
if (config.expectedDb !== database || config.apiPort !== 3763 || config.appPort !== 4963) {
  throw new Error('G-88 June T-2 signing requires the guarded GDP-QAC clone and assigned ports.')
}
const target = await loadPrivateTarget(config)
const sensitive = await loadSensitiveIdentifiers(config, target)
const workdays: string[] = []
for (let day = 1; day <= 30; day += 1) {
  const date = `2026-06-${String(day).padStart(2, '0')}`
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  if (weekday !== 5 && weekday !== 6 && date !== '2026-06-01') workdays.push(date)
}
if (workdays.length !== 21) throw new Error('T-2 signing requires the 21 not-yet-signed June workdays.')

const browser = await launchBrowser(config)
const supervisorContext = await createContext(browser, { config, userId: supervisor })
const headContext = await createContext(browser, { config, userId: departmentHead })
const signedDates: string[] = []
let failure: { date: string; classification: string; kind: string; status: number | null } | null = null
try {
  const page = await loginAs(supervisorContext, supervisor, config)
  await evidenceStep({
    page, config, actor: supervisor, screen: 'T-2', action: 'Sign and send the remaining June daily sheets',
    expected: 'The scoped supervisor signs each remaining ready June daily sheet into the configured approval route.',
    evidenceKey: 'g88-june-daily-sheet-sign-rest', identifiers: sensitive, fullTrace: false,
    fn: async () => {
      for (const date of workdays) {
        try {
          const result = await t2.signAndSend(page, {
            date, site: target.site, department: target.department, route: 'final',
          }, { config, evidence: 'none' })
          if (result.status < 200 || result.status >= 300) throw new Error('T-2 returned a non-2xx sign result.')
          signedDates.push(date)
        } catch (error) {
          failure = {
            date,
            classification: error instanceof ProductError ? 'product' : error instanceof HarnessError ? 'harness' : 'uncertain',
            kind: error instanceof HarnessError ? error.kind : error instanceof ProductError ? error.kind : 'UNKNOWN',
            status: error instanceof ProductError ? error.status ?? null : null,
          }
          break
        }
      }
      return { signedCount: signedDates.length, failed: failure !== null }
    },
  })
  const headPage = await loginAs(headContext, departmentHead, config)
  const inbox = await t16.readInbox(headPage, {
    site: target.site, department: target.department, from: '2026-06-01', to: '2026-06-30',
  }, { config, evidence: 'none' })
  const state = readback(config, `WITH target AS (
      SELECT p.id AS person_id,ec.department_id FROM advance a JOIN person p ON p.id=a.person_id
      JOIN employment_contract ec ON ec.id=p.primary_contract_id WHERE a.voucher_no='${TARGET_ADVANCE_VOUCHER}'
    )
    SELECT json_build_object(
      'database',current_database(),'alias','${ALIAS}',
      'sheets',(SELECT count(*) FROM daily_sheet ds JOIN target t ON t.department_id=ds.department_id
        WHERE ds.sheet_date >= DATE '2026-06-01' AND ds.sheet_date < DATE '2026-07-01'),
      'signedSheets',(SELECT count(*) FROM daily_sheet ds JOIN target t ON t.department_id=ds.department_id
        WHERE ds.sheet_date >= DATE '2026-06-01' AND ds.sheet_date < DATE '2026-07-01' AND ds.status<>'open')
    )::text`, 'g88-june-sign-readback')
  const pass = failure === null && signedDates.length === 21 && state.sheets === 22 && state.signedSheets === 22
    && inbox.pendingCount >= 22
  saveJson(config, 'g88-june-daily-sheet-signing.json', {
    database,
    alias: ALIAS,
    supervisor,
    firstDatePreviouslySigned: '2026-06-01',
    signedDates,
    headInbox: { pendingCount: inbox.pendingCount, returnedCount: inbox.returnedCount },
    readback: { database: state.database, alias: state.alias, sheets: state.sheets, signedSheets: state.signedSheets },
    failure,
    result: pass ? 'PASS' : 'BLOCKED',
    classification: pass ? 'PASS' : failure?.classification ?? 'environment/setup',
  })
  if (!pass) throw new Error('The T-2 sign step did not submit all June sheets into the department-head inbox.')
  process.stdout.write(`PASS G-88 T-2 sign-off: ${state.signedSheets} June sheets submitted; department-head inbox=${inbox.pendingCount}.\n`)
} finally {
  await closeContext(supervisorContext)
  await closeContext(headContext)
  await browser.close()
}
