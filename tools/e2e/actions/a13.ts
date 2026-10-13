import type { Locator } from 'playwright-core'
import { clickAndWaitForApi } from '../act.js'
import { loadConfig } from '../config.js'
import { HarnessError } from '../errors.js'
import { onScreen, readTable, withEvidence } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export type GrantScopeKind = 'legal_entity' | 'client' | 'site' | 'department' | 'work_package'

function grantsDialog(page: ActionPage): Locator {
  const preferred = page.getByTestId('dialog-a13-grants')
  const fallback = page.locator('div.fixed.inset-0.z-50 > div')
    .filter({ hasText: 'الأدوار ونطاقات البيانات' }).last()
  return preferred.or(fallback).first()
}

function grantControl(dialog: Locator, testId: string, label: string): Locator {
  const preferred = dialog.getByTestId(testId)
  const labelled = dialog.getByLabel(label, { exact: true })
  const sibling = dialog.locator('label').filter({ hasText: label }).first()
    .locator('xpath=..').locator('input, select, textarea').first()
  return preferred.or(labelled).or(sibling).first()
}

async function userRow(page: ActionPage, login: string): Promise<Locator> {
  const identified = page.getByTestId('a13-row').filter({ hasText: login })
  const identifiedCount = await identified.count()
  const rows = identifiedCount > 0 ? identified : page.getByRole('row').filter({ hasText: login })
  const count = await rows.count()
  if (count !== 1) {
    throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one A-13 user row for ${login}.`)
  }
  return rows.first()
}

async function openGrantsDialog(page: ActionPage, login: string) {
  await page.getByTestId('a13-users-tab').click()
  await page.getByTestId('a13-user-search').fill(login)
  const row = await userRow(page, login)
  const userId = await row.getAttribute('data-row-key')
  if (!userId) throw new HarnessError('SELECTOR_NOT_FOUND', `A-13 user row has no key for ${login}.`)
  await row.getByTestId('a13-edit-grants').click()
  const dialog = grantsDialog(page)
  await dialog.waitFor({ state: 'visible' })
  return { dialog, userId }
}

function grantSaveButton(dialog: Locator): Locator {
  return dialog.getByTestId('a13-save-grants')
    .or(dialog.getByRole('button', { name: 'حفظ', exact: true })).first()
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
    await dialog.getByTestId('dialog-cancel')
      .or(dialog.getByRole('button', { name: 'إلغاء', exact: true })).first().click()
    await dialog.waitFor({ state: 'hidden' })
    return { login: input.login, roleGrants, scopeGrants, text }
  })
}

/** Opens the site-scope picker and returns visible site/client labels without saving a grant. */
export async function inspectSiteScopePicker(page: ActionPage, input: { login: string; searchText: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-13', 'inspectSiteScopePicker', opts, async () => {
    const { dialog } = await openGrantsDialog(page, input.login)
    await dialog.getByRole('button', { name: 'نطاقات البيانات', exact: true }).click()
    await grantControl(dialog, 'a13-scope-kind', 'نوع النطاق').selectOption('site')
    const picker = dialog.getByTestId('a13-scope-ref').locator('input[role="combobox"]')
    await picker.fill(input.searchText)
    const options = dialog.getByRole('listbox').getByRole('option')
    await options.first().waitFor({ state: 'visible' })
    return await options.evaluateAll(nodes => nodes.map(node => (node.textContent ?? '').trim()))
  })
}

export async function inviteUser(page: ActionPage, input: {
  displayName: string; login: string; email: string; role?: string; includeInvitationToken?: boolean
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-13', 'inviteUser', opts, async () => {
    await page.getByTestId('a13-users-tab').click()
    await page.getByTestId('a13-invite').click()
    const dialog = page.getByTestId('dialog-invite-user')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('a13-invite-name').fill(input.displayName)
    await dialog.getByTestId('a13-invite-login').fill(input.login)
    await dialog.getByTestId('a13-invite-email').fill(input.email)
    if (input.role) {
      const role = dialog.getByTestId('a13-invite-role')
      await role.selectOption({ label: input.role }).catch(() => role.selectOption(input.role!))
    }
    const response = await clickAndWaitForApi(dialog.getByTestId('a13-submit-invite'), {
      page, method: 'POST', urlPattern: '/api/users/invite',
    })
    const body = response.json as Record<string, unknown>
    const user = (body.user && typeof body.user === 'object' ? body.user : body) as Record<string, unknown>
    return {
      status: response.status,
      url: response.url,
      method: response.method,
      json: {
        id: user.id,
        login: user.login ?? input.login,
        status: user.status,
        ...(input.includeInvitationToken ? { invitationToken: body.token } : {}),
      },
    }
  })
}

export async function resendInvitation(page: ActionPage, input: { login: string; includeInvitationToken?: boolean }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-13', 'resendInvitation', opts, async () => {
    await page.getByTestId('a13-users-tab').click()
    await page.getByTestId('a13-user-search').fill(input.login)
    const row = await userRow(page, input.login)
    const userId = await row.getAttribute('data-row-key')
    if (!userId) throw new HarnessError('SELECTOR_NOT_FOUND', `A-13 user row has no key for ${input.login}.`)
    const response = await clickAndWaitForApi(row.getByTestId('a13-resend-invite'), {
      page, method: 'POST', urlPattern: `/api/users/${userId}/resend-invitation`,
    })
    const body = response.json as Record<string, unknown>
    const user = (body.user && typeof body.user === 'object' ? body.user : body) as Record<string, unknown>
    return {
      status: response.status,
      url: response.url,
      method: response.method,
      json: {
        id: user.id ?? userId,
        login: user.login ?? input.login,
        status: user.status,
        ...(input.includeInvitationToken ? { invitationToken: body.token } : {}),
      },
    }
  })
}

/** Public UI half of the A-13 invitation lifecycle; page starts unauthenticated. */
export async function acceptInvitation(page: ActionPage, input: { userId: string; token: string; password: string }, opts: ActionOptions = {}) {
  return withEvidence(page, opts, {
    name: 'acceptInvitation', screen: 'A-13 invitation acceptance', expected: 'invitation accepted through the public password form',
  }, async () => {
    const config = opts.config ?? loadConfig()
    const link = new URL('/accept-invitation', config.appUrl)
    link.searchParams.set('u', input.userId)
    link.searchParams.set('t', input.token)
    await page.goto(link.toString(), { waitUntil: 'domcontentloaded', timeout: config.timeoutMs })
    const passwordField = page.locator('label').filter({ hasText: 'كلمة المرور الجديدة' }).first()
      .locator('xpath=..').locator('input').first()
    const confirmField = page.locator('label').filter({ hasText: 'تأكيد كلمة المرور' }).first()
      .locator('xpath=..').locator('input').first()
    await passwordField.fill(input.password)
    await confirmField.fill(input.password)
    const response = await clickAndWaitForApi(page.getByRole('button', { name: 'تفعيل الحساب', exact: true }), {
      page, method: 'POST', urlPattern: `/api/users/${input.userId}/accept-invitation`, timeoutMs: config.timeoutMs,
    })
    const body = response.json as Record<string, unknown>
    const user = (body.user && typeof body.user === 'object' ? body.user : body) as Record<string, unknown>
    return { status: response.status, url: response.url, method: response.method, json: { id: user.id, login: user.login, status: user.status } }
  })
}

/** Deactivate the exact A-13 user row as the owning HR actor, keeping its account archived in place. */
export async function deactivateUser(page: ActionPage, input: { login: string; reason: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-13', 'deactivateUser', opts, async () => {
    const login = input.login.trim()
    const reason = input.reason.trim()
    if (!/^[A-Za-z0-9_-]+$/.test(login)) throw new HarnessError('CONFIGURATION', 'A-13 deactivation requires one exact login key.')
    if (reason.length < 3) throw new HarnessError('CONFIGURATION', 'A-13 deactivation requires a reason of at least three characters.')

    await page.getByTestId('a13-users-tab').click()
    await page.getByTestId('a13-user-search').fill(login)
    const rows = page.getByTestId('a13-row').filter({ has: page.getByText(login, { exact: true }) })
    const timeoutMs = opts.config?.timeoutMs ?? 30_000
    try {
      await rows.first().waitFor({ state: 'visible', timeout: timeoutMs })
    } catch {
      throw new HarnessError('TIMEOUT', `A-13 login search did not render an exact user row for ${login}.`)
    }
    const count = await rows.count()
    if (count !== 1) {
      throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', count
        ? 'A-13 login search matched multiple exact user rows; refusing to deactivate either account.'
        : 'A-13 login search did not render one exact user row.')
    }

    const row = rows.first()
    const userId = await row.getAttribute('data-row-key')
    if (!userId) throw new HarnessError('SELECTOR_NOT_FOUND', `A-13 user row has no key for ${login}.`)
    await row.getByTestId('a13-deactivate').click()

    const dialog = page.getByTestId('dialog-deactivate-user')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('a13-deactivate-reason').fill(reason)
    const response = await clickAndWaitForApi(dialog.getByTestId('a13-confirm-deactivate'), {
      page, method: 'POST', urlPattern: `/api/users/${userId}/deactivate`,
    })
    await dialog.waitFor({ state: 'hidden' })
    await row.getByText('معطّل', { exact: true }).waitFor({ state: 'visible', timeout: timeoutMs })
    return { status: response.status, accountStatus: 'deactivated' as const, login }
  })
}

export async function grantRole(page: ActionPage, input: {
  login: string; role: string; validFrom: string; validTo?: string; reason: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-13', 'grantRole', opts, async () => {
    const { dialog, userId } = await openGrantsDialog(page, input.login)
    const rolePicker = dialog.getByTestId('a13-grant-role').locator('input[role="combobox"]')
      .or(dialog.getByRole('combobox', { name: 'الدور المضاف' })).first()
    await rolePicker.fill(input.role)
    const roleOptions = dialog.getByRole('option').filter({ hasText: input.role })
    const count = await roleOptions.count()
    if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one A-13 role option for ${input.role}.`)
    await roleOptions.first().click()
    await grantControl(dialog, 'a13-grant-valid-from', 'بداية الفترة').fill(input.validFrom)
    if (input.validTo) await grantControl(dialog, 'a13-grant-valid-to', 'نهاية الفترة').fill(input.validTo)
    await grantControl(dialog, 'a13-grant-reason', 'سبب التغيير').fill(input.reason)
    return clickAndWaitForApi(grantSaveButton(dialog), {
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
    await grantControl(dialog, 'a13-scope-kind', 'نوع النطاق').selectOption(input.scopeKind)
    if (input.scopeKind !== 'legal_entity') {
      if (!input.scopeRef) throw new HarnessError('CONFIGURATION', `A-13 ${input.scopeKind} scope requires a reference.`)
      const scopePicker = dialog.getByTestId('a13-scope-ref').locator('input[role="combobox"]')
        .or(dialog.getByRole('combobox', { name: 'مرجع النطاق' })).first()
      await scopePicker.fill(input.scopeRef)
      const scopeOptions = dialog.getByRole('option').filter({ hasText: input.scopeRef })
      const count = await scopeOptions.count()
      if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one A-13 scope option for ${input.scopeRef}.`)
      await scopeOptions.first().click()
    }
    await grantControl(dialog, 'a13-grant-valid-from', 'بداية الفترة').fill(input.validFrom)
    if (input.validTo) await grantControl(dialog, 'a13-grant-valid-to', 'نهاية الفترة').fill(input.validTo)
    await grantControl(dialog, 'a13-grant-reason', 'سبب التغيير').fill(input.reason)
    return clickAndWaitForApi(grantSaveButton(dialog), {
      page, method: 'PUT', urlPattern: `/api/users/${userId}/scopes`,
    })
  })
}
