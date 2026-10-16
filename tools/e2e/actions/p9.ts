import { PAY_CYCLE_END_MODE_LABEL_AR, type PayCycleEndMode } from '@tajwal/contracts'
import { clickAndWaitForApi } from '../act.js'
import { HarnessError } from '../errors.js'
import { onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export type FreeDateCycleDraft = {
  periodStart: string
  endMode: PayCycleEndMode
  periodEnd?: string | null
  declaredStandardDayHours: number
  payModelRuleId?: string | null
  advanceBatchId?: string | null
}

function assertDate(value: string, field: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw new HarnessError('CONFIGURATION', `P-9 ${field} must be a calendar date in YYYY-MM-DD format.`)
  }
}

function field(page: ActionPage, id: string, label: string) {
  const fallback = page.locator('label').filter({ hasText: label }).first().locator('xpath=..').locator('input')
  return page.getByTestId(id).or(fallback).first()
}

/** Read cycle choices rendered by the real screen. P-9 is legal-entity scoped. */
export async function readFreeDateCycles(page: ActionPage, opts: ActionOptions = {}) {
  return onScreen(page, 'P-9', 'readFreeDateCycles', opts, async () => {
    const select = page.getByTestId('p9-cycle-select').or(page.getByLabel('اختيار دورة', { exact: true })).first()
    await select.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    return select.locator('option').evaluateAll((nodes) => nodes
      .map((node) => ({ value: (node as HTMLOptionElement).value, label: (node.textContent ?? '').trim() }))
      .filter((option) => option.value !== ''))
  })
}

/** Inspect the visible P-6 request-window picker for one P-9 date range. */
export async function inspectAdvanceWindowOptions(page: ActionPage, input: { periodStart: string; periodEnd: string }, opts: ActionOptions = {}) {
  assertDate(input.periodStart, 'period start')
  assertDate(input.periodEnd, 'period end')
  if (input.periodEnd < input.periodStart) throw new HarnessError('CONFIGURATION', 'P-9 periodEnd must be on or after periodStart.')
  return onScreen(page, 'P-9', 'inspectAdvanceWindowOptions', opts, async () => {
    await field(page, 'p9-start', 'تاريخ البدء').fill(input.periodStart)
    await page.getByTestId('p9-end-mode-planned').or(page.getByRole('button', { name: 'نهاية محددة قابلة للتعديل', exact: true })).first().click()
    await field(page, 'p9-end', 'تاريخ الانتهاء').fill(input.periodEnd)
    await page.waitForLoadState('networkidle', { timeout: opts.config?.timeoutMs ?? 30_000 })
    const select = page.getByTestId('p9-advance-batch').or(page.getByLabel('نافذة طلب السلف المرتبطة', { exact: true })).first()
    await select.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    return select.evaluate((node) => ({
      controlTag: node.tagName,
      options: [...(node as HTMLSelectElement).options]
        .map((option) => ({ value: option.value, label: (option.textContent ?? '').trim() }))
        .filter((option) => option.value !== ''),
    }))
  })
}

/** Create a free-date cycle through P-9. The screen has no client/site/department scope. */
export async function createFreeDateCycle(page: ActionPage, input: FreeDateCycleDraft, opts: ActionOptions = {}) {
  assertDate(input.periodStart, 'period start')
  if (input.endMode === 'planned_editable') {
    if (!input.periodEnd) throw new HarnessError('CONFIGURATION', 'P-9 planned end mode requires periodEnd.')
    assertDate(input.periodEnd, 'planned period end')
    if (input.periodEnd < input.periodStart) throw new HarnessError('CONFIGURATION', 'P-9 periodEnd must be on or after periodStart.')
  }
  if (!Number.isInteger(input.declaredStandardDayHours) || input.declaredStandardDayHours <= 0) {
    throw new HarnessError('CONFIGURATION', 'P-9 declaredStandardDayHours must be a positive whole number.')
  }

  return onScreen(page, 'P-9', 'createFreeDateCycle', opts, async () => {
    await field(page, 'p9-start', 'تاريخ البدء').fill(input.periodStart)
    const modeId = input.endMode === 'planned_editable' ? 'p9-end-mode-planned' : 'p9-end-mode-open'
    const modeLabel = PAY_CYCLE_END_MODE_LABEL_AR[input.endMode]
    await page.getByTestId(modeId).or(page.getByRole('button', { name: modeLabel, exact: true })).first().click()
    if (input.endMode === 'planned_editable') {
      await field(page, 'p9-end', 'تاريخ الانتهاء').fill(input.periodEnd!)
    }
    await field(page, 'p9-day-hours', 'ساعات اليوم المعيارية').fill(String(input.declaredStandardDayHours))
    await field(page, 'p9-pay-model-rule', 'قاعدة نموذج الأجر').fill(input.payModelRuleId ?? '')
    const advanceBatch = page.getByTestId('p9-advance-batch')
      .or(page.getByLabel('نافذة طلب السلف المرتبطة', { exact: true })).first()
    if (input.advanceBatchId) {
      await advanceBatch.locator(`option[value="${input.advanceBatchId}"]`).waitFor({ state: 'attached', timeout: opts.config?.timeoutMs ?? 30_000 })
    }
    await advanceBatch.selectOption(input.advanceBatchId ?? '')
    return clickAndWaitForApi(
      page.getByTestId('p9-save-cycle').or(page.getByRole('button', { name: 'إنشاء الدورة', exact: true })).first(),
      { page, method: 'POST', urlPattern: /\/api\/pay-cycles(?:\?|$)/ },
    )
  })
}

export type CycleParticipantDraft = {
  cycleId: string
  personId: string
  employmentContractId: string
  routing: 'direct' | 'على_راتبه'
  personalDailyRate: string
  contractAsOf?: string
  cycleStart?: string
  rateSourceDocumentKey?: string | null
  workPackageId?: string | null
}

/** Add one participant through P-9 using control testids with a visible-label fallback. */
export async function addParticipant(page: ActionPage, input: CycleParticipantDraft, opts: ActionOptions = {}) {
  if (!/^[A-Za-z0-9_-]+$/.test(input.cycleId) || !/^[A-Za-z0-9_-]+$/.test(input.personId)
    || !/^[A-Za-z0-9_-]+$/.test(input.employmentContractId)) {
    throw new HarnessError('CONFIGURATION', 'P-9 participant requires a safe cycle, person and contract identifier.')
  }
  if (!input.personalDailyRate.trim() || !/^\d+(?:\.\d{1,4})?$/.test(input.personalDailyRate)) {
    throw new HarnessError('CONFIGURATION', 'P-9 participant requires a positive daily-rate decimal string.')
  }
  for (const [value, label] of [[input.contractAsOf, 'contract lookup date'], [input.cycleStart, 'cycle start']] as const) {
    if (value && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`)))) {
      throw new HarnessError('CONFIGURATION', `P-9 participant ${label} must be YYYY-MM-DD.`)
    }
  }

  return onScreen(page, 'P-9', 'addParticipant', opts, async () => {
    const cycleSelect = page.getByTestId('p9-cycle-select').or(page.getByLabel('اختيار دورة', { exact: true })).first()
    await cycleSelect.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    await cycleSelect.locator(`option[value="${input.cycleId}"]`).waitFor({ state: 'attached', timeout: opts.config?.timeoutMs ?? 30_000 })
    await cycleSelect.selectOption(input.cycleId)

    // P-9's participant contract query uses the editable cycle-start field as its
    // as-of date. For contracts that begin after the saved cycle start, move that
    // unsaved field to the contract's first day while choosing, then restore it.
    const startControl = field(page, 'p9-start', 'تاريخ البدء')
    const originalStart = await startControl.inputValue()
    const restoreStart = input.cycleStart ?? originalStart
    if (input.contractAsOf) await startControl.fill(input.contractAsOf)

    try {
      const open = page.getByRole('button', { name: 'المشاركون', exact: true })
      await open.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
      await open.click()
      const dialog = page.locator('div.fixed.inset-0.z-50').filter({ hasText: 'إضافة مشارك إلى الدورة' }).last()
      await dialog.waitFor({ state: 'visible' })
      const participantField = (testId: string, label: string) => {
        const fallback = dialog.locator('label').filter({ hasText: label }).first().locator('xpath=..').locator('select, input').first()
        return dialog.getByTestId(testId).or(fallback).first()
      }

      const person = participantField('p9-participant-person', 'الشخص')
      await person.selectOption(input.personId)
      const contract = participantField('p9-participant-contract', 'عقد العمل')
      await contract.locator(`option[value="${input.employmentContractId}"]`).waitFor({ state: 'attached', timeout: opts.config?.timeoutMs ?? 30_000 })
      await contract.selectOption(input.employmentContractId)

      if (input.workPackageId) await dialog.getByLabel('حزمة العمل', { exact: true }).selectOption(input.workPackageId)
      await dialog.getByRole('button', { name: input.routing === 'direct' ? 'مباشر' : 'على راتبه', exact: true }).click()
      await participantField('p9-participant-daily-rate', 'الأجر اليومي الشخصي').fill(input.personalDailyRate)
      const sourceKey = input.rateSourceDocumentKey ?? null
      if (sourceKey) await participantField('p9-participant-source-document', 'مفتاح مستند المصدر').fill(sourceKey)

      return await clickAndWaitForApi(
        dialog.getByRole('button', { name: 'إضافة المشارك', exact: true }),
        { page, method: 'POST', urlPattern: new RegExp(`/api/pay-cycles/${input.cycleId}/participants(?:\\?|$)`) },
      )
    } finally {
      if (input.contractAsOf && restoreStart !== input.contractAsOf) await startControl.fill(restoreStart)
    }
  })
}
