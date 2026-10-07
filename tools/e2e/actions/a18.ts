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
