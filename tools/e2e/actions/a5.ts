import { clickAndWaitForApi } from '../index.js'
import { HarnessError } from '../errors.js'
import { onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

function a5Modal(page: ActionPage, heading: string, testId?: string) {
  const fallback = page.locator('div.fixed.inset-0.z-50 > div').filter({ hasText: heading }).last()
  return testId ? page.getByTestId(testId).or(fallback).last() : fallback
}

function a5Control(modal: ReturnType<typeof a5Modal>, label: string, testId?: string) {
  const fallback = modal.locator('label').filter({ hasText: label }).first().locator('xpath=..').locator('input, select, textarea').first()
  return testId ? modal.getByTestId(testId).or(fallback).first() : fallback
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

export async function createJobTitle(page: ActionPage, input: { nameAr: string; nameEn?: string; billing?: boolean }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-5', 'createJobTitle', opts, async () => {
    await page.getByTestId('a5-add-title').or(page.getByRole('button', { name: 'إضافة مسمى', exact: true })).first().click()
    const dialog = a5Modal(page, 'إضافة مسمى وظيفي', 'dialog-a5-title')
    await dialog.waitFor({ state: 'visible' })
    const visibleLabels = await dialog.locator('label').allInnerTexts()
    const codeFieldCount = await dialog.locator('label').filter({ hasText: /رمز|كود|code/i }).count()
    const nameArControl = a5Control(dialog, 'الاسم بالعربية', 'a5-title-name-ar')
    await nameArControl.fill(input.nameAr)
    if (input.nameEn) await a5Control(dialog, 'التسمية بالإنجليزية', 'a5-title-name-en').fill(input.nameEn)
    if (input.billing !== undefined) {
      const billing = dialog.getByLabel('يظهر في قوائم الأسعار وفواتير العميل (A-4)', { exact: true })
      if (input.billing) await billing.check(); else await billing.uncheck()
    }
    const response = await clickAndWaitForApi(dialog.getByTestId('a5-save-title').or(dialog.getByRole('button', { name: 'حفظ المسمى', exact: true })).first(), { page, method: 'POST', urlPattern: '/api/job-titles' })
    return { ...response, form: { visibleLabels, codeFieldCount } }
  })
}

export async function createGrade(page: ActionPage, input: { titleName: string; code: string; nameAr?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-5', 'createGrade', opts, async () => {
    const row = page.getByRole('row').filter({ hasText: input.titleName }).first()
    await row.waitFor({ state: 'visible' })
    await row.click()
    await page.getByTestId('a5-add-grade').or(page.getByRole('button', { name: 'إضافة درجة', exact: true })).first().click()
    const dialog = a5Modal(page, 'إضافة درجة', 'dialog-a5-grade')
    await dialog.waitFor({ state: 'visible' })
    const codeControl = a5Control(dialog, 'رمز الدرجة', 'a5-grade-code')
    const codeVisible = await codeControl.isVisible()
    const codeLabelText = (await dialog.locator('label').filter({ hasText: 'رمز الدرجة' }).first().innerText()).trim()
    const requiredMarkerVisible = codeLabelText.includes('*')
    await codeControl.fill(input.code)
    if (input.nameAr) await a5Control(dialog, 'اسم الدرجة', 'a5-grade-name').fill(input.nameAr)
    const response = await clickAndWaitForApi(dialog.getByTestId('a5-save-grade').or(dialog.getByRole('button', { name: 'حفظ الدرجة', exact: true })).first(), { page, method: 'POST', urlPattern: /\/api\/job-titles\/[^/]+\/grades$/ })
    return { ...response, form: { codeVisible, requiredMarkerVisible, codeLabelText } }
  })
}

export async function createDefaultRate(page: ActionPage, input: {
  titleName: string; grade: string; payRateKind: 'daily' | 'monthly' | 'hourly'; validFrom: string; costRate: string; billingRate?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-5', 'createDefaultRate', opts, async () => {
    const row = page.getByRole('row').filter({ hasText: input.titleName }).first()
    await row.waitFor({ state: 'visible' })
    const titleId = await row.getAttribute('data-row-key')
    if (!titleId) throw new Error(`A-5 title row has no key for ${input.titleName}`)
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
