import { describe, expect, it } from 'vitest'
import { seedThrough } from '../../../db/seed/index.js'
import { seedP8Users } from '../../../db/seed/p8/users.js'
import { siteId } from '../../../db/seed/p1/keys.js'
import { seedId } from '../../../db/seed/ids.js'
import { ownerPool } from '../../setup.js'

const ACCOUNT_KEY = 'P8-SITE-PAYROLL'
const ACCOUNT_ID = seedId('user_account', ACCOUNT_KEY)
const OLD_SITE_SCOPE_ID = seedId('data_scope', `${ACCOUNT_KEY}:site`)
const LEGAL_SCOPE_ID = seedId('data_scope', `${ACCOUNT_KEY}:legal_entity`)
const TARGET_SITE_ID = siteId('TAD')

describe('phase 8 site payroll seed scope', () => {
  it('replaces legacy seed scopes with the August payroll site only', async () => {
    const priorPassword = process.env.SEED_DEFAULT_PASSWORD
    process.env.SEED_DEFAULT_PASSWORD ??= 'p8-site-scope-spec-password'
    try {
      await seedThrough('p1')
      await seedP8Users()
      const { rows: entityRows } = await ownerPool().query<{ id: string }>('SELECT id FROM legal_entity LIMIT 1')
      const legalEntityId = entityRows[0]?.id
      if (!legalEntityId) throw new Error('the p1 seed did not create its legal entity')

      // Model the legacy grants written by the old phase-8 seed on an existing database.
      await ownerPool().query(
        `INSERT INTO data_scope (id,user_account_id,scope_kind,scope_ref,granted_by,valid_from)
         VALUES ($1,$2,'legal_entity',$3,'seed','2020-01-01') ON CONFLICT (id) DO NOTHING`,
        [LEGAL_SCOPE_ID, ACCOUNT_ID, legalEntityId],
      )
      await ownerPool().query(
        `INSERT INTO data_scope (id,user_account_id,scope_kind,scope_ref,granted_by,valid_from)
         VALUES ($1,$2,'site',$3,'seed','2020-01-01') ON CONFLICT (id) DO NOTHING`,
        [OLD_SITE_SCOPE_ID, ACCOUNT_ID, siteId('CEM')],
      )

      await seedP8Users()
      await seedP8Users()

      const { rows: activeScopes } = await ownerPool().query<{ scope_kind: string; scope_ref: string }>(
        `SELECT scope_kind, scope_ref FROM data_scope
          WHERE user_account_id = $1 AND withdrawn_at IS NULL ORDER BY scope_kind, scope_ref`,
        [ACCOUNT_ID],
      )
      expect(activeScopes).toEqual([{ scope_kind: 'site', scope_ref: TARGET_SITE_ID }])
      const { rows: legacyScopes } = await ownerPool().query<{ id: string; withdrawn_at: Date | null }>(
        'SELECT id, withdrawn_at FROM data_scope WHERE id = ANY($1::text[]) ORDER BY id',
        [[LEGAL_SCOPE_ID, OLD_SITE_SCOPE_ID]],
      )
      expect(legacyScopes).toHaveLength(2)
      expect(legacyScopes.every((row) => row.withdrawn_at !== null)).toBe(true)
      const { rows: roles } = await ownerPool().query<{ code: string }>(
        `SELECT r.code FROM user_role ur JOIN role r ON r.id = ur.role_id
          WHERE ur.user_account_id = $1 AND ur.withdrawn_at IS NULL
            AND ur.valid_from <= CURRENT_DATE AND (ur.valid_to IS NULL OR CURRENT_DATE < ur.valid_to)`,
        [ACCOUNT_ID],
      )
      expect(roles).toEqual([{ code: 'payroll_accountant' }])
    } finally {
      if (priorPassword === undefined) delete process.env.SEED_DEFAULT_PASSWORD
      else process.env.SEED_DEFAULT_PASSWORD = priorPassword
    }
  })
})
