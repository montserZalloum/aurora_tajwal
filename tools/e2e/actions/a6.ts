import { clickAndWaitForApi } from '../index.js'
import { onScreen, readTable, withEvidence } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

// Domain tabs and most fields retain their Arabic text fallbacks; the create dialog and
// settlement sign control have stable app IDs for the shared action.

export async function readLookup(page: ActionPage, input: { domain: string; label: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-6', 'readLookup', opts, async () => {
    await page.getByRole('button', { name: input.label, exact: true }).click()
    const table = page.locator('main table').first()
    return await table.count() ? readTable(table) : []
  })
}

export async function createLookup(page: ActionPage, input: {
  domain: string; label: string; nameLabel: string; code?: string; nameAr: string; nameEn?: string; sign?: 1 | -1 | '1' | '-1'
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-6', 'createLookup', opts, async () => {
    if (input.sign !== undefined && input.domain !== 'settlement-categories') {
      throw new Error('A-6 sign is supported only for settlement categories.')
    }
    await page.getByRole('button', { name: input.label, exact: true }).click()
    await page.getByRole('button', { name: 'إضافة عنصر', exact: true }).click()
    const dialog = page.getByTestId('dialog-a6-create').or(page.getByRole('dialog')).first()
    await dialog.waitFor({ state: 'visible' })
    const field = (testId: string, label: string) => dialog.getByTestId(testId).or(
      dialog.getByLabel(label, { exact: true }),
    ).first()
    const name = field('a6-create-name', input.nameLabel)
    await name.waitFor({ state: 'visible' })
    await name.fill(input.nameAr)
    if (input.code !== undefined) await field('a6-create-code', 'الرمز').fill(input.code)
    if (input.nameEn) await field('a6-create-name-en', 'التسمية بالإنجليزية').fill(input.nameEn)
    if (input.domain === 'settlement-categories' && input.sign !== undefined) {
      await field('a6-create-sign', 'اتجاه السطر').selectOption(String(input.sign))
    }
    return clickAndWaitForApi(dialog.getByRole('button', { name: 'حفظ', exact: true }), { page, method: 'POST', urlPattern: `/api/lookups/${input.domain}` })
  })
}

/** Verifies A-6 marks the nationality ISO code required on create and read-only on edit. */
export async function inspectNationalityCodeConstraints(page: ActionPage, _input: object = {}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-6', 'inspectNationalityCodeConstraints', opts, async () => {
    await page.getByRole('button', { name: 'الجنسيات', exact: true }).click()
    await page.getByRole('button', { name: 'إضافة عنصر', exact: true }).click()
    const createDialog = page.getByTestId('dialog-a6-create').or(page.getByRole('dialog').last()).last()
    await createDialog.waitFor({ state: 'visible' })
    const createLabel = createDialog.locator('label').filter({ hasText: 'الرمز' }).first()
    const createCode = createDialog.getByTestId('a6-create-code').or(createLabel.locator('xpath=..').locator('input').first()).first()
    const createConstraints = {
      requiredMarker: (await createLabel.innerText()).includes('*'),
      requiredAttribute: await createCode.evaluate(node => (node as HTMLInputElement).required),
      readOnly: await createCode.evaluate(node => (node as HTMLInputElement).readOnly),
      value: await createCode.inputValue(),
    }
    await createDialog.getByRole('button', { name: 'إلغاء', exact: true }).click()
    await createDialog.waitFor({ state: 'hidden' })

    const firstRow = page.locator('main table').first().locator('tbody tr').first()
    await firstRow.waitFor({ state: 'visible' })
    await firstRow.locator('button[title="تعديل"]').click()
    const editDialog = page.getByTestId('dialog-a6-create').or(page.getByRole('dialog').last()).last()
    await editDialog.waitFor({ state: 'visible' })
    const editCode = editDialog.getByTestId('a6-create-code').or(editDialog.locator('label').filter({ hasText: 'الرمز' }).first().locator('xpath=..').locator('input').first()).first()
    return {
      create: createConstraints,
      edit: { readOnly: await editCode.evaluate(node => (node as HTMLInputElement).readOnly), value: await editCode.inputValue() },
    }
  })
}

/** Expected duplicate-name refusal for a bank or exchange-house entry, returned as data for assertions. */
export async function probeDuplicateLookupName(page: ActionPage, input: {
  domain: string; label: string; nameLabel: string; nameAr: string; nameEn?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-6', 'probeDuplicateLookupName', opts, async () => {
    await page.getByRole('button', { name: input.label, exact: true }).click()
    await page.getByRole('button', { name: 'إضافة عنصر', exact: true }).click()
    const dialog = page.getByTestId('dialog-a6-create').or(page.getByRole('dialog').last()).last()
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('a6-create-name').or(dialog.locator('label').filter({ hasText: input.nameLabel }).first().locator('xpath=..').locator('input').first()).first().fill(input.nameAr)
    if (input.nameEn) await dialog.getByTestId('a6-create-name-en').or(dialog.locator('label').filter({ hasText: 'التسمية بالإنجليزية' }).first().locator('xpath=..').locator('input').first()).first().fill(input.nameEn)
    const responsePromise = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === `/api/lookups/${input.domain}`)
    await dialog.getByRole('button', { name: 'حفظ', exact: true }).click()
    const response = await responsePromise
    const payload = await response.json().catch(() => null)
    return { status: response.status(), payload, dialogText: (await dialog.innerText()).trim() }
  })
}

/** Closes an A-6 create dialog after a duplicate-name probe. */
export async function cancelLookupEditor(page: ActionPage, _input: object = {}, opts: ActionOptions = {}) {
  return withEvidence(page, opts, { screen: 'A-6', name: 'cancelLookupEditor', expected: 'A-6 lookup editor closed' }, async () => {
    const dialog = page.getByTestId('dialog-a6-create')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByRole('button', { name: 'إلغاء', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    return { closed: true }
  })
}

/** Direct refusal probe: the reserved payroll reason is listed on A-21, which has no archive control. */
export async function probeDirectArchiveReservedReason(page: ActionPage, input: { reasonId: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-6', 'probeDirectArchiveReservedReason', opts, async () => {
    return page.evaluate(async ({ reasonId }) => {
      const response = await fetch(`/api/lookups/advance-reasons/${encodeURIComponent(reasonId)}/archive`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reason: null }),
      })
      const payload = await response.json().catch(() => null)
      return { status: response.status, payload }
    }, input)
  })
}
