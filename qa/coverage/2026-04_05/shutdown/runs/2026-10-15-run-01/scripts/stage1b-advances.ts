import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p6 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type PersonInput = { alias: string; contractStart: string; AR: number }
type Registered = { alias: string; personId: string; jobNumber: string; nameAr: string }
type AdvanceRow = { id: string; personId: string; requestedAmount: string; approvedAmount: string | null; voucherNo: string | null; status: string; recoveryStatus: string; issueDate: string; firstDuePeriod: string; instalmentCount: number; payCycleId: string | null }

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_shut0405_202605'
const hrLogin = 'QA-SHUT0405-HR'
const payrollLogin = 'QA-SHUT0405-PAYROLL'
const pmLogin = 'QA-SHUT0405-PM'
const opensAt = '2026-10-15T00:00'
const closesAt = '2026-10-17T00:00'
const firstDuePeriod = '2026-05'
const inputs = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage1b-inputs.json'), 'utf8')) as { checks: { positiveArCount: number; positiveArTotal: number }; people: PersonInput[] }
const registered = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage1b-registered-people-contracts.json'), 'utf8')) as { database: string; peopleAndBaseContracts: Registered[] }
const org = JSON.parse(readFileSync(path.join(config.runDir, 'system/org.json'), 'utf8')) as { database: string; p9: { cycle: { id: string; advance_batch_id: string | null } } }
const positive = inputs.people.filter((person) => person.AR > 0)
if (config.expectedDb !== database || config.apiPort !== 3650 || config.appPort !== 4823
  || inputs.people.length !== 41 || positive.length !== 30 || inputs.checks.positiveArCount !== 30 || inputs.checks.positiveArTotal !== 3540
  || registered.database !== database || registered.peopleAndBaseContracts.length !== 41
  || org.database !== database || org.p9.cycle.advance_batch_id !== null) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 P-6 advance setup requires 41 aliases, 30 positive AR rows, the no-batch P-9 cycle and guarded DB.')
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, key: string) => readonlyQuery(sql, { name: `shut0405-p6-advances-${key}`, config }).result.trim()
const save = (name: string, value: unknown) => {
  const output = path.join(config.runDir, 'data', name)
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}
const personByAlias = new Map(registered.peopleAndBaseContracts.map((person) => [person.alias, person]))
const total = positive.reduce((sum, person) => sum + person.AR, 0)
if (total !== 3540) throw new HarnessError('CONFIGURATION', `SHUT0405 ADV-AR input totals ${total}, expected 3540.`)
const requestWindowRaw = query(`SELECT coalesce(json_agg(json_build_object('id',id,'scopeRef',scope_ref,'opensAt',opens_at::text,'closesAt',closes_at::text,'openedBy',opened_by)
  ORDER BY opens_at),'[]'::json)::text FROM advance_request_window WHERE scope_ref='all' AND opens_at=TIMESTAMPTZ '${opensAt}:00+03' AND closes_at=TIMESTAMPTZ '${closesAt}:00+03'`, 'request-window-before')
const matchingWindows = JSON.parse(requestWindowRaw) as Array<{ id: string; scopeRef: string; opensAt: string; closesAt: string; openedBy: string }>
if (matchingWindows.length > 1) throw new HarnessError('DATABASE', 'More than one exact SHUT0405 P-6 all-scope request window exists.')
let finalWindow: { id: string; scopeRef: string; opensAt: string; closesAt: string; openedBy: string } | null = matchingWindows[0] ?? null

const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: hrLogin })
const payrollContext = await createContext(browser, { config, userId: payrollLogin })
const pmContext = await createContext(browser, { config, userId: pmLogin })
const perPerson: Array<Record<string, unknown>> = []
try {
  const hr = await loginAs(hrContext, hrLogin, config)
  const payroll = await loginAs(payrollContext, payrollLogin, config)
  const pm = await loginAs(pmContext, pmLogin, config)
  if (!matchingWindows.length) {
    const opened = await p6.openRequestWindow(hr, { scope: 'all', opensAt, closesAt }, { config, evidence: 'shot', evidenceKey: 'stage1b-p6-request-window' })
    if (opened.status < 200 || opened.status >= 300) throw new ProductError('API_NON_2XX', `P-6 request window returned HTTP ${opened.status}.`, { status: opened.status, payload: opened.json })
  }
  const windowAfter = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'scopeRef',scope_ref,'opensAt',opens_at::text,'closesAt',closes_at::text,'openedBy',opened_by)
    ORDER BY opens_at),'[]'::json)::text FROM advance_request_window WHERE scope_ref='all' AND opens_at=TIMESTAMPTZ '${opensAt}:00+03' AND closes_at=TIMESTAMPTZ '${closesAt}:00+03'`, 'request-window-after')) as typeof matchingWindows
  if (windowAfter.length !== 1) throw new HarnessError('DATABASE', `P-6 exact request window readback has ${windowAfter.length} rows.`)
  finalWindow = windowAfter[0]!

  for (const [index, input] of positive.entries()) {
    const person = personByAlias.get(input.alias)
    if (!person?.personId || !person.nameAr) throw new HarnessError('CONFIGURATION', `P-6 person mapping is missing for ${input.alias}.`)
    const existingRaw = query(`SELECT json_build_object('id',id,'personId',person_id,'requestedAmount',requested_amount::text,'approvedAmount',approved_amount::text,
      'voucherNo',voucher_no,'status',status,'recoveryStatus',recovery_status,'issueDate',issue_date::text,'firstDuePeriod',first_due_period,
      'instalmentCount',instalment_count,'payCycleId',pay_cycle_id)::text FROM advance
      WHERE person_id=${quote(person.personId)} AND issue_date=DATE '${input.contractStart}' AND requested_amount=${input.AR}::numeric`, `${input.alias}-advance-before`)
    let advance: AdvanceRow | null = existingRaw ? JSON.parse(existingRaw) as AdvanceRow : null
    if (!advance) {
      const requested = await p6.requestAdvance(hr, {
        person: person.nameAr, amount: String(input.AR), issueDate: input.contractStart, firstDuePeriod, instalmentCount: 1,
      }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1b-first-advance-request-p6' } : {}) })
      if (requested.status < 200 || requested.status >= 300) throw new ProductError('API_NON_2XX', `P-6 request failed for ${input.alias}: HTTP ${requested.status}.`, { status: requested.status, payload: requested.json })
      const payload = requested.json as { advance?: AdvanceRow; request?: AdvanceRow; id?: string }
      const created = payload.advance ?? payload.request ?? payload
      if (!created.id) throw new HarnessError('AUTOMATION', `P-6 response had no advance id for ${input.alias}.`)
      const savedRaw = query(`SELECT json_build_object('id',id,'personId',person_id,'requestedAmount',requested_amount::text,'approvedAmount',approved_amount::text,
        'voucherNo',voucher_no,'status',status,'recoveryStatus',recovery_status,'issueDate',issue_date::text,'firstDuePeriod',first_due_period,
        'instalmentCount',instalment_count,'payCycleId',pay_cycle_id)::text FROM advance WHERE id=${quote(created.id)}`, `${input.alias}-advance-created`)
      if (!savedRaw) throw new HarnessError('DATABASE', `P-6 request did not persist for ${input.alias}.`)
      advance = JSON.parse(savedRaw) as AdvanceRow
    }
    if (advance.personId !== person.personId || Number(advance.requestedAmount) !== input.AR || advance.issueDate !== input.contractStart
      || advance.firstDuePeriod !== firstDuePeriod || advance.instalmentCount !== 1) {
      throw new HarnessError('DATABASE', `P-6 existing advance differs from ADV-AR for ${input.alias}: ${JSON.stringify(advance)}.`)
    }

    if (advance.status === 'requested') {
      await payroll.reload()
      const reviewed = await p6.reviewAdvance(payroll, { id: advance.id, approvedAmount: String(input.AR) }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1b-first-advance-review-p6' } : {}) })
      if (reviewed.status < 200 || reviewed.status >= 300) throw new ProductError('API_NON_2XX', `P-6 review failed for ${input.alias}: HTTP ${reviewed.status}.`, { status: reviewed.status, payload: reviewed.json })
      advance.status = 'under_review'
    }
    if (advance.status === 'under_review') {
      await pm.reload()
      const approved = await p6.approveAdvance(pm, { id: advance.id }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1b-first-advance-approval-p6' } : {}) })
      if (approved.status < 200 || approved.status >= 300) throw new ProductError('API_NON_2XX', `P-6 PM approval failed for ${input.alias}: HTTP ${approved.status}.`, { status: approved.status, payload: approved.json })
      advance.status = 'approved'
    }
    if (advance.status === 'approved' && !advance.voucherNo) {
      await payroll.reload()
      const voucherNo = `QA-SHUT0405-ADV-${input.alias}`
      const vouchered = await p6.voucherAdvance(payroll, { id: advance.id, voucherNo }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1b-first-advance-voucher-p6' } : {}) })
      if (vouchered.status < 200 || vouchered.status >= 300) throw new ProductError('API_NON_2XX', `P-6 voucher save failed for ${input.alias}: HTTP ${vouchered.status}.`, { status: vouchered.status, payload: vouchered.json })
      advance.voucherNo = voucherNo
    }
    if (advance.status !== 'disbursed') {
      await payroll.reload()
      const disbursed = await p6.disburseAdvance(payroll, { id: advance.id }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1b-first-advance-disbursement-p6' } : {}) })
      if (disbursed.status < 200 || disbursed.status >= 300) throw new ProductError('API_NON_2XX', `P-6 disbursement failed for ${input.alias}: HTTP ${disbursed.status}.`, { status: disbursed.status, payload: disbursed.json })
      advance.status = 'disbursed'
    }
    if (advance.voucherNo !== `QA-SHUT0405-ADV-${input.alias}`) throw new HarnessError('DATABASE', `P-6 voucher is not the labelled QA marker for ${input.alias}.`)
    await payroll.reload()
    const installmentRead = await p6.readInstallments(payroll, { id: advance.id }, { config })
    if (installmentRead.rows.length !== 1 || !installmentRead.rows[0]!.text.includes(firstDuePeriod)
      || !installmentRead.rows[0]!.text.includes(`${input.AR.toFixed(2)}`)) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', `P-6 installment UI differs for ${input.alias}: ${JSON.stringify(installmentRead.rows)}.`)
    }
    const finalRaw = query(`SELECT json_build_object('id',a.id,'personId',a.person_id,'requestedAmount',a.requested_amount::text,'approvedAmount',a.approved_amount::text,
      'voucherNo',a.voucher_no,'status',a.status,'recoveryStatus',a.recovery_status,'issueDate',a.issue_date::text,'firstDuePeriod',a.first_due_period,
      'instalmentCount',a.instalment_count,'payCycleId',a.pay_cycle_id,'disbursedAt',a.disbursed_at::text)::text FROM advance a WHERE a.id=${quote(advance.id)}`, `${input.alias}-advance-final`)
    advance = JSON.parse(finalRaw) as AdvanceRow
    if (advance.status !== 'disbursed' || Number(advance.requestedAmount) !== input.AR || Number(advance.approvedAmount) !== input.AR
      || advance.voucherNo !== `QA-SHUT0405-ADV-${input.alias}`) {
      throw new HarnessError('DATABASE', `P-6 final advance state/value differs for ${input.alias}: ${JSON.stringify(advance)}.`)
    }
    perPerson.push({ alias: input.alias, personId: person.personId, jobNumber: person.jobNumber, advanceId: advance.id, amount: input.AR,
      status: advance.status, recoveryStatus: advance.recoveryStatus, duePeriod: advance.firstDuePeriod, instalmentCount: advance.instalmentCount,
      payCycleId: advance.payCycleId, voucherNo: advance.voucherNo, disbursedAt: (advance as AdvanceRow & { disbursedAt?: string }).disbursedAt,
      uiInstallments: installmentRead.rows, syntheticVoucherLabel: 'synthetic QA marker; no external voucher asserted' })
    save('stage1b-advances.json', {
      database, path: 'P-9 advance batch unavailable (advance_batch_id null; batchCount 0) → P-6 request/review/PM approval/voucher/disbursement',
      actors: { request: `${hrLogin} / scoped HR`, review: `${payrollLogin} / scoped payroll`, approval: `${pmLogin} / entity-scoped project manager`, voucherAndDisbursement: `${payrollLogin} / scoped payroll` },
      requestWindow: windowAfter[0], count: perPerson.length, totalAmount: perPerson.reduce((sum, row) => sum + Number(row.amount), 0),
      duePeriod: firstDuePeriod, advances: perPerson,
    })
    process.stdout.write(`PASS SHUT0405 P-6 advance ${input.alias} ${perPerson.length}/30 amount=${input.AR}\n`)
  }
} finally {
  for (const context of [pmContext, payrollContext, hrContext]) await closeContext(context)
  await browser.close()
}

if (perPerson.length !== 30 || perPerson.reduce((sum, row) => sum + Number(row.amount), 0) !== 3540) {
  throw new HarnessError('DATABASE', `SHUT0405 P-6 advance count/total differs: ${perPerson.length}/${perPerson.reduce((sum, row) => sum + Number(row.amount), 0)}.`)
}
const personIds = registered.peopleAndBaseContracts.map((person) => quote(person.personId)).join(',')
const readback = JSON.parse(query(`SELECT json_build_object('database',current_database(),
  'advanceCount',(SELECT count(*) FROM advance WHERE person_id IN (${personIds}) AND voucher_no LIKE 'QA-SHUT0405-ADV-%' AND status='disbursed'),
  'totalAmount',(SELECT coalesce(sum(requested_amount),0)::text FROM advance WHERE person_id IN (${personIds}) AND voucher_no LIKE 'QA-SHUT0405-ADV-%' AND status='disbursed'),
  'installments',(SELECT count(*) FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id WHERE a.person_id IN (${personIds}) AND a.voucher_no LIKE 'QA-SHUT0405-ADV-%' AND ai.due_period='2026-05' AND ai.amount=a.requested_amount AND ai.cancelled_at IS NULL),
  'linkedToP9Cycle',(SELECT count(*) FROM advance WHERE person_id IN (${personIds}) AND voucher_no LIKE 'QA-SHUT0405-ADV-%' AND pay_cycle_id=${quote(org.p9.cycle.id)}))::text`, 'aggregate-readback')) as { database: string; advanceCount: number; totalAmount: string; installments: number; linkedToP9Cycle: number }
if (readback.database !== database || readback.advanceCount !== 30 || Number(readback.totalAmount) !== 3540 || readback.installments !== 30) {
  throw new HarnessError('DATABASE', `SHUT0405 P-6 final aggregate differs: ${JSON.stringify(readback)}.`)
}
save('stage1b-advances.json', {
  database, path: 'P-9 has no advance batch, so P-6 was used; each advance has one full May 2026 installment.',
  actors: { request: `${hrLogin} / scoped HR`, review: `${payrollLogin} / scoped payroll`, approval: `${pmLogin} / entity-scoped project manager`, voucherAndDisbursement: `${payrollLogin} / scoped payroll` },
  requestWindow: finalWindow, count: readback.advanceCount, totalAmount: Number(readback.totalAmount), duePeriod: firstDuePeriod,
  installmentCount: readback.installments, cycleLinkCount: readback.linkedToP9Cycle, advances: perPerson,
  syntheticVoucherLabel: 'QA-SHUT0405-ADV-Sxxx values are synthetic QA markers, not external vouchers.',
})
process.stdout.write(`PASS SHUT0405 P-6 advances ${JSON.stringify(readback)}\n`)
