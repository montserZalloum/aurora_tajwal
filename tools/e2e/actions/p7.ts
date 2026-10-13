import { clickAndWaitForApi } from '../act.js'
import { HarnessError } from '../errors.js'
import { gotoScreen } from '../nav.js'
import { choosePerson, onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

/** Propose a general one-off adjustment; approval by another user applies its money. */
export async function addComponent(page: ActionPage, input: {
  personSearch: string
  categoryLabel: string
  sign: 1 | -1
  amount: string
  targetPeriod: string
  reason: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'P-7', 'addComponent', opts, async () => {
    if (input.personSearch.trim().length < 2) throw new HarnessError('CONFIGURATION', 'P-7 needs a unique person name or job-number search.')
    if (!/^\d+(?:\.\d{1,4})?$/.test(input.amount)) throw new HarnessError('CONFIGURATION', 'P-7 amount must be a positive magnitude with up to four decimals.')
    if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(input.targetPeriod)) throw new HarnessError('CONFIGURATION', 'P-7 targetPeriod must be yyyy-MM.')
    if (input.reason.trim().length < 3) throw new HarnessError('CONFIGURATION', 'P-7 requires a reason of at least three characters.')

    await gotoScreen(page, 'P-7', {}, { config: opts.config })
    await page.getByTestId('p7-create').or(page.getByRole('button', { name: 'تسوية جديدة', exact: true })).first().click()
    const submit = page.getByTestId('p7-create-submit')
    await submit.waitFor({ state: 'visible' })

    const person = page.getByTestId('p7-new-person').or(page.getByTestId('person-picker')).last()
    const personSearchField = person.getByTestId('p7-new-person-input').or(person.getByTestId('person-picker-input')).first()
    await personSearchField.fill(input.personSearch)
    const option = person.getByTestId('p7-new-person-option').or(person.getByTestId('person-picker-option'))
      .filter({ hasText: input.personSearch })
    await option.first().waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    const count = await option.count()
    if (count !== 1) throw new HarnessError('SELECTOR_AMBIGUOUS', `P-7 person search matched ${count} rows; narrow the job number.`)
    await option.first().click()

    const category = page.getByTestId('p7-category').or(page.getByLabel('الفئة', { exact: true })).first()
    const categoryOption = category.locator('option').filter({ hasText: input.categoryLabel })
    if (await categoryOption.count() !== 1) throw new HarnessError('SELECTOR_NOT_FOUND', `P-7 has no unique A-6 category ${input.categoryLabel}.`)
    const categoryValue = await categoryOption.getAttribute('value')
    if (!categoryValue) throw new HarnessError('SELECTOR_NOT_FOUND', `P-7 category ${input.categoryLabel} has no lookup id.`)
    await category.selectOption(categoryValue)

    const targetPeriod = page.getByTestId('p7-target-period').or(page.getByLabel('الفترة المستهدفة', { exact: true })).first()
    await page.waitForFunction((period) => {
      const select = document.querySelector('[data-testid="p7-target-period"]') as HTMLSelectElement | null
      return [...(select?.options ?? [])].some((option) => option.value === period)
    }, input.targetPeriod, { timeout: opts.config?.timeoutMs ?? 30_000 })
    await targetPeriod.selectOption(input.targetPeriod)
    await page.getByTestId('p7-sign').getByRole('button', { name: input.sign === -1 ? /خصم|−/ : /إضافة|\+/, exact: false }).click()
    await page.getByTestId('p7-amount').or(page.getByLabel('المبلغ', { exact: true })).first().fill(input.amount)
    await page.getByTestId('p7-reason').or(page.getByLabel('السبب', { exact: true })).first().fill(input.reason)

    const response = await clickAndWaitForApi(submit.or(page.getByRole('button', { name: 'حفظ كمسوّدة', exact: true })).first(), {
      page,
      method: 'POST',
      urlPattern: /\/api\/settlement-components(?:\?|$)/,
    })
    const body = response.json as { id?: string }
    if (!body.id) throw new HarnessError('AUTOMATION', 'P-7 create response did not include the component id.')
    return { status: response.status, id: body.id, targetPeriod: input.targetPeriod, sign: input.sign, approvalStatus: 'pending' as const }
  })
}

/** Edit a pending or approved adjustment by its returned id or a unique person/period/category business key. Approved money remains effective until a checker re-approves the edit. */
export async function editComponent(page: ActionPage, input: {
  id?: string
  personSearch?: string
  filterPeriod?: string
  categoryLabel: string
  sign: 1 | -1
  amount: string
  targetPeriod: string
  reason: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'P-7', 'editComponent', opts, async () => {
    if ((input.id && !/^[a-zA-Z0-9_-]+$/.test(input.id)) || (!input.id && (!input.personSearch?.trim() || !input.categoryLabel.trim()))) {
      throw new HarnessError('CONFIGURATION', 'P-7 edit needs a returned component id or a person search and category business key.')
    }
    if (!/^\d+(?:\.\d{1,4})?$/.test(input.amount)) throw new HarnessError('CONFIGURATION', 'P-7 amount must be a positive magnitude with up to four decimals.')
    if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(input.targetPeriod)) throw new HarnessError('CONFIGURATION', 'P-7 targetPeriod must be yyyy-MM.')
    if (input.reason.trim().length < 3) throw new HarnessError('CONFIGURATION', 'P-7 requires an edit reason of at least three characters.')

    let row = page.getByTestId('p7-row')
    if (input.id) {
      row = page.locator(`[data-testid="p7-row"][data-row-key="${input.id}"]`)
    } else {
      await choosePerson(page, input.personSearch!, 'p7-filter-person-input', 'p7-filter-person-option')
      const filterPeriod = input.filterPeriod ?? input.targetPeriod
      if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(filterPeriod)) throw new HarnessError('CONFIGURATION', 'P-7 filterPeriod must be yyyy-MM.')
      await page.getByTestId('p7-period-filter').selectOption(filterPeriod)
      row = row.filter({ hasText: input.categoryLabel })
      await row.first().waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
      const matches = await row.count()
      if (matches !== 1) throw new HarnessError('SELECTOR_AMBIGUOUS', `P-7 edit business key matched ${matches} adjustments; add the returned id to disambiguate.`)
    }
    await row.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    const id = input.id ?? await row.getAttribute('data-row-key')
    if (!id) throw new HarnessError('AUTOMATION', 'P-7 adjustment row has no identity.')
    await page.getByTestId(`p7-edit-${id}`).or(row.getByRole('button', { name: 'تعديل', exact: true })).first().click()
    const dialog = page.getByTestId('p7-edit-dialog').or(
      page.locator('.fixed.inset-0.z-50 > div').filter({ hasText: 'تعديل بند تسوية' }),
    ).first()
    await dialog.waitFor({ state: 'visible' })

    const category = dialog.getByTestId('p7-edit-category').or(dialog.locator('select').first())
    const categoryOption = category.locator('option').filter({ hasText: input.categoryLabel })
    if (await categoryOption.count() !== 1) throw new HarnessError('SELECTOR_NOT_FOUND', `P-7 edit has no unique A-6 category ${input.categoryLabel}.`)
    const categoryValue = await categoryOption.getAttribute('value')
    if (!categoryValue) throw new HarnessError('SELECTOR_NOT_FOUND', `P-7 category ${input.categoryLabel} has no lookup id.`)
    await category.selectOption(categoryValue)

    const sign = dialog.getByTestId('p7-edit-sign').or(dialog.locator('label').filter({ hasText: 'الإشارة' }).locator('xpath=..'))
    await sign.getByRole('button', { name: input.sign === -1 ? /خصم|−/ : /إضافة|\+/, exact: false }).click()
    await dialog.getByTestId('p7-edit-amount').or(dialog.locator('input[type="number"]')).first().fill(input.amount)
    const targetPeriod = dialog.getByTestId('p7-edit-target-period').or(dialog.locator('select').nth(1))
    await page.waitForFunction((period) => {
      const modal = document.querySelector('[data-testid="p7-edit-dialog"]') ?? document.querySelector('.fixed.inset-0.z-50 > div')
      const select = modal?.querySelector('[data-testid="p7-edit-target-period"]') ?? modal?.querySelectorAll('select')[1]
      return select instanceof HTMLSelectElement && [...select.options].some((option) => option.value === period)
    }, input.targetPeriod, { timeout: opts.config?.timeoutMs ?? 30_000 })
    await targetPeriod.selectOption(input.targetPeriod)
    await dialog.getByTestId('p7-edit-reason').or(dialog.locator('textarea')).first().fill(input.reason)
    const response = await clickAndWaitForApi(dialog.getByTestId('p7-edit-submit').or(dialog.getByRole('button', { name: 'حفظ', exact: true })).first(), {
      page,
      method: 'PUT',
      urlPattern: new RegExp(`/api/settlement-components/${id}(?:\\?|$)`),
    })
    return { id, status: response.status, targetPeriod: input.targetPeriod, sign: input.sign, approvalStatus: 'pending' as const }
  })
}

/** Caller selects a different authenticated approver; the API enforces SoD and permission. */
type AdjustmentDecisionInput = { id?: string; personSearch?: string; targetPeriod?: string; categoryLabel?: string; reason: string }

export async function approveAdjustment(page: ActionPage, input: AdjustmentDecisionInput, opts: ActionOptions = {}) {
  return decideAdjustment(page, 'approve', input, opts)
}

export async function cancelAdjustment(page: ActionPage, input: AdjustmentDecisionInput, opts: ActionOptions = {}) {
  return decideAdjustment(page, 'cancel', input, opts)
}

async function decideAdjustment(page: ActionPage, action: 'approve' | 'cancel', input: AdjustmentDecisionInput, opts: ActionOptions) {
  return onScreen(page, 'P-7', `${action}Adjustment`, opts, async () => {
    if (input.reason.trim().length < 3 || (input.id && !/^[a-zA-Z0-9_-]+$/.test(input.id)) || (!input.id && (!input.personSearch || !input.targetPeriod || !input.categoryLabel))) {
      throw new HarnessError('CONFIGURATION', 'P-7 decision needs person/period/category (or the optional returned id) and a reason of at least three characters.')
    }
    await gotoScreen(page, 'P-7', {}, { config: opts.config })
    const label = action === 'approve' ? 'اعتماد' : 'إلغاء البند'
    let row = input.id ? page.locator(`[data-row-key="${input.id}"]`) : page.getByTestId('p7-row')
    if (!input.id) {
      await choosePerson(page, input.personSearch!, 'p7-filter-person-input', 'p7-filter-person-option')
      await page.getByTestId('p7-period-filter').selectOption(input.targetPeriod!)
      row = row.filter({ hasText: input.categoryLabel!, has: page.getByRole('button', { name: label, exact: true }) })
      await row.first().waitFor({ state: 'visible' })
      if (await row.count() !== 1) throw new HarnessError('SELECTOR_AMBIGUOUS', 'P-7 decision matched several adjustments; supply the returned id to disambiguate.')
    }
    const id = input.id ?? await row.getAttribute('data-row-key')
    if (!id) throw new HarnessError('AUTOMATION', 'P-7 adjustment row has no identity.')
    await page.getByTestId(`p7-${action}-${id}`).or(row.getByRole('button', { name: label, exact: true })).first().click()
    await page.getByTestId('p7-decision-reason').or(page.getByLabel('سبب القرار', { exact: true })).first().fill(input.reason)
    const response = await clickAndWaitForApi(page.getByTestId('p7-decision-submit').or(page.getByRole('button', { name: label, exact: true })).last(), {
      page, method: 'POST', urlPattern: new RegExp(`/api/settlement-components/${id}/${action}(?:\\?|$)`),
    })
    return { id, status: response.status, approvalStatus: action === 'approve' ? 'approved' as const : 'cancelled' as const }
  })
}
