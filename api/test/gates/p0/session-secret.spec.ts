import { describe, expect, it } from 'vitest'
import { DEV_SESSION_SECRET, sessionSecret } from '../../../src/platform/http/session.guard.js'

/**
 * The session signing key is required in production (PRD §7.3, threat model §6.1).
 *
 * This one is worth a gate of its own because of how it fails. A missing
 * DATABASE_URL stops the process on the first query and somebody notices within a
 * second. A missing SESSION_SECRET, with a fallback, does not fail at all: the
 * application starts, signs every cookie with a literal committed to this
 * repository, logs people in, and looks entirely healthy. Anyone who can read the
 * source can then forge a session for any account in any realm — including the
 * staff realm the whole IAM kernel exists to keep separate.
 *
 * So the property is not "there is a secret". It is "the deployment cannot come up
 * without a real one", and the only way to assert that is to try.
 */

describe('phase-0 gate · the session secret cannot fall back in production', () => {
  it('refuses to produce a key when SESSION_SECRET is absent in production', () => {
    expect(() => sessionSecret({ NODE_ENV: 'production' } as NodeJS.ProcessEnv)).toThrow(
      /SESSION_SECRET is required in production/,
    )
  })

  it('refuses the development value even when it is set explicitly', () => {
    // Copying the dev value into a production .env is the exact mistake this catches:
    // the variable is present, the deployment checklist is satisfied, and the key is
    // still public.
    expect(() =>
      sessionSecret({
        NODE_ENV: 'production',
        SESSION_SECRET: DEV_SESSION_SECRET,
      } as NodeJS.ProcessEnv),
    ).toThrow(/must not be the development value/)
  })

  it('refuses a secret too short to be one', () => {
    expect(() =>
      sessionSecret({ NODE_ENV: 'production', SESSION_SECRET: 'short' } as NodeJS.ProcessEnv),
    ).toThrow(/at least 32/)
  })

  it('accepts a real secret in production', () => {
    const real = 'K'.repeat(48)
    expect(sessionSecret({ NODE_ENV: 'production', SESSION_SECRET: real } as NodeJS.ProcessEnv)).toBe(
      real,
    )
  })

  it('keeps the fallback in development, so a fresh checkout still boots', () => {
    // A dev machine that will not start without a secret is a dev machine nobody
    // sets up, and the fallback is only dangerous where it can reach production.
    expect(sessionSecret({ NODE_ENV: 'development' } as NodeJS.ProcessEnv)).toBe(DEV_SESSION_SECRET)
    expect(sessionSecret({} as NodeJS.ProcessEnv)).toBe(DEV_SESSION_SECRET)
  })
})
