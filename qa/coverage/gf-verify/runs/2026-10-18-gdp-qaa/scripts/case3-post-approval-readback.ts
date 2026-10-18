import { readFileSync } from 'node:fs'
import { p5 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { openActor, personFor, readSql, saveData, scopeFor } from './gdpa-helpers.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp') throw new HarnessError('CONFIGURATION', 'Case 3 readback requires the guarded qaa database.')
const alias = 'D13'
const person = personFor(alias)
const scope = scopeFor(alias)
const password = readFileSync('/tmp/gdpa-hr2-password-qa-lane-a', 'utf8').trim()
const beforeCase2 = JSON.parse(readFileSync(`${config.runDir}/data/case2-annual-leave-first.json`, 'utf8')) as Record<string, any>
const beforeBalance = beforeCase2.request.balanceBefore[0] as Record<string, any>

const browser = await launchBrowser(config)
const actor = await openActor(browser, 'QA-GOLD05-HR2', password)
let uiBalance: Record<string, any> | null = null
let uiHistory: Record<string, any> | null = null
try {
  uiBalance = await p5.readSummary(actor.page, { person: person.jobNumber, asOf: '2026-10-18', leaveType: 'إجازة سنوية' }, { config })
  uiHistory = await p5.readLeaveHistory(actor.page, { person: person.jobNumber, asOf: '2026-10-18' }, { config })
} finally {
  await closeContext(actor.context)
  await browser.close()
}

const sql = readSql('case3-post-correction-balance-movements', `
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
const afterAvailable = Number(String(uiAnnual?.available ?? 'NaN').replace(',', '.'))
const beforeAvailable = Number(String(beforeBalance.available).replace(',', '.'))
const expectedAvailable = beforeAvailable + 2
const historyRows = (uiHistory?.requestRows as Array<Record<string, any>> | undefined) ?? []
const correctionRows = (uiHistory?.correctionRows as Array<Record<string, any>> | undefined) ?? []
const expectedHistory = historyRows.some((row) => row.status === 'superseded' && String(row.dateRange).includes('03/05/2026'))
  && historyRows.some((row) => row.status === 'approved' && String(row.dateRange).includes('05/05/2026'))
const record = {
  case: 3,
  alias,
  derived: true,
  postApprovalReadOnly: true,
  history: {
    originalSupersededVisible: historyRows.some((row) => row.status === 'superseded'),
    replacementApprovedVisible: historyRows.some((row) => row.status === 'approved'),
    requestRows: historyRows.map((row) => ({ leaveType: row.leaveType, dateRange: row.dateRange, status: row.status })),
    correctionRows,
    expectedHistory,
  },
  balance: {
    before: { opening: beforeBalance.opening, accrued: beforeBalance.accrued, taken: beforeBalance.taken,
      adjusted: beforeBalance.adjusted, available: beforeBalance.available },
    afterUi: uiAnnual ? { opening: uiAnnual.opening, accrued: uiAnnual.accrued, taken: uiAnnual.taken,
      adjusted: uiAnnual.adjusted, available: uiAnnual.available } : null,
    afterLedger: ledger,
    expectedAvailableAfterCorrection: expectedAvailable.toFixed(2),
    actualAvailable: Number.isFinite(afterAvailable) ? afterAvailable.toFixed(2) : null,
    restoredDays: Number.isFinite(afterAvailable) ? Number((afterAvailable - beforeAvailable).toFixed(2)) : null,
    formula: 'opening + accrued − taken + adjusted',
    verdict: Number.isFinite(afterAvailable) && Math.abs(afterAvailable - expectedAvailable) < 0.011 ? 'PASS' : 'FAIL',
  },
  sqlEvidence: sql.path,
}
saveData('case3-post-approval-readback', record)
process.stdout.write(JSON.stringify({ history: record.history, balance: record.balance }, null, 2) + '\n')
