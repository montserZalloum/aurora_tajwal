import { describe, expect, it } from 'vitest'
import { createMergeService } from '../../../src/kernel/identity/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import {
  defaultLegalEntityId,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

/**
 * PD-623: a completed duplicate-person MERGE SCAN is one write-type `audit_event`
 * (action `run`, never `read` — PD-620) carrying the actor, the scan scope and the counts.
 */
const ACTOR = 'pd623-scan-actor'

async function scanContext(): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: ACTOR,
      realm: 'staff',
      roles: ['hr'],
      permissions: ['identity.merge.preview', 'identity.person.read'],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf: '2026-05-15',
  }
}

describe('merge scan audit (PD-623)', () => {
  it('writes exactly one run event with the candidate count, and no read event', async () => {
    const org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    // Same passport + birth date + phone: a pending candidate (0.80).
    for (const n of [1, 2]) {
      await seedPersonFixture({
        n,
        nameAr: n === 1 ? 'محمد العبد الله' : 'محمد عبدالله',
        masterJobNumber: `8250${n}`,
        nationalId: `999500000${n}`,
        passportNo: 'P4471123',
        birthDate: '1988-03-04',
        phone: '0790000001',
        nationalityId: lookups.nationalityIds[0],
      })
    }

    const ctx = await scanContext()
    const report = await createMergeService().scan(ctx)
    expect(report.created).toBe(1)

    const { rows } = await ownerPool().query<{
      action: string
      actor_id: string | null
      at: Date
      after: Record<string, unknown>
    }>(
      `SELECT action, actor_id, at, after FROM audit_event
        WHERE entity_type = 'merge_candidate' AND entity_id IS NULL`,
    )
    expect(rows.map((r) => r.action)).toEqual(['run'])
    const event = rows[0]!
    expect(event.actor_id).toBe(ACTOR)
    expect(event.at).toBeInstanceOf(Date)
    expect(event.after).toMatchObject({
      scope: [{ kind: 'legal_entity', ref: ctx.scopes[0]?.ref }],
      scanned: report.scanned,
      created: 1,
      updated: 0,
      candidate_count: 1,
    })

    const reads = await ownerPool().query("SELECT 1 FROM audit_event WHERE action = 'read'")
    expect(reads.rowCount).toBe(0)
  })
})
