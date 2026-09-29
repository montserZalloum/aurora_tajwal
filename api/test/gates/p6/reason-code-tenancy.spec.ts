import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity, type SecondLegalEntity, type TestApp } from '../../support/app.js'

/**
 * `gates/p6/reason-code-tenancy.spec.ts` — P6-FIX-07.
 *
 * `GET /api/reason-codes` built its WHERE from `domain` and (external realm only)
 * `retired_at IS NULL` alone (`reason-code.controller.ts`), so a session in legal entity
 * B read entity A's vocabulary. `reason_code.legal_entity_id` exists and is `NOT NULL
 * DEFAULT default_legal_entity_id()` (`api/db/migrations/0004_audit.sql:62`), so the
 * catalogue is entity-scoped data like every other scoped table (CONVENTIONS §3), and
 * the list must filter on the caller's own entity — for the COUNT and the ROWS
 * (`pagedList` takes one `where`; INV-9's `total_row_count` is over the same filtered set).
 *
 * PINS: CONVENTIONS §5's tenancy probe — a session in a second legal entity must not read
 * the first entity's rows; INV-9 — `total_row_count` states the full filtered row count.
 * The scope idiom is the one every entity-scoped controller uses:
 * `requestScope(req).principal.legalEntityId` (`escalation.controller.ts:56`).
 *
 * RED FOR THE RIGHT REASON. Without the predicate, case 1's list returns the second
 * entity's row too, so `rows` and `total_row_count` are 2 where the spec pins 1 — never a
 * fixture error or a 404 route gap (the route is already registered). Case 2 is the
 * POSITIVE CONTROL: the row IS there, visible to a session of its own entity — so case 1
 * is about scoping, not about a row that never landed.
 *
 * A fixture may create the subject, never the outcome (ORCHESTRATION §2.5 A): the two
 * `reason_code` rows are the subject this file places; the filtering is what the route
 * does. `seedSecondLegalEntity`/`asStaffOf` are the landed P3-T29 tenancy-probe idiom
 * (`reject-reason-tenancy.spec.ts`), not a new helper.
 */

type ListResponse<T> = { rows: T[]; total_row_count: number; totals: Record<string, unknown> }
type ReasonCodeRow = { id: string; domain: string; code: string; retired_at: string | null }

function listOf(res: { status: number; text: string; body: unknown }): ListResponse<ReasonCodeRow> {
  expect(res.status, res.text).toBe(200)
  return res.body as ListResponse<ReasonCodeRow>
}

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
})

/** The second entity's code, written directly (a fixture may create the subject): the
 *  column default would otherwise put it in the FIRST entity. */
async function seedForeignReasonCode(entityId: string, id: string, code: string): Promise<string> {
  await ownerPool().query(
    `INSERT INTO reason_code (id, legal_entity_id, domain, code, name_ar, requires_note)
     VALUES ($1, $2, 'payroll', $3, 'سبب من الكيان الثاني', false)`,
    [id, entityId, code],
  )
  return id
}

describe('P6-FIX-07 — GET /api/reason-codes is scoped to the caller\'s legal entity', () => {
  it('B01 — a second-entity POST creates in that entity and permits the same code in both entities', async () => {
    const second = await seedSecondLegalEntity()
    try {
      const { agent: firstStaff } = await app.asStaff()
      const { agent: secondStaff } = await app.asStaffOf(second.id)
      const body = { domain: 'workflow', code: 'BD-B01-SAME', name_ar: 'سبب تجريبي' }
      const first = await firstStaff.post('/api/reason-codes').send(body)
      expect(first.status, first.text).toBe(201)
      const created = await secondStaff.post('/api/reason-codes').send(body)
      expect(created.status, created.text).toBe(201)
      const { rows } = await ownerPool().query<{ legal_entity_id: string }>(
        'SELECT legal_entity_id FROM reason_code WHERE id = $1',
        [(created.body as { id: string }).id],
      )
      expect(rows[0]?.legal_entity_id).toBe(second.id)
      const own = listOf(await secondStaff.get('/api/reason-codes').query({ domain: 'workflow' }))
      expect(own.rows.map((row) => row.id)).toContain((created.body as { id: string }).id)
      expect(own.rows.map((row) => row.id)).not.toContain((first.body as { id: string }).id)
    } finally {
      await second.cleanup()
    }
  })
  it('case 1 — a session of the FIRST entity never reads a second entity\'s reason code, and total_row_count excludes it', async () => {
    const ownId = await seedReasonCode({ domain: 'payroll', code: 'P6FIX07OWN' })
    const second: SecondLegalEntity = await seedSecondLegalEntity()
    const foreignId = 'P6-FIX-07-FOREIGN-REASON'
    try {
      await seedForeignReasonCode(second.id, foreignId, 'P6FIX07FOREIGN')

      const { agent: staff } = await app.asStaffWith(['audit.reason_code.read'])
      const res = listOf(await staff.get('/api/reason-codes').query({ domain: 'payroll' }))

      expect(res.rows.map((row) => row.id), JSON.stringify(res.rows)).toContain(ownId)
      expect(
        res.rows.map((row) => row.id),
        'a reason code belonging to another legal entity must never reach this session',
      ).not.toContain(foreignId)
      expect(
        res.total_row_count,
        'total_row_count must count the caller entity\'s rows only (INV-9)',
      ).toBe(1)
    } finally {
      await second.cleanup()
    }
  })

  it('case 2 — positive control: a session of the SECOND entity DOES read that code (the row exists; case 1 is about scope)', async () => {
    const ownId = await seedReasonCode({ domain: 'payroll', code: 'P6FIX07OWN2' })
    const second: SecondLegalEntity = await seedSecondLegalEntity()
    const foreignId = 'P6-FIX-07-FOREIGN-REASON-2'
    try {
      await seedForeignReasonCode(second.id, foreignId, 'P6FIX07FOREIGN2')

      const { agent: secondStaff } = await app.asStaffOf(second.id)
      const res = listOf(await secondStaff.get('/api/reason-codes').query({ domain: 'payroll' }))

      expect(res.rows.map((row) => row.id), JSON.stringify(res.rows)).toContain(foreignId)
      expect(res.rows.map((row) => row.id), 'the first entity\'s code must not leak the other way').not.toContain(ownId)
      expect(res.total_row_count).toBe(1)
    } finally {
      await second.cleanup()
    }
  })
})
