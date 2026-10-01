import { clickAndWaitForApi } from '../act.js'
import { HarnessError } from '../errors.js'
import { onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export type GrantScopeKind = 'legal_entity' | 'client' | 'site' | 'department' | 'work_package'

async function openGrantsDialog(page: ActionPage, login: string) {
  await page.getByTestId('a13-users-tab').click()
  await page.getByTestId('a13-user-search').fill(login)
  const rows = page.getByTestId('a13-row').filter({ hasText: login })
  const count = await rows.count()
  if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one A-13 user row for ${login}.`)
  const row = rows.first()
  const userId = await row.getAttribute('data-row-key')
  if (!userId) throw new HarnessError('SELECTOR_NOT_FOUND', `A-13 user row has no key for ${login}.`)
  await row.getByTestId('a13-edit-grants').click()
  const dialog = page.getByTestId('dialog-a13-grants')
  await dialog.waitFor({ state: 'visible' })
  return { dialog, userId }
}

export async function readRoleCatalog(page: ActionPage, opts: ActionOptions = {}) {
  return onScreen(page, 'A-13', 'readRoleCatalog', opts, async () => {
    await page.getByTestId('a13-roles-tab').click()
    await page.getByTestId('a13-row').first().waitFor({ state: 'visible' })
    return readTable(page.locator('main table').first())
  })
}

export async function readUserGrants(page: ActionPage, input: { login: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-13', 'readUserGrants', opts, async () => {
    const { dialog } = await openGrantsDialog(page, input.login)
    const tables = dialog.locator('table')
    const count = await tables.count()
    const roleGrants = count > 0 ? await readTable(tables.nth(0)) : []
    const scopeGrants = count > 1 ? await readTable(tables.nth(1)) : []
    const text = (await dialog.innerText()).trim()
    await dialog.getByTestId('dialog-cancel').click()
    await dialog.waitFor({ state: 'hidden' })
    return { login: input.login, roleGrants, scopeGrants, text }
  })
}

export async function grantRole(page: ActionPage, input: {
  login: string; role: string; validFrom: string; validTo?: string; reason: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-13', 'grantRole', opts, async () => {
    const { dialog, userId } = await openGrantsDialog(page, input.login)
    const rolePicker = dialog.getByTestId('a13-grant-role').locator('input[role="combobox"]')
    await rolePicker.fill(input.role)
    const roleOptions = dialog.getByRole('option').filter({ hasText: input.role })
    const count = await roleOptions.count()
    if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one A-13 role option for ${input.role}.`)
    await roleOptions.click()
    await dialog.getByTestId('a13-grant-valid-from').fill(input.validFrom)
    if (input.validTo) await dialog.getByTestId('a13-grant-valid-to').fill(input.validTo)
    await dialog.getByTestId('a13-grant-reason').fill(input.reason)
    return clickAndWaitForApi(dialog.getByTestId('a13-save-grants'), {
      page, method: 'PUT', urlPattern: `/api/users/${userId}/roles`,
    })
  })
}

export async function grantScope(page: ActionPage, input: {
  login: string; scopeKind: GrantScopeKind; scopeRef?: string; validFrom: string; validTo?: string; reason: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-13', 'grantScope', opts, async () => {
    const { dialog, userId } = await openGrantsDialog(page, input.login)
    await dialog.getByRole('button', { name: 'نطاقات البيانات', exact: true }).click()
    await dialog.getByTestId('a13-scope-kind').selectOption(input.scopeKind)
    if (input.scopeKind !== 'legal_entity') {
      if (!input.scopeRef) throw new HarnessError('CONFIGURATION', `A-13 ${input.scopeKind} scope requires a reference.`)
      const scopePicker = dialog.getByTestId('a13-scope-ref').locator('input[role="combobox"]')
      await scopePicker.fill(input.scopeRef)
      const scopeOptions = dialog.getByRole('option').filter({ hasText: input.scopeRef })
      const count = await scopeOptions.count()
      if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one A-13 scope option for ${input.scopeRef}.`)
      await scopeOptions.click()
    }
    await dialog.getByTestId('a13-grant-valid-from').fill(input.validFrom)
    if (input.validTo) await dialog.getByTestId('a13-grant-valid-to').fill(input.validTo)
    await dialog.getByTestId('a13-grant-reason').fill(input.reason)
    return clickAndWaitForApi(dialog.getByTestId('a13-save-grants'), {
      page, method: 'PUT', urlPattern: `/api/users/${userId}/scopes`,
    })
  })
}
