import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3, p2, p4, p12 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { sanitizeTraceArchive, step } from '../../../../../../tools/e2e/evidence.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

type Person = { alias: string; jobNumber: string; personId: string; nameAr: string }
type Run = { id: string; sequence: number; status: string; checkpoint: string }
type Allowance = { id: string; scope: string; amount: string; validity: string; note: string }

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdv1_gold05_202605_g82j') {
  throw new HarnessError('CONFIGURATION', 'G-82 requires the guarded Golden May lane 1 clone.')
}

const runDir = config.runDir
const month = '2026-05'
const scopePath = path.resolve(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/stage2-gold05-p2-seq2-run.json')
const scope = (JSON.parse(readFileSync(scopePath, 'utf8')) as { departmentId?: string }).departmentId
if (!scope) throw new HarnessError('CONFIGURATION', 'G-82 Golden May payroll scope is missing from its source run map.')
const alias = 'D04'
const hrActor = 'QA-GOLD05-HR'
const payrollActor = 'QA-GOLD05-PAYROLL'
const peoplePath = path.resolve(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/registered-people.json')
const people = JSON.parse(readFileSync(peoplePath, 'utf8')) as Person[]
const person = people.find((candidate) => candidate.alias === alias)
if (!person) throw new HarnessError('CONFIGURATION', 'G-82 target alias is missing from the Golden source map.')

const outputDir = path.join(runDir, 'data')
const screenshotDir = path.join(runDir, 'screenshots')
mkdirSync(outputDir, { recursive: true, mode: 0o700 })
mkdirSync(screenshotDir, { recursive: true, mode: 0o700 })

const expectedAmount = '80.0000'
const trackedRuns: Run[] = []
const operations: Array<Record<string, unknown>> = []
const results: Record<string, unknown> = {
  gap: 'G-82', database: config.expectedDb, alias, month,
  expected: { scope: 'personal', amount: expectedAmount, rule: 'BR-11: personal_allowance = amount; never prorated' },
  trackedRuns, operations,
}
let contractId = ''
let temporaryOriginalId = ''
let baselineNet4 = ''
let finalRun: Run | null = null
let finalAllowance: Allowance | null = null
let unrelatedRun: Run | null = null
let stepError: unknown

const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: hrActor })
const payrollContext = await createContext(browser, { config, userId: payrollActor })

async function maskIdentity(page: import('playwright-core').Page): Promise<void> {
  const css = '[data-testid*="person"]{color:transparent!important;-webkit-text-fill-color:transparent!important;background:#111827!important;text-shadow:none!important;filter:blur(14px)!important}' +
    '[data-testid*="person"] *{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;filter:blur(14px)!important}' +
    'main input{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important}' +
    '[data-testid="p12-slip-row"]>td:first-child{color:transparent!important;background:#111827!important;text-shadow:none!important}'
  await page.addStyleTag({ content: css }).catch(() => undefined)
  for (const value of [person.nameAr, person.jobNumber]) {
    const matching = page.getByText(value, { exact: true })
    for (let index = 0; index < await matching.count(); index += 1) {
      await matching.nth(index).evaluate((element) => {
        const node = element as HTMLElement
        node.style.color = 'transparent'
        node.style.backgroundColor = '#111827'
        node.style.textShadow = 'none'
      }).catch(() => undefined)
    }
  }
}

async function screenshot(page: import('playwright-core').Page, file: string): Promise<void> {
  await maskIdentity(page)
  await page.screenshot({
    path: path.join(screenshotDir, file), animations: 'disabled', fullPage: true,
    mask: [page.locator('main input'), page.locator('table').nth(1), page.getByText(person.nameAr, { exact: true }), page.getByText(person.jobNumber, { exact: true }), page.locator('[data-testid="p12-slip-row"] > td:first-child')],
    maskColor: '#111827',
  })
}

function amount4(value: string): bigint {
  const match = value.replaceAll(',', '').match(/-?\d+(?:\.\d+)?/)
  if (!match) throw new HarnessError('AUTOMATION', 'A visible monetary value could not be parsed to four decimals.')
  const negative = match[0].startsWith('-')
  const pieces = match[0].replace(/^-/, '').split('.')
  const units = BigInt(pieces[0] || '0') * 10_000n + BigInt((pieces[1] || '').padEnd(4, '0').slice(0, 4))
  return negative ? -units : units
}

function money4(value: bigint): string {
  const negative = value < 0n
  const absolute = negative ? -value : value
  return (negative ? '-' : '') + String(absolute / 10_000n) + '.' + String(absolute % 10_000n).padStart(4, '0')
}

function truncate2(value: bigint): string {
  const negative = value < 0n
  const absolute = negative ? -value : value
  const cents = absolute / 100n
  return (negative ? '-' : '') + String(cents / 100n) + '.' + String(cents % 100n).padStart(2, '0')
}

function finalNumber(value: string): string {
  const values = value.replaceAll(',', '').match(/-?\d+\.\d{2,4}/g)
  if (!values?.length) throw new HarnessError('AUTOMATION', 'P-4/P-12 did not render a parseable monetary net.')
  return values.at(-1)!
}

function numericAllowance(row: Allowance): string {
  return money4(amount4(row.amount))
}

function productSummary(error: unknown) {
  if (error instanceof ProductError) {
    const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
    const messageValue = [payload.messageAr, payload.message_ar, payload.message, error.message].find((value) => typeof value === 'string')
    return {
      class: 'product', status: error.status ?? null, code: String(payload.code ?? ''),
      reason: JSON.stringify(payload).includes('payroll_run_stale_allowance') ? 'payroll_run_stale_allowance' : null,
      message: typeof messageValue === 'string' ? messageValue.replace(/\s+/g, ' ').slice(0, 220) : '',
    }
  }
  if (error instanceof HarnessError) return { class: 'harness', kind: error.kind }
  return { class: 'uncertain', kind: error instanceof Error ? error.name : 'unknown' }
}

function isCompleted(run: { status: string; halts?: unknown[] }): boolean {
  return /مكتمل/.test(run.status) && (!run.halts || run.halts.length === 0)
}

async function assertStaleState(page: import('playwright-core').Page, run: Run, expectedStale: boolean, filename: string) {
  const state = await p2.readAllowanceStaleState(page, { month, scope, runId: run.id, sequence: run.sequence, expectStale: expectedStale }, { config })
  if (state.sequence !== String(run.sequence) || state.version !== 'الصرف' || state.allowance_stale !== expectedStale) {
    throw new HarnessError('AUTOMATION', 'P-2 stale badge did not match expected sequence ' + run.sequence + '.')
  }
  await screenshot(page, filename)
  return state
}

async function recompute(page: import('playwright-core').Page, prior: Run, checkpoint: string): Promise<Run> {
  const result = await p2.recomputeAllowance(page, { month, scope, runId: prior.id, sequence: prior.sequence }, { config })
  if (!/مكتمل/.test(result.status)) throw new HarnessError('AUTOMATION', 'P-2 recompute ' + checkpoint + ' did not complete.')
  const next: Run = { id: result.id, sequence: result.sequence, status: result.status.replace(/\s+/g, ' ').trim(), checkpoint }
  if (next.sequence <= prior.sequence) throw new HarnessError('AUTOMATION', 'P-2 allowance recompute did not advance the payment sequence.')
  trackedRuns.push(next)
  const state = await p2.readAllowanceStaleState(page, { month, scope, runId: prior.id, sequence: prior.sequence }, { config })
  const oldRow = state.runs.find((item) => item.id === prior.id)
  const newRow = state.runs.find((item) => item.id === next.id)
  if (!oldRow?.allowance_stale || !newRow || newRow.allowance_stale) {
    throw new HarnessError('AUTOMATION', 'P-2 did not retain the old stale sequence and show recompute fresh.')
  }
  await screenshot(page, 'g82-p2-recomputed-' + checkpoint + '.png')
  operations.push({ operation: 'recompute', checkpoint, priorSequence: prior.sequence, sequence: next.sequence, status: next.status, oldSequenceStillStale: true, newSequenceStale: false })
  return next
}

const payroll = await loginAs(payrollContext, payrollActor, config)
const hr = await loginAs(hrContext, hrActor, config)
await maskIdentity(payroll)
await maskIdentity(hr)

try {
  await step(payroll, {
    name: 'G-82 allowance writes invalidate only overlapping open payroll runs',
    actor: 'QA-GOLD05-HR for E-3; QA-GOLD05-PAYROLL for P-2, P-4 and P-12',
    screen: 'E-3 → P-2 → P-4 → P-12',
    action: 'Compute a non-frozen May payment run, exercise allowance create/amend/end/void through E-3, verify P-2 stale refusal and new sequences, then freeze, amend after freeze and settle through P-12.',
    expected: 'May allowance writes stale the affected open run; freeze is refused with the Arabic recovery message; recompute leaves the old sequence stale and creates a fresh sequence; unrelated June stays fresh; a post-freeze change leaves the frozen snapshot and P-12 amount unchanged.',
    observed: (value) => value ? 'Final May sequence ' + value.finalSequence + '; ' + value.writeCount + ' pre-freeze writes; P-12 net ' + value.settlementNet + '.' : 'No completed browser result.',
  }, async () => {
    const contractResult = await e3.readContracts(hr, { person: person.jobNumber, asOf: '2026-05-01' }, { config })
    const activeContracts = contractResult.contracts.filter((row) => row.id)
    if (activeContracts.length !== 1) throw new HarnessError('CONFIGURATION', 'G-82 expected one active alias contract.')
    contractId = activeContracts[0]!.id
    const existing = await e3.readAllowances(hr, { person: person.jobNumber, contract: contractId, asOf: '2026-05-01' }, { config })
    if (existing.allowances.some((row) => row.scope.includes('شخصي') && !row.validity.includes('ملغى'))) {
      throw new HarnessError('DATABASE_GUARD', 'G-82 fixture already has an active personal allowance.')
    }

    const may = await p2.runPayroll(payroll, { month, scope, stage: 'payment' }, { config })
    const initial: Run = { id: may.id, sequence: may.sequence, status: may.status.replace(/\s+/g, ' ').trim(), checkpoint: 'initial_payment' }
    trackedRuns.push(initial)
    if (!isCompleted(may)) throw new HarnessError('DATABASE_GUARD', 'Golden May payment run did not compute without blockers.')
    await screenshot(payroll, 'g82-p2-initial-may-computed.png')

    const baseline = await p4.readPayslip(payroll, { person: person.jobNumber, month }, { config })
    if (!/محسوبة|مكتمل|مجمّد/.test(baseline.status)) throw new HarnessError('DATABASE_GUARD', 'P-4 did not show the computed May payslip.')
    baselineNet4 = finalNumber(baseline.net)
    const baselinePersonal = baseline.lines.filter((line) => /شخصي|personal/i.test(line.type + ' ' + line.text))
    if (baselinePersonal.length) throw new HarnessError('DATABASE_GUARD', 'Baseline May payslip already has a personal allowance line.')
    await screenshot(payroll, 'g82-p4-baseline-before-allowance.png')

    try {
      const june = await p2.runPayroll(payroll, { month: '2026-06', scope, stage: 'payment' }, { config })
      unrelatedRun = { id: june.id, sequence: june.sequence, status: june.status.replace(/\s+/g, ' ').trim(), checkpoint: 'unrelated_june_control' }
      const juneState = await p2.readAllowanceStaleState(payroll, { month: '2026-06', scope, runId: june.id, sequence: june.sequence, expectStale: false }, { config })
      if (juneState.sequence !== String(june.sequence) || juneState.version !== 'الصرف' || juneState.allowance_stale) {
        throw new HarnessError('AUTOMATION', 'The unrelated June run was already marked stale before the May allowance changes.')
      }
      operations.push({ operation: 'unrelated_month_control', month: '2026-06', sequence: unrelatedRun.sequence, status: unrelatedRun.status, stale: false })
      await screenshot(payroll, 'g82-p2-unrelated-june-control.png')
    } catch (error) {
      operations.push({ operation: 'unrelated_month_control', month: '2026-06', available: false, failure: productSummary(error) })
    }

    const createResponse = await e3.addAllowance(hr, {
      person: person.jobNumber, contract: contractId, scope: 'purpose', amount: '100.0000',
      validFrom: '2026-05-01', validTo: '2026-06-01',
      reason: 'G-82 QA: create temporary purpose allowance for freshness verification.',
      note: 'G-82 QA temporary purpose row; ended and voided before final May settlement.',
    }, { config })
    const afterCreate = await e3.readAllowances(hr, { person: person.jobNumber, contract: contractId, asOf: '2026-05-01' }, { config })
    let temporary = afterCreate.allowances.filter((row) => row.scope.includes('الغرض') && numericAllowance(row) === '100.0000' && !row.validity.includes('ملغى'))
    if (temporary.length !== 1) throw new HarnessError('AUTOMATION', 'E-3 did not show exactly one newly created temporary purpose allowance.')
    temporaryOriginalId = temporary[0]!.id
    await screenshot(hr, 'g82-e3-after-create.png')
    operations.push({ operation: 'create', status: Number((createResponse as { status?: unknown }).status ?? 201), amount: '100.0000', period: '2026-05', actor: 'HR' })

    const staleAfterCreate = await assertStaleState(payroll, initial, true, 'g82-p2-stale-after-create.png')
    const arabicMessage = 'تغيّرت بيانات البدلات بعد آخر احتساب.'
    const freezeRecoveryMessage = 'تغيّرت بيانات البدلات بعد آخر احتساب. أعد احتساب الرواتب قبل المتابعة.'
    if (!staleAfterCreate.callout?.includes(arabicMessage)) throw new HarnessError('AUTOMATION', 'P-2 stale callout omitted the required Arabic recovery message.')
    const freezeRefusal = await p2.probeStaleFreezeRefusal(payroll, {
      month,
      scope,
      sequence: initial.sequence,
      runId: initial.id,
      reason: 'G-82 QA stale allowance freeze refusal.',
      expectRefusal: { status: 409, reason: 'payroll_run_stale_allowance', messageArIncludes: freezeRecoveryMessage },
    }, { config })
    const refusalState = await p2.readAllowanceStaleState(payroll, { month, scope, runId: initial.id, sequence: initial.sequence }, { config })
    if (!refusalState.callout?.includes(arabicMessage)) throw new HarnessError('AUTOMATION', 'P-2 did not retain the Arabic stale message after freeze refusal.')
    await screenshot(payroll, 'g82-p2-freeze-refused.png')
    operations.push({ operation: 'freeze_refusal', status: freezeRefusal.httpStatus, classification: 'expected product refusal', reason: freezeRefusal.refusalReason, messageAr: freezeRefusal.messageAr, p2FreezeControlHidden: true })

    let current = await recompute(payroll, initial, 'after-create')

    await e3.amendAllowance(hr, {
      person: person.jobNumber, contract: contractId, allowance: temporary[0]!.id,
      amount: '120.0000', effectiveFrom: '2026-05-02', asOf: '2026-05-02',
      reason: 'G-82 QA: amend temporary purpose allowance for freshness verification.',
    }, { config })
    const afterAmend = await e3.readAllowances(hr, { person: person.jobNumber, contract: contractId, asOf: '2026-05-02' }, { config })
    const amended = afterAmend.allowances.filter((row) => row.scope.includes('الغرض') && numericAllowance(row) === '120.0000' && !row.validity.includes('ملغى'))
    if (amended.length !== 1) throw new HarnessError('AUTOMATION', 'E-3 did not show one amended purpose allowance successor.')
    temporary = amended
    await screenshot(hr, 'g82-e3-after-amend.png')
    const amendState = await assertStaleState(payroll, current, true, 'g82-p2-stale-after-amend.png')
    if (!amendState.callout?.includes('تغيّرت بيانات البدلات')) throw new HarnessError('AUTOMATION', 'P-2 did not show stale state after E-3 amount amendment.')
    operations.push({ operation: 'amend', fromAmount: '100.0000', toAmount: '120.0000', effectiveFrom: '2026-05-02', classification: 'stale' })
    current = await recompute(payroll, current, 'after-amend')

    await e3.endAllowance(hr, {
      person: person.jobNumber, contract: contractId, allowance: temporary[0]!.id,
      effectiveTo: '2026-05-10', asOf: '2026-05-02',
      reason: 'G-82 QA: end temporary purpose allowance for freshness verification.',
    }, { config })
    await screenshot(hr, 'g82-e3-after-end.png')
    const endState = await assertStaleState(payroll, current, true, 'g82-p2-stale-after-end.png')
    if (!endState.callout?.includes('تغيّرت بيانات البدلات')) throw new HarnessError('AUTOMATION', 'P-2 did not show stale state after E-3 allowance end.')
    operations.push({ operation: 'end', effectiveTo: '2026-05-10', classification: 'stale' })
    current = await recompute(payroll, current, 'after-end')

    await e3.voidAllowance(hr, {
      person: person.jobNumber, contract: contractId, allowance: temporary[0]!.id,
      asOf: '2026-05-02', reason: 'G-82 QA: void temporary purpose successor for freshness verification.',
    }, { config })
    await screenshot(hr, 'g82-e3-after-void.png')
    const voidState = await assertStaleState(payroll, current, true, 'g82-p2-stale-after-void.png')
    if (!voidState.callout?.includes('تغيّرت بيانات البدلات')) throw new HarnessError('AUTOMATION', 'P-2 did not show stale state after E-3 allowance void.')
    operations.push({ operation: 'void', classification: 'stale' })
    current = await recompute(payroll, current, 'after-void')

    const afterSuccessorVoid = await e3.readAllowances(hr, { person: person.jobNumber, contract: contractId, asOf: '2026-05-01' }, { config })
    const predecessor = afterSuccessorVoid.allowances.find((row) => row.id === temporaryOriginalId)
    if (!predecessor || predecessor.validity.includes('ملغى')) {
      throw new HarnessError('AUTOMATION', 'E-3 did not retain the original purpose segment for explicit void read-back.')
    }
    await e3.voidAllowance(hr, {
      person: person.jobNumber, contract: contractId, allowance: temporaryOriginalId,
      asOf: '2026-05-01', reason: 'G-82 QA: void original purpose segment so it cannot affect the final personal settlement.',
    }, { config })
    await screenshot(hr, 'g82-e3-after-void-predecessor.png')
    const predecessorVoidState = await assertStaleState(payroll, current, true, 'g82-p2-stale-after-void-predecessor.png')
    if (!predecessorVoidState.callout?.includes('تغيّرت بيانات البدلات')) {
      throw new HarnessError('AUTOMATION', 'P-2 did not show stale state after the original E-3 purpose segment was voided.')
    }
    operations.push({ operation: 'void_predecessor', classification: 'stale' })
    current = await recompute(payroll, current, 'after-void-predecessor')

    await e3.addAllowance(hr, {
      person: person.jobNumber, contract: contractId, scope: 'personal', amount: expectedAmount,
      validFrom: '2026-05-01', validTo: '2026-06-01',
      reason: 'G-82 QA: create final personal allowance for frozen settlement verification.',
      note: 'G-82 QA final May amount; BR-11 never prorates personal allowance.',
    }, { config })
    const afterFinal = await e3.readAllowances(hr, { person: person.jobNumber, contract: contractId, asOf: '2026-05-01' }, { config })
    const finalRows = afterFinal.allowances.filter((row) => row.scope.includes('شخصي') && numericAllowance(row) === expectedAmount && !row.validity.includes('ملغى'))
    if (finalRows.length !== 1) throw new HarnessError('AUTOMATION', 'E-3 did not show exactly one active final personal allowance.')
    finalAllowance = finalRows[0]!
    await screenshot(hr, 'g82-e3-final-allowance.png')
    const finalStale = await assertStaleState(payroll, current, true, 'g82-p2-stale-before-final-recompute.png')
    if (!finalStale.callout?.includes('تغيّرت بيانات البدلات')) throw new HarnessError('AUTOMATION', 'P-2 did not show stale state after final allowance create.')
    operations.push({ operation: 'create_final', amount: expectedAmount, effectiveFrom: '2026-05-01', effectiveTo: '2026-06-01', classification: 'stale' })
    current = await recompute(payroll, current, 'final-allowance')
    finalRun = current

    const finalSlip = await p4.readPayslip(payroll, { person: person.jobNumber, month }, { config })
    const personalLines = finalSlip.lines.filter((line) => /شخصي|personal/i.test(line.type + ' ' + line.text))
    const personalAmount = personalLines.reduce((sum, line) => sum + amount4(line.amount), 0n)
    const expectedNet4 = amount4(baselineNet4) + amount4(expectedAmount)
    const actualNet4 = amount4(finalNumber(finalSlip.net))
    if (personalAmount !== amount4(expectedAmount)) throw new HarnessError('AUTOMATION', 'P-4 personal allowance line does not equal the BR-11 unprorated amount.')
    if (actualNet4 !== expectedNet4) throw new HarnessError('AUTOMATION', 'P-4 net did not equal baseline net plus the independently expected allowance.')
    await screenshot(payroll, 'g82-p4-final-allowance-before-freeze.png')

    const freeze = await p2.freezeRun(payroll, { runId: finalRun.id, sequence: finalRun.sequence, reason: 'G-82 QA final fresh allowance run verified.' }, { config })
    if (freeze.status !== 'frozen') throw new HarnessError('AUTOMATION', 'P-2 did not freeze the fresh final May payment run.')
    await screenshot(payroll, 'g82-p2-final-run-frozen.png')

    await e3.amendAllowance(hr, {
      person: person.jobNumber, contract: contractId, allowance: finalAllowance.id,
      amount: '90.0000', effectiveFrom: '2026-05-02', asOf: '2026-05-02',
      reason: 'G-82 QA: post-freeze amendment verifies frozen snapshot preservation.',
    }, { config })
    const postFreezeState = await p2.readAllowanceStaleState(payroll, { month, scope, runId: finalRun.id, sequence: finalRun.sequence, expectStale: false }, { config })
    if (postFreezeState.sequence !== String(finalRun.sequence)
      || postFreezeState.version !== 'الصرف'
      || postFreezeState.allowance_stale) {
      throw new HarnessError('AUTOMATION', 'P-2 marked the frozen run stale after the allowance amendment.')
    }
    await screenshot(payroll, 'g82-p2-frozen-run-after-allowance-change.png')
    operations.push({ operation: 'post_freeze_amend', fromAmount: '80.0000', liveAmount: '90.0000', frozenRunStatus: freeze.status, frozenRunStale: false, frozenSnapshotRetained: true })

    if (unrelatedRun) {
      const juneState = await p2.readAllowanceStaleState(payroll, { month: '2026-06', scope, runId: unrelatedRun.id, sequence: unrelatedRun.sequence, expectStale: false }, { config })
      if (juneState.sequence !== String(unrelatedRun.sequence)
        || juneState.version !== 'الصرف'
        || juneState.allowance_stale) {
        throw new HarnessError('AUTOMATION', 'The unrelated June run became stale after May allowance writes.')
      }
      await screenshot(payroll, 'g82-p2-unrelated-june-stays-fresh.png')
    }

    const frozenSlip = await p4.readPayslip(payroll, { person: person.jobNumber, month }, { config })
    const frozenPersonal = frozenSlip.lines.filter((line) => /شخصي|personal/i.test(line.type + ' ' + line.text)).reduce((sum, line) => sum + amount4(line.amount), 0n)
    const frozenNet4 = amount4(finalNumber(frozenSlip.net))
    if (frozenPersonal !== amount4(expectedAmount) || frozenNet4 !== expectedNet4) {
      throw new HarnessError('AUTOMATION', 'P-4 changed the frozen allowance line or net after the later E-3 amendment.')
    }
    await screenshot(payroll, 'g82-p4-frozen-snapshot-after-allowance-change.png')

    const readiness = await p12.readRunReadiness(payroll, { person: person.jobNumber, month }, { config })
    await screenshot(payroll, 'g82-p12-readiness-after-frozen-edit.png')
    const settled = await p12.settlePerson(payroll, { person: person.jobNumber, month }, { config })
    const actualSettlementNet = settled.assembly.net ?? ''
    const expectedSettlementNet = truncate2(expectedNet4)
    if (settled.settlement.httpStatus !== 201 || !/settled|paid|مكتمل|مصروف|تم الصرف/i.test(settled.settlement.settlementStatus)) {
      throw new HarnessError('AUTOMATION', 'P-12 did not settle the frozen May snapshot after the post-freeze allowance edit.')
    }
    if (truncate2(amount4(finalNumber(actualSettlementNet))) !== expectedSettlementNet) {
      throw new HarnessError('AUTOMATION', 'P-12 net did not equal one TRUNC(baseline net + BR-11 allowance, 2).')
    }
    await screenshot(payroll, 'g82-p12-settlement-after-frozen-edit.png')

    return {
      finalSequence: finalRun.sequence,
      writeCount: operations.filter((item) => ['create', 'amend', 'end', 'void', 'void_predecessor', 'create_final'].includes(String(item.operation))).length,
      baselineNet: baselineNet4, finalAllowance: expectedAmount, p4FinalNet: money4(expectedNet4),
      frozenP4NetAfterLiveAmendment: money4(frozenNet4), settlementNet: actualSettlementNet,
      expectedSettlementNet,
      unrelatedJuneSequence: unrelatedRun?.sequence ?? null,
      readiness: { readinessVisible: readiness.readinessVisible, assembleEnabled: readiness.assembleEnabled, settleEnabled: readiness.settleEnabled },
    }
  }, config, { evidence: 'full', evidenceKey: 'g82-allowance-staleness-money-path' })
} catch (error) {
  stepError = error
} finally {
  const tracePath = path.join(runDir, 'traces', 'g82-allowance-staleness-money-path.zip')
  sanitizeTraceArchive(tracePath, { identifiers: people.flatMap((row) => [row.nameAr, row.jobNumber, row.personId, row.employeeNumber]) })
  await closeContext(hrContext)
  await closeContext(payrollContext)
  await browser.close()
}

function quote(value: string): string {
  return "'" + value.replaceAll("'", "''") + "'"
}

const runValues = trackedRuns.map((run) => '(' + quote(run.checkpoint) + ',' + run.sequence + ',' + quote(run.id) + ')').join(',')
const safeRunValues = runValues || "('none',0,'')"
const unrelatedValues = unrelatedRun
  ? '(' + quote(unrelatedRun.checkpoint) + ',' + unrelatedRun.sequence + ',' + quote(unrelatedRun.id) + ')'
  : "('unavailable',0,'')"
const startFilter = new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString()
const sql = [
  'WITH target_person AS (',
  '  SELECT p.id AS person_id, ec.id AS contract_id, ec.department_id',
  '  FROM person p JOIN employment_contract ec ON ec.person_id=p.id',
  '  WHERE p.master_job_number=' + quote(person.jobNumber) + ' AND ec.id=' + quote(contractId),
  '), tracked_runs(checkpoint,sequence,id) AS (VALUES ' + safeRunValues + '),',
  'unrelated_run(checkpoint,sequence,id) AS (VALUES ' + unrelatedValues + '),',
  'all_may_runs AS (',
  '  SELECT r.sequence,r.version_kind,r.status,r.frozen,r.allowance_stale_at IS NOT NULL AS allowance_stale',
  '  FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id CROSS JOIN target_person tp',
  "  WHERE ap.year_month='2026-05' AND ap.department_id=tp.department_id",
  '),',
  'run_rows AS (',
  '  SELECT tr.checkpoint,r.sequence,r.version_kind,r.status,r.frozen,r.allowance_stale_at IS NOT NULL AS allowance_stale,',
  '         ap.year_month,(ap.department_id=tp.department_id) AS target_department,',
  "         COALESCE((SELECT json_agg(json_build_object('lineType',pl.line_type::text,'amount',pl.exact_amount::numeric(18,4)::text,'payable',pl.payable) ORDER BY pl.line_type::text)",
  '           FROM payslip ps JOIN payslip_line pl ON pl.payslip_id=ps.id',
  "           WHERE ps.payroll_run_id=r.id AND ps.person_id=tp.person_id AND pl.line_type::text ILIKE '%allowance%'),'[]'::json) AS allowance_lines",
  '  FROM tracked_runs tr JOIN payroll_run r ON r.id=tr.id JOIN accounting_period ap ON ap.id=r.accounting_period_id CROSS JOIN target_person tp',
  '), audit_rows AS (',
  "  SELECT ae.action,ae.actor_role,ae.reason IS NOT NULL AND btrim(ae.reason)<>'' AS reason_present,",
  "         COALESCE(ae.after->>'scope','') AS scope,COALESCE(ae.after->>'amount','') AS amount,",
  "         COALESCE(ae.after->>'valid_from','') AS valid_from,COALESCE(ae.after->>'valid_to','') AS valid_to,",
  "         COALESCE(ae.after->>'voided_at','') AS voided_at",
  "  FROM audit_event ae JOIN target_person tp ON ae.entity_id=tp.contract_id",
  "  WHERE ae.entity_type='employment_contract' AND ae.action IN ('create','update') AND ae.at >= " + quote(startFilter) + '::timestamptz',
  '), outside_stale AS (',
  '  SELECT count(*)::int AS count FROM payroll_run r LEFT JOIN accounting_period ap ON ap.id=r.accounting_period_id CROSS JOIN target_person tp',
  '  WHERE r.allowance_stale_at IS NOT NULL AND r.allowance_stale_at >= ' + quote(startFilter) + '::timestamptz',
  "    AND (ap.id IS NULL OR ap.year_month<>'2026-05' OR ap.department_id<>tp.department_id)",
  ')',
  'SELECT json_build_object(',
  "  'database',current_database(),'alias','" + alias + "',",
  "  'allowanceRows',(SELECT COALESCE(json_agg(json_build_object('scope',ca.scope,'amount',ca.amount::numeric(18,4)::text,'validFrom',ca.valid_from::text,'validTo',ca.valid_to::text,'voided',ca.voided_at IS NOT NULL) ORDER BY ca.valid_from,ca.amount),'[]'::json)",
  '    FROM contract_allowance ca JOIN target_person tp ON tp.contract_id=ca.employment_contract_id),',
  "  'trackedRuns',(SELECT COALESCE(json_agg(json_build_object('checkpoint',checkpoint,'sequence',sequence,'version',version_kind,'status',status,'frozen',frozen,'allowanceStale',allowance_stale,'month',year_month,'targetDepartment',target_department,'allowanceLines',allowance_lines) ORDER BY sequence),'[]'::json) FROM run_rows),",
  "  'allMayRuns',(SELECT COALESCE(json_agg(json_build_object('sequence',sequence,'version',version_kind,'status',status,'frozen',frozen,'allowanceStale',allowance_stale) ORDER BY sequence),'[]'::json) FROM all_may_runs),",
  "  'unrelatedJune',(SELECT COALESCE(json_agg(json_build_object('sequence',r.sequence,'status',r.status,'frozen',r.frozen,'allowanceStale',r.allowance_stale_at IS NOT NULL,'month',ap.year_month,'targetDepartment',ap.department_id=tp.department_id)),'[]'::json)",
  '    FROM unrelated_run ur JOIN payroll_run r ON r.id=ur.id JOIN accounting_period ap ON ap.id=r.accounting_period_id CROSS JOIN target_person tp),',
  "  'unrelatedStaleRunsCreatedDuringCase',(SELECT count FROM outside_stale),",
  "  'allowanceAudit',(SELECT COALESCE(json_agg(json_build_object('action',action,'actorRole',actor_role,'reasonPresent',reason_present,'scope',scope,'amount',amount,'validFrom',valid_from,'validTo',valid_to,'voidedAtPresent',voided_at<>'') ORDER BY action),'[]'::json) FROM audit_rows),",
  "  'settlement',(SELECT json_build_object('status',s.status,'net',s.net::numeric(18,4)::text,'netPayable',s.net_payable::numeric(18,4)::text)",
  "    FROM settlement s CROSS JOIN target_person tp WHERE s.person_id=tp.person_id AND s.period_ref='2026-05' ORDER BY s.settled_at DESC NULLS LAST LIMIT 1)",
  ')::text',
].join('\n')

let readback: unknown = null
let readbackPath = ''
try {
  const evidence = readonlyQuery(sql, { name: 'g82-allowance-staleness-and-settlement', config })
  readback = JSON.parse(evidence.result) as unknown
  readbackPath = path.relative(runDir, evidence.path).split(path.sep).join('/')
} catch (error) {
  results.sqlError = productSummary(error)
}

results.trackedRuns = trackedRuns.map(({ sequence, status, checkpoint }) => ({ sequence, status, checkpoint }))
results.operations = operations
results.readback = readback
results.sqlEvidence = readbackPath || null
if (finalRun) results.finalSequence = finalRun.sequence
if (unrelatedRun) results.unrelatedJuneSequence = unrelatedRun.sequence
if (baselineNet4) results.baselineNet = baselineNet4
if (finalAllowance) results.finalAllowanceAmount = numericAllowance(finalAllowance)
if (stepError !== undefined) results.failure = productSummary(stepError)

const dataPath = path.join(outputDir, 'g82-allowance-staleness.json')
writeFileSync(dataPath, JSON.stringify(results, null, 2) + '\n', { mode: 0o600 })
process.stdout.write(JSON.stringify({
  gap: 'G-82', database: config.expectedDb,
  passed: stepError === undefined && Boolean(unrelatedRun) && Boolean(readbackPath),
  failure: stepError === undefined ? null : productSummary(stepError),
  maySequences: trackedRuns.map((run) => run.sequence),
  unrelatedJuneSequence: unrelatedRun?.sequence ?? null,
  sqlEvidence: readbackPath || null,
  result: path.relative(runDir, dataPath).split(path.sep).join('/'),
}) + '\n')
