import { clickAndWaitForApi } from '../act.js'
import { HarnessError } from '../errors.js'
import { gotoScreen } from '../nav.js'
import { choosePerson, onScreen, withEvidence } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

/** Read outstanding transmitted payroll differences on the G-19 P-7 surface. */
export async function readCarriedDifferences(page: ActionPage, opts: ActionOptions = {}) {
  return onScreen(page, 'P-7', 'readCarriedDifferences', opts, async () => {
    await page.waitForLoadState('networkidle', { timeout: opts.config?.timeoutMs ?? 30_000 }).catch(() => undefined)
    const byTestId = page.getByTestId('p7-transmitted-difference')
    if (await byTestId.count()) {
      return {
        rows: await byTestId.evaluateAll((items) => items.map((item) => ({
          id: item.getAttribute('data-row-key') ?? '',
          text: (item.textContent ?? '').replace(/\s+/g, ' ').trim(),
        }))),
      }
    }
    const fallback = page.getByText(/(?:بانتظار الإقرار|مرتبط ببند فروقات لاحق|مُقرّ، بانتظار الربط بفروقات|استُبدل بفرق أحدث)/)
    return {
      rows: await fallback.evaluateAll((items) => items.map((item) => ({
        id: item.getAttribute('data-row-key') ?? '',
        text: (item.textContent ?? '').replace(/\s+/g, ' ').trim(),
      }))),
    }
  })
}

/** Propose a general one-off adjustment; approval by another user applies its money. */
export async function addComponent(page: ActionPage, input: {
  personSearch: string
  transmittedDifferenceId?: string
  categoryLabel: string
  sign: 1 | -1
  amount: string
  targetPeriod: string
  reason: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'P-7', 'addComponent', opts, async () => {
    if (input.personSearch.trim().length < 2) {
      throw new HarnessError('CONFIGURATION', 'P-7 needs the component owner by name or job number, including when linking a transmitted difference.')
    }
    if (input.transmittedDifferenceId && !/^[A-Za-z0-9_-]{8,64}$/.test(input.transmittedDifferenceId)) {
      throw new HarnessError('CONFIGURATION', 'P-7 transmitted-difference link needs a valid returned row key.')
    }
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
    const personOption = person.getByTestId('p7-new-person-option').or(person.getByTestId('person-picker-option'))
      .filter({ hasText: input.personSearch })
    await personOption.first().waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    const personOptionCount = await personOption.count()
    if (personOptionCount !== 1) throw new HarnessError('SELECTOR_AMBIGUOUS', `P-7 person search matched ${personOptionCount} rows; narrow the job number.`)
    await personOption.first().click()

    if (input.transmittedDifferenceId) {
      const difference = page.getByTestId('p7-transmitted-difference-select')
      await difference.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
      try {
        await page.waitForFunction((wanted) => [...(document.querySelector('[data-testid="p7-transmitted-difference-select"]') as HTMLSelectElement | null)?.options ?? []]
          .some((option) => (option as HTMLOptionElement).value === wanted), input.transmittedDifferenceId, { timeout: opts.config?.timeoutMs ?? 30_000 })
      } catch (cause) {
        throw new HarnessError('SELECTOR_NOT_FOUND', 'P-7 did not render the selected acknowledged transmitted difference.', { cause })
      }
      await difference.selectOption(input.transmittedDifferenceId)
    }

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

/** Propose a later-period component linked to one acknowledged transmitted difference. */
export async function linkTransmittedDifference(page: ActionPage, input: {
  differenceId: string
  personSearch: string
  categoryLabel: string
  sign: 1 | -1
  amount: string
  targetPeriod: string
  reason: string
}, opts: ActionOptions = {}) {
  return addComponent(page, {
    personSearch: input.personSearch,
    transmittedDifferenceId: input.differenceId,
    categoryLabel: input.categoryLabel,
    sign: input.sign,
    amount: input.amount,
    targetPeriod: input.targetPeriod,
    reason: input.reason,
  }, opts)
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
      const matchingRows = row.filter({ hasText: input.categoryLabel })
      await matchingRows.first().waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
      row = matchingRows.filter({ has: page.getByRole('button', { name: 'تعديل', exact: true }) })
      await row.first().waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
      const matches = await row.count()
      if (matches !== 1) throw new HarnessError(matches > 1 ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `P-7 edit business key matched ${matches} actionable adjustments; add the returned id to disambiguate.`)
    }
    await row.first().waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    const id = input.id ?? await row.getAttribute('data-row-key')
    if (!id) throw new HarnessError('AUTOMATION', 'P-7 adjustment row has no identity.')
    // Historical copies share a logical adjustment/business key but have distinct
    // physical row IDs. Resolve the current editable control after filtering history;
    // a returned ID must identify that physical row, not an old immutable copy.
    const editByTestId = row.getByTestId(`p7-edit-${id}`)
    const editByTestIdCount = await editByTestId.count()
    if (editByTestIdCount === 1) {
      await editByTestId.click()
    } else if (editByTestIdCount > 1) {
      throw new HarnessError('SELECTOR_AMBIGUOUS', `P-7 adjustment ${id} has ${editByTestIdCount} editable controls.`)
    } else {
      const editByText = row.getByRole('button', { name: 'تعديل', exact: true })
      const editByTextCount = await editByText.count()
      if (editByTextCount !== 1) {
        throw new HarnessError(
          editByTextCount > 1 ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND',
          `P-7 adjustment ${id} has ${editByTextCount} visible edit controls.`,
        )
      }
      await editByText.click()
    }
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

/** Read the rendered state and available controls for one person/category/period business key. */
export async function readAdjustmentActionState(page: ActionPage, input: {
  personSearch: string
  categoryLabel: string
  targetPeriod: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'P-7', 'readAdjustmentActionState', opts, async () => {
    if (input.personSearch.trim().length < 2 || !input.categoryLabel.trim()
      || !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(input.targetPeriod)) {
      throw new HarnessError('CONFIGURATION', 'P-7 read needs a person, category, and target period business key.')
    }
    await choosePerson(page, input.personSearch, 'p7-filter-person-input', 'p7-filter-person-option')
    await page.getByTestId('p7-period-filter').selectOption(input.targetPeriod)
    await page.waitForLoadState('networkidle', { timeout: opts.config?.timeoutMs ?? 30_000 }).catch(() => undefined)
    const pageRows = page.getByTestId('p7-row')
    const rows: Array<{
      alias: string | null
      category: string
      amount: string
      period: string
      status: string
      readOnlyBadgeVisible: boolean
      controls: Record<'edit' | 'approve' | 'cancel', { count: number; visible: number; enabled: number }>
    }> = []
    for (let index = 0; index < await pageRows.count(); index += 1) {
      const row = pageRows.nth(index)
      const category = (await row.locator('td[data-col-key="cat"]').innerText().catch(() => '')).trim()
      const period = (await row.locator('td[data-col-key="period"]').innerText().catch(() => '')).trim()
      if (category !== input.categoryLabel || period !== input.targetPeriod) continue
      const person = await row.locator('td[data-col-key="emp"]').innerText().catch(() => '')
      const alias = person.match(/\bE\d{2}\b/)?.[0] ?? null
      const readOnlyBadge = row.getByText('نسخة للقراءة فقط', { exact: true })
      const readOnlyBadgeVisible = await readOnlyBadge.count() > 0 && await readOnlyBadge.first().isVisible().catch(() => false)
      const controls = {} as Record<'edit' | 'approve' | 'cancel', { count: number; visible: number; enabled: number }>
      for (const [key, label] of [['edit', 'تعديل'], ['approve', 'اعتماد'], ['cancel', 'إلغاء البند']] as const) {
        const buttons = row.getByRole('button', { name: label, exact: true })
        const count = await buttons.count()
        let visible = 0
        let enabled = 0
        for (let buttonIndex = 0; buttonIndex < count; buttonIndex += 1) {
          const button = buttons.nth(buttonIndex)
          if (await button.isVisible().catch(() => false)) {
            visible += 1
            if (!await button.isDisabled().catch(() => true)) enabled += 1
          }
        }
        controls[key] = { count, visible, enabled }
      }
      rows.push({
        alias,
        category,
        amount: (await row.locator('td[data-col-key="amount"]').innerText().catch(() => '')).trim(),
        period,
        status: (await row.locator('td[data-col-key="status"]').innerText().catch(() => '')).trim(),
        readOnlyBadgeVisible,
        controls,
      })
    }
    return {
      target: { personSearch: input.personSearch, categoryLabel: input.categoryLabel, period: input.targetPeriod },
      matchingRows: rows.length,
      rows,
      createControl: {
        visible: await page.getByTestId('p7-create').isVisible().catch(() => false),
        enabled: await page.getByTestId('p7-create').isEnabled().catch(() => false),
      },
      fetchErrorVisible: await page.getByText('تعذّر جلب التسويات', { exact: true }).isVisible().catch(() => false),
    }
  })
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

type DirectProbeInput = {
  id?: string
  personSearch?: string
  targetPeriod: string
  categoryLabel?: string
  reason: string
}

type DirectProbeResult = {
  method: 'POST' | 'PUT'
  operation: 'approve' | 'cancel' | 'create' | 'edit'
  status: number
  code: string | null
  retryable: boolean
  accepted: boolean
}

function validateDirectInput(input: DirectProbeInput): void {
  if ((input.id && !/^[A-Za-z0-9_-]{8,64}$/.test(input.id)) || (!input.id && (!input.personSearch?.trim() || !input.categoryLabel?.trim()))) {
    throw new HarnessError('CONFIGURATION', 'P-7 direct probe needs a returned adjustment id or a person/category business key.')
  }
  if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(input.targetPeriod)) throw new HarnessError('CONFIGURATION', 'P-7 direct probe targetPeriod must be yyyy-MM.')
  if (input.reason.trim().length < 3) throw new HarnessError('CONFIGURATION', 'P-7 direct probe requires a reason of at least three characters.')
}

async function resolveAdjustmentId(page: ActionPage, input: DirectProbeInput, opts: ActionOptions): Promise<string> {
  if (input.id) return input.id
  await gotoScreen(page, 'P-7', {}, { config: opts.config })
  await choosePerson(page, input.personSearch!, 'p7-filter-person-input', 'p7-filter-person-option')
  await page.getByTestId('p7-period-filter').selectOption(input.targetPeriod)
  const rows = page.getByTestId('p7-row').filter({ hasText: input.categoryLabel! })
  await rows.first().waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
  const count = await rows.count()
  if (count !== 1) throw new HarnessError('SELECTOR_AMBIGUOUS', `P-7 direct probe business key matched ${count} adjustment rows.`)
  const id = await rows.first().getAttribute('data-row-key')
  if (!id) throw new HarnessError('AUTOMATION', 'P-7 direct probe row has no returned adjustment id.')
  return id
}

async function directRequest(
  page: ActionPage,
  method: 'POST' | 'PUT',
  route: string,
  body: Record<string, unknown>,
  operation: DirectProbeResult['operation'],
  opts: ActionOptions,
): Promise<DirectProbeResult> {
  const origin = new URL(page.url()).origin
  let response
  try {
    response = method === 'POST'
      ? await page.request.post(`${origin}${route}`, { data: body, timeout: opts.config?.timeoutMs ?? 30_000 })
      : await page.request.put(`${origin}${route}`, { data: body, timeout: opts.config?.timeoutMs ?? 30_000 })
  } catch {
    throw new HarnessError('AUTOMATION', `P-7 direct ${operation} probe did not receive an HTTP response.`)
  }
  const payload: unknown = await response.json().catch(() => ({}))
  const root = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {}
  const error = root.error && typeof root.error === 'object' ? root.error as Record<string, unknown> : {}
  const code = typeof root.code === 'string' ? root.code : typeof error.code === 'string' ? error.code : null
  return {
    method,
    operation,
    status: response.status(),
    code,
    retryable: root.retryable === true || error.retryable === true || response.status() === 503,
    accepted: response.ok(),
  }
}

/** API-only approval refusal probe; use a returned id or a unique visible P-7 business key. */
export async function probeDirectApprovalRefusal(page: ActionPage, input: DirectProbeInput, opts: ActionOptions = {}) {
  validateDirectInput(input)
  return withEvidence(page, opts, {
    name: 'probeDirectApprovalRefusal',
    screen: 'P-7',
    expected: 'the current actor’s direct approval request returns an attributable authorization or same-actor refusal',
  }, async () => {
    const id = await resolveAdjustmentId(page, input, opts)
    return directRequest(page, 'POST', `/api/settlement-components/${encodeURIComponent(id)}/approve`, { reason: input.reason }, 'approve', opts)
  })
}

/** API-only post-close refusal probe. An optional returned id targets edit/approve/cancel; create resolves its person and category by business labels. */
export async function probeDirectPostCloseRefusal(page: ActionPage, input: DirectProbeInput & {
  operation: 'create' | 'edit' | 'approve' | 'cancel'
  amount?: string
  sign?: 1 | -1
  payslipId?: string
  categoryId?: string
}, opts: ActionOptions = {}) {
  validateDirectInput(input)
  if (input.operation === 'create' || input.operation === 'edit') {
    if (!input.amount || !/^\d+(?:\.\d{1,4})?$/.test(input.amount) || !input.categoryLabel || !input.sign) {
      throw new HarnessError('CONFIGURATION', 'P-7 direct create/edit needs category, sign and a positive amount magnitude.')
    }
  }
  if (input.payslipId && !/^[A-Za-z0-9_-]{8,64}$/.test(input.payslipId)) throw new HarnessError('CONFIGURATION', 'P-7 direct probe payslip id is invalid.')
  if (input.categoryId && !/^[A-Za-z0-9_-]{8,64}$/.test(input.categoryId)) throw new HarnessError('CONFIGURATION', 'P-7 direct probe category id is invalid.')

  return withEvidence(page, opts, {
    name: 'probeDirectPostCloseRefusal',
    screen: 'P-7',
    expected: `the direct ${input.operation} request against closed period ${input.targetPeriod} is visibly refused`,
  }, async () => {
    const id = input.operation === 'create' ? undefined : await resolveAdjustmentId(page, input, opts)
    const signedAmount = input.sign === -1 ? `-${input.amount}` : input.amount
    if (input.operation === 'approve' || input.operation === 'cancel') {
      return directRequest(page, 'POST', `/api/settlement-components/${encodeURIComponent(id!)}/${input.operation}`, { reason: input.reason }, input.operation, opts)
    }
    const categoryId = input.categoryId ?? await resolveCategoryId(page, input.categoryLabel!, opts)
    if (input.operation === 'edit') {
      return directRequest(page, 'PUT', `/api/settlement-components/${encodeURIComponent(id!)}`, {
        settlement_category_id: categoryId,
        amount: signedAmount,
        target_period: input.targetPeriod,
        reason: input.reason,
      }, input.operation, opts)
    }
    const payslipId = input.payslipId ?? await resolvePrimaryPayslipId(page, input.personSearch!, input.targetPeriod, opts)
    return directRequest(page, 'POST', '/api/settlement-components', {
      payslip_id: payslipId,
      settlement_category_id: categoryId,
      amount: signedAmount,
      target_period: input.targetPeriod,
      reason: input.reason,
    }, input.operation, opts)
  })
}

async function resolvePrimaryPayslipId(page: ActionPage, personSearch: string, period: string, opts: ActionOptions): Promise<string> {
  const origin = new URL(page.url()).origin
  const peopleResponse = await page.request.get(`${origin}/api/persons?q=${encodeURIComponent(personSearch)}`, { timeout: opts.config?.timeoutMs ?? 30_000 })
  const peoplePayload: unknown = await peopleResponse.json().catch(() => ({}))
  const peopleRoot = peoplePayload && typeof peoplePayload === 'object' ? peoplePayload as Record<string, unknown> : {}
  const people = Array.isArray(peopleRoot.rows) ? peopleRoot.rows as Array<Record<string, unknown>> : []
  const matches = people.filter((person) => {
    const name = typeof person.name_ar === 'string' ? person.name_ar : ''
    const jobNumber = typeof person.job_number === 'string' ? person.job_number : ''
    return name.includes(personSearch) || jobNumber === personSearch
  })
  if (!peopleResponse.ok() || matches.length !== 1 || typeof matches[0]?.id !== 'string') {
    throw new HarnessError(matches.length > 1 ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `P-7 direct create could not resolve one person for ${personSearch}.`)
  }
  const personId = matches[0].id
  const slipResponse = await page.request.get(`${origin}/api/persons/${encodeURIComponent(personId)}/payslip?period=${encodeURIComponent(period)}`, { timeout: opts.config?.timeoutMs ?? 30_000 })
  const slipPayload: unknown = await slipResponse.json().catch(() => ({}))
  const slipRoot = slipPayload && typeof slipPayload === 'object' ? slipPayload as Record<string, unknown> : {}
  const slipId = typeof slipRoot.primary_payslip_id === 'string' ? slipRoot.primary_payslip_id : null
  if (!slipResponse.ok() || !slipId) throw new HarnessError('SELECTOR_NOT_FOUND', `P-7 direct create could not resolve the current payslip for ${personSearch} ${period}.`)
  return slipId
}

async function resolveCategoryId(page: ActionPage, categoryLabel: string, opts: ActionOptions): Promise<string> {
  const origin = new URL(page.url()).origin
  const response = await page.request.get(`${origin}/api/lookups/settlement-categories?q=${encodeURIComponent(categoryLabel)}`, { timeout: opts.config?.timeoutMs ?? 30_000 })
  const payload: unknown = await response.json().catch(() => ({}))
  const root = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {}
  const rows = Array.isArray(root.rows) ? root.rows as Array<Record<string, unknown>> : []
  const matches = rows.filter((row) => row.name_ar === categoryLabel || row.name === categoryLabel || row.name_en === categoryLabel)
  if (!response.ok() || matches.length !== 1 || typeof matches[0]?.id !== 'string') {
    throw new HarnessError(matches.length > 1 ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `P-7 direct create could not resolve one A-6 category ${categoryLabel}.`)
  }
  return matches[0].id
}
