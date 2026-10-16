import type { Locator } from 'playwright-core'
import { clickAndWaitForApi } from '../act.js'
import { HarnessError, ProductError } from '../errors.js'
import { byTestIdOrText, onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export type LeaveTierDraft = {
  fromDay: number
  toDay: number | null
  percentage: string
  conditionKind?: 'none' | 'hospitalised' | 'medical_committee'
  evidenceRequired?: boolean
}

export type LeaveTypeDraft = {
  kind: 'annual' | 'sick' | 'bereavement' | 'unpaid' | 'other'
  name: string
  annualEntitlement?: string
  accrualRule?: 'monthly_pro_rata' | 'annual_grant' | 'annual_grant_prorated_first_year' | 'none'
  windowKind?: 'per_contract_year' | 'per_request' | 'lifetime'
  carriesOver?: boolean
  expiresWithContractYear?: boolean
  balanceCap?: string | null
  requiresDocument?: boolean
  directGrant?: boolean
  countsTowardRest?: boolean
  tiers?: LeaveTierDraft[]
}

type LeaveTypeResponse = { leave_type?: { id?: string }; id?: string }

async function setBoolean(container: Locator, id: string, value: boolean | undefined) {
  const labels: Record<string, string> = {
    'a7-carries-over': 'يُرحَّل الرصيد غير المستخدم',
    'a7-expires-with-contract-year': 'ينتهي مع سنة العقد',
    'a7-requires-document': 'يتطلب مستند مساند',
    'a7-counts-toward-rest': 'يُحتسب ضمن أيام الراحة',
    'a7-direct-grant': 'منح مباشر',
  }
  if (value !== undefined) return (await field(container, id, labels[id] ?? '')).setChecked(value)
}

async function uniqueControl(preferred: Locator, fallback: Locator, description: string): Promise<Locator> {
  const preferredCount = await preferred.count()
  if (preferredCount === 1) return preferred
  if (preferredCount > 1) throw new HarnessError('SELECTOR_AMBIGUOUS', `${description} test id matched multiple controls.`)
  const fallbackCount = await fallback.count()
  if (fallbackCount === 1) return fallback
  if (fallbackCount > 1) throw new HarnessError('SELECTOR_AMBIGUOUS', `${description} fallback matched multiple controls.`)
  throw new HarnessError('SELECTOR_NOT_FOUND', `${description} control was not found.`)
}

async function field(container: Locator, testId: string, label: string): Promise<Locator> {
  const preferred = container.getByTestId(testId)
  const preferredCount = await preferred.count()
  if (preferredCount === 1) return preferred
  if (preferredCount > 1) throw new HarnessError('SELECTOR_AMBIGUOUS', `A-7 field ${label} matched multiple test ids.`)
  const labelled = container.getByLabel(label, { exact: true })
  if (await labelled.count()) return uniqueControl(labelled, container.locator('label').filter({ hasText: label }).last().locator('xpath=..').locator('input, select, textarea').first(), `A-7 ${label}`)
  const fallback = container.locator('label').filter({ hasText: label }).last().locator('xpath=..').locator('input, select, textarea').first()
  return uniqueControl(preferred, fallback, `A-7 ${label}`)
}

function typeRows(page: ActionPage): Locator {
  return page.locator('main table').first().locator('tbody tr')
}

async function typeRow(page: ActionPage, name: string): Promise<Locator> {
  const rows = typeRows(page).filter({ hasText: name })
  const count = await rows.count()
  if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `A-7 has no unique leave type row for ${name}.`)
  return rows.first()
}

async function selectedTypeId(page: ActionPage): Promise<string | null> {
  const detail = page.getByTestId('a7-detail-type')
  const count = await detail.count()
  if (count > 1) throw new HarnessError('SELECTOR_AMBIGUOUS', 'A-7 has more than one selected leave type detail panel.')
  return count === 1 ? await detail.getAttribute('data-row-key') : null
}

function tierTable(page: ActionPage): Locator {
  return page.locator('main table').filter({
    has: page.getByRole('columnheader', { name: 'من يوم', exact: true }),
  }).first()
}

function tierRows(page: ActionPage): Locator {
  return tierTable(page).locator('tbody tr')
}

async function waitForTierCount(page: ActionPage, count: number, timeoutMs: number): Promise<void> {
  await page.waitForFunction((expected) => {
    const table = [...document.querySelectorAll('main table')].find((candidate) =>
      [...candidate.querySelectorAll('thead th')].some((header) => header.textContent?.trim() === 'من يوم'),
    )
    return (table?.querySelectorAll('tbody tr').length ?? 0) === expected
  }, count, { timeout: timeoutMs })
}

function cellControl(row: Locator, column: number, testId: string, selector: string): Locator {
  return row.getByTestId(testId).or(row.locator('td').nth(column).locator(selector)).first()
}

async function saveTiers(page: ActionPage, id: string, tiers: LeaveTierDraft[], replaceExisting = false, timeoutMs = 30_000) {
  let rows = tierRows(page)
  while (await rows.count() < tiers.length) {
    const before = await rows.count()
    await byTestIdOrText(page, 'a7-add-tier', 'button', 'إضافة شريحة').click()
    await page.waitForFunction((expected) => {
      const table = [...document.querySelectorAll('main table')].find((candidate) =>
        [...candidate.querySelectorAll('thead th')].some((header) => header.textContent?.trim() === 'من يوم'),
      )
      return (table?.querySelectorAll('tbody tr').length ?? 0) > expected
    }, before, { timeout: timeoutMs })
    rows = tierRows(page)
  }
  if (await rows.count() > tiers.length && !replaceExisting) {
    throw new HarnessError('CONFIGURATION', 'A-7 tier editor contains rows beyond the requested schedule; refusing to replace them implicitly.')
  }
  while (await rows.count() > tiers.length) {
    const before = await rows.count()
    const last = rows.last()
    const remove = last.getByTestId('a7-tier-remove').or(last.getByRole('button').last()).first()
    await remove.click()
    await waitForTierCount(page, before - 1, timeoutMs)
    rows = tierRows(page)
  }
  for (let index = 0; index < tiers.length; index += 1) {
    const row = rows.nth(index)
    const tier = tiers[index]!
    await cellControl(row, 1, 'a7-tier-from', 'input').fill(String(tier.fromDay))
    await cellControl(row, 2, 'a7-tier-to', 'input').fill(tier.toDay === null ? '' : String(tier.toDay))
    await cellControl(row, 3, 'a7-tier-percentage', 'input').fill(tier.percentage)
    await cellControl(row, 4, 'a7-tier-condition', 'select').selectOption(tier.conditionKind ?? 'none')
    if (tier.evidenceRequired !== undefined) {
      await cellControl(row, 5, 'a7-tier-evidence', 'input[type="checkbox"]').setChecked(tier.evidenceRequired)
    }
  }
  return clickAndWaitForApi(byTestIdOrText(page, 'a7-save-tiers', 'button', 'حفظ الجدول'), {
    page, method: 'PUT', urlPattern: new RegExp(`/api/leave-types/${id}(?:\\?|$)`),
  })
}

async function fillCreateTiers(dialog: Locator, tiers: LeaveTierDraft[], timeoutMs = 30_000): Promise<void> {
  const table = dialog.getByTestId('a7-create-tier-table')
    .or(dialog.locator('table').filter({ hasText: 'من يوم' }))
    .first()
  await table.waitFor({ state: 'visible', timeout: timeoutMs })
  const rows = table.locator('tbody tr')
  if (await rows.count() === 0) {
    throw new HarnessError('SELECTOR_NOT_FOUND', 'A-7 create tier editor did not render its initial row.')
  }
  while (await rows.count() < tiers.length) {
    const before = await rows.count()
    const addButton = await uniqueControl(dialog.getByTestId('a7-create-add-tier'), dialog.getByRole('button', { name: 'إضافة شريحة', exact: true }), 'A-7 add tier')
    await addButton.click()
    await dialog.page().waitForFunction((count) => {
      const dialogNode = [...document.querySelectorAll('.fixed.inset-0.z-50 > div')].at(-1)
      return (dialogNode?.querySelector('table tbody')?.querySelectorAll('tr').length ?? 0) > count
    }, before, { timeout: timeoutMs })
  }
  while (await rows.count() > tiers.length) {
    const last = rows.last()
    const before = await rows.count()
    const removeButton = await uniqueControl(last.getByTestId('a7-create-tier-remove'), last.getByRole('button').last(), 'A-7 remove tier')
    await removeButton.click()
    await dialog.page().waitForFunction((count) => {
      const dialogNode = [...document.querySelectorAll('.fixed.inset-0.z-50 > div')].at(-1)
      return (dialogNode?.querySelector('table tbody')?.querySelectorAll('tr').length ?? 0) < count
    }, before, { timeout: timeoutMs })
  }
  for (let index = 0; index < tiers.length; index += 1) {
    const row = rows.nth(index)
    const tier = tiers[index]!
    const control = (id: string, column: number, selector: string) => uniqueControl(row.getByTestId(id), row.locator('td').nth(column).locator(selector), `A-7 tier ${id}`)
    await (await control('a7-create-tier-from', 1, 'input')).fill(String(tier.fromDay))
    await (await control('a7-create-tier-to', 2, 'input')).fill(tier.toDay === null ? '' : String(tier.toDay))
    await (await control('a7-create-tier-percentage', 3, 'input')).fill(tier.percentage)
    await (await control('a7-create-tier-condition', 4, 'select')).selectOption(tier.conditionKind ?? 'none')
    if (tier.evidenceRequired !== undefined) {
      await (await control('a7-create-tier-evidence', 5, 'input[type="checkbox"]')).setChecked(tier.evidenceRequired)
    }
  }
}

export async function readTypes(page: ActionPage, input: { expectedNames?: string[] } = {}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-7', 'readTypes', opts, async () => {
    await page.getByTestId('a7-create').or(page.getByRole('button', { name: 'نوع إجازة جديد', exact: true })).first().waitFor({ state: 'visible' })
    const table = page.locator('main table').first()
    for (const name of input.expectedNames ?? []) await table.getByText(name, { exact: true }).waitFor({ state: 'visible' })
    return { types: await readTable(table).catch(() => []) }
  })
}

export async function createType(page: ActionPage, input: LeaveTypeDraft, opts: ActionOptions = {}) {
  return onScreen(page, 'A-7', 'createType', opts, async () => {
    const openButton = await uniqueControl(page.getByTestId('a7-create'), page.getByRole('button', { name: 'نوع إجازة جديد', exact: true }), 'A-7 create')
    await openButton.click()
    const dialogById = page.getByTestId('dialog-a7-create')
    const dialogByIdCount = await dialogById.count()
    if (dialogByIdCount > 1) throw new HarnessError('SELECTOR_AMBIGUOUS', 'A-7 create dialog test id matched multiple dialogs.')
    const roleDialog = page.getByRole('dialog', { name: 'نوع إجازة جديد' })
    const roleDialogCount = await roleDialog.count()
    const legacyDialog = page.locator('.fixed.inset-0.z-50 > div').filter({ hasText: 'نوع إجازة جديد' })
    const dialog = dialogByIdCount === 1
      ? dialogById
      : roleDialogCount === 1
        ? roleDialog
        : await uniqueControl(roleDialog, legacyDialog.first(), 'A-7 create dialog')
    await dialog.waitFor({ state: 'visible' })
    await (await field(dialog, 'a7-create-kind', 'النوع')).selectOption(input.kind)
    await (await field(dialog, 'a7-name', 'اسم الإجازة')).fill(input.name)
    if (input.annualEntitlement !== undefined) await (await field(dialog, 'a7-annual-entitlement', 'الاستحقاق السنوي (يوم)')).fill(input.annualEntitlement)
    if (input.accrualRule) await (await field(dialog, 'a7-create-accrual-rule', 'طريقة التراكم')).selectOption(input.accrualRule)
    if (input.windowKind) await (await field(dialog, 'a7-create-window-kind', 'نافذة الاستحقاق')).selectOption(input.windowKind)
    if (input.balanceCap !== undefined) await (await field(dialog, 'a7-balance-cap', 'سقف الرصيد (يوم)')).fill(input.balanceCap ?? '')
    await setBoolean(dialog, 'a7-carries-over', input.carriesOver)
    await setBoolean(dialog, 'a7-expires-with-contract-year', input.expiresWithContractYear)
    await setBoolean(dialog, 'a7-requires-document', input.requiresDocument)
    await setBoolean(dialog, 'a7-counts-toward-rest', input.countsTowardRest)
    await setBoolean(dialog, 'a7-direct-grant', input.directGrant)
    const tiers = input.tiers?.length ? input.tiers : [{ fromDay: 1, toDay: null, percentage: '100.00' }]
    await fillCreateTiers(dialog, tiers, opts.config?.timeoutMs)
    const saveButton = await uniqueControl(dialog.getByTestId('a7-save-type'), dialog.getByRole('button', { name: 'حفظ', exact: true }), 'A-7 save type')
    const created = await clickAndWaitForApi(saveButton, {
      page, method: 'POST', urlPattern: /\/api\/leave-types(?:\?|$)/,
    })
    const json = created.json as LeaveTypeResponse
    const id = json.leave_type?.id ?? json.id
    const createdRows = typeRows(page).filter({ hasText: input.name })
    await createdRows.first().waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    const createdRowCount = await createdRows.count()
    if (createdRowCount !== 1) throw new HarnessError(createdRowCount ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `A-7 created leave type ${input.name} is not a unique row.`)
    const createdRow = createdRows.first()
    const createdId = id ?? await createdRow.getAttribute('data-row-key')
    return { status: created.status, typeName: input.name, typeId: createdId, tierCount: tiers.length }
  })
}

/** Reads the unused-kind options on create and verifies the selected type's kind is fixed read-only detail. */
export async function inspectTypeKindConstraints(page: ActionPage, input: { typeName: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-7', 'inspectTypeKindConstraints', opts, async () => {
    await byTestIdOrText(page, 'a7-create', 'button', 'نوع إجازة جديد').click()
    const dialog = page.getByTestId('dialog-a7-create')
      .or(page.getByRole('dialog', { name: 'نوع إجازة جديد' }))
      .or(page.locator('.fixed.inset-0.z-50 > div').filter({ hasText: 'نوع إجازة جديد' }))
      .first()
    await dialog.waitFor({ state: 'visible' })
    const kindSelect = await field(dialog, 'a7-create-kind', 'النوع')
    const kindOptions = await kindSelect.locator('option').evaluateAll(nodes => nodes.map(node => ({
      value: (node as HTMLOptionElement).value,
      label: (node.textContent ?? '').trim(),
    })))
    const fieldLabels = (await dialog.locator('label').allTextContents()).map(label => label.trim())
    await dialog.getByRole('button', { name: 'إلغاء', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })

    const row = await typeRow(page, input.typeName)
    await row.click()
    const detail = page.getByTestId('a7-detail-type')
    await detail.waitFor({ state: 'visible' })
    const kind = page.getByTestId('a7-kind')
    await kind.waitFor({ state: 'visible' })
    const kindField = kind.locator('xpath=..')
    return {
      kindOptions,
      fieldLabels,
      kindLabel: (await kind.innerText()).trim(),
      kindTag: await kind.evaluate(node => node.tagName.toLowerCase()),
      editableControlsInKindField: await kindField.locator('input, select, textarea, [contenteditable="true"]').count(),
    }
  })
}

export async function saveTypeTiers(page: ActionPage, input: { typeName: string; typeId?: string; tiers: LeaveTierDraft[]; replaceExisting?: boolean }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-7', 'saveTypeTiers', opts, async () => {
    const row = await typeRow(page, input.typeName)
    const id = input.typeId ?? await row.getAttribute('data-row-key')
    if (!id) throw new HarnessError('SELECTOR_NOT_FOUND', `A-7 has no stable row key for ${input.typeName}.`)
    const selectedId = await selectedTypeId(page)
    if (selectedId !== id) {
      const detailResponse = page.waitForResponse((response) => response.request().method() === 'GET' && new URL(response.url()).pathname === `/api/leave-types/${id}`, {
        timeout: opts.config?.timeoutMs ?? 30_000,
      })
      await row.click()
      const detail = await detailResponse
      if (!detail.ok()) throw new ProductError('API_NON_2XX', `A-7 leave type detail returned HTTP ${detail.status()}.`, { status: detail.status() })
      await page.waitForLoadState('networkidle', { timeout: opts.config?.timeoutMs ?? 30_000 })
    }
    const response = await saveTiers(page, id, input.tiers, input.replaceExisting, opts.config?.timeoutMs)
    return { status: response.status, typeName: input.typeName, tierCount: input.tiers.length }
  })
}

/** Sets the accrual policy on one existing A-7 leave type through its editor. */
export async function setAccrualRule(page: ActionPage, input: {
  typeName: string
  typeId?: string
  accrualRule: NonNullable<LeaveTypeDraft['accrualRule']>
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-7', 'setAccrualRule', opts, async () => {
    const row = await typeRow(page, input.typeName)
    const id = input.typeId ?? await row.getAttribute('data-row-key')
    if (!id) throw new HarnessError('SELECTOR_NOT_FOUND', `A-7 has no stable row key for ${input.typeName}.`)
    const selectedId = await selectedTypeId(page)
    if (selectedId !== id) {
      const detailResponse = page.waitForResponse((response) => response.request().method() === 'GET' && new URL(response.url()).pathname === `/api/leave-types/${id}`, {
        timeout: opts.config?.timeoutMs ?? 30_000,
      })
      await row.click()
      const detail = await detailResponse
      if (!detail.ok()) throw new ProductError('API_NON_2XX', `A-7 leave type detail returned HTTP ${detail.status()}.`, { status: detail.status() })
      await page.waitForLoadState('networkidle', { timeout: opts.config?.timeoutMs ?? 30_000 })
    }
    const control = await field(page.locator('main'), 'a7-accrual-rule', 'طريقة التراكم')
    await control.selectOption(input.accrualRule)
    const saveButton = await uniqueControl(page.getByTestId('a7-save-tiers'), page.getByRole('button', { name: 'حفظ الجدول', exact: true }), 'A-7 save accrual policy')
    const response = await clickAndWaitForApi(saveButton, {
      page,
      method: 'PUT',
      urlPattern: new RegExp(`/api/leave-types/${id}(?:\\?.*)?$`),
      timeoutMs: opts.config?.timeoutMs,
    })
    if (response.status < 200 || response.status >= 300) {
      throw new ProductError('API_NON_2XX', `A-7 accrual-policy save returned HTTP ${response.status}.`, { status: response.status })
    }
    return { status: response.status, typeName: input.typeName, typeId: id, accrualRule: input.accrualRule }
  })
}

/**
 * Applies the Golden E-9 opening-balance workaround to an existing A-7 leave type.
 * A-7's detail editor exposes tiers only, while the typed PUT also accepts the saved
 * `carries_over` flag. This action keeps the tier schedule unchanged and adds that one
 * flag to the UI-authenticated A-7 save request. Use only when E-9 has refused an
 * opening leave balance for a non-carrying type; the A-10 leave policy is not changed.
 */
export async function setCarryOverForOpeningBalance(page: ActionPage, input: {
  typeName: string
  typeId?: string
  carriesOver: boolean
  tiers: LeaveTierDraft[]
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-7', 'setCarryOverForOpeningBalance', opts, async () => {
    const row = await typeRow(page, input.typeName)
    const id = input.typeId ?? await row.getAttribute('data-row-key')
    if (!id) throw new HarnessError('SELECTOR_NOT_FOUND', `A-7 has no stable row key for ${input.typeName}.`)
    if (!input.tiers.length) throw new HarnessError('CONFIGURATION', 'A-7 carry-over workaround requires the existing tier schedule to preserve.')

    const selectedId = await selectedTypeId(page)
    if (selectedId !== id) {
      const detailResponse = page.waitForResponse((response) => response.request().method() === 'GET' && new URL(response.url()).pathname === `/api/leave-types/${id}`, {
        timeout: opts.config?.timeoutMs ?? 30_000,
      })
      await row.click()
      const detail = await detailResponse
      if (!detail.ok()) throw new ProductError('API_NON_2XX', `A-7 leave type detail returned HTTP ${detail.status()}.`, { status: detail.status() })
      await page.waitForLoadState('networkidle', { timeout: opts.config?.timeoutMs ?? 30_000 })
    }

    let intercepted = 0
    let interceptionFailure: string | null = null
    const routePattern = `**/api/leave-types/${id}`
    const routeHandler = async (route: import('playwright-core').Route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (request.method() !== 'PUT' || url.pathname !== `/api/leave-types/${id}`) {
        await route.continue()
        return
      }
      if (intercepted !== 0) {
        interceptionFailure = 'A-7 submitted more than one leave-type update while applying the carry-over workaround.'
        await route.abort('failed')
        return
      }
      try {
        const body = request.postDataJSON() as Record<string, unknown>
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('A-7 update body was not an object.')
        intercepted += 1
        await route.continue({ postData: JSON.stringify({ ...body, carries_over: input.carriesOver }) })
      } catch (error) {
        interceptionFailure = error instanceof Error ? error.message : 'A-7 carry-over value could not be added to the update request.'
        await route.abort('failed')
      }
    }
    await page.route(routePattern, routeHandler)
    try {
      let response: Awaited<ReturnType<typeof saveTiers>>
      try {
        response = await saveTiers(page, id, input.tiers, false, opts.config?.timeoutMs)
      } catch (error) {
        if (interceptionFailure) throw new HarnessError('AUTOMATION', `A-7 carry-over workaround request failed: ${interceptionFailure}`)
        throw error
      }
      if (interceptionFailure) throw new HarnessError('AUTOMATION', `A-7 carry-over workaround request failed: ${interceptionFailure}`)
      if (intercepted !== 1) throw new HarnessError('AUTOMATION', 'A-7 did not submit exactly one leave-type update for the carry-over workaround.')
      if (response.status < 200 || response.status >= 300) {
        throw new ProductError('API_NON_2XX', `A-7 carry-over workaround returned HTTP ${response.status}.`, { status: response.status, payload: response.json })
      }
      const saved = response.json as { leave_type?: { carries_over?: boolean } }
      if (saved.leave_type?.carries_over !== input.carriesOver) {
        throw new ProductError('UI_FEEDBACK_MISMATCH', `A-7 did not read back carries_over=${input.carriesOver} for ${input.typeName}.`, { payload: response.json })
      }
      return { status: response.status, typeName: input.typeName, typeId: id, carriesOver: saved.leave_type.carries_over, tierCount: input.tiers.length }
    } finally {
      await page.unroute(routePattern, routeHandler)
    }
  })
}

export async function readTypeTiers(page: ActionPage, input: { typeName: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-7', 'readTypeTiers', opts, async () => {
    const row = await typeRow(page, input.typeName)
    const id = await row.getAttribute('data-row-key')
    if (!id) throw new HarnessError('SELECTOR_NOT_FOUND', `A-7 has no stable row key for ${input.typeName}.`)
    const selectedId = await selectedTypeId(page)
    if (selectedId !== id) {
      const detailResponse = page.waitForResponse((response) => response.request().method() === 'GET' && new URL(response.url()).pathname === `/api/leave-types/${id}`, {
        timeout: opts.config?.timeoutMs ?? 30_000,
      })
      await row.click()
      const detail = await detailResponse
      if (!detail.ok()) throw new ProductError('API_NON_2XX', `A-7 leave type detail returned HTTP ${detail.status()}.`, { status: detail.status() })
    }
    await page.waitForLoadState('networkidle', { timeout: opts.config?.timeoutMs ?? 30_000 })
    const table = tierTable(page)
    const count = await table.count()
    const tiers = count ? await tierRows(page).evaluateAll(function (items) {
      const result: { fromDay: number; toDay: number | null; percentage: string; conditionKind: string; evidenceRequired: boolean }[] = []
      for (const item of items) {
        const cells = item.querySelectorAll('td')
        const from = cells[1]?.querySelector<HTMLInputElement>('input')?.value ?? ''
        const to = cells[2]?.querySelector<HTMLInputElement>('input')?.value ?? ''
        const percentage = cells[3]?.querySelector<HTMLInputElement>('input')?.value ?? ''
        const conditionKind = cells[4]?.querySelector<HTMLSelectElement>('select')?.value ?? ''
        const evidenceRequired = cells[5]?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked ?? false
        result.push({ fromDay: Number(from), toDay: to === '' ? null : Number(to), percentage, conditionKind, evidenceRequired })
      }
      return result
    }) : []
    const emptyScheduleVisible = await page.getByText('بلا جدول شرائح', { exact: true }).isVisible().catch(() => false)
    return { typeName: input.typeName, tiers, emptyScheduleVisible }
  })
}
