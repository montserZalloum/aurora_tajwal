import { clickAndWaitForApi } from '../act.js'
import { HarnessError } from '../errors.js'
import { gotoScreen } from '../nav.js'
import { businessRow, choose, openPersonScreen, readTable, withEvidence } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

type PersonKey = { person: string; personId?: string }
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
export async function chooseSearchableField(control: import('playwright-core').Locator, value: string, optionTestId: string, matchHint?: string): Promise<void> {
  const combobox = control.locator('input[role="combobox"]').first()
  if (!await combobox.count()) {
    await choose(control, value)
    return
  }
  const options = control.getByTestId(optionTestId)
  const waitForFilterResult = async () => {
    const noMatch = control.getByText('لا نتائج مطابقة', { exact: true })
    await Promise.any([
      options.first().waitFor({ state: 'visible' }),
      noMatch.waitFor({ state: 'visible' }),
    ]).catch(() => {
      throw new HarnessError('TIMEOUT', 'E-3 searchable catalogue did not show an option or an empty result.')
    })
  }
  if (matchHint) {
    await combobox.fill(matchHint)
    await waitForFilterResult()
    const matches = options.filter({ hasText: new RegExp(`${escapeRegExp(matchHint)}$`) })
    const count = await matches.count()
    if (count > 1) throw new HarnessError('SELECTOR_AMBIGUOUS', 'More than one E-3 option matched its catalogue version hint.')
    if (count === 1) {
      await matches.click()
      return
    }

    // Some catalogues render only the label (the current E-3 job-title list is
    // one). Permit that fallback only for one exact, undecorated label. If the
    // requested label has a visible hint line or is decorated with another
    // rendered value, the requested code/version was not found and must not be
    // replaced with a different catalogue entry.
    await combobox.fill(value)
    await waitForFilterResult()
    const exactLabel = options.locator(':scope > span:first-child').filter({ hasText: new RegExp(`^${escapeRegExp(value)}$`) })
    const exactCount = await exactLabel.count()
    if (exactCount > 1) throw new HarnessError('SELECTOR_AMBIGUOUS', `More than one E-3 catalogue option has the exact label ${value}.`)
    const visibleCount = await options.count()
    for (let index = 0; index < visibleCount; index += 1) {
      const row = options.nth(index)
      const renderedLabels = row.locator(':scope > span')
      const label = (await renderedLabels.first().innerText()).trim()
      if (label !== value || await renderedLabels.count() > 1) {
        throw new HarnessError('SELECTOR_NOT_FOUND', 'The requested E-3 catalogue code/version did not match the visible option details.')
      }
    }
    if (exactCount === 1) {
      await exactLabel.locator('xpath=..').click()
      return
    }
    throw new HarnessError('SELECTOR_NOT_FOUND', `No E-3 option has the requested label and catalogue hint ${value}.`)
  }

  // Without a catalogue hint, use the exact visible label when possible.
  await combobox.fill(value)
  await waitForFilterResult()
  const exactLabel = options.locator(':scope > span:first-child').filter({ hasText: new RegExp(`^${escapeRegExp(value)}$`) })
  const exactCount = await exactLabel.count()
  if (exactCount === 1) {
    await exactLabel.locator('xpath=..').click()
    return
  }
  if (exactCount > 1) throw new HarnessError('SELECTOR_AMBIGUOUS', `More than one E-3 catalogue option has the exact label ${value}.`)
  const partial = options.filter({ hasText: value })
  const partialCount = await partial.count()
  if (partialCount !== 1) throw new HarnessError(partialCount ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one E-3 option for ${value}.`)
  await partial.click()
}
async function enter(page: ActionPage, input: PersonKey, opts: ActionOptions) {
  const id = input.personId ?? await openPersonScreen(page, input.person, 'E-3', opts)
  await gotoScreen(page, 'E-3', { person: id }, { config: opts.config })
  return id
}
function action<T>(page: ActionPage, name: string, opts: ActionOptions, fn: () => Promise<T>) {
  return withEvidence(page, opts, { name, screen: 'E-3', expected: `${name} completed` }, fn)
}
export async function readContracts(page: ActionPage, input: PersonKey & { asOf?: string }, opts: ActionOptions = {}) {
  return action(page, 'readContracts', opts, async () => {
    await enter(page, input, opts)
    if (input.asOf) await page.getByTestId('e3-as-of').fill(input.asOf)
    const table = page.locator('table').first()
    const [contracts, ids] = await Promise.all([
      readTable(table),
      table.locator('tbody tr').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-row-key') ?? '')),
    ])
    return { person: input.person, asOf: await page.getByTestId('e3-as-of').inputValue(), contracts: contracts.map((contract, index) => ({ ...contract, id: ids[index] ?? '' })) }
  })
}

/** Reads the audited old/new code, reason, and actor visibility for one contract. */
export async function readDeviceWorkCodeHistory(
  page: ActionPage,
  input: PersonKey & { contract: string; asOf?: string },
  opts: ActionOptions = {},
) {
  return action(page, 'readDeviceWorkCodeHistory', opts, async () => {
    await enter(page, input, opts)
    if (input.asOf) await page.getByTestId('e3-as-of').fill(input.asOf)
    const row = await businessRow(page, 'e3-row', input.contract)
    const historyButton = row.getByTestId('e3-device-work-code-history')
      .or(row.getByRole('button', { name: 'سجل تصحيح رمز العمل على الجهاز', exact: true }))
      .first()
    await historyButton.click()
    const dialog = page.getByTestId('dialog-device-work-code-history')
      .or(page.getByRole('dialog', { name: /سجل رمز العمل على الجهاز/ }))
      .first()
    await dialog.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    const history = dialog.getByTestId('e3-device-work-code-history')
    await history.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    const records = await history.locator('li').evaluateAll((items) => items.map((item) => {
      const heading = item.querySelector('div.font-semibold')
      const fields = heading ? Array.from(heading.children).map((child) => (child.textContent ?? '').trim()) : []
      return {
        previousCode: fields[1] ?? null,
        newCode: fields[3] ?? null,
        actorVisible: Boolean(item.querySelector('div.mt-1')?.textContent?.trim()),
        reason: (item.querySelector('p')?.textContent ?? '').trim(),
      }
    }))
    const empty = await dialog.getByText('لا توجد تصحيحات سابقة لرمز العمل على الجهاز.', { exact: true }).count() > 0
    if (!records.length && !empty) {
      throw new HarnessError('SELECTOR_NOT_FOUND', 'E-3 did not render device work-code history rows or its explicit empty state.')
    }
    return { contract: input.contract, recordCount: records.length, records, empty }
  })
}

/** Opens E-3's create form and reads the visible pay-model, rate, and rate-unit requirements without saving. */
export async function inspectCreateContractForm(page: ActionPage, input: PersonKey, opts: ActionOptions = {}) {
  return action(page, 'inspectCreateContractForm', opts, async () => {
    await enter(page, input, opts)
    await page.getByTestId('e3-add-contract').click()
    const form = page.getByTestId('dialog-add-contract')
    await form.waitFor({ state: 'visible' })

    const options = async (testId: string) => form.getByTestId(testId).locator('option').evaluateAll(rows => rows.map(option => ({
      value: (option as HTMLOptionElement).value,
      label: (option.textContent ?? '').trim(),
      disabled: (option as HTMLOptionElement).disabled,
    })))
    const attributes = async (testId: string) => {
      const control = form.getByTestId(testId)
      return control.evaluate(element => ({
        required: (element as HTMLInputElement).required,
        disabled: (element as HTMLInputElement).disabled,
        value: (element as HTMLInputElement).value,
        type: element instanceof HTMLInputElement ? element.type : 'select',
        min: element.getAttribute('min'),
        step: element.getAttribute('step'),
        placeholder: element.getAttribute('placeholder'),
      }))
    }
    const modelControl = form.getByTestId('e3-attendance-type')
    const defaultModel = await modelControl.inputValue()
    const payModelOptions = await options('e3-attendance-type')
    const payModelRequiredByLabel = (await form.locator('label').filter({ hasText: 'نوع الدوام' }).first().innerText()).includes('*')
    const modelRequirements: Array<Record<string, unknown>> = []
    let configurableUnitOptions: Array<{ value: string; label: string; disabled: boolean }> = []
    for (const model of payModelOptions) {
      await modelControl.selectOption(model.value)
      const rateLabel = (await form.locator('label').filter({ hasText: 'ريت أجر الموظف' }).first().innerText()).trim()
      const unitControl = form.getByTestId('e3-pay-rate-kind')
      const unitVisible = (await unitControl.count()) > 0 && await unitControl.isVisible()
      const unitLabel = unitVisible ? (await form.locator('label').filter({ hasText: 'وحدة الأجر' }).first().innerText()).trim() : ''
      const unitAttributes = unitVisible
        ? await attributes('e3-pay-rate-kind')
        : { required: false, disabled: false, value: '', type: 'select' }
      const unitOptions = unitVisible ? await options('e3-pay-rate-kind') : []
      if (model.value === 'مقطوع') configurableUnitOptions = unitOptions
      modelRequirements.push({
        value: model.value,
        label: model.label,
        rateLabel,
        rateUnit: { visible: unitVisible, label: unitLabel, requiredByLabel: unitLabel.includes('*'), ...unitAttributes, options: unitOptions },
      })
    }
    await modelControl.selectOption(defaultModel)
    const defaultUnitControl = form.getByTestId('e3-pay-rate-kind')
    const defaultUnitVisible = (await defaultUnitControl.count()) > 0 && await defaultUnitControl.isVisible()
    const rateLabel = (await form.locator('label').filter({ hasText: 'ريت أجر الموظف' }).first().innerText()).trim()
    const defaultUnitLabel = defaultUnitVisible ? (await form.locator('label').filter({ hasText: 'وحدة الأجر' }).first().innerText()).trim() : ''
    return {
      payModel: { labelAr: 'نوع الدوام', requiredByLabel: payModelRequiredByLabel, ...(await attributes('e3-attendance-type')), selected: defaultModel, options: payModelOptions, requirementsByModel: modelRequirements },
      rate: { labelAr: 'ريت أجر الموظف', visibleLabel: rateLabel, requiredByLabel: rateLabel.includes('*'), ...(await attributes('e3-pay-rate')) },
      rateUnit: {
        labelAr: 'وحدة الأجر', selectedModel: defaultModel, visibleForSelectedModel: defaultUnitVisible, requiredByLabel: defaultUnitLabel.includes('*'),
        ...(defaultUnitVisible ? await attributes('e3-pay-rate-kind') : { required: false, disabled: false, value: '', type: 'select' }),
        options: configurableUnitOptions,
      },
    }
  })
}
/** Opens E-3's create dialog and returns the package labels/hint without writing a contract. */
export async function inspectWorkPackagePicker(page: ActionPage, input: PersonKey & { site?: string; effectiveFrom?: string; expectedWorkPackage?: string }, opts: ActionOptions = {}) {
  return action(page, 'inspectWorkPackagePicker', opts, async () => {
    await enter(page, input, opts)
    await page.getByTestId('e3-add-contract').click()
    const form = page.getByTestId('dialog-add-contract')
    let optionsApiStatus: number | null = null
    if (input.site) await chooseSearchableField(form.getByTestId('e3-site'), input.site, 'e3-site-option')
    if (input.effectiveFrom) {
      const optionsResponse = input.site ? page.waitForResponse((response) => {
        const url = new URL(response.url())
        return url.pathname === '/api/employment-contracts/work-package-options'
          && url.searchParams.get('site_id') !== null
          && url.searchParams.get('effective_from') === input.effectiveFrom
      }) : null
      await form.getByTestId('e3-effective-from').fill(input.effectiveFrom)
      if (optionsResponse) optionsApiStatus = (await optionsResponse).status()
    }
    await form.getByTestId('e3-work-package').waitFor({ state: 'visible' })
    if (input.expectedWorkPackage) {
      await form.getByTestId('e3-work-package').locator('option').filter({ hasText: input.expectedWorkPackage }).waitFor({ state: 'attached' })
    }
    return {
      options: await form.getByTestId('e3-work-package').locator('option').allTextContents(),
      emptyHint: await form.getByTestId('e3-work-package-hint').textContent(),
      error: await form.getByTestId('e3-work-package-error').count(),
      optionsApiStatus,
    }
  })
}
/** Opens E-3's create form and returns the client hints visible for matching site options. */
export async function inspectContractSitePicker(page: ActionPage, input: PersonKey & { searchText: string }, opts: ActionOptions = {}) {
  return action(page, 'inspectContractSitePicker', opts, async () => {
    await enter(page, input, opts)
    await page.getByTestId('e3-add-contract').click()
    const form = page.getByTestId('dialog-add-contract')
    await form.waitFor({ state: 'visible' })
    const picker = form.getByTestId('e3-site')
    await picker.locator('input[role="combobox"]').fill(input.searchText)
    const options = picker.getByRole('option')
    await options.first().waitFor({ state: 'visible' })
    return await options.evaluateAll(nodes => nodes.map(node => (node.textContent ?? '').trim()))
  })
}
/** Opens an existing contract's successor form and returns the date-filtered package choices without writing. */
export async function inspectAmendWorkPackagePicker(page: ActionPage, input: PersonKey & { contract: string; effectiveFrom: string; asOf?: string; expectedWorkPackage?: string }, opts: ActionOptions = {}) {
  return action(page, 'inspectAmendWorkPackagePicker', opts, async () => {
    await enter(page, input, opts)
    if (input.asOf) await page.getByTestId('e3-as-of').fill(input.asOf)
    await page.getByTestId('e3-amend').and(page.locator(`[data-row-key="${input.contract}"]`)).click()
    const form = page.getByTestId('dialog-amend-contract')
    await form.waitFor({ state: 'visible' })
    const optionsResponse = page.waitForResponse((response) => {
      const url = new URL(response.url())
      return url.pathname === '/api/employment-contracts/work-package-options'
        && url.searchParams.get('effective_from') === input.effectiveFrom
    })
    await form.getByTestId('e3-amend-effective-from').fill(input.effectiveFrom)
    const optionsApiStatus = (await optionsResponse).status()
    const selector = form.getByTestId('e3-amend-work-package')
    if (input.expectedWorkPackage) {
      await selector.locator('option').filter({ hasText: input.expectedWorkPackage }).waitFor({ state: 'attached' })
    }
    const hint = form.getByTestId('e3-amend-work-package-hint')
    return {
      options: await selector.locator('option').allTextContents(),
      selectedWorkPackage: await selector.locator('option:checked').textContent(),
      emptyHint: await hint.count() ? await hint.textContent() : null,
      optionsApiStatus,
    }
  })
}
/** Reads the explicit N-6 first-day correction form without saving; reports which contract terms remain editable. */
export async function inspectFirstDayCorrectionMode(page: ActionPage, input: PersonKey & { contract: string; originalStart: string; asOf?: string }, opts: ActionOptions = {}) {
  return action(page, 'inspectFirstDayCorrectionMode', opts, async () => {
    await enter(page, input, opts)
    if (input.asOf) await page.getByTestId('e3-as-of').fill(input.asOf)
    await page.getByTestId('e3-amend').and(page.locator('[data-row-key="' + input.contract + '"]')).click()
    const form = page.getByTestId('dialog-amend-contract')
    await form.waitFor({ state: 'visible' })
    try {
      const correction = form.getByTestId('e3-correct-rate-from-start')
      await correction.setChecked(true)
      const visible = async (testId: string) => {
        const control = form.getByTestId(testId)
        return await control.count() > 0 && await control.isVisible().catch(() => false)
      }
      const effectiveFrom = await form.getByTestId('e3-amend-effective-from').inputValue()
      const dialogText = (await form.innerText()).replace(/\s+/g, ' ').trim()
      return {
        person: input.person,
        contract: input.contract,
        originalStart: input.originalStart,
        correctionChecked: await correction.isChecked(),
        effectiveFrom,
        payRateVisible: await visible('e3-amend-pay-rate'),
        workPackageVisible: await visible('e3-amend-work-package'),
        gradeVisible: await visible('e3-amend-grade'),
        modeText: dialogText,
      }
    } finally {
      const cancel = form.getByRole('button', { name: 'إلغاء', exact: true }).or(form.getByTestId('dialog-cancel')).last()
      if (await form.isVisible().catch(() => false) && await cancel.count()) {
        await cancel.click()
        await form.waitFor({ state: 'hidden' })
      }
    }
  })
}
async function selectGrade(form: import('playwright-core').Locator, testId: string, label: string, value: string | null): Promise<void> {
  const control = form.getByTestId(testId).or(form.getByLabel(label).first()).first()
  if (value === null) {
    await control.selectOption('')
    return
  }
  const options = control.locator('option').filter({ hasText: value })
  await options.first().waitFor({ state: 'attached' })
  const count = await options.count()
  if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one E-3 grade for ${value}.`)
  const option = options.first()
  const id = await option.getAttribute('value')
  if (!id) throw new HarnessError('SELECTOR_NOT_FOUND', `Could not identify E-3 grade ${value}.`)
  await control.selectOption(id)
}
type ContractCreateInput = PersonKey & {
  site: string
  department: string
  jobTitle: string
  jobTitleCode?: string
  attendanceType: string
  payRate: string
  effectiveFrom: string
  effectiveTo?: string
  payRateKind?: string
  isPrimary?: boolean
  workPackage?: string
  grade?: string | null
}

async function createContractFromE3(
  page: ActionPage,
  input: ContractCreateInput,
  opts: ActionOptions,
  deviceWorkCode?: string,
) {
  const actionName = deviceWorkCode === undefined ? 'createContract' : 'createContractWithDeviceWorkCode'
  return action(page, actionName, opts, async () => {
    const personId = await enter(page, input, opts)
    await page.getByTestId('e3-add-contract').click()
    const form = page.getByTestId('dialog-add-contract')
    await chooseSearchableField(form.getByTestId('e3-site'), input.site, 'e3-site-option')
    await chooseSearchableField(form.getByTestId('e3-department'), input.department, 'e3-department-option')
    await chooseSearchableField(form.getByTestId('e3-job-title'), input.jobTitle, 'e3-job-title-option', input.jobTitleCode)
    if (input.grade !== undefined) await selectGrade(form, 'e3-grade', 'الدرجة', input.grade)
    await form.getByTestId('e3-attendance-type').selectOption({ label: input.attendanceType })
    await form.getByTestId('e3-pay-rate').fill(input.payRate)
    if (input.payRateKind) await form.getByTestId('e3-pay-rate-kind').selectOption(input.payRateKind)
    if (input.isPrimary !== undefined) await form.getByTestId('e3-is-primary').setChecked(input.isPrimary)
    await form.getByTestId('e3-effective-from').fill(input.effectiveFrom)
    if (input.workPackage) {
      const option = form.getByTestId('e3-work-package').locator('option').filter({ hasText: input.workPackage }).first()
      await option.waitFor({ state: 'attached' })
      const value = await option.getAttribute('value')
      if (!value) throw new HarnessError('SELECTOR_NOT_FOUND', `Could not identify E-3 work package ${input.workPackage}.`)
      await form.getByTestId('e3-work-package').selectOption(value)
    }
    if (input.effectiveTo) await form.getByTestId('e3-effective-to').fill(input.effectiveTo)

    if (deviceWorkCode !== undefined) {
      if (!deviceWorkCode.trim() || deviceWorkCode.length > 60) {
        throw new HarnessError('CONFIGURATION', 'E-3 device work code must be a non-empty value of at most 60 characters.')
      }
      await form.getByTestId('e3-device-work-code').fill(deviceWorkCode)
    }
    return clickAndWaitForApi(form.getByTestId('e3-submit-add'), {
      page,
      method: 'POST',
      urlPattern: `/api/persons/${personId}/contracts`,
    })
  })
}

export async function createContract(page: ActionPage, input: ContractCreateInput, opts: ActionOptions = {}) {
  return createContractFromE3(page, input, opts)
}

/**
 * Fills the optional device work code through E-3's form. It never amends a saved contract,
 * which would create a dated successor.
 */
export async function createContractWithDeviceWorkCode(
  page: ActionPage,
  input: ContractCreateInput & { deviceWorkCode: string },
  opts: ActionOptions = {},
) {
  return createContractFromE3(page, input, opts, input.deviceWorkCode)
}

/** Corrects the device work code on the selected contract and waits for the audited API result. */
export async function correctDeviceWorkCode(
  page: ActionPage,
  input: PersonKey & { contract: string; deviceWorkCode: string; reason: string; asOf?: string },
  opts: ActionOptions = {},
) {
  return action(page, 'correctDeviceWorkCode', opts, async () => {
    await enter(page, input, opts)
    if (input.asOf) await page.getByTestId('e3-as-of').fill(input.asOf)
    if (!input.deviceWorkCode.trim() || input.deviceWorkCode.length > 60) {
      throw new HarnessError('CONFIGURATION', 'E-3 device work code must be a non-empty value of at most 60 characters.')
    }
    if (input.reason.trim().length < 3) {
      throw new HarnessError('CONFIGURATION', 'E-3 device work-code correction needs a reason of at least three characters.')
    }
    const contractRow = page.locator(`[data-row-key="${input.contract}"]`)
    const correctionButton = contractRow.getByTestId('e3-correct-device-work-code')
    if (await correctionButton.count()) {
      await correctionButton.click()
    } else {
      // Arabic fallback for a build that predates this action's stable test id.
      await contractRow.getByRole('button', { name: 'تصحيح رمز العمل على الجهاز', exact: true }).click()
    }
    const form = page.getByTestId('dialog-correct-device-work-code')
    await form.waitFor({ state: 'visible' })
    await form.getByTestId('e3-correct-device-work-code-value').fill(input.deviceWorkCode)
    await form.getByTestId('e3-correct-device-work-code-reason').fill(input.reason)
    return clickAndWaitForApi(form.getByTestId('e3-submit-device-work-code-correction'), {
      page,
      method: 'POST',
      urlPattern: `/api/contracts/${input.contract}/device-work-code/correct`,
    })
  })
}

export async function amendContract(page: ActionPage, input: PersonKey & { contract: string; newRate?: string; effectiveFrom: string; reason: string; memoDate?: string; asOf?: string; workPackage?: string | null; grade?: string | null; correctionFromStart?: boolean }, opts: ActionOptions = {}) {
  return action(page, 'amendContract', opts, async () => {
    await enter(page, input, opts)
    if (input.asOf) await page.getByTestId('e3-as-of').fill(input.asOf)
    await page.getByTestId('e3-amend').and(page.locator(`[data-row-key="${input.contract}"]`)).click()
    const form = page.getByTestId('dialog-amend-contract')
    if (input.correctionFromStart) {
      await form.getByTestId('e3-correct-rate-from-start').setChecked(true)
      const effectiveFrom = await form.getByTestId('e3-amend-effective-from').inputValue()
      if (effectiveFrom !== input.effectiveFrom) {
        throw new HarnessError(
          'AUTOMATION',
          `E-3 correction starts ${effectiveFrom}; expected the contract's original first day ${input.effectiveFrom}.`,
        )
      }
    } else {
      if (input.memoDate) await form.getByTestId('e3-amend-memo-date').fill(input.memoDate)
      await form.getByTestId('e3-amend-effective-from').fill(input.effectiveFrom)
    }
    if (input.newRate !== undefined) await form.getByTestId('e3-amend-pay-rate').fill(input.newRate)
    if (input.workPackage !== undefined) {
      if (!input.workPackage) await form.getByTestId('e3-amend-work-package').selectOption('')
      else {
        const option = form.getByTestId('e3-amend-work-package').locator('option').filter({ hasText: input.workPackage }).first()
        await option.waitFor({ state: 'attached' })
        const value = await option.getAttribute('value')
        if (!value) throw new HarnessError('SELECTOR_NOT_FOUND', `Could not identify E-3 work package ${input.workPackage}.`)
        await form.getByTestId('e3-amend-work-package').selectOption(value)
      }
    }
    if (input.grade !== undefined) await selectGrade(form, 'e3-amend-grade', 'الدرجة', input.grade)
    await form.getByTestId('e3-amend-reason').fill(input.reason)
    return clickAndWaitForApi(form.getByTestId('e3-submit-amend'), { page, method: 'POST', urlPattern: '/amend' })
  })
}
export async function endContract(page: ActionPage, input: PersonKey & { contract: string; effectiveTo: string; reason: string; note?: string; asOf?: string }, opts: ActionOptions = {}) {
  return action(page, 'endContract', opts, async () => {
    await enter(page, input, opts)
    if (input.asOf) await page.getByTestId('e3-as-of').fill(input.asOf)
    await page.getByTestId('e3-close').and(page.locator(`[data-row-key="${input.contract}"]`)).click()
    const form = page.getByTestId('dialog-close-contract')
    await form.getByTestId('e3-close-date').fill(input.effectiveTo)
    await form.getByTestId('e3-close-reason').selectOption({ label: input.reason })
    if (input.note) await form.getByTestId('e3-close-note').fill(input.note)
    return clickAndWaitForApi(form.getByTestId('e3-confirm-close'), { page, method: 'POST', urlPattern: '/close' })
  })
}
async function allowances(page: ActionPage, input: PersonKey & { contract: string; asOf?: string }, opts: ActionOptions) {
  await enter(page, input, opts)
  if (input.asOf) await page.getByTestId('e3-as-of').fill(input.asOf)
  await page.getByTestId('e3-allowances').and(page.locator(`[data-row-key="${input.contract}"]`)).click()
  const dialog = page.getByTestId('dialog-e3-allowances')
  await dialog.waitFor({ state: 'visible' })
  return dialog
}
export async function readAllowances(page: ActionPage, input: PersonKey & { contract: string; asOf?: string }, opts: ActionOptions = {}) {
  return action(page, 'readAllowances', opts, async () => {
    const dialog = await allowances(page, input, opts)
    const rows = dialog.getByTestId('e3-allowance-row')
    const result: Array<{ id: string; scope: string; amount: string; validity: string; note: string }> = []
    for (let index = 0; index < await rows.count(); index += 1) {
      const row = rows.nth(index)
      const cells = row.locator('td')
      result.push({
        id: await row.getAttribute('data-row-key') ?? '',
        scope: (await cells.nth(0).innerText()).trim(),
        amount: (await cells.nth(1).innerText()).trim(),
        validity: (await cells.nth(2).innerText()).trim(),
        note: (await cells.nth(3).innerText()).trim(),
      })
    }
    return { person: input.person, asOf: input.asOf ?? await page.getByTestId('e3-as-of').inputValue(), allowances: result }
  })
}
export async function addAllowance(page: ActionPage, input: PersonKey & { contract: string; scope: string; amount: string; validFrom: string; validTo?: string; reason: string; note?: string }, opts: ActionOptions = {}) {
  return action(page, 'addAllowance', opts, async () => {
    const form = await allowances(page, input, opts)
    await form.getByTestId('e3-add-allowance').click()
    await form.getByTestId('e3-allowance-scope').selectOption(input.scope)
    await form.getByTestId('e3-allowance-amount').fill(input.amount)
    await form.getByTestId('e3-allowance-from').fill(input.validFrom)
    if (input.validTo) await form.getByTestId('e3-allowance-to').fill(input.validTo)
    if (input.note) await form.getByTestId('e3-allowance-note').fill(input.note)
    await form.getByTestId('e3-allowance-reason').fill(input.reason)
    return clickAndWaitForApi(form.getByTestId('e3-submit-allowance'), { page, method: 'POST', urlPattern: '/allowances' })
  })
}
export async function amendAllowance(page: ActionPage, input: PersonKey & { contract: string; allowance: string; amount: string; effectiveFrom: string; reason: string; memoDate?: string; asOf?: string }, opts: ActionOptions = {}) {
  return action(page, 'amendAllowance', opts, async () => {
    await allowances(page, input, opts)
    const row = await businessRow(page, 'e3-allowance-row', input.allowance)
    await row.getByTestId('e3-allowance-amend').click()
    const form = page.getByTestId('dialog-e3-allowance-amend')
    if (input.memoDate) await form.getByTestId('e3-allowance-amend-memo-date').fill(input.memoDate)
    await form.getByTestId('e3-allowance-amend-effective-from').fill(input.effectiveFrom)
    await form.getByTestId('e3-allowance-amend-amount').fill(input.amount)
    await form.getByTestId('e3-allowance-amend-reason').fill(input.reason)
    return clickAndWaitForApi(form.getByTestId('e3-submit-allowance-amend'), { page, method: 'POST', urlPattern: '/amend' })
  })
}
export async function endAllowance(page: ActionPage, input: PersonKey & { contract: string; allowance: string; effectiveTo: string; reason: string; asOf?: string }, opts: ActionOptions = {}) {
  return action(page, 'endAllowance', opts, async () => {
    await allowances(page, input, opts)
    const row = await businessRow(page, 'e3-allowance-row', input.allowance)
    await row.getByTestId('e3-allowance-end').click()
    const form = page.getByTestId('dialog-e3-allowance-end')
    await form.getByTestId('e3-allowance-end-date').fill(input.effectiveTo)
    await form.getByTestId('e3-allowance-end-reason').fill(input.reason)
    return clickAndWaitForApi(form.getByTestId('e3-confirm-allowance-end'), { page, method: 'POST', urlPattern: '/end' })
  })
}

export async function voidAllowance(page: ActionPage, input: PersonKey & { contract: string; allowance: string; reason: string; asOf?: string }, opts: ActionOptions = {}) {
  return action(page, 'voidAllowance', opts, async () => {
    await allowances(page, input, opts)
    const row = await businessRow(page, 'e3-allowance-row', input.allowance)
    const voidButton = row.getByTestId('e3-allowance-void')
    if (await voidButton.count()) await voidButton.click()
    else await row.getByRole('button', { name: 'إلغاء البدل' }).click()
    const dialog = page.getByTestId('dialog-e3-allowance-void')
    const reason = dialog.getByTestId('e3-allowance-void-reason')
    if (await reason.count()) await reason.fill(input.reason)
    else await dialog.getByLabel('سبب الإلغاء').fill(input.reason)
    const confirm = dialog.getByTestId('e3-confirm-allowance-void')
    return clickAndWaitForApi(
      await confirm.count() ? confirm : dialog.getByRole('button', { name: 'تأكيد إلغاء البدل' }),
      { page, method: 'POST', urlPattern: '/void' },
    )
  })
}
