import { clickAndWaitForApi } from '../index.js'
import { loadConfig } from '../config.js'
import { onScreen, readTable, withEvidence } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

// A13's dated-grant editor has no data-testid hooks; Arabic accessible names are kept as
// fallbacks until IDs are added on the app side (the missing-ID list is in Run 03).
function grantsDialog(page: ActionPage) {
  return page.locator('div.fixed.inset-0.z-50 > div').filter({ hasText: 'الأدوار ونطاقات البيانات' }).last()
}

export async function readRoleCatalog(page: ActionPage, opts: ActionOptions = {}) {
  return onScreen(page, 'A-13', 'readRoleCatalog', opts, async () => {
    await page.getByTestId('a13-roles-tab').click()
    await page.getByTestId('a13-row').first().waitFor({ state: 'visible' })
    return readTable(page.locator('main table').first())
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
    const response = await clickAndWaitForApi(dialog.getByTestId('a13-submit-invite'), { page, method: 'POST', urlPattern: '/api/users/invite' })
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
        // The one-time credential is returned only to an in-memory caller that will
        // immediately accept the UI invitation. Run artifacts must never persist it.
        ...(input.includeInvitationToken ? { invitationToken: body.token } : {}),
      },
    }
  })
}

export async function resendInvitation(page: ActionPage, input: { login: string; includeInvitationToken?: boolean }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-13', 'resendInvitation', opts, async () => {
    await page.getByTestId('a13-users-tab').click()
    await page.getByTestId('a13-user-search').fill(input.login)
    const row = page.getByTestId('a13-row').filter({ hasText: input.login }).first()
    await row.waitFor({ state: 'visible' })
    const userId = await row.getAttribute('data-row-key')
    if (!userId) throw new Error(`A-13 user row has no key for ${input.login}`)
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
    const passwordField = page.locator('label').filter({ hasText: 'كلمة المرور الجديدة' }).first().locator('xpath=..').locator('input').first()
    const confirmField = page.locator('label').filter({ hasText: 'تأكيد كلمة المرور' }).first().locator('xpath=..').locator('input').first()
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

export async function grantRole(page: ActionPage, input: {
  login: string; role: string; validFrom: string; validTo?: string; reason: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-13', 'grantRole', opts, async () => {
    await page.getByTestId('a13-users-tab').click()
    await page.getByTestId('a13-user-search').fill(input.login)
    const row = page.getByTestId('a13-row').filter({ hasText: input.login }).first()
    await row.waitFor({ state: 'visible' })
    const userId = await row.getAttribute('data-row-key')
    if (!userId) throw new Error(`A-13 user row has no key for ${input.login}`)
    await row.getByTestId('a13-edit-grants').click()
    const dialog = grantsDialog(page)
    await dialog.waitFor({ state: 'visible' })
    const rolePicker = dialog.getByRole('combobox', { name: 'الدور المضاف' })
    await rolePicker.fill(input.role)
    await dialog.getByRole('option').filter({ hasText: input.role }).last().click()
    await dialog.getByLabel('بداية الفترة', { exact: true }).fill(input.validFrom)
    if (input.validTo) await dialog.getByLabel('نهاية الفترة', { exact: true }).fill(input.validTo)
    await dialog.getByLabel('سبب التغيير', { exact: true }).fill(input.reason)
    return clickAndWaitForApi(dialog.getByRole('button', { name: 'حفظ', exact: true }), {
      page, method: 'PUT', urlPattern: `/api/users/${userId}/roles`,
    })
  })
}

export async function grantScope(page: ActionPage, input: {
  login: string; scopeKind: 'legal_entity' | 'client' | 'site' | 'department' | 'work_package'; scopeRef?: string
  validFrom: string; validTo?: string; reason: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-13', 'grantScope', opts, async () => {
    await page.getByTestId('a13-users-tab').click()
    await page.getByTestId('a13-user-search').fill(input.login)
    const row = page.getByTestId('a13-row').filter({ hasText: input.login }).first()
    await row.waitFor({ state: 'visible' })
    const userId = await row.getAttribute('data-row-key')
    if (!userId) throw new Error(`A-13 user row has no key for ${input.login}`)
    await row.getByTestId('a13-edit-grants').click()
    const dialog = grantsDialog(page)
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByRole('button', { name: 'نطاقات البيانات', exact: true }).click()
    await dialog.getByLabel('نوع النطاق', { exact: true }).selectOption(input.scopeKind)
    if (input.scopeKind !== 'legal_entity') {
      if (!input.scopeRef) throw new Error(`A-13 ${input.scopeKind} scope requires a reference.`)
      const picker = dialog.getByLabel('مرجع النطاق', { exact: true })
      await picker.fill(input.scopeRef)
      await dialog.getByRole('option').filter({ hasText: input.scopeRef }).last().click()
    }
    await dialog.getByLabel('بداية الفترة', { exact: true }).fill(input.validFrom)
    if (input.validTo) await dialog.getByLabel('نهاية الفترة', { exact: true }).fill(input.validTo)
    await dialog.getByLabel('سبب التغيير', { exact: true }).fill(input.reason)
    return clickAndWaitForApi(dialog.getByRole('button', { name: 'حفظ', exact: true }), {
      page, method: 'PUT', urlPattern: `/api/users/${userId}/scopes`,
    })
  })
}
