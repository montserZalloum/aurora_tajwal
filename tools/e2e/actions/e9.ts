import type { Locator } from 'playwright-core'
import { clickAndWaitForApi } from '../act.js'
import { HarnessError } from '../errors.js'
import { byTestIdOrText, choose, onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export type OpeningPlanKind = 'advance_plan' | 'withheld_unvouchered' | 'suspense' | 'leave_balance' | 'ss_registered_wage' | 'hire_date'
type PlanResponse = { id?: string; plan?: { id?: string; kind?: string; status?: string } }

function planActions(page: ActionPage, sourceRef: string): Locator {
  const escaped = sourceRef.replaceAll('\\', '\\\\').replaceAll('"', '\\"')
  const sourceRefMarker = page.locator(`[data-testid="e9-plan-source-ref"][data-source-ref="${escaped}"]`)
  return page.getByTestId('e9-plan-row').filter({ has: sourceRefMarker }).first()
}

function planForm(page: ActionPage): Locator {
  return page.getByTestId('e9-plan-modal')
    .or(page.getByText(/إدخال خطة افتتاحية|تعديل خطة افتتاحية/, { exact: true }).locator('xpath=../..'))
    .first()
}

function verifyDialog(page: ActionPage): Locator {
  return page.getByTestId('e9-verify-modal')
    .or(page.getByText('تحقق من الخطة (أربع عيون)', { exact: true }).locator('xpath=../..'))
    .first()
}

function control(dialog: Locator, testId: string, label: string): Locator {
  const fallback = dialog.locator('label').filter({ hasText: label }).last().locator('xpath=..').locator('input, select, textarea').first()
  return dialog.getByTestId(testId).or(dialog.getByLabel(label, { exact: true })).or(fallback).first()
}

async function choosePlanPerson(dialog: Locator, key: string): Promise<void> {
  const picker = dialog.getByTestId('e9-plan-person')
  const input = picker.getByTestId('e9-plan-person-input')
  await input.fill(key)
  const option = picker.getByTestId('e9-plan-person-option').filter({ hasText: key }).first()
  await option.waitFor({ state: 'visible' })
  await option.click()
}

async function selectBatch(page: ActionPage, label: string): Promise<string> {
  const select = page.getByTestId('e9-batch-select')
  await select.waitFor({ state: 'visible' })
  const options = select.locator('option').filter({ hasText: label })
  const count = await options.count()
  if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one E-9 batch named ${label}.`)
  const value = await options.first().getAttribute('value')
  if (!value) throw new HarnessError('SELECTOR_NOT_FOUND', `E-9 batch ${label} has no select value.`)
  await select.selectOption(value)
  await page.waitForURL((url) => url.searchParams.get('batch') === value)
  await page.getByText(label, { exact: true }).first().waitFor({ state: 'visible' })
  await page.waitForLoadState('networkidle')
  return value
}

export async function readWorkbench(page: ActionPage, input: { batch?: string } = {}, opts: ActionOptions = {}) {
  return onScreen(page, 'E-9', 'readWorkbench', opts, async () => {
    await Promise.any([
      page.getByTestId('e9-create-batch').waitFor({ state: 'visible' }),
      page.getByTestId('e9-batch-select').waitFor({ state: 'visible' }),
    ])
    if (input.batch) await selectBatch(page, input.batch)
    const canOpenBatch = await page.getByTestId('e9-create-batch').isVisible().catch(() => false)
    const toolbar = page.locator('div.bg-white.border-b').last()
    const headerText = await toolbar.innerText().catch(() => '')
    const asOf = headerText.match(/\d{1,2}\/\d{1,2}\/\d{4}/)?.[0] ?? null
    const statusBadge = toolbar.getByText(/مسودة|مطابقة|مُرحَّلة|مرحّلة/).first()
    return {
      hasBatchPicker: await page.getByTestId('e9-batch-select').isVisible().catch(() => false),
      planRows: await page.getByTestId('e9-plan-row').count(),
      canOpenBatch,
      asOfDateShown: asOf !== null,
      asOfDateText: asOf,
      batchStatusShown: await statusBadge.isVisible().catch(() => false),
    }
  })
}

export async function openBatch(page: ActionPage, input: { asOf: string; label: string; source?: 'customer' | 'internal' }, opts: ActionOptions = {}) {
  return onScreen(page, 'E-9', 'openBatch', opts, async () => {
    const asOf = page.getByTestId('e9-open-as-of').or(page.getByLabel('تاريخ الأساس', { exact: true })).first()
    const label = page.getByTestId('e9-open-label').or(page.locator('label').filter({ hasText: 'اسم الدفعة' }).last().locator('xpath=..').locator('input').first()).first()
    await asOf.fill(input.asOf)
    await label.fill(input.label)
    await page.getByTestId('e9-open-source').selectOption(input.source ?? 'customer')
    const response = await clickAndWaitForApi(byTestIdOrText(page, 'e9-create-batch', 'button', 'فتح الدفعة'), {
      page, method: 'POST', urlPattern: /\/api\/opening-balances\/batches(?:\?|$)/,
    })
    const body = response.json as { id?: string }
    return { status: response.status, batchId: body.id, label: input.label, asOf: input.asOf }
  })
}

export async function createPlan(page: ActionPage, input: {
  batch: string
  kind: OpeningPlanKind
  person: string
  sourceRef: string
  contract?: string
  amount?: string
  days?: string
  leaveType?: string
  contractYearAnchor?: string
  expiresOn?: string
  hireDate?: string
  ssNumber?: string
  ssFrom?: string
  voucherNo?: string
  voucherDate?: string
  channel?: 'bank' | 'cash' | 'exchange_house' | 'wallet'
  installmentsTotal?: string
  installmentsPosted?: string
  note?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'E-9', 'createPlan', opts, async () => {
    await selectBatch(page, input.batch)
    await byTestIdOrText(page, 'e9-open-plan', 'button', 'إدخال خطة').click()
    const dialog = planForm(page)
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('e9-plan-kind').selectOption(input.kind)
    await choosePlanPerson(dialog, input.person)
    if (input.contract) await choose(dialog.getByTestId('e9-plan-contract'), input.contract)
    await control(dialog, 'e9-plan-source-ref', 'المرجع').fill(input.sourceRef)
    if (input.amount !== undefined) await control(dialog, 'e9-plan-amount', 'المبلغ (دينار)').fill(input.amount)
    if (input.kind === 'leave_balance') {
      if (input.days !== undefined) await control(dialog, 'e9-plan-days', 'الأيام').fill(input.days)
      if (input.leaveType) await choose(dialog.getByTestId('e9-plan-leave-type'), input.leaveType)
      if (input.contractYearAnchor) await control(dialog, 'e9-plan-year-anchor', 'مرساة السنة التعاقدية').fill(input.contractYearAnchor)
      if (input.expiresOn) await control(dialog, 'e9-plan-expires-on', 'ينتهي في (اختياري)').fill(input.expiresOn)
    }
    if (input.kind === 'advance_plan') {
      if (input.voucherNo) await control(dialog, 'e9-plan-voucher-no', 'رقم السند').fill(input.voucherNo)
      if (input.voucherDate) await control(dialog, 'e9-plan-voucher-date', 'تاريخ السند').fill(input.voucherDate)
      if (input.channel) await dialog.getByTestId('e9-plan-channel').selectOption(input.channel)
      if (input.installmentsTotal) await control(dialog, 'e9-plan-installments-total', 'عدد الأقساط').fill(input.installmentsTotal)
      if (input.installmentsPosted) await control(dialog, 'e9-plan-installments-posted', 'الأقساط المرحّلة قبل القطع').fill(input.installmentsPosted)
    }
    if (input.kind === 'ss_registered_wage') {
      await dialog.getByTestId('e9-plan-ss-enrolled').selectOption('true')
      if (input.ssNumber) await control(dialog, 'e9-plan-ss-number', 'رقم الضمان').fill(input.ssNumber)
      if (input.ssFrom) await control(dialog, 'e9-plan-ss-from', 'مشترك منذ').fill(input.ssFrom)
    }
    if (input.kind === 'hire_date' && input.hireDate) await control(dialog, 'e9-plan-hire-date', 'تاريخ التعيين').fill(input.hireDate)
    if (input.note) await control(dialog, 'e9-plan-note', 'ملاحظة (اختياري)').fill(input.note)
    const response = await clickAndWaitForApi(byTestIdOrText(page, 'e9-plan-submit', 'button', 'إدخال الخطة'), {
      page, method: 'POST', urlPattern: /\/api\/opening-balances\/batches\/[^/]+\/plans(?:\?|$)/,
    })
    const body = response.json as PlanResponse
    return { status: response.status, planId: body.id ?? body.plan?.id, kind: input.kind, sourceRef: input.sourceRef }
  })
}

export async function verifyPlan(page: ActionPage, input: { batch: string; sourceRef: string; note: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'E-9', 'verifyPlan', opts, async () => {
    await selectBatch(page, input.batch)
    const actions = planActions(page, input.sourceRef)
    await actions.waitFor({ state: 'visible' })
    await actions.getByTestId('e9-plan-verify').or(actions.getByRole('button', { name: 'تحقق', exact: true })).first().click()
    const dialog = verifyDialog(page)
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('e9-verify-note').fill(input.note)
    const response = await clickAndWaitForApi(byTestIdOrText(page, 'e9-verify-confirm', 'button', 'تأكيد التحقق'), {
      page, method: 'POST', urlPattern: /\/api\/opening-balances\/plans\/[^/]+\/verify(?:\?|$)/,
    })
    return { status: response.status, sourceRef: input.sourceRef }
  })
}

export async function reconcileBatch(page: ActionPage, input: { batch: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'E-9', 'reconcileBatch', opts, async () => {
    await selectBatch(page, input.batch)
    const response = await clickAndWaitForApi(byTestIdOrText(page, 'e9-reconcile', 'button', 'مطابقة'), {
      page, method: 'POST', urlPattern: /\/api\/opening-balances\/batches\/[^/]+\/reconcile(?:\?|$)/,
    })
    return { status: response.status, controls: Array.isArray(response.json) ? response.json.length : 0 }
  })
}

export async function setPlanInstallmentAmounts(page: ActionPage, input: {
  batch: string
  sourceRef: string
  amounts: string[]
}, opts: ActionOptions = {}) {
  return onScreen(page, 'E-9', 'setPlanInstallmentAmounts', opts, async () => {
    await selectBatch(page, input.batch)
    const actions = planActions(page, input.sourceRef)
    await actions.waitFor({ state: 'visible' })
    await actions.getByTestId('e9-plan-edit').or(actions.getByRole('button', { name: 'تعديل', exact: true })).first().click()
    const form = planForm(page)
    await form.waitFor({ state: 'visible' })
    if (await form.getByTestId('e9-plan-kind').inputValue() !== 'advance_plan') {
      throw new HarnessError('CONFIGURATION', 'E-9 installment schedule editing requires an advance plan.')
    }
    const installmentInputs = form.locator('input[data-testid^="e9-installment-amount-"]')
    const count = await installmentInputs.count()
    if (count !== input.amounts.length) {
      throw new HarnessError('CONFIGURATION', `E-9 schedule has ${count} installments; ${input.amounts.length} amounts were supplied.`)
    }
    for (let index = 0; index < input.amounts.length; index += 1) {
      await installmentInputs.nth(index).fill(input.amounts[index]!)
    }
    const response = await clickAndWaitForApi(form.getByTestId('e9-plan-submit'), {
      page, method: 'PUT', urlPattern: /\/api\/opening-balances\/plans\/[^/?]+(?:\?|$)/,
    })
    return { status: response.status, sourceRef: input.sourceRef, updatedInstallments: count }
  })
}

export type ControlTotalInput = { key: string; value: string }
export async function supplyControlTotals(page: ActionPage, input: {
  batch: string
  controls: ControlTotalInput[]
  suppliedBy: string
  sourceDocumentKey: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'E-9', 'supplyControlTotals', opts, async () => {
    const batchId = await selectBatch(page, input.batch)
    await page.getByTestId('e9-open-controls').click()
    const dialog = page.getByTestId('e9-supply-modal')
      .or(page.getByText('أرقام ضبط العميل', { exact: true }).locator('xpath=../..'))
      .first()
    await dialog.waitFor({ state: 'visible' })
    const rows = dialog.getByTestId('e9-supply-row')
    await rows.first().waitFor({ state: 'visible' })
    const requiredKeys = await rows.evaluateAll((items) => items.map((item) => item.getAttribute('data-row-key') ?? ''))
    const suppliedKeys = new Set(input.controls.map((control) => control.key))
    const missing = requiredKeys.filter((key) => !suppliedKeys.has(key))
    const extra = [...suppliedKeys].filter((key) => !requiredKeys.includes(key))
    if (missing.length || extra.length) {
      throw new HarnessError('CONFIGURATION', `E-9 controls do not match required keys (missing ${missing.length}, extra ${extra.length}).`)
    }
    for (const controlInput of input.controls) {
      const escaped = controlInput.key.replaceAll('\\', '\\\\').replaceAll('"', '\\"')
      const row = dialog.locator(`[data-testid="e9-supply-row"][data-row-key="${escaped}"]`)
      await row.getByTestId('e9-supply-value').fill(controlInput.value)
      await row.getByTestId('e9-supply-provider').fill(input.suppliedBy)
      await row.getByTestId('e9-supply-source').fill(input.sourceDocumentKey)
    }
    const response = await clickAndWaitForApi(dialog.getByTestId('e9-supply-save'), {
      page, method: 'PUT', urlPattern: new RegExp(`/api/opening-balances/batches/${batchId}/control-totals(?:\\?|$)`),
    })
    const result = Array.isArray(response.json) ? response.json : []
    return { status: response.status, controlRows: result.length }
  })
}

export async function postBatch(page: ActionPage, input: { batch: string; reason: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'E-9', 'postBatch', opts, async () => {
    await selectBatch(page, input.batch)
    await byTestIdOrText(page, 'e9-post-batch', 'button', 'ترحيل الدفعة').click()
    const dialog = page.getByTestId('e9-post-modal')
      .or(page.getByText('تأكيد ترحيل الدفعة', { exact: true }).locator('xpath=../..'))
      .first()
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('e9-post-reason').fill(input.reason)
    const response = await clickAndWaitForApi(byTestIdOrText(page, 'e9-post-confirm-button', 'button', 'تأكيد الترحيل'), {
      page, method: 'POST', urlPattern: /\/api\/opening-balances\/batches\/[^/]+\/post(?:\?|$)/,
    })
    return { status: response.status, batch: input.batch }
  })
}

/** Replay a posted batch's UI endpoint to verify that posting is idempotent. */
export async function probePostBatchIdempotency(page: ActionPage, input: { batch: string; reason: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'E-9', 'probePostBatchIdempotency', opts, async () => {
    const batchId = await selectBatch(page, input.batch)
    const response = await page.evaluate(async ({ batchId, reason }) => {
      const result = await fetch(`/api/opening-balances/batches/${encodeURIComponent(batchId)}/post`, {
        method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reason }),
      })
      let body: { code?: string; status?: string } = {}
      try { body = await result.json() as typeof body } catch { /* status is sufficient */ }
      return { status: result.status, code: body.code ?? '', batchStatus: body.status ?? '' }
    }, { batchId, reason: input.reason })
    return { status: response.status, code: response.code, batchStatus: response.batchStatus }
  })
}
