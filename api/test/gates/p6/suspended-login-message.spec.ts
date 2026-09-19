import { hash } from 'argon2'
import { beforeAll, describe, expect, it } from 'vitest'
import { DOMAIN_ERROR_CODES } from '@tajwal/contracts'
import { AccountSuspended, InvalidCredentials, createAuthService } from '../../../src/kernel/iam/index.js'
import { seedUser } from '../../fixtures/p0/index.js'

/**
 * gate.md §3 item 8 — «the rep's next login is refused with the lapse message». PD-475
 * (orchestrator, from the gate walk): phase 1 answered every non-active account
 * `InvalidCredentials`; a lapsed rep holding the CORRECT password is now told the account
 * is suspended (403 `AccountSuspended`, the Arabic lapse message) so they ask the sponsor
 * to re-verify. Nothing leaks to a caller without the password — a wrong password on the
 * same suspended account is still `InvalidCredentials` — and `invited`/`deactivated`
 * accounts keep the phase-1 answer.
 */

const PASSWORD = 'correct-horse-battery-staple'
let passwordHash = ''

beforeAll(async () => {
  passwordHash = await hash(PASSWORD)
})

describe('gates/p6 · a suspended account with the right password is told why (PD-475)', () => {
  it('suspended + correct password → 403 AccountSuspended with the lapse message', async () => {
    const user = await seedUser({ realm: 'external', login: 'lapsed-rep-p6', passwordHash, status: 'suspended' })
    const auth = createAuthService()
    await expect(auth.login({ realm: 'external', login: user.login, password: PASSWORD }, {})).rejects.toBeInstanceOf(
      AccountSuspended,
    )
    try {
      await auth.login({ realm: 'external', login: user.login, password: PASSWORD }, {})
    } catch (error) {
      const refusal = error as AccountSuspended
      expect(refusal.code).toBe(DOMAIN_ERROR_CODES.AccountSuspended)
      expect(refusal.status).toBe(403)
      expect(refusal.toEnvelope('t').message_ar).toMatch(/إعادة التحقق/)
    }
  })

  it('suspended + WRONG password → InvalidCredentials (the state is not revealed without the password)', async () => {
    const user = await seedUser({ realm: 'external', login: 'lapsed-rep-p6-wrong', passwordHash, status: 'suspended' })
    await expect(
      createAuthService().login({ realm: 'external', login: user.login, password: 'not-the-password' }, {}),
    ).rejects.toBeInstanceOf(InvalidCredentials)
  })

  it('invited + correct password keeps the phase-1 answer', async () => {
    // (`deactivated` needs a reason by CHECK — `invited` is the other non-active state.)
    const user = await seedUser({ realm: 'staff', login: 'gone-p6', passwordHash, status: 'invited' })
    await expect(
      createAuthService().login({ realm: 'staff', login: user.login, password: PASSWORD }, {}),
    ).rejects.toBeInstanceOf(InvalidCredentials)
  })
})
