import { clickAndWaitForApi } from '../index.js'
import { HarnessError } from '../errors.js'
import { onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

// A-5 form controls lack data-testids; the visible Arabic labels are intentional
// fallbacks until app-side IDs are added (tracked in Run 03).
function a5Modal(page: ActionPage, heading: string) {
  return page.locator('div.fixed.inset-0.z-50 > div').filter({ hasText: heading }).last()
}

function a5Control(modal: ReturnType<typeof a5Modal>, label: string) {
  return modal.locator('label').filter({ hasText: label }).first().locator('xpath=..').locator('input, select, textarea').first()
}

async function selectA5Option(control: ReturnType<typeof a5Control>, key: string) {
  const options = await control.locator('option').evaluateAll(nodes => nodes.map(node => ({
    value: (node as HTMLOptionElement).value,
    text: (node.textContent ?? '').trim(),
  })))
  const matches = options.filter(option => option.text.split(' — ').some(part => part.trim() === key))
  if (matches.length !== 1) throw new HarnessError(matches.length ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one A-5 option for ${key}.`)
  await control.selectOption(matches[0]!.value)
}

export async function readJobTitles(page: ActionPage, opts: ActionOptions = {}) {
  return onScreen(page, 'A-5', 'readJobTitles', opts, async () => {
    await page.getByRole('button', { name: 'إضافة مسمى', exact: true }).waitFor({ state: 'visible' })
    const table = page.locator('main table').first()
    return await table.count() ? readTable(table) : []
  })
}

export async function createJobTitle(page: ActionPage, input: { code: string; nameAr: string; nameEn?: string; billing?: boolean }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-5', 'createJobTitle', opts, async () => {
    await page.getByRole('button', { name: 'إضافة مسمى', exact: true }).click()
    const dialog = a5Modal(page, 'إضافة مسمى وظيفي')
    await dialog.waitFor({ state: 'visible' })
    await a5Control(dialog, 'رمز المسمى').fill(input.code)
    await a5Control(dialog, 'الاسم بالعربية').fill(input.nameAr)
    if (input.nameEn) await a5Control(dialog, 'التسمية بالإنجليزية').fill(input.nameEn)
    if (input.billing !== undefined) {
      const billing = dialog.getByLabel('يظهر في قوائم الأسعار وفواتير العميل (A-4)', { exact: true })
      if (input.billing) await billing.check(); else await billing.uncheck()
    }
    return clickAndWaitForApi(dialog.getByRole('button', { name: 'حفظ المسمى', exact: true }), { page, method: 'POST', urlPattern: '/api/job-titles' })
  })
}

export async function createGrade(page: ActionPage, input: { titleCode: string; code: string; nameAr?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-5', 'createGrade', opts, async () => {
    const row = page.getByRole('row').filter({ hasText: input.titleCode }).first()
    await row.waitFor({ state: 'visible' })
    await row.click()
    await page.getByRole('button', { name: 'إضافة درجة', exact: true }).click()
    const dialog = a5Modal(page, 'إضافة درجة')
    await dialog.waitFor({ state: 'visible' })
    await a5Control(dialog, 'رمز الدرجة').fill(input.code)
    if (input.nameAr) await a5Control(dialog, 'اسم الدرجة').fill(input.nameAr)
    return clickAndWaitForApi(dialog.getByRole('button', { name: 'حفظ الدرجة', exact: true }), { page, method: 'POST', urlPattern: /\/api\/job-titles\/[^/]+\/grades$/ })
  })
}

export async function createDefaultRate(page: ActionPage, input: {
  titleCode: string; grade: string; payRateKind: 'daily' | 'monthly' | 'hourly'; validFrom: string; costRate: string; billingRate?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-5', 'createDefaultRate', opts, async () => {
    const row = page.getByRole('row').filter({ hasText: input.titleCode }).first()
    await row.waitFor({ state: 'visible' })
    const titleId = await row.getAttribute('data-row-key')
    if (!titleId) throw new Error(`A-5 title row has no key for ${input.titleCode}`)
    await row.click()
    await page.getByRole('button', { name: 'مصفوفة الدرجات والأسعار', exact: true }).click()
    await page.getByRole('button', { name: 'إضافة سعر', exact: true }).click()
    const dialog = a5Modal(page, 'إضافة سعر افتراضي')
    await dialog.waitFor({ state: 'visible' })
    const grade = a5Control(dialog, 'الدرجة')
    await selectA5Option(grade, input.grade)
    await a5Control(dialog, 'نوع السعر').selectOption(input.payRateKind)
    await a5Control(dialog, 'ساري من').fill(input.validFrom)
    await a5Control(dialog, 'سعر التكلفة الافتراضي').fill(input.costRate)
    if (input.billingRate) await a5Control(dialog, 'سعر البيع الافتراضي').fill(input.billingRate)
    return clickAndWaitForApi(dialog.getByRole('button', { name: 'حفظ السعر', exact: true }), {
      page, method: 'POST', urlPattern: `/api/job-titles/${titleId}/rates`,
    })
  })
}
