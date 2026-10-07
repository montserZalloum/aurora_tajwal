import { readFile } from 'node:fs/promises'
import { ulid } from 'ulid'
import { describe, expect, it } from 'vitest'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedReviewQueueItemFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'

const ENTRY_DATE = '2026-08-05'

describe('1188 over_20h_span review-item attribution backfill', () => {
  it('fills active item date and missing pair attribution, leaves resolved history alone, and is idempotent', async () => {
    const migration = await readFile(
      new URL('../../../db/migrations/1188_over_20h_review_item_attribution.sql', import.meta.url),
      'utf8',
    )
    const org = await seedOrgFixture({ n: 9726 })
    const person = await seedPersonFixture({ n: 9726, nameAr: 'ترحيل امتداد البصمة' })
    const contract = await seedContractFixture({
      n: 9726,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })

    async function seedPair(startMinute: number, entryDate: string): Promise<string> {
      const pairId = ulid()
      const start = `00:${String(startMinute).padStart(2, '0')}:00`
      const end = `23:${String(startMinute).padStart(2, '0')}:00`
      await ownerPool().query(
        `INSERT INTO punch_pair
           (id, in_at, out_at, entry_date, duration_seconds, pairing_method, origin,
            confidence, person_id, employment_contract_id)
         VALUES ($1, ($2::date + $3::time)::timestamptz,
                    ($2::date + $4::time)::timestamptz,
                 $2::date, 82800, 'state_machine', 'device', 'machine', $5, $6)`,
        [pairId, entryDate, start, end, person.id, contract.id],
      )
      return pairId
    }

    const openPairId = await seedPair(5, ENTRY_DATE)
    const deferredEntryDate = '2026-08-06'
    const deferredPairId = await seedPair(5, deferredEntryDate)
    const resolvedPairId = await seedPair(5, '2026-08-07')
    const open = await seedReviewQueueItemFixture({
      kind: 'over_20h_span',
      subjectRef: { punch_pair_id: openPairId },
      evidence: { duration_seconds: 82800 },
      period: '2026-08',
    })
    const deferred = await seedReviewQueueItemFixture({
      kind: 'over_20h_span',
      subjectRef: { punch_pair_id: deferredPairId },
      evidence: { duration_seconds: 82800 },
      period: '2026-08',
      status: 'deferred',
    })
    const resolved = await seedReviewQueueItemFixture({
      kind: 'over_20h_span',
      subjectRef: { punch_pair_id: resolvedPairId },
      evidence: { duration_seconds: 82800 },
      period: '2026-08',
      status: 'resolved',
      resolutionKind: 'acknowledged',
    })

    await ownerPool().query(migration)
    const { rows } = await ownerPool().query<{
      id: string
      status: string
      evidence: Record<string, unknown>
      person_id: string | null
      site_id: string | null
      department_id: string | null
    }>(
      `SELECT id, status, evidence, person_id, site_id, department_id
         FROM review_queue_item
        WHERE id = ANY($1::text[])`,
      [[open.id, deferred.id, resolved.id]],
    )
    const byId = new Map(rows.map((row) => [row.id, row]))

    for (const [id, entryDate] of [[open.id, ENTRY_DATE], [deferred.id, deferredEntryDate]] as const) {
      expect(byId.get(id)).toMatchObject({
        evidence: { entry_date: entryDate, duration_seconds: 82800 },
        person_id: person.id,
        site_id: org.siteId,
        department_id: org.openDepartmentId,
      })
    }
    expect(byId.get(resolved.id)).toMatchObject({
      status: 'resolved',
      evidence: { duration_seconds: 82800 },
      person_id: null,
      site_id: null,
      department_id: null,
    })
    expect(byId.get(resolved.id)?.evidence).not.toHaveProperty('entry_date')

    const beforeRerun = rows.map((row) => ({ ...row })).sort((a, b) => a.id.localeCompare(b.id))
    await ownerPool().query(migration)
    const { rows: rerunRows } = await ownerPool().query(
      `SELECT id, status, evidence, person_id, site_id, department_id
         FROM review_queue_item
        WHERE id = ANY($1::text[])
        ORDER BY id`,
      [[open.id, deferred.id, resolved.id]],
    )
    expect(rerunRows).toEqual(beforeRerun)
  })
})
