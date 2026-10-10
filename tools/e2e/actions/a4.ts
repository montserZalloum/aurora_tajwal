import { clickAndWaitForApi } from '../index.js'
import { HarnessError } from '../errors.js'
import { onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

// Arabic labels are retained as fallbacks where a stable control id is not present.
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
  // A-4 option lists are populated after the client/contract selection settles.
  // Keep the shared action tolerant of slow local API/UI startup without
  // converting the business action into a scenario-specific retry.
  for (let attempt = 0; matches.length === 0 && attempt < 120; attempt++) {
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
  client: string; contract: string; name: string; versionOf?: string; validFrom: string; validTo?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-4', 'createPriceList', opts, async () => {
    await selectA4Option(a4ToolbarSelect(page, 'العميل'), input.client)
    await selectA4Option(a4ToolbarSelect(page, 'العقد التجاري'), input.contract)
    await page.getByRole('button', { name: 'قائمة جديدة', exact: true }).click()
    const dialog = a4Modal(page, 'قائمة أسعار جديدة')
    await dialog.waitFor({ state: 'visible' })
    await a4Field(dialog, 'اسم القائمة').fill(input.name)
    if (input.versionOf) await selectA4Option(a4Field(dialog, 'نسخة من قائمة سابقة'), input.versionOf)
    await a4Field(dialog, 'ساري اعتباراً من').fill(input.validFrom)
    if (input.validTo) await a4Field(dialog, 'ينتهي في').fill(input.validTo)
    return clickAndWaitForApi(dialog.getByRole('button', { name: 'إنشاء القائمة', exact: true }), { page, method: 'POST', urlPattern: '/api/price-lists' })
  })
}

/** Add rows, enter each hour-class rate, preview, then confirm the server's diff. */
export async function setPriceListRates(page: ActionPage, input: {
  client: string; contract: string; priceList: string
  rows: Array<{ billingTitle: string; grade: string | null; rates: Record<string, string> }>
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
      const grade = page.getByTestId('a4-grade').or(page.getByLabel('درجة الصف الجديد', { exact: true })).first()
      await selectA4Option(grade, item.grade ?? 'كل الدرجات')
      await page.getByRole('button', { name: 'إضافة صف', exact: true }).click()
      const matrixRow = page.locator('main table').last().getByRole('row').filter({ hasText: item.billingTitle }).filter({ hasText: item.grade ?? 'كل الدرجات' }).last()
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

/** Read the title's grade axis and whether A-4 permits adding a no-grade/default row. */
export async function inspectPriceListGradeOptions(page: ActionPage, input: {
  client: string; contract: string; priceList: string; billingTitle: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-4', 'inspectPriceListGradeOptions', opts, async () => {
    await selectA4Option(a4ToolbarSelect(page, 'العميل'), input.client)
    await selectA4Option(a4ToolbarSelect(page, 'العقد التجاري'), input.contract)
    const preferredRows = page.getByTestId('a4-row').filter({ hasText: input.priceList })
    const preferredCount = await preferredRows.count()
    const fallbackRows = page.getByRole('row').filter({ hasText: input.priceList })
    const rows = preferredCount ? preferredRows : fallbackRows
    const count = preferredCount || await fallbackRows.count()
    if (count !== 1) {
      throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one A-4 price-list row for ${input.priceList}.`)
    }
    await rows.first().click()
    const title = page.getByLabel('المسمى الفوتري للصف الجديد', { exact: true })
    await selectA4Option(title, input.billingTitle)
    const grade = page.getByLabel('درجة الصف الجديد', { exact: true })
    await grade.locator('option').nth(1).waitFor({ state: 'attached' })
    const gradeOptions = await grade.locator('option').evaluateAll((nodes) => nodes.map((node) => ({
      value: (node as HTMLOptionElement).value,
      text: (node.textContent ?? '').trim(),
    })))
    const addRow = page.getByRole('button', { name: 'إضافة صف', exact: true })
    return { gradeOptions, addRowDisabled: await addRow.isDisabled() }
  })
}

/** Select one visible price-list row by its business name and confirm its A-4 activation. */
export async function activatePriceList(page: ActionPage, input: {
  client: string; contract: string; priceList: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-4', 'activatePriceList', opts, async () => {
    await selectA4Option(a4ToolbarSelect(page, 'العميل'), input.client)
    await selectA4Option(a4ToolbarSelect(page, 'العقد التجاري'), input.contract)

    const preferredRows = page.getByTestId('a4-row').filter({ hasText: input.priceList })
    const preferredCount = await preferredRows.count()
    const fallbackRows = page.getByRole('row').filter({ hasText: input.priceList })
    const rows = preferredCount ? preferredRows : fallbackRows
    const count = preferredCount || await fallbackRows.count()
    if (count !== 1) {
      throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one A-4 price-list row for ${input.priceList}.`)
    }
    const listRow = rows.first()
    const listId = await listRow.getAttribute('data-row-key')
    if (!listId) throw new HarnessError('SELECTOR_NOT_FOUND', `A-4 row for ${input.priceList} has no stable key.`)
    await listRow.click()
    await page.getByTestId('a4-activate')
      .or(page.getByRole('button', { name: 'اعتماد القائمة', exact: true })).first().click()

    const modal = page.getByTestId('dialog-a4-activation')
      .or(page.locator('div.fixed.inset-0.z-50 > div').filter({ hasText: 'اعتماد قائمة الأسعار' }).last()).first()
    await modal.waitFor({ state: 'visible' })
    return clickAndWaitForApi(modal.getByTestId('a4-confirm-activation')
      .or(modal.getByRole('button', { name: 'تأكيد الاعتماد', exact: true })).first(), {
      page, method: 'PUT', urlPattern: `/api/price-lists/${listId}`,
    })
  })
}
