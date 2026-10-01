import { clickAndWaitForApi } from '../index.js'
import { HarnessError } from '../errors.js'
import { onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

// A-4 has no stable data-testids on its form controls; Arabic labels are retained as
// fallbacks until app-side IDs are added (tracked in Run 03).
function a4Modal(page: ActionPage, heading: string) {
  return page.locator('div.fixed.inset-0.z-50 > div').filter({ hasText: heading }).last()
}

function a4Field(modal: ReturnType<typeof a4Modal>, label: string) {
  return modal.locator('label').filter({ hasText: label }).first().locator('xpath=..').locator('input, select, textarea').first()
}

function a4ToolbarSelect(page: ActionPage, label: string) {
  return page.getByText(label, { exact: true }).first().locator('xpath=..').locator('select').first()
}

async function selectA4Option(control: ReturnType<typeof a4ToolbarSelect>, key: string) {
  const readOptions = () => control.locator('option').evaluateAll(nodes => nodes.map(node => ({
    value: (node as HTMLOptionElement).value,
    text: (node.textContent ?? '').trim(),
  })))
  let options = await readOptions()
  let matches = options.filter(option => option.text === key || option.text.split(' — ').some(part => part.trim() === key))
  for (let attempt = 0; matches.length === 0 && attempt < 40; attempt++) {
    await control.page().waitForTimeout(250)
    options = await readOptions()
    matches = options.filter(option => option.text === key || option.text.split(' — ').some(part => part.trim() === key))
  }
  if (matches.length !== 1) throw new HarnessError(matches.length ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one A-4 option for ${key}; matching options ${matches.length}/${options.length}.`)
  await control.selectOption(matches[0]!.value)
}

export async function readPriceLists(page: ActionPage, input: { client?: string; contract?: string } = {}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-4', 'readPriceLists', opts, async () => {
    if (input.client) await selectA4Option(a4ToolbarSelect(page, 'العميل'), input.client)
    if (input.contract) await selectA4Option(a4ToolbarSelect(page, 'العقد التجاري'), input.contract)
    const table = page.locator('main table').first()
    return await table.count() ? readTable(table) : []
  })
}

export async function createPriceList(page: ActionPage, input: {
  client: string; contract: string; name: string; code: string; validFrom: string; validTo?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-4', 'createPriceList', opts, async () => {
    await selectA4Option(a4ToolbarSelect(page, 'العميل'), input.client)
    await selectA4Option(a4ToolbarSelect(page, 'العقد التجاري'), input.contract)
    await page.getByRole('button', { name: 'قائمة جديدة', exact: true }).click()
    const dialog = a4Modal(page, 'قائمة أسعار جديدة')
    await dialog.waitFor({ state: 'visible' })
    await a4Field(dialog, 'اسم القائمة').fill(input.name)
    await a4Field(dialog, 'رمز القائمة').fill(input.code)
    await a4Field(dialog, 'ساري اعتباراً من').fill(input.validFrom)
    if (input.validTo) await a4Field(dialog, 'ينتهي في').fill(input.validTo)
    return clickAndWaitForApi(dialog.getByRole('button', { name: 'إنشاء القائمة', exact: true }), { page, method: 'POST', urlPattern: '/api/price-lists' })
  })
}

/** Add rows, enter each hour-class rate, preview, then confirm the server's diff. */
export async function setPriceListRates(page: ActionPage, input: {
  client: string; contract: string; priceList: string
  rows: Array<{ billingTitle: string; grade: string; rates: Record<string, string> }>
  }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-4', 'setPriceListRates', opts, async () => {
    await selectA4Option(a4ToolbarSelect(page, 'العميل'), input.client)
    await selectA4Option(a4ToolbarSelect(page, 'العقد التجاري'), input.contract)
    const listRow = page.getByRole('row').filter({ hasText: input.priceList }).first()
    await listRow.waitFor({ state: 'visible' })
    const listId = await listRow.getAttribute('data-row-key')
    if (!listId) throw new Error(`A-4 price-list row has no key for ${input.priceList}`)
    await listRow.click()
    for (const item of input.rows) {
      const title = page.getByLabel('المسمى الفوتري للصف الجديد', { exact: true })
      await selectA4Option(title, item.billingTitle)
      const grade = page.getByLabel('درجة الصف الجديد', { exact: true })
      await selectA4Option(grade, item.grade)
      await page.getByRole('button', { name: 'إضافة صف', exact: true }).click()
      const matrixRow = page.locator('main table').last().getByRole('row').filter({ hasText: item.billingTitle }).filter({ hasText: item.grade }).last()
      await matrixRow.waitFor({ state: 'visible' })
      for (const [hourClassLabel, rate] of Object.entries(item.rates)) {
        await matrixRow.getByLabel(`${hourClassLabel} — دينار لكل ساعة`, { exact: true }).fill(rate)
      }
    }
    await clickAndWaitForApi(page.getByRole('button', { name: 'مراجعة التغييرات', exact: true }), {
      page, method: 'PUT', urlPattern: /\/api\/price-lists\/[^/]+\/items\?preview=true$/,
    })
    const review = a4Modal(page, 'مراجعة تغييرات المصفوفة قبل الحفظ')
    await review.waitFor({ state: 'visible' })
    return clickAndWaitForApi(review.getByRole('button', { name: 'تأكيد الحفظ', exact: true }), {
      page, method: 'PUT', urlPattern: `/api/price-lists/${listId}/items`,
    })
  })
}
