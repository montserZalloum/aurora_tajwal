import { clickAndWaitForApi } from '../act.js'
import { HarnessError } from '../errors.js'
import { gotoScreen } from '../nav.js'
import { onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

/** Create one typed, signed settlement component through P-7's new-component form. */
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
    await page.getByRole('button', { name: 'تسوية جديدة', exact: true }).click()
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
    return { status: response.status, id: body.id, targetPeriod: input.targetPeriod, sign: input.sign }
  })
}
