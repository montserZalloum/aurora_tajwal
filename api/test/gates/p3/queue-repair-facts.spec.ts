import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createQueueService } from '../../../src/operations/attendance/index.js'
import { drainRefreshQueue } from '../../../src/operations/rostering/projections/drain.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { defaultLegalEntityId, seedContractFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  seedAttendanceRuleLayer,
  seedImportBatchFixture,
  seedPunchEventsFixture,
  seedPunchPairFixture,
  seedReviewQueueItemFixture,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const ENTRY_DATE = '2026-08-14'

function writeContext(legalEntityId: string): WriteContext & { legalEntityId: string } {
  return {
    actorId: 'W2-QUEUE-REPAIR-ACTOR',
    actorRole: 'hr',
    realm: 'staff',
    requestId: 'W2-QUEUE-REPAIR-REQUEST',
    legalEntityId,
  }
}

function readContext(legalEntityId: string): ScopeContext {
  return {
    principal: {
      userAccountId: 'W2-QUEUE-REPAIR-READER',
      realm: 'staff',
      roles: ['hr'],
      permissions: [],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf: ENTRY_DATE,
  }
}

async function statusOf(id: string): Promise<string> {
  const { rows } = await ownerPool().query<{ status: string }>(
    'SELECT status FROM review_queue_item WHERE id = $1',
    [id],
  )
  return rows[0]?.status ?? 'missing'
}

async function coverage(contractId: string) {
  const { rows } = await ownerPool().query<{
    records: number
    classified: number
    missing: number
    stale: number
    halted: number
  }>(
    `SELECT records, classified, missing, stale, halted
       FROM classification_coverage($1::text[], $2::date, $3::date)`,
    [[contractId], '2026-08-01', '2026-08-31'],
  )
  return rows[0]
}

describe('queue resolutions verify their claimed source repair (W2)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  it('does not resolve phase-3 assigned_contract when no current unattributed pair remains', async () => {
    const contract = await seedContractFixture()
    const legalEntityId = await defaultLegalEntityId()
    const item = await seedReviewQueueItemFixture({
      kind: 'attribution_ambiguous',
      subjectRef: { person_id: contract.personId, entry_date: ENTRY_DATE },
      evidence: { candidate_contract_ids: [contract.id] },
      personId: contract.personId,
    })

    await expect(
      createQueueService().resolve(
        item.id,
        {
          resolution_kind: 'assigned_contract',
          resolution_ref: { employment_contract_id: contract.id },
        },
        writeContext(legalEntityId),
      ),
    ).rejects.toMatchObject({ status: 409 })
    expect(await statusOf(item.id)).toBe('open')
  })

  it('does not resolve paired for a real punch that still has no punch_pair', async () => {
    const contract = await seedContractFixture()
    const batch = await seedImportBatchFixture({ siteId: contract.siteId })
    const { events } = await seedPunchEventsFixture(
      batch.id,
      [{
        deviceSerial: 'W2-QUEUE-UNPAIRED-DEVICE',
        rawBadge: 'W2-QUEUE-UNPAIRED-BADGE',
        punchedAt: ammanInstant(ENTRY_DATE, '08:00'),
        punchState: 'check_in',
        personId: contract.personId,
        resolutionStatus: 'resolved',
        resolutionReason: 'matched_identifier',
        entryDateProvisional: ENTRY_DATE,
        cleaningState: 'kept',
      }],
      { deviceSiteId: contract.siteId },
    )
    const legalEntityId = await defaultLegalEntityId()
    const item = await seedReviewQueueItemFixture({
      kind: 'unpaired_punch',
      subjectRef: { punch_event_id: events[0]!.id },
    })

    await expect(
      createQueueService().resolve(
        item.id,
        {
          resolution_kind: 'paired',
          resolution_ref: { punch_pair_id: 'W2-NOT-REAL-PAIR' },
        },
        writeContext(legalEntityId),
      ),
    ).rejects.toMatchObject({ status: 409 })
    expect(await statusOf(item.id)).toBe('open')
    const { rows: pairs } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM punch_pair WHERE in_event_id = $1 OR out_event_id = $1',
      [events[0]!.id],
    )
    expect(pairs).toHaveLength(0)
  })

  it('does not resolve override_applied without a linked applied negative-net decision', async () => {
    const contract = await seedContractFixture()
    const legalEntityId = await defaultLegalEntityId()
    const item = await seedReviewQueueItemFixture({
      kind: 'negative_net',
      subjectRef: { person_id: contract.personId, period: '2026-08' },
      personId: contract.personId,
      period: '2026-08',
    })

    await expect(
      createQueueService().resolve(
        item.id,
        {
          resolution_kind: 'override_applied',
          resolution_ref: { payroll_override_id: 'W2-NOT-APPLIED-OVERRIDE' },
        },
        writeContext(legalEntityId),
      ),
    ).rejects.toMatchObject({ status: 409 })
    expect(await statusOf(item.id)).toBe('open')
  })

  it('verifies tax brackets cover the full month before corrected can close the ticket', async () => {
    const contract = await seedContractFixture()
    const legalEntityId = await defaultLegalEntityId()
    const period = '2000-01'
    const item = await seedReviewQueueItemFixture({
      kind: 'tax_brackets_missing',
      subjectRef: { legal_entity_id: legalEntityId, period },
      personId: contract.personId,
      period,
    })
    const queue = createQueueService()
    const resolution = { resolution_kind: 'corrected' as const, resolution_ref: null }

    await expect(queue.resolve(item.id, resolution, writeContext(legalEntityId)))
      .rejects.toMatchObject({ status: 409 })
    expect(await statusOf(item.id)).toBe('open')

    await ownerPool().query(
      `INSERT INTO income_tax_bracket
         (id, legal_entity_id, valid_from, valid_to, sequence, lower, upper, rate,
          annual_exemption, source, confirmed)
       VALUES ($1, $2, DATE '2000-01-01', DATE '2000-02-01', 1, 0, NULL, 0, 0, 'W2 fixture', true)`,
      [`${contract.id}-W2-TAX`, legalEntityId],
    )
    const resolved = await queue.resolve(item.id, resolution, writeContext(legalEntityId))
    expect(resolved.item.status).toBe('resolved')
  })

  it('rejects a contract that was not offered as a phase-3 attribution candidate', async () => {
    const candidate = await seedContractFixture()
    const unrelated = await seedContractFixture({ n: 2 })
    const legalEntityId = await defaultLegalEntityId()
    const item = await seedReviewQueueItemFixture({
      kind: 'attribution_ambiguous',
      subjectRef: { person_id: candidate.personId, entry_date: ENTRY_DATE },
      evidence: { candidate_contract_ids: [candidate.id] },
      personId: candidate.personId,
    })

    await expect(
      createQueueService().resolve(
        item.id,
        {
          resolution_kind: 'assigned_contract',
          resolution_ref: { employment_contract_id: unrelated.id },
        },
        writeContext(legalEntityId),
      ),
    ).rejects.toMatchObject({ status: 422 })
    expect(await statusOf(item.id)).toBe('open')
  })

  it('rejects a candidate contract that is not active on the punch date', async () => {
    const contract = await seedContractFixture({ effectiveFrom: '2026-08-15' })
    const legalEntityId = await defaultLegalEntityId()
    const item = await seedReviewQueueItemFixture({
      kind: 'attribution_ambiguous',
      subjectRef: { person_id: contract.personId, entry_date: ENTRY_DATE },
      evidence: { candidate_contract_ids: [contract.id] },
      personId: contract.personId,
    })

    await expect(
      createQueueService().resolve(
        item.id,
        {
          resolution_kind: 'assigned_contract',
          resolution_ref: { employment_contract_id: contract.id },
        },
        writeContext(legalEntityId),
      ),
    ).rejects.toMatchObject({ status: 422 })
    expect(await statusOf(item.id)).toBe('open')
  })

  it('attributes every current pair, pays and classifies the chosen contract day before resolving', async () => {
    await seedAttendanceRuleLayer()
    await ownerPool().query(
      `UPDATE rule_set SET effective_from = '2026-01-01'
        WHERE kind = 'system' AND status = 'active'`,
    )
    const contract = await seedContractFixture()
    await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-08', hours: 8 })
    const legalEntityId = await defaultLegalEntityId()
    // The fixture bypasses the roster writer's synchronous consumer. Drain its real queued
    // generation so the repair assertion measures classification after attribution itself.
    await withTransaction((tx) => drainRefreshQueue(tx, writeContext(legalEntityId)))
    const pairs = await Promise.all([
      seedPunchPairFixture({
        personId: contract.personId,
        entryDate: ENTRY_DATE,
        inAt: '2026-08-14T08:00:00+03:00',
        outAt: '2026-08-14T12:00:00+03:00',
      }),
      seedPunchPairFixture({
        personId: contract.personId,
        entryDate: ENTRY_DATE,
        inAt: '2026-08-14T12:15:00+03:00',
        outAt: '2026-08-14T16:15:00+03:00',
      }),
    ])
    const item = await seedReviewQueueItemFixture({
      kind: 'attribution_ambiguous',
      subjectRef: { person_id: contract.personId, entry_date: ENTRY_DATE },
      evidence: { candidate_contract_ids: [contract.id] },
      personId: contract.personId,
    })

    const detail = await createQueueService().get(item.id, readContext(legalEntityId))
    expect(detail.contract_candidates).toHaveLength(1)
    expect(detail.contract_candidates?.[0]).toMatchObject({ employment_contract_id: contract.id })
    expect(detail.contract_candidates?.[0]?.label_ar).toContain('فني')
    expect(detail.contract_candidates?.[0]?.label_ar).not.toContain(contract.id)

    const resolved = await createQueueService().resolve(
      item.id,
      {
        resolution_kind: 'assigned_contract',
        resolution_ref: { employment_contract_id: contract.id },
      },
      writeContext(legalEntityId),
    )

    expect(resolved.item.status).toBe('resolved')
    expect(resolved.item.resolution_ref).toEqual({ employment_contract_id: contract.id })
    const { rows: attributed } = await ownerPool().query<{
      id: string
      employment_contract_id: string | null
    }>(
      `SELECT id, employment_contract_id FROM punch_pair WHERE id = ANY($1::text[]) ORDER BY id`,
      [pairs.map((pair) => pair.id)],
    )
    expect(attributed).toHaveLength(2)
    expect(attributed.every((pair) => pair.employment_contract_id === contract.id)).toBe(true)

    const { rows: records } = await ownerPool().query<{
      id: string
      device_seconds: number
      payable_seconds: number
      classified: boolean
    }>(
      `SELECT ar.id, ar.device_seconds, ar.payable_seconds,
              (dc.id IS NOT NULL) AS classified
         FROM attendance_record ar
         LEFT JOIN day_classification dc ON dc.attendance_record_id = ar.id
        WHERE ar.person_id = $1 AND ar.employment_contract_id = $2 AND ar.entry_date = $3::date`,
      [contract.personId, contract.id, ENTRY_DATE],
    )
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({ device_seconds: 8 * 3600, payable_seconds: 8 * 3600, classified: true })
    const { rows: runs } = await ownerPool().query<{ trigger_kind: string; status: string }>(
      `SELECT trigger_kind, status FROM classification_run
        WHERE scope_ref = $1 AND trigger_kind = 'attendance_change'`,
      [records[0]!.id],
    )
    expect(runs).toContainEqual({ trigger_kind: 'attendance_change', status: 'complete' })
    expect(await coverage(contract.id)).toEqual({
      records: 1,
      classified: 1,
      missing: 0,
      stale: 0,
      halted: 0,
    })
  })
})
