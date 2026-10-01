import { clickAndWaitForApi } from '../index.js'
import { onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export async function createShiftType(page: ActionPage, input: { code: string; name: string; start: string; end: string; handover?: string | null; site?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'R-1', 'createShiftType', opts, async () => {
    await page.getByTestId('r1-add-shift-type').click()
    const dialog = page.getByTestId('dialog-add-shift-type')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('r1-code').fill(input.code)
    await dialog.getByTestId('r1-name').fill(input.name)
    await dialog.getByTestId('r1-start').fill(input.start)
    await dialog.getByTestId('r1-end').fill(input.end)
    if (input.handover !== undefined) await dialog.getByTestId('r1-handover').fill(input.handover ?? '')
    if (input.site) await dialog.getByTestId('r1-scope-site').selectOption({ label: input.site }).catch(() => dialog.getByTestId('r1-scope-site').selectOption(input.site!))
    return clickAndWaitForApi(dialog.getByTestId('r1-save'), { page, method: 'POST', urlPattern: '/api/shift-types' })
  })
}

export async function updateShiftType(page: ActionPage, input: { code: string; name: string; start: string; end: string; handover?: string | null; site?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'R-1', 'updateShiftType', opts, async () => {
    const row = page.getByTestId('r1-row').filter({ hasText: input.code }).first()
    await row.waitFor({ state: 'visible' })
    await row.getByTestId('r1-edit').click()
    const dialog = page.getByTestId('dialog-edit-shift-type')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('r1-name').fill(input.name)
    await dialog.getByTestId('r1-start').fill(input.start)
    await dialog.getByTestId('r1-end').fill(input.end)
    if (input.handover !== undefined) await dialog.getByTestId('r1-handover').fill(input.handover ?? '')
    if (input.site) await dialog.getByTestId('r1-scope-site').selectOption({ label: input.site }).catch(() => dialog.getByTestId('r1-scope-site').selectOption(input.site!))
    return clickAndWaitForApi(dialog.getByTestId('r1-save'), { page, method: 'PUT', urlPattern: '/shift-types/' })
  })
}

export async function listShiftTypes(page: ActionPage, opts: ActionOptions = {}) {
  return onScreen(page, 'R-1', 'listShiftTypes', opts, async () => {
    await page.getByTestId('r1-row').first().waitFor({ state: 'visible' })
    return readTable(page.locator('main table').first())
  })
}
