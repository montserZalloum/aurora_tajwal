import { beforeEach, describe, expect, it } from 'vitest'
import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import {
  createMergeService,
  moverRegistry,
  type Mover,
} from '../../../src/kernel/identity/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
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
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedReviewQueueItemFixture } from '../../fixtures/p3/attendance-records.js'
import {
  seedAttendanceRecordFixture,
} from '../../fixtures/p3/index.js'
import { seedAccountingPeriodFixture, seedPayrollRuleLayer, P5_PERIOD_MAY } from '../../fixtures/p5/index.js'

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

/** The next calendar day, so a window that crosses midnight is still a real instant. */
function nextDateOf(iso: string): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
}

/**
 * R1/R5: a segment the fixture derives from `manual_in_at`/`manual_out_at` is `supervisor_typed`
 * and must name its accepting supervisor. The merge context's actor is a literal, not a
 * `user_account` row, so the floor is seeded here — with a `legal_entity_id`, which is the
 * column `insertSegments` filters on for its own default.
 */
async function staffAcceptorFor(contractId: string): Promise<string> {
  const { rows: ent } = await ownerPool().query<{ legal_entity_id: string }>(
    'SELECT legal_entity_id FROM employment_contract WHERE id = $1',
    [contractId],
  )
  const legalEntityId = ent[0]?.legal_entity_id
  if (!legalEntityId) throw new Error(`no employment_contract ${contractId} to accept a typed segment for`)
  const { rows: existing } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM user_account WHERE legal_entity_id = $1 AND realm = 'staff' ORDER BY created_at LIMIT 1`,
    [legalEntityId],
  )
  const found = existing[0]?.id
  if (found) return found
  const id = `P4MVRACPT${contractId.slice(-8)}`
  await ownerPool().query(
    `INSERT INTO user_account (id, realm, login, display_name, status, created_by, legal_entity_id)
     VALUES ($1, 'staff', $2, $2, 'active', 'classification-movers-fixture', $3)
     ON CONFLICT (id) DO NOTHING`,
    [id, `p4-mvr-acceptor-${contractId.slice(-8).toLowerCase()}`, legalEntityId],
  )
  return id
}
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
  legalEntityId?: string,
): Promise<void> {
  const total = seconds
  const day = statutoryDaySeconds
  await ownerPool().query(
    `INSERT INTO person_day_classification
       (id, legal_entity_id, person_id, entry_date, total_actual_seconds, statutory_basic_seconds,
        statutory_overtime_seconds, contract_count, contributing_contract_ids, trace_id,
        concurrency_check_kind, over_16h, over_24h, statutory_day_seconds)
     VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8, $9::text[], NULL, 'time_overlap',
             $10, $11, $12)`,
    [
      id,
      legalEntityId ?? await defaultLegalEntityId(),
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
                 ARRAY['CON-1']::text[], 'time_overlap', false, false, 28800)`,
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
    // The merge row uses the only supported concurrency vocabulary. When source attendance
    // rows exist, the shared classifier rechecks their segments before the transaction ends.
    expect(combined.concurrency_check_kind).toBe('time_overlap')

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

  it('leaves a closed-month person-day untouched instead of staging a new check kind', async () => {
    const org = await seedOrgFixture({ n: 92 })
    const survivorContract = await seedContractFixture({
      n: 92, personId: survivorId, siteId: org.siteId, departmentId: org.openDepartmentId,
    })
    const mergedContract = await seedContractFixture({
      n: 93, personId: mergedId, siteId: org.siteId, departmentId: org.openDepartmentId,
    })
    await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId, yearMonth: '2026-05', status: 'closed',
    })
    await seedPersonDay(
      'PDC-S-FROZEN', survivorId, MERGED_DAY, EIGHT_HOURS, [survivorContract.id], 28800, org.legalEntityId,
    )
    await seedPersonDay(
      'PDC-M-FROZEN', mergedId, MERGED_DAY, TEN_HOURS, [mergedContract.id], 28800, org.legalEntityId,
    )
    // Model an older stored value. The merge must leave this frozen row alone; it must not
    // manufacture `time_overlap` after skipping the shared recheck.
    await ownerPool().query(
      `UPDATE person_day_classification SET concurrency_check_kind = 'day_sum_only'
        WHERE id = ANY($1::text[])`,
      [['PDC-S-FROZEN', 'PDC-M-FROZEN']],
    )

    const preview = await mover.preview(mergedId, survivorId)
    expect(preview.count, 'frozen history is not a movable day').toBe(0)
    const moved = await withTransaction((tx) => mover.move(mergedId, survivorId, tx))
    expect(moved).toBe(0)
    expect((await currentRows(survivorId)).map((row) => [row.id, row.total_actual_seconds, row.concurrency_check_kind]))
      .toEqual([['PDC-S-FROZEN', EIGHT_HOURS, 'day_sum_only']])
    expect((await currentRows(mergedId)).map((row) => [row.id, row.total_actual_seconds, row.concurrency_check_kind]))
      .toEqual([['PDC-M-FROZEN', TEN_HOURS, 'day_sum_only']])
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

  it('rebuilds timed totals and opens one survivor overlap item when merge creates the overlap', async () => {
    const org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const survivor = await seedPersonFixture({ n: 5, nameAr: 'دمج التداخل 1' })
    const merged = await seedPersonFixture({ n: 6, nameAr: 'دمج التداخل 2' })
    const survivorContract = await seedContractFixture({
      n: 5,
      personId: survivor.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      gradeId: lookups.gradeIds[0],
      isPrimary: true,
    })
    const mergedContract = await seedContractFixture({
      n: 6,
      personId: merged.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[1],
      gradeId: lookups.gradeIds[1],
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '25.0000',
    })
    await seedRosterCoverFixture({
      contractIds: [survivorContract.id, mergedContract.id],
      period: P5_PERIOD_MAY,
      hours: 8,
    })
    // PD-673 R1/R7: one person's day is a SEQUENCE, and two contracts of the same person cannot
    // both hold 08:00–16:00 — `1151`'s exclusion and `punch_pair_one_manual_per_person_start`
    // both refuse it. The merge reads two contracts' days, so they are laid out back to back:
    // 08:00–16:00 and 16:00–00:00, eight hours each and no shared minute. The subject is which
    // person the two days now belong to, not an overlap that can no longer exist.
    // PD-673 R7 (ruling 2): the two contracts want the SAME minutes. `1151`'s exclusion refuses a
    // second EFFECTIVE segment, so there is no `cross_contract_overlap` left to raise —
    // overlapping evidence of one person is stored HELD under an open `segment_conflict`. The
    // overlap is planted the way the product plants it, and the case asserts the R7 outcome.
    const conflict = await seedReviewQueueItemFixture({
      kind: 'segment_conflict',
      subjectRef: { punch_pair_id: 'backfilled-below', person_id: survivor.id, entry_date: MERGED_DAY },
      status: 'open',
    })
    // A's day is 08:00–16:00. B's EFFECTIVE segment has to be somewhere else — one person's day
    // is a sequence — so B is 16:00–00:00, and the file that CONFLICTS with A is the held device
    // arrival at 08:00–16:00 below.
    const windowA = { inAt: `${MERGED_DAY}T08:00:00+03:00`, outAt: `${MERGED_DAY}T16:00:00+03:00` }
    const windowB = { inAt: `${MERGED_DAY}T16:00:00+03:00`, outAt: `${nextDateOf(MERGED_DAY)}T00:00:00+03:00` }
    const acceptedBy = await staffAcceptorFor(survivorContract.id)
    for (const [index, contract] of [survivorContract, mergedContract].entries()) {
      await seedAttendanceRecordFixture({
        employmentContractId: contract.id,
        departmentId: org.openDepartmentId,
        entryDate: MERGED_DAY,
        deviceSeconds: EIGHT_HOURS,
        payableSeconds: EIGHT_HOURS,
        acceptedBy,
        segments: index === 0
          // Contract A: the day as established.
          ? [{ ...windowA, origin: 'supervisor_typed', acceptedBy }]
          // Contract B: its own slice of the sequence, plus the device file that conflicts with
          // A's day — HELD, which is how ingest stores an arrival that overlaps a day already
          // established. R3 keeps it out of the seconds, and R1 is satisfied by B's own segment.
          : [
              { ...windowB, origin: 'supervisor_typed', acceptedBy },
              // It overlaps A's day but does not SHARE A's start: `punch_pair_one_manual_per_person_start`
              // is `(person_id, entry_date, in_at) WHERE in_event_id IS NULL AND superseded_by_pair_id
              // IS NULL`, and a HELD pair is still inside that index — only superseding leaves it.
              {
                inAt: `${MERGED_DAY}T09:00:00+03:00`,
                outAt: `${MERGED_DAY}T17:00:00+03:00`,
                origin: 'device',
                heldByItemId: conflict.id,
              },
            ],
      })
    }
    const { rows: heldPair } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM punch_pair WHERE held_by_item_id = $1',
      [conflict.id],
    )
    await ownerPool().query(
      `UPDATE review_queue_item
          SET subject_ref = subject_ref || jsonb_build_object('punch_pair_id', $2::text)
        WHERE id = $1`,
      [conflict.id, heldPair[0]?.id ?? 'none'],
    )
    await seedPayrollRuleLayer()
    const runner = createClassificationRunner()
    for (const person of [survivor, merged]) {
      await runner.run(
        { scope: 'person', ref: person.id, period: P5_PERIOD_MAY },
        {
          actorId: 'p4-t02-overlap-merge',
          actorRole: 'system',
          realm: 'staff',
          requestId: 'p4-t02-overlap-merge',
          legalEntityId: org.legalEntityId,
        },
      )
    }
    const before = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM review_queue_item
        WHERE kind = 'cross_contract_overlap' AND status <> 'resolved'
          AND subject_ref->>'entry_date' = $1`,
      [MERGED_DAY],
    )
    expect(before.rows[0]?.count).toBe('0')

    const reasonCodeId = await seedReasonCode({ domain: 'identity', code: 'DUPLICATE_PERSON' })
    await seedMergeCandidateFixture({
      n: 3,
      personAId: survivor.id,
      personBId: merged.id,
      score: '0.80',
      matchedOn: ['passport_no', 'birth_date_phone'],
    })
    const ctx = await mergeContext()
    const merge = createMergeService()
    const preview = await merge.preview(
      { a: survivor.id, b: merged.id, survivor: survivor.id },
      ctx,
    )
    await merge.execute({
      a: survivor.id,
      b: merged.id,
      survivor: survivor.id,
      reason_code_id: reasonCodeId,
      note: 'الملفان لشخص واحد',
      preview_hash: preview.preview_hash,
    }, ctx)

    const current = await ownerPool().query<{
      total_actual_seconds: number
      summed_contract_seconds: number
      interval_union_seconds: number | null
      overlap_seconds: number | null
      concurrency_check_kind: string
    }>(
      `SELECT total_actual_seconds, summed_contract_seconds, interval_union_seconds,
              overlap_seconds, concurrency_check_kind
         FROM person_day_classification
        WHERE person_id = $1 AND entry_date = $2::date AND superseded_at IS NULL`,
      [survivor.id, MERGED_DAY],
    )
    // R3: the held segment is kept and never summed, so the merged person's day is the sixteen
    // hours that are EFFECTIVE — the conflicting device file adds nothing and there is no
    // overlap to subtract.
    expect(current.rows[0]).toMatchObject({
      total_actual_seconds: EIGHT_HOURS * 2,
      summed_contract_seconds: EIGHT_HOURS * 2,
      interval_union_seconds: EIGHT_HOURS * 2,
      overlap_seconds: 0,
      concurrency_check_kind: 'time_overlap',
    })
    // No `cross_contract_overlap` can exist post-cut-over: the detector read two effective
    // segments covering the same minutes, and R1/R7 make that unrepresentable. The R7 review
    // signal is the open `segment_conflict` naming the held device segment — one fact, one
    // vocabulary, instead of the same conflict reported twice in the queue.
    const { rows: overlaps } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM review_queue_item
        WHERE kind = 'cross_contract_overlap' AND status <> 'resolved'
          AND subject_ref->>'person_id' = $1`,
      [survivor.id],
    )
    expect(overlaps[0]?.n, 'effective segments of one person never overlap, so there is nothing to raise').toBe('0')

    const { rows: conflicts } = await ownerPool().query<{
      id: string
      status: string
      subject_ref: Record<string, unknown>
      blocks_close: boolean
    }>(
      `SELECT id, status, subject_ref, blocks_close FROM review_queue_item
        WHERE id = $1`,
      [conflict.id],
    )
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0]?.status).toBe('open')
    expect(conflicts[0]?.subject_ref).toMatchObject({ person_id: survivor.id, entry_date: MERGED_DAY })
    // The held evidence is still readable — R2 keeps it, it is simply not counted.
    const { rows: heldEvidence } = await ownerPool().query<{ origin: string; in_at: Date }>(
      'SELECT origin, in_at FROM punch_pair WHERE held_by_item_id = $1',
      [conflict.id],
    )
    expect(heldEvidence, 'the conflicting device file is kept, not deleted (R2)').toHaveLength(1)
    expect(heldEvidence[0]?.origin).toBe('device')
    expect(
      (heldEvidence[0]?.in_at as Date).toISOString(),
      'and it is the overlapping 09:00 arrival, not a different window',
    ).toBe(`${MERGED_DAY}T06:00:00.000Z`)
  })

  it('reclassifies cross-midnight days and reconciles person-day alerts after a merge', async () => {
    const org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const survivor = await seedPersonFixture({ n: 15, nameAr: 'دمج منتصف الليل 1' })
    const merged = await seedPersonFixture({ n: 16, nameAr: 'دمج منتصف الليل 2' })
    const survivorContract = await seedContractFixture({
      n: 15, personId: survivor.id, siteId: org.siteId, departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0], gradeId: lookups.gradeIds[0], isPrimary: true,
    })
    const mergedContract = await seedContractFixture({
      n: 16, personId: merged.id, siteId: org.siteId, departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[1], gradeId: lookups.gradeIds[1], isPrimary: false,
    })
    const nextDay = '2026-05-15'
    await seedRosterCoverFixture({ contractIds: [survivorContract.id, mergedContract.id], period: P5_PERIOD_MAY, hours: 16 })
    // PD-673 R7 (ruling 2): a day that reaches across midnight and a day that starts INSIDE it
    // are an overlap, and two effective segments of one person cannot overlap — `1151` refuses it.
    // The first day keeps its reach (13:00 → 06:00 next day) and the second is SEQUENCED after it
    // (06:00 → 23:00); the 05:00 device file that conflicts with the first is HELD under an open
    // `segment_conflict`, which is where overlapping evidence lives now.
    const crossConflict = await seedReviewQueueItemFixture({
      kind: 'segment_conflict',
      subjectRef: { punch_pair_id: 'backfilled-below', person_id: survivor.id, entry_date: nextDay },
      status: 'open',
    })
    const acceptedBy = await staffAcceptorFor(survivorContract.id)
    await seedAttendanceRecordFixture({
      employmentContractId: survivorContract.id, departmentId: org.openDepartmentId,
      entryDate: MERGED_DAY, deviceSeconds: 17 * 3600, payableSeconds: 17 * 3600,
      acceptedBy,
      segments: [{
        inAt: `${MERGED_DAY}T13:00:00+03:00`, outAt: `${nextDay}T06:00:00+03:00`,
        origin: 'supervisor_typed', acceptedBy,
      }],
    })
    await seedAttendanceRecordFixture({
      employmentContractId: mergedContract.id, departmentId: org.openDepartmentId,
      entryDate: nextDay, deviceSeconds: 17 * 3600, payableSeconds: 17 * 3600,
      acceptedBy,
      segments: [
        { inAt: `${nextDay}T06:00:00+03:00`, outAt: `${nextDay}T23:00:00+03:00`, origin: 'supervisor_typed', acceptedBy },
        { inAt: `${nextDay}T05:00:00+03:00`, outAt: `${nextDay}T22:00:00+03:00`, origin: 'device', heldByItemId: crossConflict.id },
      ],
    })
    const { rows: crossHeld } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM punch_pair WHERE held_by_item_id = $1',
      [crossConflict.id],
    )
    await ownerPool().query(
      `UPDATE review_queue_item
          SET subject_ref = subject_ref || jsonb_build_object('punch_pair_id', $2::text)
        WHERE id = $1`,
      [crossConflict.id, crossHeld[0]?.id ?? 'none'],
    )
    await seedPayrollRuleLayer()
    const runner = createClassificationRunner()
    for (const person of [survivor, merged]) {
      await runner.run({ scope: 'person', ref: person.id, period: P5_PERIOD_MAY }, {
        actorId: 'p4-t02-cross-midnight-merge', actorRole: 'system', realm: 'staff',
        requestId: 'p4-t02-cross-midnight-merge', legalEntityId: org.legalEntityId,
      })
    }

    const reasonCodeId = await seedReasonCode({ domain: 'identity', code: 'DUPLICATE_PERSON' })
    await seedMergeCandidateFixture({
      n: 17, personAId: survivor.id, personBId: merged.id, score: '0.80',
      matchedOn: ['passport_no', 'birth_date_phone'],
    })
    const ctx = await mergeContext()
    const merge = createMergeService()
    const preview = await merge.preview({ a: survivor.id, b: merged.id, survivor: survivor.id }, ctx)
    await merge.execute({
      a: survivor.id, b: merged.id, survivor: survivor.id, reason_code_id: reasonCodeId,
      note: 'ملفان لشخص واحد', preview_hash: preview.preview_hash,
    }, ctx)

    // R1/R7: no `cross_contract_overlap` can open — the detector read two effective segments
    // covering the same minutes, and that is unrepresentable now. The R7 signal for a day that
    // reaches across midnight into a conflicting one is the open `segment_conflict` naming the
    // held device file, and the person-day layer still reports each day on its own terms.
    const { rows: items } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM review_queue_item
        WHERE kind = 'cross_contract_overlap' AND status <> 'resolved'
          AND subject_ref->>'person_id' = $1`,
      [survivor.id],
    )
    expect(items[0]?.n, 'no cross_contract_overlap can open post-cut-over').toBe('0')
    const { rows: crossConflicts } = await ownerPool().query<{ status: string; entry_date: string }>(
      `SELECT status, subject_ref->>'entry_date' AS entry_date FROM review_queue_item WHERE id = $1`,
      [crossConflict.id],
    )
    expect(crossConflicts, 'the held device file is what a supervisor reviews').toEqual([
      { status: 'open', entry_date: nextDay },
    ])
    const { rows: days } = await ownerPool().query<{
      entry_date: string; total_actual_seconds: number; over_16h: boolean; over_24h: boolean;
    }>(
      `SELECT to_char(entry_date, 'YYYY-MM-DD') AS entry_date, total_actual_seconds, over_16h, over_24h
         FROM person_day_classification WHERE person_id = $1 AND entry_date = ANY($2::date[])
          AND superseded_at IS NULL ORDER BY entry_date`,
      [survivor.id, [MERGED_DAY, nextDay]],
    )
    expect(days).toMatchObject([
      { entry_date: MERGED_DAY, total_actual_seconds: 17 * 3600, over_16h: true, over_24h: false },
      { entry_date: nextDay, total_actual_seconds: 17 * 3600, over_16h: true, over_24h: false },
    ])
    const { rows: alerts } = await ownerPool().query<{ entry_date: string; kind: string }>(
      `SELECT subject_ref->>'entry_date' AS entry_date, kind FROM review_queue_item
        WHERE person_id = $1 AND kind = 'over_16h_person_day' AND status <> 'resolved'
        ORDER BY subject_ref->>'entry_date'`,
      [survivor.id],
    )
    expect(alerts).toEqual([
      { entry_date: MERGED_DAY, kind: 'over_16h_person_day' },
      { entry_date: nextDay, kind: 'over_16h_person_day' },
    ])
  })
})
