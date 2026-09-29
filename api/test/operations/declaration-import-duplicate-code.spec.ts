import type { ImportDeclarationInput } from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedThrough } from '../../db/seed/index.js'
import { seedOrgFixture } from '../fixtures/p1/index.js'
import { ownerPool } from '../setup.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * `POST /client-roster-declarations/import` refuses a batch that names the same
 * `declared_shift_code` twice — at the pipe, as a 422 naming the second occurrence.
 *
 * The defect this pins: `client_roster_declaration_one_per_code` allows one row per
 * (contract, department, period, code), but the schema did not, so R-9's editor could post
 * `D` twice, see both previewed as `added`, and then fail on the unique constraint at
 * confirm. Case-distinct codes (`D`/`d`) are two codes to the constraint, and to this check.
 */

const PERIOD = '2026-05'

describe('POST /api/client-roster-declarations/import · one row per code in a batch', () => {
  let app!: TestApp
  let agent!: Awaited<ReturnType<TestApp['asStaff']>>['agent']
  let scope!: { commercial_contract_id: string; department_id: string }

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    const org = await seedOrgFixture({ n: 7500 })
    scope = { commercial_contract_id: org.commercialContractId, department_id: org.openDepartmentId }
    agent = (await app.asStaff()).agent
  })

  const batch = (rows: ImportDeclarationInput['rows']) => ({
    ...scope,
    period: PERIOD,
    rows,
    import_batch_ref: null,
  })

  const row = (code: string, heads: number) => ({
    declared_shift_code: code,
    duty_string: null,
    declared_headcount: heads,
    raw_source: {},
  })

  async function storedRows(): Promise<number> {
    const { rows } = await ownerPool().query<{ n: string }>(
      'SELECT count(*)::text AS n FROM client_roster_declaration WHERE department_id = $1',
      [scope.department_id],
    )
    return Number(rows[0]?.n ?? '0')
  }

  it('refuses a duplicated code on the preview AND the confirm, naming the second row', async () => {
    for (const query of ['', '?confirm=true']) {
      const response = await agent
        .post(`/api/client-roster-declarations/import${query}`)
        .send(batch([row('D', 10), row('N', 4), row('D', 12)]))

      expect(response.status, JSON.stringify(response.body)).toBe(422)
      expect(response.body.code).toBe('ValidationFailed')
      const paths = (response.body.details.fields as { path: string }[]).map((f) => f.path)
      expect(paths, 'the refusal points at the SECOND D, the row to fix').toContain('rows.2.declared_shift_code')
    }
    expect(await storedRows(), 'a refused batch wrote nothing').toBe(0)
  })

  it('accepts distinct codes, including ones that differ only in case', async () => {
    const response = await agent
      .post('/api/client-roster-declarations/import?confirm=true')
      .send(batch([row('D', 10), row('d', 3), row('N', 4)]))

    expect(response.status, JSON.stringify(response.body)).toBeLessThan(300)
    expect(response.body.written).toBe(true)
    expect(await storedRows()).toBe(3)
  })
})

describe('seeded declaration import round-trip', () => {
  it('previews a seeded 12*2 duty declaration as the existing key', async () => {
    await seedThrough('p2')
    const app = await createTestApp()
    try {
      const agent = (await app.asStaff()).agent
      const { rows } = await ownerPool().query<{
        commercial_contract_id: string
        department_id: string
        period: string
        declared_shift_code: string
        duty_string: string
        declared_headcount: number
        raw_source: Record<string, unknown>
      }>(
        `SELECT commercial_contract_id, department_id, period, declared_shift_code,
                duty_string, declared_headcount, raw_source
           FROM client_roster_declaration WHERE duty_string = '12*2'`,
      )
      expect(rows).toHaveLength(1)
      const seeded = rows[0]!
      expect(seeded.declared_shift_code).toBe('12X2')
      const response = await agent.post('/api/client-roster-declarations/import').send({
        commercial_contract_id: seeded.commercial_contract_id,
        department_id: seeded.department_id,
        period: seeded.period,
        rows: [{
          declared_shift_code: seeded.declared_shift_code,
          duty_string: seeded.duty_string,
          declared_headcount: seeded.declared_headcount,
          raw_source: seeded.raw_source,
        }],
        import_batch_ref: null,
      })
      expect(response.status, JSON.stringify(response.body)).toBe(201)
      expect(response.body.rows[0]?.change).toBe('unchanged')
    } finally {
      await app.close()
    }
    // seedThrough('p2') alone takes ~19 s; the seed gates give it the same headroom.
  }, 120_000)
})
