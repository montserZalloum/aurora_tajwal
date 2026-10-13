import { clickAndWaitForApi } from '../act.js'
import { HarnessError } from '../errors.js'
import { onScreen } from './_ui.js'
import type { Locator } from 'playwright-core'
import type { ActionOptions, ActionPage } from './types.js'

/** Invite a client representative through A-18 so the account is linked to its client. */
export async function inviteClientRepresentative(page: ActionPage, input: {
  client: string
  displayName: string
  email: string
  includeInvitationToken?: boolean
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-18', 'inviteClientRepresentative', opts, async () => {
    await page.getByRole('button', { name: 'دعوة ممثل جديد', exact: true }).click()
    const dialog = page.locator('div.fixed.inset-0.z-50 > div').filter({ hasText: 'دعوة ممثل عميل جديد' }).last()
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByLabel('الاسم', { exact: true }).fill(input.displayName)
    await dialog.getByLabel('العميل', { exact: true }).selectOption({ label: input.client })
    await dialog.getByLabel('البريد الإلكتروني', { exact: true }).fill(input.email)
    const result = await clickAndWaitForApi(dialog.getByRole('button', { name: 'إرسال الدعوة', exact: true }), {
      page,
      method: 'POST',
      urlPattern: '/api/users/invite',
    })
    const body = result.json as { user?: Record<string, unknown>; token?: unknown }
    const user = body.user ?? {}
    const login = input.email.split('@')[0]?.trim() ?? ''
    if (!login) throw new HarnessError('CONFIGURATION', 'A-18 invite email must contain a login before @.')
    return {
      status: result.status,
      login: String(user.login ?? login),
      accountStatus: String(user.status ?? ''),
      userId: String(user.id ?? ''),
      ...(input.includeInvitationToken && typeof body.token === 'string' ? { invitationToken: body.token } : {}),
    }
  })
}

/** Offboard the exact external account shown by A-18's search, preserving it in the audit. */
export async function offboardClientRepresentative(page: ActionPage, input: {
  login: string
  reason: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-18', 'offboardClientRepresentative', opts, async () => {
    const login = input.login.trim()
    const reason = input.reason.trim()
    if (!/^[A-Za-z0-9_-]+$/.test(login)) throw new HarnessError('CONFIGURATION', 'A-18 offboarding requires one exact login key.')
    if (!reason) throw new HarnessError('CONFIGURATION', 'A-18 offboarding requires the supplied reason.')

    const searchByTestId = page.getByTestId('a18-rep-search')
    const search = await searchByTestId.count()
      ? searchByTestId
      : page.getByPlaceholder('الاسم، الدخول، البريد…', { exact: true })
    await search.fill(login)
    const loginCell = page.getByTestId('a18-rep-login').getByText(login, { exact: true })
    const renderedLogin = await page.getByTestId('a18-rep-login').count()
      ? loginCell.first()
      : page.getByText(login, { exact: true }).first()
    await renderedLogin.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })

    const stableRows = page.getByTestId('a18-rep-row')
    const rows = await stableRows.count() ? stableRows : page.getByRole('row')
    const matches: Locator[] = []
    for (let index = 0; index < await rows.count(); index += 1) {
      const row = rows.nth(index)
      const loginByTestId = row.getByTestId('a18-rep-login')
      let renderedLogin = ''
      if (await loginByTestId.count()) {
        renderedLogin = (await loginByTestId.innerText()).trim()
      } else {
        const loginColumn = row.locator('[data-col-key="login"]')
        if (await loginColumn.count()) renderedLogin = (await loginColumn.innerText()).trim()
        else {
          const cells = row.getByRole('cell')
          if (await cells.count() > 1) renderedLogin = (await cells.nth(1).innerText()).trim()
        }
      }
      if (renderedLogin === login) matches.push(row)
    }
    if (matches.length !== 1) {
      throw new HarnessError(matches.length ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', matches.length
        ? 'A-18 login search matched multiple exact rows; refusing to offboard either account.'
        : 'A-18 login search did not render one exact external-account row.')
    }

    const row = matches[0]!
    const offboardByTestId = row.getByTestId('a18-offboard')
    const offboardButton = await offboardByTestId.count()
      ? offboardByTestId
      : row.getByRole('button', { name: 'إنهاء الخدمة', exact: true })
    await offboardButton.click()

    const stableDialog = page.getByTestId('dialog-a18-offboard')
    const dialog = await stableDialog.count()
      ? stableDialog
      : page.locator('div.fixed.inset-0.z-50 > div').filter({ hasText: 'سبب إنهاء الخدمة' }).last()
    await dialog.waitFor({ state: 'visible' })
    const reasonByTestId = dialog.getByTestId('a18-offboard-reason')
    const reasonField = await reasonByTestId.count()
      ? reasonByTestId
      : dialog.getByLabel('سبب إنهاء الخدمة', { exact: true })
    await reasonField.fill(reason)

    const confirmByTestId = dialog.getByTestId('a18-confirm-offboard')
    const confirmButton = await confirmByTestId.count()
      ? confirmByTestId
      : dialog.getByRole('button', { name: 'تأكيد إنهاء الخدمة', exact: true })
    const response = await clickAndWaitForApi(confirmButton, {
      page,
      method: 'POST',
      urlPattern: /\/api\/users\/[^/]+\/offboard(?:\?|$)/,
    })
    const closedStatus = row.getByText('أُنهي', { exact: true })
    await closedStatus.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    return { status: response.status, accountStatus: 'deactivated' as const, login }
  })
}
