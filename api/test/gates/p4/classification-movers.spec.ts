import { beforeEach, describe, expect, it } from 'vitest'
import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import {
  createMergeService,
  moverRegistry,
  type Mover,
} from '../../../src/kernel/identity/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  seedMergeCandidateFixture,
  seedOrgFixture,
  seedPersonFixture,
  seedLookupsFixture,
  seedContractFixture,
  defaultLegalEntityId,
} from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase 4, P4-T02 (delta) — the merge movers for the two classification tables.
 *
 * `gates/p1/movers-registered.spec.ts` owns the forward-compatible half: it diffs the
 * registry against the catalog and fails when a person-keyed table has no mover. This file
 * owns what a registry entry alone cannot prove:
 *
 *   - `person_day_classification` is APPEND-ONLY SUPERSESSION (0401, PD-347). A same-day
 *     duplicate-person merge cannot delete two rows into one — INV-10 gives the app role no
 *     DELETE and `inv-10.spec.ts` forbids SECURITY DEFINER — so the mover COMBINES a
 *     colliding pair into one new current row and supersedes both originals. These cases pin
 *     that the combined arithmetic is the person-day sum, that exactly one current row
 *     remains, and that the originals survive as evidence with `superseded_by` set. They are
 *     exercised through the real mover inside a transaction, and one case through the real
 *     `MergeService.execute` path.
 *   - `day_classification` takes the ordinary `tableMover` safely: its unique key is
 *     `attendance_record_id`, NOT person-keyed, so a repoint cannot collide.
 *
 * Rows are inserted with SQL: the classification runner is P4-T09 and does not exist yet, and
 * a fixture that manufactured a `day_classification` outcome would be the thing the
 * orchestrator's §2.5 warns about.
 */

const MERGED_DAY = '2026-05-14'
const OTHER_DAY = '2026-05-15'
const EIGHT_HOURS = 8 * 3600
const TEN_HOURS = 10 * 3600

function moverForTable(table: string): Mover {
  const mover = moverRegistry().all().find((candidate) => candidate.table === table)
  if (!mover) throw new Error(`no Mover registered for ${table}`)
  return mover
}

async function seedPersonDay(
  id: string,
  personId: string,
  entryDate: string,
  seconds: number,
  contractIds: readonly string[] = ['CON-1'],
  statutoryDaySeconds = 28800,
): Promise<void> {
  const total = seconds
  const day = statutoryDaySeconds
  await ownerPool().query(
    `INSERT INTO person_day_classification
       (id, legal_entity_id, person_id, entry_date, total_actual_seconds, statutory_basic_seconds,
        statutory_overtime_seconds, contract_count, contributing_contract_ids, trace_id,
        concurrency_check_kind, over_16h, over_24h, statutory_day_seconds)
     VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8, $9::text[], NULL, 'day_sum_only',
             $10, $11, $12)`,
    [
      id,
      await defaultLegalEntityId(),
      personId,
      entryDate,
      total,
      Math.min(total, day),
      Math.max(total - day, 0),
      contractIds.length,
      contractIds,
      total > 57600,
      total > 86400,
      day,
    ],
  )
}

type PersonDayRow = {
  id: string
  person_id: string
  entry_date: string
  total_actual_seconds: number
  statutory_basic_seconds: number
  statutory_overtime_seconds: number
  statutory_day_seconds: number
  contract_count: number
  contributing_contract_ids: string[]
  over_16h: boolean
  concurrency_check_kind: string
  superseded_at: Date | null
  superseded_by: string | null
}

const ROW_COLUMNS = `id, person_id, entry_date, total_actual_seconds, statutory_basic_seconds,
            statutory_overtime_seconds, statutory_day_seconds, contract_count,
            contributing_contract_ids, over_16h, concurrency_check_kind, superseded_at,
            superseded_by`

async function currentRows(personId: string): Promise<PersonDayRow[]> {
  const { rows } = await ownerPool().query<PersonDayRow>(
    `SELECT ${ROW_COLUMNS}
       FROM person_day_classification
      WHERE person_id = $1 AND superseded_at IS NULL
      ORDER BY entry_date`,
    [personId],
  )
  return rows
}

async function allRows(personId: string): Promise<PersonDayRow[]> {
  const { rows } = await ownerPool().query<PersonDayRow>(
    `SELECT ${ROW_COLUMNS}
       FROM person_day_classification
      WHERE person_id = $1
      ORDER BY entry_date, id`,
    [personId],
  )
  return rows
}

async function mergeContext(): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: 'p4-t02-merge-actor',
      realm: 'staff',
      roles: ['hr'],
      permissions: [
        'identity.merge.preview',
        'identity.merge.execute',
        'identity.person.read',
        'identity.resolve.run',
      ],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf: MERGED_DAY,
  }
}

describe('P4 movers · registration and independent assessment', () => {
  it('covers both classification tables that carry a person_id', () => {
    const covered = moverRegistry()
      .covered()
      .map((entry) => entry.table)
    expect(covered).toContain('day_classification')
    expect(covered).toContain('person_day_classification')
  })

  it('day_classification has no person-keyed unique key, so its plain mover cannot collide', async () => {
    // Its uniqueness is `attendance_record_id` (0400) — not person-keyed — so repointing
    // person_id has nothing to collide with, unlike the person-day partial unique index.
    const { rows } = await ownerPool().query<{ def: string }>(
      `SELECT pg_get_constraintdef(con.oid) AS def
         FROM pg_constraint con
         JOIN pg_class c ON c.oid = con.conrelid
        WHERE c.relname = 'day_classification' AND con.contype IN ('p', 'u')
        ORDER BY def`,
    )
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.map((row) => row.def).join(' ')).not.toContain('person_id')
  })

  it('person_day_classification admits exactly one CURRENT row per (entity, person, date)', async () => {
    const person = await seedPersonFixture({ n: 1 })
    await seedPersonDay('PDC-DUP-1', person.id, MERGED_DAY, EIGHT_HOURS)

    // The partial unique index, asserted as the database's refusal (the 0108 idiom).
    await expect(
      ownerPool().query(
        `INSERT INTO person_day_classification
           (id, legal_entity_id, person_id, entry_date, total_actual_seconds,
            statutory_basic_seconds, statutory_overtime_seconds, contract_count,
            contributing_contract_ids, concurrency_check_kind, over_16h, over_24h,
            statutory_day_seconds)
         VALUES ('PDC-DUP-2', default_legal_entity_id(), $1, $2::date, 28800, 28800, 0, 1,
                 ARRAY['CON-1']::text[], 'day_sum_only', false, false, 28800)`,
        [person.id, MERGED_DAY],
      ),
    ).rejects.toMatchObject({ code: '23505', constraint: 'person_day_classification_current' })
  })
})

describe('P4 movers · person_day_classification combines a same-day collision', () => {
  let survivorId: string
  let mergedId: string
  let mover: Mover

  beforeEach(async () => {
    const survivor = await seedPersonFixture({ n: 1, nameAr: 'اسم صحيح' })
    const merged = await seedPersonFixture({ n: 2, nameAr: 'اسم خطأ' })
    survivorId = survivor.id
    mergedId = merged.id
    mover = moverForTable('person_day_classification')
  })

  it('repoints every merged day the survivor does not already hold', async () => {
    await seedPersonDay('PDC-M-1', mergedId, MERGED_DAY, EIGHT_HOURS)
    await seedPersonDay('PDC-M-2', mergedId, OTHER_DAY, EIGHT_HOURS)

    const preview = await mover.preview(mergedId, survivorId)
    expect(preview.count).toBe(2)
    expect(preview.conflicts, 'no same-day collision').toEqual([])

    const moved = await withTransaction((tx) => mover.move(mergedId, survivorId, tx))
    expect(moved).toBe(2)
    expect(await currentRows(mergedId)).toHaveLength(0)
    expect((await currentRows(survivorId)).map((row) => row.entry_date)).toEqual([
      MERGED_DAY,
      OTHER_DAY,
    ])
  })

  it('combines a colliding pair into one current sum and keeps both originals as evidence', async () => {
    // The survivor holds 8 h on the day; the merged man holds 10 h on it and 8 h the next day.
    await seedPersonDay('PDC-S-1', survivorId, MERGED_DAY, EIGHT_HOURS, ['CON-S'])
    await seedPersonDay('PDC-M-1', mergedId, MERGED_DAY, TEN_HOURS, ['CON-M'])
    await seedPersonDay('PDC-M-2', mergedId, OTHER_DAY, EIGHT_HOURS, ['CON-M'])

    const preview = await mover.preview(mergedId, survivorId)
    expect(preview.count, 'both merged days move').toBe(2)
    // A same-bound collision is reconciled by the move itself — it is NOT an operator conflict.
    expect(preview.conflicts, 'a same-bound collision is not a conflict').toEqual([])

    const moved = await withTransaction((tx) => mover.move(mergedId, survivorId, tx))
    expect(moved, 'one repointed day plus one combined day').toBe(2)

    // Exactly one CURRENT row per survivor-day, and the collision is the sum.
    const current = await currentRows(survivorId)
    expect(current.map((row) => row.entry_date)).toEqual([MERGED_DAY, OTHER_DAY])
    const combined = current.find((row) => row.entry_date === MERGED_DAY)!
    expect(combined.total_actual_seconds).toBe(EIGHT_HOURS + TEN_HOURS)
    expect(combined.statutory_basic_seconds).toBe(EIGHT_HOURS)
    expect(combined.statutory_overtime_seconds).toBe(TEN_HOURS)
    expect(combined.statutory_day_seconds, 'the shared bound is carried').toBe(28800)
    expect(combined.contract_count).toBe(2)
    expect(combined.contributing_contract_ids.toSorted()).toEqual(['CON-M', 'CON-S'])
    // 18 h > 16 h: the person-day alert verdict is re-derived on the combined total.
    expect(combined.over_16h).toBe(true)
    // The merge sums two aggregates and never re-evaluates punch intervals, so it must not
    // claim a time_overlap check (PD-347).
    expect(combined.concurrency_check_kind).toBe('day_sum_only')

    // Nothing current still names the merged man, and the originals survive as evidence.
    expect(await currentRows(mergedId)).toHaveLength(0)
    const history = await allRows(survivorId)
    const superseded = history.filter((row) => row.id === 'PDC-S-1')
    expect(superseded).toHaveLength(1)
    expect(superseded[0]?.superseded_at).not.toBeNull()
    expect(superseded[0]?.superseded_by).toBe(combined.id)
    const mergedHistory = await allRows(mergedId)
    expect(mergedHistory.find((row) => row.id === 'PDC-M-1')?.superseded_by).toBe(combined.id)
  })

  it('exposes and refuses a collision whose two rows carry DIFFERENT statutory bounds', async () => {
    // The statutory bound (Art. 57/59, spec §3) is a compliance parameter, not a merge
    // decision. Two current rows judged against different bounds cannot be combined without
    // choosing one, so the merge must refuse — and refuse BEFORE it writes anything.
    await seedPersonDay('PDC-S-1', survivorId, MERGED_DAY, EIGHT_HOURS, ['CON-S'], 28800)
    await seedPersonDay('PDC-M-1', mergedId, MERGED_DAY, TEN_HOURS, ['CON-M'], 25200) // 7 h bound
    await seedPersonDay('PDC-M-2', mergedId, OTHER_DAY, EIGHT_HOURS, ['CON-M'])

    const preview = await mover.preview(mergedId, survivorId)
    expect(preview.count).toBe(2)
    expect(preview.conflicts, 'a differing bound is an operator conflict').toHaveLength(1)
    expect(preview.conflicts[0]?.sample).toEqual([MERGED_DAY])

    let failure: unknown
    try {
      await withTransaction((tx) => mover.move(mergedId, survivorId, tx))
    } catch (error) {
      failure = error
    }
    expect(failure, 'a differing bound must be refused, not silently combined').toBeInstanceOf(
      DomainError,
    )
    expect((failure as DomainError).code).toBe(DOMAIN_ERROR_CODES.MergeConflict)
    expect((failure as DomainError).details['constraint']).toBe(
      'person_day_classification_statutory_bound',
    )

    // The refusal is transactional and TOTAL: nothing was repointed, combined or superseded —
    // not even the non-colliding day, because the check runs before any write.
    expect((await currentRows(mergedId)).map((row) => row.id).toSorted()).toEqual([
      'PDC-M-1',
      'PDC-M-2',
    ])
    expect((await currentRows(survivorId)).map((row) => row.id)).toEqual(['PDC-S-1'])
    for (const row of [...(await allRows(survivorId)), ...(await allRows(mergedId))]) {
      expect(row.superseded_at, `${row.id} must not have been superseded`).toBeNull()
    }
  })

  it('resolves the collision through the real MergeService.execute path', async () => {
    // The end-to-end proof the task asks for "if practical": a real merge (candidate,
    // preview hash, one transaction) with a same-day person-day collision present.
    const org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const survivor = await seedPersonFixture({ n: 3, nameAr: 'محمد العبد الله' })
    const merged = await seedPersonFixture({ n: 4, nameAr: 'محمد عبدالله' })
    await seedContractFixture({
      n: 3,
      personId: survivor.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      gradeId: lookups.gradeIds[0],
      isPrimary: true,
    })
    await seedContractFixture({
      n: 4,
      personId: merged.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[1],
      gradeId: lookups.gradeIds[1],
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '25.0000',
    })
    const reasonCodeId = await seedReasonCode({ domain: 'identity', code: 'DUPLICATE_PERSON' })
    await seedMergeCandidateFixture({
      n: 2,
      personAId: survivor.id,
      personBId: merged.id,
      score: '0.80',
      matchedOn: ['passport_no', 'birth_date_phone'],
    })
    await seedPersonDay('PDC-E2E-S', survivor.id, MERGED_DAY, EIGHT_HOURS, ['CON-E2E-S'])
    await seedPersonDay('PDC-E2E-M', merged.id, MERGED_DAY, TEN_HOURS, ['CON-E2E-M'])

    const ctx = await mergeContext()
    const merge = createMergeService()
    const preview = await merge.preview(
      { a: survivor.id, b: merged.id, survivor: survivor.id },
      ctx,
    )
    const result = await merge.execute(
      {
        a: survivor.id,
        b: merged.id,
        survivor: survivor.id,
        reason_code_id: reasonCodeId,
        note: 'ملفان لرجل واحد',
        preview_hash: preview.preview_hash,
      },
      ctx,
    )
    expect(result.id).toBeTruthy()

    const current = await currentRows(survivor.id)
    expect(current).toHaveLength(1)
    expect(current[0]?.total_actual_seconds).toBe(EIGHT_HOURS + TEN_HOURS)
    expect(await currentRows(merged.id), 'nothing current names the archived man').toHaveLength(0)
  })
})
