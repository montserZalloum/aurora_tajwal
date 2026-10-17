import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { p12 } from '../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gdv2_g88_override_p12'
const actor = 'QA-SHUT0405-PAYROLL'
const person = '90010' // S014
const cycleId = '01M4ZPK1FYCNXTTF8GR5YWX4G0'
const month = '2026-05'
if (config.expectedDb !== database || config.apiPort !== 3752 || config.appPort !== 4952) {
  throw new HarnessError('CONFIGURATION', 'G-88 P-12 follow-up requires its guarded QA2 clone and assigned ports.')
}

const save = (name: string, value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data', name), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, name: string) => JSON.parse(readonlyQuery(sql, { name, config }).result.trim()) as Record<string, any>

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const captured: Array<Promise<Record<string, any>>> = []
  const captureRead = (response: import('playwright-core').Response) => {
    const url = new URL(response.url())
    if (response.request().method() === 'GET' && url.pathname.startsWith('/api/')
      && (/payroll\/runs$/.test(url.pathname) || /payslip$/.test(url.pathname) || /settlements/.test(url.pathname))) {
      captured.push(response.json().then((body) => ({ method: 'GET', url: `${url.pathname}${url.search}`, status: response.status(), body })))
    }
  }
  page.on('response', captureRead)
  const readiness = await p12.readCycleReadiness(page, { person, cycleId, month }, {
    config, evidence: 'shot', evidenceKey: 'g88-followup-p12-may-readiness',
  })
  const apiReads = await Promise.all(captured)
  page.off('response', captureRead)
  const displayedMonth = await page.getByTestId('p12-month').evaluate((node) => {
    const select = node.tagName.toLowerCase() === 'select' ? node as HTMLSelectElement : node.querySelector('select')
    return select?.value ?? (node as HTMLInputElement).value ?? ''
  })
  const readinessApi = await page.evaluate(async (selectedCycleId) => {
    const query = new URLSearchParams({ cycle: selectedCycleId, page: '1', limit: '100' })
    const response = await fetch(`/api/payroll/runs?${query}`, { credentials: 'include' })
    let body: any = {}
    try { body = await response.json() } catch { /* status is still recorded */ }
    return { method: 'GET', url: `/api/payroll/runs?${query}`, status: response.status, body }
  }, cycleId)

  let settlement: Record<string, any> | null = null
  let settlementError: Record<string, unknown> | null = null
  if (readiness.assembleEnabled) {
    try {
      settlement = await p12.settlePersonCycle(page, { person, cycleId, month }, {
        config, evidence: 'full', evidenceKey: 'g88-followup-p12-may-settlement',
      }) as unknown as Record<string, any>
      await page.addStyleTag({ content: '[data-testid="p12-person"]{color:transparent!important;text-shadow:none!important}[data-testid="p12-slip-row"]>td:first-child{color:transparent!important;text-shadow:none!important}' })
      await page.screenshot({ path: path.join(config.runDir, 'screenshots', 'g88-followup-p12-may-settled.png'), fullPage: true, animations: 'disabled' })
    } catch (error) {
      settlementError = {
        classification: error instanceof ProductError ? 'product-or-fixture' : 'harness',
        kind: error instanceof ProductError ? error.kind : null,
        status: error instanceof ProductError ? error.status ?? null : null,
        message: error instanceof Error ? error.message : String(error),
        payload: error instanceof ProductError ? error.payload ?? null : null,
      }
    }
  } else {
    settlementError = { classification: 'harness-or-readiness', message: readiness.readinessText,
      note: `P-12 Assemble remains disabled after selecting ${month}; compare the captured API responses with the visible reason.` }
  }

  const readback = query(`
    WITH target AS (
      SELECT a.id advance_id, ai.sequence, ai.amount, ai.due_period, ai.posted_payslip_line_id,
        ai.allocation_payroll_run_id, ai.allocation_pay_cycle_id, p.id person_id
      FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id JOIN person p ON p.id=a.person_id
      WHERE a.voucher_no='QA-SHUT0405-ADV-S014' AND ai.due_period='2026-05' AND ai.cancelled_at IS NULL
    ), chosen_settlement AS (
      SELECT s.* FROM settlement s WHERE s.pay_cycle_id=${quote(cycleId)}
        AND s.person_id=(SELECT person_id FROM target) ORDER BY s.settled_at DESC NULLS LAST LIMIT 1
    )
    SELECT json_build_object(
      'database', current_database(),
      'latestFrozenCyclePayment', (SELECT json_build_object('id',r.id,'sequence',r.sequence,'versionKind',r.version_kind,'status',r.status,'frozen',r.frozen)
        FROM payroll_run r WHERE r.id=(SELECT allocation_payroll_run_id FROM target)),
      'target', (SELECT json_build_object('amount',t.amount::text,'duePeriod',t.due_period,'postedLineId',t.posted_payslip_line_id,
        'ownerRunId',t.allocation_payroll_run_id,'ownerCycleId',t.allocation_pay_cycle_id) FROM target t),
      'ownerRecoveredEventCount', (SELECT count(*) FROM target t JOIN advance_instalment_allocation_event e
        ON e.advance_id=t.advance_id AND e.sequence=t.sequence AND e.payroll_run_id=t.allocation_payroll_run_id WHERE e.event_type='recovered'),
      'settlement', (SELECT json_build_object('id',s.id,'status',s.status,'net',s.net::text,'netPayable',s.net_payable::text,
        'payslipIds',s.payslip_ids,'instructionAmount',(SELECT pi.amount::text FROM payment_instruction pi WHERE pi.settlement_id=s.id ORDER BY pi.id LIMIT 1))
        FROM chosen_settlement s),
      'settlementAdvanceLineCount', (SELECT count(*) FROM chosen_settlement s JOIN payslip p ON p.id=ANY(s.payslip_ids)
        JOIN payslip_line pl ON pl.payslip_id=p.id WHERE pl.line_type='advance_repayment'),
      'settlementAdvanceAmount', (SELECT coalesce(sum(abs(pl.amount)),0)::text FROM chosen_settlement s JOIN payslip p ON p.id=ANY(s.payslip_ids)
        JOIN payslip_line pl ON pl.payslip_id=p.id WHERE pl.line_type='advance_repayment'),
      'settlementContainsOwnerLine', (SELECT EXISTS(SELECT 1 FROM chosen_settlement s JOIN payslip p ON p.id=ANY(s.payslip_ids)
        JOIN payslip_line pl ON pl.payslip_id=p.id JOIN target t ON pl.id=t.posted_payslip_line_id))
    )::text
  `, 'g88-followup-p12-may-readback')

  const checks = {
    monthSelectedInP12: displayedMonth === month,
    frozenRunPresentInApi: readinessApi.status === 200 && (readinessApi.body.rows ?? []).some((row: any) => row.id === readback.target.ownerRunId && row.frozen === true),
    assembleEnabledForMayCycleSlip: readiness.assembleEnabled,
    settlementAccepted: settlement?.assembly?.httpStatus >= 200 && settlement?.settlement?.httpStatus < 300,
    settlementSettled: settlement?.settlement?.settlementStatus === 'settled' && readback.settlement?.status === 'settled',
    ownerHasOneRecoveredEvent: Number(readback.ownerRecoveredEventCount) === 1,
    settlementHasAdvanceLineOnce: Number(readback.settlementAdvanceLineCount) === 1 && Number(readback.settlementAdvanceAmount) === 70,
    settlementContainsOwnerLine: readback.settlementContainsOwnerLine === true,
  }
  const output = {
    database, actor, target: 'S014 / 90010', cycleId, month,
    causeOfPriorDisabledState: {
      classification: 'harness',
      evidence: 'The first cycle readiness call did not choose a month; P-12 defaulted to 2026-10 while the selected free-date cycle had a May payslip. UI said no slips, while GET /api/payroll/runs?cycle=… returned the completed payment run. Selecting 2026-05 through the P-12 month picker corrected the mismatch.',
    },
    readiness: { displayedMonth, ui: readiness, networkReads: apiReads, directApi: readinessApi },
    settlement, settlementError, readback, checks,
    result: Object.values(checks).every(Boolean) ? 'PASS' : 'REVIEW',
  }
  save('g88-followup-p12-month.json', output)
  process.stdout.write(`${output.result} G-88 P-12 May readiness/settlement ${JSON.stringify({ displayedMonth, readinessText: readiness.readinessText, assembleEnabled: readiness.assembleEnabled, settlementStatus: readback.settlement?.status, advanceLineCount: readback.settlementAdvanceLineCount, advanceAmount: readback.settlementAdvanceAmount })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
