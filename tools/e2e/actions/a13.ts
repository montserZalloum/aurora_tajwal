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

function escapeRegExpText(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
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
  displayName: string; login: string; email: string; role?: string; person?: string; includeInvitationToken?: boolean
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-13', 'inviteUser', opts, async () => {
    if (input.person && !input.role) throw new HarnessError('CONFIGURATION', 'A-13 ESS invitation needs the employee role before choosing a person.')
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
    if (input.person) {
      const picker = dialog.getByTestId('a13-invite-person')
      await picker.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
      const personInput = picker.getByTestId('a13-invite-person-input').or(picker.locator('input')).first()
      await personInput.fill(input.person)
      const options = picker.getByTestId('a13-invite-person-option').filter({ hasText: input.person })
      await options.first().waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
      const optionCount = await options.count()
      if (optionCount !== 1) throw new HarnessError(optionCount ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one A-13 employee option for ${input.person}.`)
      await options.first().click()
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
  login: string; scopeKind: GrantScopeKind; scopeRef?: string; scopeHint?: string; validFrom: string; validTo?: string; reason: string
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
      // Prefer the user-facing scope name. A supplied hint is used only when it is
      // also visible in the current UI (for example, the client's name beside a site).
      const testIdOptions = dialog.getByTestId('a13-scope-ref-option')
      const availableOptions = (await testIdOptions.count()) > 0 ? testIdOptions : dialog.getByRole('option')
      let scopeOptions = availableOptions.filter({ hasText: new RegExp(escapeRegExpText(input.scopeRef)) })
      let count = await scopeOptions.count()
      if (count !== 1 && input.scopeHint) {
        // Department names can repeat under two sites. Match the full visible option text
        // so the department and its site hint resolve together, even when the text is split
        // across nested spans and cannot be found as one exact text node.
        const bothLabels = new RegExp(`(?=[\\s\\S]*${escapeRegExpText(input.scopeRef)})(?=[\\s\\S]*${escapeRegExpText(input.scopeHint)})`)
        const hintedOptions = availableOptions.filter({ hasText: bothLabels })
        const hintedCount = await hintedOptions.count()
        if (hintedCount === 1) { scopeOptions = hintedOptions; count = hintedCount }
      }
      if (count !== 1) {
        const visibleOptions = await availableOptions.evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).innerText.trim()))
        throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one A-13 scope option for ${input.scopeRef}; visible choices: ${JSON.stringify(visibleOptions)}.`)
      }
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

/** Deactivate an account through A-13; the user row is retained with a reasoned audit event. */
export async function deactivateUser(page: ActionPage, input: { login: string; reason: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-13', 'deactivateUser', opts, async () => {
    if (input.reason.trim().length < 3) throw new HarnessError('CONFIGURATION', 'A-13 account deactivation requires a reason of at least three characters.')
    await page.getByTestId('a13-users-tab').click()
    await page.getByTestId('a13-user-search').fill(input.login)
    const row = await userRow(page, input.login)
    const userId = await row.getAttribute('data-row-key')
    if (!userId) throw new HarnessError('SELECTOR_NOT_FOUND', `A-13 user row has no key for ${input.login}.`)
    const deactivate = row.getByTestId('a13-deactivate')
      .or(row.getByRole('button', { name: 'تعطيل', exact: true })).first()
    await deactivate.click()
    const preferred = page.getByTestId('dialog-deactivate-user')
    const fallback = page.locator('div.fixed.inset-0.z-50 > div').filter({ hasText: 'سبب التعطيل' }).last()
    const dialog = preferred.or(fallback).first()
    await dialog.waitFor({ state: 'visible' })
    const reason = dialog.getByTestId('a13-deactivate-reason')
      .or(dialog.getByLabel('سبب التعطيل', { exact: true })).first()
    await reason.fill(input.reason.trim())
    const confirm = dialog.getByTestId('a13-confirm-deactivate')
      .or(dialog.getByRole('button', { name: 'تأكيد التعطيل', exact: true })).first()
    return clickAndWaitForApi(confirm, {
      page,
      method: 'POST',
      urlPattern: new RegExp(`/api/users/${userId}/deactivate$`),
    })
  })
}
