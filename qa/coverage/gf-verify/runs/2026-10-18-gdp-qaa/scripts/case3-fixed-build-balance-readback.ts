import { readFileSync } from 'node:fs'
import { p5 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { openActor, personFor, readSql, saveData, scopeFor } from './gdpa-helpers.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp') throw new HarnessError('CONFIGURATION', 'Case 3 fixed-build readback requires the guarded qaa database.')
const alias = 'D13'
const person = personFor(alias)
const scope = scopeFor(alias)
const actorLogin = 'QA-GDPA-FIXED-READBACK-HR'
const password = process.env.GDP_FIXED_READBACK_PASSWORD
if (!password) throw new HarnessError('CONFIGURATION', 'The configured readback actor password is unavailable.')
const beforeCase2 = JSON.parse(readFileSync(`${config.runDir}/data/case2-annual-leave-first.json`, 'utf8')) as Record<string, any>
const beforeBalance = beforeCase2.request.balanceAfterApproval as Record<string, any>

const browser = await launchBrowser(config)
const actor = await openActor(browser, actorLogin, password)
let uiBalance: Record<string, any> | null = null
let uiHistory: Record<string, any> | null = null
try {
  uiBalance = await p5.readSummary(actor.page, { person: person.jobNumber, asOf: '2026-10-18', leaveType: 'إجازة سنوية' }, { config })
  uiHistory = await p5.readLeaveHistory(actor.page, { person: person.jobNumber, asOf: '2026-10-18' }, { config })
} finally {
  await closeContext(actor.context)
  await browser.close()
}

const sql = readSql('case3-fixed-build-post-correction-balance-movements', `
  WITH target AS (
    SELECT p.id person_id,ec.legal_entity_id
      FROM person p JOIN employment_contract ec ON ec.person_id=p.id AND ec.id='${scope.contractId}'
     WHERE p.id='${person.personId}'
  )
  SELECT json_build_object(
    'opening',COALESCE(SUM(lb.opening_days),0)::text,'accrued',COALESCE(SUM(lb.accrued),0)::text,
    'taken',COALESCE(SUM(lb.taken),0)::text,'adjusted',COALESCE(SUM(lb.adjusted),0)::text,
    'movementSources',COALESCE(json_agg(DISTINCT lb.source),'[]'::json)
  )::text
    FROM leave_balance lb JOIN target t ON t.person_id=lb.person_id AND t.legal_entity_id=lb.legal_entity_id
    WHERE lb.leave_type_id=(SELECT id FROM leave_type WHERE name_ar='إجازة سنوية' AND archived_at IS NULL LIMIT 1)
      AND lb.as_of<=DATE '2026-10-18'
`)
const ledger = JSON.parse(sql.result.trim()) as Record<string, any>
const uiAnnual = (uiBalance?.balances as Array<Record<string, any>> | undefined)?.find((row) => String(row.leaveType).includes('سنوية'))
const actual = uiAnnual ? { opening: uiAnnual.opening, accrued: uiAnnual.accrued, taken: uiAnnual.taken, adjusted: uiAnnual.adjusted, available: uiAnnual.available } : null
const numeric = (value: unknown) => Number(String(value ?? 'NaN').replace(',', '.'))
const expected = { opening: numeric(beforeBalance.opening), accrued: numeric(beforeBalance.accrued), taken: 3, adjusted: numeric(beforeBalance.adjusted) }
expected['available'] = expected.opening + expected.accrued - expected.taken + expected.adjusted
const historyRows = (uiHistory?.requestRows as Array<Record<string, any>> | undefined) ?? []
const correctionRows = (uiHistory?.correctionRows as Array<Record<string, any>> | undefined) ?? []
const record = {
  build: '800cc4b7 (merged as 969950e2)',
  migrationHead: 1300,
  action: 'p5.readSummary',
  alias,
  derived: true,
  postApprovalReadOnly: true,
  history: {
    originalSupersededVisible: historyRows.some((row) => row.status === 'superseded'),
    replacementApprovedVisible: historyRows.some((row) => row.status === 'approved'),
    requestRows: historyRows.map((row) => ({ leaveType: row.leaveType, dateRange: row.dateRange, status: row.status })),
    correctionRows,
  },
  balance: {
    before: beforeBalance,
    expectedAfter: { ...expected, accrued: expected.accrued.toFixed(2), taken: expected.taken.toFixed(2), available: expected.available.toFixed(2) },
    afterUi: actual,
    afterLedger: ledger,
    restoredDays: actual ? Number((numeric(actual.available) - numeric(beforeBalance.available)).toFixed(2)) : null,
    verdict: actual && ['opening','accrued','taken','adjusted','available'].every((key) => Math.abs(numeric(actual[key]) - expected[key]) < 0.011) ? 'PASS' : 'FAIL',
  },
  sqlEvidence: sql.path,
}
saveData('case3-fixed-build-balance-readback', record)
process.stdout.write(JSON.stringify(record, null, 2) + '\n')
