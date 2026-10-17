import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { p2, p4, p12 } from '../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gdv2_g88_override_p12'
const actor = 'QA-SHUT0405-PAYROLL'
const cycleId = '01M4ZPK1FYCNXTTF8GR5YWX4G0'
const person = '90010' // S014, the seeded JOD 70 May instalment in this cycle.
if (config.expectedDb !== database || config.apiPort !== 3752 || config.appPort !== 4952) {
  throw new HarnessError('CONFIGURATION', 'G-88 editable override/P-12 follow-up requires its guarded QA2 clone and assigned ports.')
}

const save = (name: string, value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data', name), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, name: string) => JSON.parse(readonlyQuery(sql, { name, config }).result.trim()) as Record<string, any>
const idOf = (run: Record<string, any>, label: string) => {
  const id = String(run.id ?? '')
  if (!/^[A-Z0-9]{20,}$/.test(id)) throw new HarnessError('AUTOMATION', `${label} omitted a stable run id.`)
  return id
}

async function readReadinessApi(page: Awaited<ReturnType<typeof loginAs>>, selectedCycleId: string) {
  return page.evaluate(async (cycle) => {
    const query = new URLSearchParams({ cycle, page: '1', limit: '100' })
    const response = await fetch(`/api/payroll/runs?${query}`, { credentials: 'include' })
    let body: unknown = null
    try { body = await response.json() } catch { /* status and empty body remain evidence */ }
    return { method: 'GET', url: `/api/payroll/runs?${query}`, status: response.status, body }
  }, selectedCycleId)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const paymentRun = await p2.runPayCycle(page, { cycleId, stage: 'payment' }, {
    config, evidence: 'full', evidenceKey: 'g88-followup-cycle-payment-unfrozen',
  }) as unknown as Record<string, any>
  const runId = idOf(paymentRun, 'P-2 payment version')
  const sequence = Number(paymentRun.sequence)
  if (!Number.isSafeInteger(sequence) || sequence < 1) throw new HarnessError('AUTOMATION', 'P-2 payment version omitted its sequence.')

  const p4ApiReads: Array<Promise<Record<string, any>>> = []
  const captureP4Api = (response: import('playwright-core').Response) => {
    const url = new URL(response.url())
    if (response.request().method() === 'GET' && /\/api\/persons\/[^/]+\/payslip$/.test(url.pathname)
      && url.searchParams.get('period') === '2026-05') {
      p4ApiReads.push(response.json().then((body) => ({ status: response.status(), url: `${url.pathname}${url.search}`, body })))
    }
  }
  page.on('response', captureP4Api)
  const slip = await p4.readPayslip(page, { person, month: '2026-05' }, {
    config, evidence: 'full', evidenceKey: 'g88-followup-p4-unfrozen-current-version',
  })
  const p4Api = (await Promise.all(p4ApiReads)).at(-1)
  page.off('response', captureP4Api)
  if (!p4Api || p4Api.status !== 200 || p4Api.body.run_id !== runId
    || !p4Api.body.versions?.some((version: any) => version.run_id === runId && version.is_current)) {
    throw new HarnessError('AUTOMATION', `P-4 current-version API did not identify the un-frozen P-2 payment version ${runId}: ${JSON.stringify(p4Api ?? null)}`)
  }
  const advances = slip.lines.filter((line) => /advance_repayment/i.test(line.type) || /قسط سلفة|قسط السلفة/.test(line.text))
  if (advances.length !== 1 || !advances[0]?.id) {
    throw new HarnessError('DATABASE', `P-4 did not render exactly one S014 cycle advance line: ${JSON.stringify(slip.lines)}`)
  }
  const advanceLine = advances[0]
  let uiRefusal: Record<string, unknown>
  try {
    await p4.proposeOverride(page, {
      person, month: '2026-05', line: advanceLine.id,
      appliedValue: '10.0000', reason: 'صافي سالب — تعليق موثّق', note: 'G-88 اختبار رفض اقتطاع جزئي لقسط السلفة',
    }, { config, evidence: 'full', evidenceKey: 'g88-followup-p4-partial-refusal-ui' })
    uiRefusal = { observation: 'proposal unexpectedly opened or submitted', expectedArabicMessage: false }
  } catch (error) {
    if (!(error instanceof ProductError)) throw error
    uiRefusal = {
      observation: 'P-4 refused the advance-line override before opening the proposal form',
      statusFromAction: error.status ?? null,
      message: error.message,
      expectedArabicMessage: error.message.includes('قسط السلفة يُسترد كاملاً أو يُرحّل إلى الشهر التالي'),
    }
  }
  const escapedLineId = advanceLine.id.replaceAll('"', '\\"')
  const uiButton = page.locator(`[data-testid="p4-row"][data-row-key="${escapedLineId}"]`).getByTestId('p4-override')
  const uiControl = { disabled: await uiButton.isDisabled(), title: await uiButton.getAttribute('title'), label: (await uiButton.innerText()).trim() }
  await page.addStyleTag({ content: '[data-testid="p4-person-search-input"]{color:transparent!important;text-shadow:none!important}' })
  await uiButton.hover().catch(() => undefined)
  await page.waitForTimeout(750)
  await page.screenshot({ path: path.join(config.runDir, 'screenshots', 'g88-followup-p4-partial-refusal.png'), fullPage: true, animations: 'disabled' })

  const reasonReply = await page.evaluate(async () => {
    const response = await fetch('/api/reason-codes?domain=payroll', { credentials: 'include' })
    let body: any = {}
    try { body = await response.json() } catch { /* status is retained */ }
    return { status: response.status, body }
  })
  const reasonCodeId = (reasonReply.body.rows ?? []).find((row: any) => typeof row.id === 'string')?.id as string | undefined
  if (reasonReply.status !== 200 || !reasonCodeId) {
    throw new HarnessError('CONFIGURATION', `P-4 could not read an active payroll reason for the negative API probe: ${JSON.stringify(reasonReply)}`)
  }
  const overrideRequestKey = randomUUID()
  const apiRefusal = await page.evaluate(async ({ lineId, reasonCodeId, requestKey }) => {
    const response = await fetch('/api/overrides', {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': requestKey },
      body: JSON.stringify({ subject: { payslip_line: lineId }, applied_value: '10.0000', reason_code_id: reasonCodeId,
        note: 'G-88 negative probe: partial advance instalment override' }),
    })
    let body: any = {}
    try { body = await response.json() } catch { /* status is retained */ }
    const error = body.error && typeof body.error === 'object' ? body.error : body
    return { method: 'POST', url: '/api/overrides', status: response.status, code: error.code ?? null,
      messageAr: error.messageAr ?? error.message_ar ?? null, details: error.details ?? null }
  }, { lineId: advanceLine.id, reasonCodeId, requestKey: overrideRequestKey })

  const readinessBefore = await p12.readCycleReadiness(page, { person, cycleId, month: '2026-05' }, {
    config, evidence: 'shot', evidenceKey: 'g88-followup-p12-before-freeze',
  })
  const readinessApiBefore = await readReadinessApi(page, cycleId)
  const freeze = await p2.freezeRun(page, {
    runId, sequence, reason: 'تثبيت نسخة الدفع لاختبار جاهزية التسوية في P-12',
  }, { config, evidence: 'full', evidenceKey: 'g88-followup-cycle-payment-freeze' })
  const readinessAfter = await p12.readCycleReadiness(page, { person, cycleId, month: '2026-05' }, {
    config, evidence: 'shot', evidenceKey: 'g88-followup-p12-after-freeze',
  })
  const readinessApiAfter = await readReadinessApi(page, cycleId)

  let settlement: Record<string, any> | null = null
  let settlementError: Record<string, unknown> | null = null
  if (readinessAfter.assembleEnabled) {
    try {
      settlement = await p12.settlePersonCycle(page, { person, cycleId, month: '2026-05' }, {
        config, evidence: 'full', evidenceKey: 'g88-followup-p12-settle-s014',
      }) as unknown as Record<string, any>
      await page.addStyleTag({ content: '[data-testid="p12-person"]{color:transparent!important;text-shadow:none!important}[data-testid="p12-slip-row"]>td:first-child{color:transparent!important;text-shadow:none!important}' })
      await page.screenshot({ path: path.join(config.runDir, 'screenshots', 'g88-followup-p12-settled.png'), fullPage: true, animations: 'disabled' })
    } catch (error) {
      settlementError = { classification: error instanceof ProductError ? 'product-or-fixture' : 'harness', kind: error instanceof ProductError ? error.kind : null,
        status: error instanceof ProductError ? error.status ?? null : null, message: error instanceof Error ? error.message : String(error),
        payload: error instanceof ProductError ? error.payload ?? null : null }
    }
  } else {
    settlementError = { classification: 'fixture/readiness', message: readinessAfter.readinessText,
      note: 'Assemble remains disabled after the P-2 freeze; inspect the captured P-12 readiness API body.' }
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
      'cycleRun', (SELECT json_build_object('id',r.id,'sequence',r.sequence,'versionKind',r.version_kind,'status',r.status,'frozen',r.frozen)
        FROM payroll_run r WHERE r.id=${quote(runId)}),
      'target', (SELECT json_build_object('amount',t.amount::text,'duePeriod',t.due_period,'postedLineId',t.posted_payslip_line_id,
        'ownerRunId',t.allocation_payroll_run_id,'ownerCycleId',t.allocation_pay_cycle_id) FROM target t),
      'postedLine', (SELECT json_build_object('id',pl.id,'type',pl.line_type,'amount',pl.amount::text,'runId',s.payroll_run_id)
        FROM target t JOIN payslip_line pl ON pl.id=t.posted_payslip_line_id JOIN payslip s ON s.id=pl.payslip_id),
      'recoveryEvents', (SELECT coalesce(json_agg(json_build_object('type',e.event_type,'amount',e.amount::text,'runId',e.payroll_run_id,
        'cycleId',e.pay_cycle_id) ORDER BY e.occurred_at,e.id),'[]'::json)
        FROM target t JOIN advance_instalment_allocation_event e ON e.advance_id=t.advance_id AND e.sequence=t.sequence WHERE e.event_type='recovered'),
      'overrideRowsForAdvanceLine', (SELECT count(*) FROM target t JOIN override o ON o.subject_ref->>'payslip_line'=t.posted_payslip_line_id),
      'settlement', (SELECT json_build_object('id',s.id,'status',s.status,'net',s.net::text,'netPayable',s.net_payable::text,
        'payslipIds',s.payslip_ids,'instructionAmount',(SELECT pi.amount::text FROM payment_instruction pi WHERE pi.settlement_id=s.id ORDER BY pi.id LIMIT 1))
        FROM chosen_settlement s),
      'settlementAdvanceLineCount', (SELECT count(*) FROM chosen_settlement s JOIN payslip p ON p.id=ANY(s.payslip_ids)
        JOIN payslip_line pl ON pl.payslip_id=p.id WHERE pl.line_type='advance_repayment'),
      'settlementAdvanceAmount', (SELECT coalesce(sum(abs(pl.amount)),0)::text FROM chosen_settlement s JOIN payslip p ON p.id=ANY(s.payslip_ids)
        JOIN payslip_line pl ON pl.payslip_id=p.id WHERE pl.line_type='advance_repayment')
    )::text
  `, 'g88-followup-p4-p12-readback')

  const apiExpected = apiRefusal.status === 422 && typeof apiRefusal.messageAr === 'string'
    && apiRefusal.messageAr.includes('قسط السلفة') && apiRefusal.messageAr.includes('جزئياً')
  const uiExpected = uiControl.disabled && uiControl.title?.includes('قسط السلفة يُسترد كاملاً أو يُرحّل إلى الشهر التالي')
    && uiRefusal.expectedArabicMessage === true
  const p12Expected = readinessBefore.assembleEnabled === false && readinessAfter.assembleEnabled === true
    && readback.settlement?.status === 'settled' && Number(readback.settlementAdvanceLineCount) === 1
    && Number(readback.settlementAdvanceAmount) === 70
  const output = {
    database, actor, cycleId, targetPerson: 'S014 / 90010',
    independentExpected: 'PD-394 requires the JOD 70 instalment to be recovered whole. A JOD 10 partial override must be refused; after P-2 freezes the owning payment version, P-12 should settle its cycle slip and include the advance deduction exactly once.',
    paymentRun, p4: { version: runId, versionApi: p4Api, actionVersion: slip.version, status: slip.status, net: slip.net, line: advanceLine, uiControl, uiRefusal },
    partialOverrideApi: { reasonLookupStatus: reasonReply.status, reasonLabelAr: reasonReply.body.rows.find((row: any) => row.id === reasonCodeId)?.name_ar ?? null,
      idempotencyKey: overrideRequestKey, ...apiRefusal },
    p12: { readinessBefore, readinessApiBefore, freeze, readinessAfter, readinessApiAfter, settlement, settlementError },
    readback,
    verdicts: {
      partialOverride: apiExpected && uiExpected && Number(readback.overrideRowsForAdvanceLine) === 0 ? 'PASS' : 'REVIEW',
      p12AssemblyAndSettlement: p12Expected ? 'PASS' : 'REVIEW',
      p12InitialDisabledReason: readinessBefore.assembleEnabled === false ? 'expected pre-freeze gate; P-2 freeze was completed in product UI' : 'unexpectedly enabled before freeze',
    },
    result: apiExpected && uiExpected && Number(readback.overrideRowsForAdvanceLine) === 0 && p12Expected ? 'PASS' : 'REVIEW',
  }
  save('g88-followup-p4-p12.json', output)
  process.stdout.write(`${output.result} G-88 editable P-4 refusal and P-12 settlement ${JSON.stringify({ apiStatus: apiRefusal.status, uiTitle: uiControl.title, beforeFreezeReady: readinessBefore.assembleEnabled, afterFreezeReady: readinessAfter.assembleEnabled, settlementStatus: readback.settlement?.status, advanceLines: readback.settlementAdvanceLineCount, advanceAmount: readback.settlementAdvanceAmount })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
