import { clickAndWaitForApi } from '../act.js'
import { HarnessError } from '../errors.js'
import { onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

async function selectOptionContaining(select: ReturnType<ActionPage['locator']>, businessLabel: string): Promise<void> {
  const options = await select.locator('option').evaluateAll((nodes) => nodes.map((node) => ({
    value: (node as HTMLOptionElement).value,
    text: (node.textContent ?? '').trim(),
  })))
  const matches = options.filter((option) => option.text === businessLabel || option.text.includes(businessLabel))
  if (matches.length !== 1) {
    throw new HarnessError(matches.length ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one B-3 option for ${businessLabel}; matching options ${matches.length}/${options.length}.`)
  }
  await select.selectOption(matches[0]!.value)
}

async function chooseContract(page: ActionPage, contract: string): Promise<void> {
  await page.getByTestId('b3-contract').waitFor({ state: 'visible' })
  await selectOptionContaining(page.getByTestId('b3-contract'), contract)
}

export async function readNonLaborItems(page: ActionPage, input: { contract: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'B-3', 'readNonLaborItems', opts, async () => {
    await chooseContract(page, input.contract)
    const table = page.locator('main table').first()
    return await table.count() ? readTable(table) : []
  })
}

export async function createNonLaborItem(page: ActionPage, input: {
  contract: string; kind: string; description: string; uom: string; unitRate: string; costRate?: string; validFrom: string; validTo?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'B-3', 'createNonLaborItem', opts, async () => {
    await chooseContract(page, input.contract)
    await page.getByTestId('b3-add-item').click()
    const dialog = page.getByTestId('dialog-b3-item').or(page.getByRole('dialog').filter({ hasText: 'إضافة بند' }).last()).first()
    await dialog.waitFor({ state: 'visible' })
    const kind = dialog.getByTestId('b3-kind')
    await selectOptionContaining(kind, input.kind)
    await dialog.getByTestId('b3-description-ar').fill(input.description)
    await dialog.getByTestId('b3-uom').fill(input.uom)
    await dialog.getByTestId('b3-unit-rate').fill(input.unitRate)
    if (input.costRate) await dialog.getByTestId('b3-cost-rate').fill(input.costRate)
    await dialog.getByTestId('b3-valid-from').fill(input.validFrom)
    if (input.validTo) await dialog.getByTestId('b3-valid-to').fill(input.validTo)
    const result = await clickAndWaitForApi(dialog.getByTestId('b3-save-item'), { page, method: 'POST', urlPattern: '/api/non-labor-items' })
    await dialog.waitFor({ state: 'hidden' })
    return result
  })
}

/** Records a dated usage through B-3 and returns the rate the form showed before saving. */
export async function recordNonLaborUsage(page: ActionPage, input: {
  contract: string; item: string; workPackage: string; usedOn: string; quantity: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'B-3', 'recordNonLaborUsage', opts, async () => {
    await chooseContract(page, input.contract)
    let rows = page.getByTestId('b3-item-row').filter({ hasText: input.item })
    let count = await rows.count()
    if (count === 0) {
      // Older app builds may render the catalogue row before its shared row id lands.
      rows = page.locator('main table').first().locator('tbody tr').filter({ hasText: input.item })
      count = await rows.count()
    }
    if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one B-3 item row for ${input.item}.`)
    await rows.first().click()
    await page.getByTestId('b3-record-usage').click()
    const dialog = page.getByTestId('dialog-b3-usage').or(page.getByRole('dialog').filter({ hasText: 'تسجيل استخدام' }).last()).first()
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('b3-used-on').fill(input.usedOn)
    const series = dialog.getByTestId('b3-usage-series')
    await selectOptionContaining(series, input.item)
    await selectOptionContaining(dialog.getByTestId('b3-work-package'), input.workPackage)
    await dialog.getByTestId('b3-quantity').fill(input.quantity)
    const rateText = (await dialog.getByTestId('b3-usage-rate').innerText()).trim()
    const result = await clickAndWaitForApi(dialog.getByTestId('b3-save-usage'), { page, method: 'POST', urlPattern: '/api/non-labor-usage' })
    await dialog.waitFor({ state: 'hidden' })
    return { result, rateText }
  })
}
