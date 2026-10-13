import { clickAndWaitForApi } from '../act.js'
import { HarnessError } from '../errors.js'
import { onScreen } from './_ui.js'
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

/** Offboard a linked client representative through A-18; the external link is closed, not deleted. */
export async function offboardClientRepresentative(page: ActionPage, input: { login: string; reason: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-18', 'offboardClientRepresentative', opts, async () => {
    if (input.reason.trim().length < 3) throw new HarnessError('CONFIGURATION', 'A-18 representative offboarding requires a reason of at least three characters.')
    const search = page.getByPlaceholder('الاسم، الدخول، البريد…', { exact: true })
    if (await search.count() !== 1) throw new HarnessError('SELECTOR_NOT_FOUND', 'A-18 representative search control was not found.')
    await search.fill(input.login)
    const rows = page.getByRole('row').filter({ hasText: input.login })
    const count = await rows.count()
    if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one A-18 representative row for ${input.login}.`)
    const row = rows.first()
    const offboard = row.getByRole('button', { name: 'إنهاء الخدمة', exact: true })
    if (await offboard.count() !== 1) throw new HarnessError('SELECTOR_NOT_FOUND', `A-18 has no offboarding control for ${input.login}.`)
    await offboard.click()
    const dialog = page.locator('div.fixed.inset-0.z-50 > div').filter({ hasText: 'سبب إنهاء الخدمة' }).last()
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByLabel('سبب إنهاء الخدمة', { exact: true }).fill(input.reason.trim())
    const confirm = dialog.getByRole('button', { name: 'تأكيد إنهاء الخدمة', exact: true })
    const result = await clickAndWaitForApi(confirm, {
      page,
      method: 'POST',
      urlPattern: /\/api\/users\/[^/]+\/offboard$/,
    })
    return { status: result.status, url: result.url, method: result.method, json: result.json }
  })
}
