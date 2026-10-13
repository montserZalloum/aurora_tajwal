import { clickAndWaitForApi } from '../act.js'
import { HarnessError, ProductError } from '../errors.js'
import { openPersonScreen, withEvidence } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

type PersonKey = { person: string; personId?: string }
async function enter(page: ActionPage, input: PersonKey, opts: ActionOptions) {
  if (input.personId) {
    const { gotoScreen } = await import('../nav.js')
    await gotoScreen(page, 'E-2', { id: input.personId }, { config: opts.config })
  } else await openPersonScreen(page, input.person, 'E-2', opts)
}
function action<T>(page: ActionPage, name: string, opts: ActionOptions, fn: () => Promise<T>) {
  return withEvidence(page, opts, { name, screen: 'E-2', expected: `${name} saved` }, fn)
}
export async function setSsEnrolment(page: ActionPage, input: PersonKey & { enrolled: boolean; enrolledFrom: string; registeredWage: string; reason: string; ssNumber?: string }, opts: ActionOptions = {}) {
  return action(page, 'setSsEnrolment', opts, async () => {
    await enter(page, input, opts)
    await page.getByTestId('e2-section-tab').filter({ hasText: 'الضمان والامتثال' }).click()
    const enrolled = page.getByTestId('e2-ss-enrolled')
    const wage = page.getByTestId('e2-ss-wage')
    const enrolledFrom = page.getByTestId('e2-ss-from')
    const normalizeAmount = (value: string) => value.trim().replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '').replace(/^0+(?=\d)/, '')
    const normalizeDate = (value: string) => value.replace(/^(\d{2})\/(\d{2})\/(\d{4})$/, '$3-$2-$1')
    const needsReason = await enrolled.isChecked() !== input.enrolled
      || normalizeAmount(await wage.inputValue()) !== normalizeAmount(input.registeredWage)
      || normalizeDate(await enrolledFrom.inputValue()) !== input.enrolledFrom
    await enrolled.setChecked(input.enrolled)
    if (input.ssNumber) await page.getByTestId('e2-ss-number').fill(input.ssNumber)
    await wage.fill(input.registeredWage)
    await enrolledFrom.fill(input.enrolledFrom)
    if (needsReason) {
      const reason = page.getByTestId('e2-change-reason')
      await reason.waitFor({ state: 'visible' })
      await reason.fill(input.reason)
    }
    return clickAndWaitForApi(page.getByTestId('e2-save'), { page, method: 'PUT', urlPattern: '/api/persons/' })
  })
}

/** Read E-2 access without returning any identity, national-ID, wage or disbursement values. */
export async function readPersonFile(page: ActionPage, input: PersonKey, opts: ActionOptions = {}) {
  return action(page, 'readPersonFile', opts, async () => {
    const detailRead = page.waitForResponse(response => {
      const url = new URL(response.url())
      return response.request().method() === 'GET' && /^\/api\/persons\/[A-Za-z0-9_-]+$/.test(url.pathname)
    }, { timeout: opts.config?.timeoutMs ?? 30_000 }).then(response => response.status()).catch(() => null)
    await enter(page, input, opts)
    await page.getByTestId('screen-e2').waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    const personDetailStatus = await detailRead
    const sectionCount = await page.getByTestId('e2-section-tab').count()
    const personName = page.getByTestId('e2-name-ar')
    const profileVisible = personDetailStatus === 200
      ? (await personName.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 }), true)
      : false
    return { personDetailStatus, profileVisible, sectionCount }
  })
}

export type DisbursementInput = PersonKey & { channel: 'bank' | 'cash' | 'wallet' | 'exchange'; validFrom: string; bank?: string; iban?: string; accountName?: string; walletProvider?: string; walletPhone?: string; exchangeHouse?: string }
export async function setDisbursement(page: ActionPage, input: DisbursementInput, opts: ActionOptions = {}) {
  return action(page, 'setDisbursement', opts, async () => {
    await enter(page, input, opts)
    await page.getByTestId('e2-section-tab').filter({ hasText: 'قنوات الصرف' }).click()
    await page.getByTestId('e2-channel').selectOption(input.channel)
    await page.getByTestId('e2-channel-from').fill(input.validFrom)
    if (input.bank) await page.getByTestId('e2-bank').selectOption({ label: input.bank })
    if (input.iban) await page.getByTestId('e2-iban').fill(input.iban)
    if (input.accountName) await page.getByTestId('e2-account-name').fill(input.accountName)
    if (input.walletProvider) await page.getByTestId('e2-wallet-provider').fill(input.walletProvider)
    if (input.walletPhone) await page.getByTestId('e2-wallet-phone').fill(input.walletPhone)
    if (input.exchangeHouse) await page.getByTestId('e2-exchange-house').selectOption({ label: input.exchangeHouse })
    return clickAndWaitForApi(page.getByTestId('e2-save'), { page, method: 'PUT', urlPattern: '/api/persons/' })
  })
}

export async function setHireDate(page: ActionPage, input: PersonKey & { hireDate: string; reason: string }, opts: ActionOptions = {}) {
  return action(page, 'setHireDate', opts, async () => {
    await enter(page, input, opts)
    await page.getByTestId('e2-section-tab').filter({ hasText: 'البيانات الأساسية' }).click()
    const hireDate = page.getByTestId('e2-hire-date')
    const current = await hireDate.inputValue()
    if (current !== input.hireDate) {
      await hireDate.fill(input.hireDate)
      const reason = page.getByTestId('e2-change-reason')
      await reason.waitFor({ state: 'visible' })
      await reason.fill(input.reason)
    }
    return clickAndWaitForApi(page.getByTestId('e2-save'), { page, method: 'PUT', urlPattern: '/api/persons/' })
  })
}

/** Read the stored hire date and its visible field guidance without changing the employee file. */
export async function readHireDate(page: ActionPage, input: PersonKey, opts: ActionOptions = {}) {
  return withEvidence(page, opts, {
    name: 'readHireDate',
    screen: 'E-2',
    expected: 'Stored hire date and field guidance are visible in the employee file',
  }, async () => {
    await enter(page, input, opts)
    await page.getByTestId('e2-section-tab').filter({ hasText: 'البيانات الأساسية' }).click()
    const control = page.getByTestId('e2-hire-date')
    await control.waitFor({ state: 'visible' })
    const hireDate = await control.inputValue()
    const fieldText = await control.locator('xpath=..').innerText()
    return {
      person: input.person,
      hireDate,
      fieldVisible: await control.isVisible(),
      fieldLabelVisible: /تاريخ التعيين\s*\(Hire Date\)/.test(fieldText),
      genericGuidanceVisible: /إلزامي لاحتساب مكافأة نهاية الخدمة/.test(fieldText),
      qaProvenanceVisible: /QA|workaround|بيانات تجريبية|قيمة مؤقتة/i.test(fieldText),
    }
  })
}

/** Change only the Arabic display name through E-2; the action returns no identity values. */
export async function setDisplayName(page: ActionPage, input: PersonKey & { alias: string }, opts: ActionOptions = {}) {
  return action(page, 'setDisplayName', opts, async () => {
    if (!/^QA-[A-Za-z0-9_-]+$/.test(input.alias)) throw new HarnessError('CONFIGURATION', 'E-2 display-name correction requires a synthetic QA alias.')
    const displayName = `موظف اختبار ${input.alias}`
    await enter(page, input, opts)
    await page.getByTestId('e2-section-tab').filter({ hasText: 'البيانات الأساسية' }).click()
    const englishName = await page.getByTestId('e2-name-en').inputValue()
    await page.getByTestId('e2-name-ar').fill(displayName)
    if (await page.getByTestId('e2-change-reason').count()) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'E-2 requested a reason for a name-only correction.')
    }
    const result = await clickAndWaitForApi(page.getByTestId('e2-save'), { page, method: 'PUT', urlPattern: '/api/persons/' })
    const updated = result.json as { name_ar?: string | null; name_en?: string | null }
    if (updated.name_ar !== displayName) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'E-2 did not persist the requested fictional display alias.')
    }
    await page.getByText('تم الحفظ بنجاح', { exact: true }).waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 15_000 })
    return {
      status: result.status,
      nameMatches: true,
      englishNamePreserved: (updated.name_en ?? '') === englishName,
    }
  })
}
