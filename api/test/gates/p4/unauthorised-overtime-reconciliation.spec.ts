import { type RunClassificationQuery } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import {
  createClassificationRunner,
  createClassificationTriggerDispatcher,
} from '../../../src/operations/classification/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedDepartmentFixture, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  seedAttendanceRecordFixture,
  seedAttendanceRuleLayer,
  seedOvertimeAuthorizationFixture,
  seedReviewQueueItemFixture,
  withAttendanceSettings,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `gate.md` item 4, and the P4-T14 handoff's repair scope 2 ("Queue reconciliation"):
 *
 *   > grant a retroactive authorisation covering it there; the item closes on the next run
 *   > and the split in T-1 moves to authorised.
 *
 * THE DEFECT THIS PINS. `operations/classification/runner.ts` opens an
 * `unauthorised_overtime` item whenever a record's overtime is not fully covered, but it
 * never reconciles that item when a later run's cover removes the exception, and
 * `finishRun()` never persists `queue_items_closed`. The T14 gate observed the split
 * move 0 / 5 h → 5 / 0 h on a real retroactive cover, while the item stayed open and
 * `queue_items_closed` stayed zero.
 *
 * It is a RED regression pin: the whole real lifecycle runs — the database-backed
 * runner, the real phase-3 `OvertimeCoverageReader`/`overtime_authorization` row, the
 * real `authorisation_change` dispatcher — and the case fails ONLY at the missing
 * reconciliation assertions (the stale item stays unresolved; the run reports zero
 * closures). Nothing is mocked, skipped, or resolved directly in setup, and every
 * expected number comes from spec §2.4, not from the code under test.
 *
 * The negative control is a second contract's real 5 h of unauthorised overtime, raised
 * by the same first run; the department/date-scoped `authorisation_change` rerun cannot
 * reach it, so a reconciliation that keyed on anything but the exact
 * `{employment_contract_id, entry_date}` subject would close it and fail here. A third
 * unchanged rerun proves the resolved item is neither reopened nor duplicated. The last
 * case proves reconciliation is not skipped by `persistPrepared`'s input-hash early
 * return: a fully-authorised row with a stale seeded item must still close it without
 * writing a new day-classification trace.
 */

const HOUR = 3600
const PERIOD = '2026-05'
const ENTRY_DATE = '2026-05-14'
const CONTROL_DATE = '2026-05-21'
const GATE_FROM = '2026-05-01'
const ROSTER_SECONDS = 8 * HOUR
const PAYABLE_SECONDS = 13 * HOUR
const OVERTIME_SECONDS = PAYABLE_SECONDS - ROSTER_SECONDS

const CTX: WriteContext = {
  actorId: 'p4-fix-06',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p4-fix-06-reconciliation',
}

type World = {
  departmentId: string
  targetContractId: string
  targetRecordId: string
  controlContractId: string
  controlRecordId: string
}

type DayRow = {
  basic_seconds: number
  overtime_seconds: number
  authorised_overtime_seconds: number
  unauthorised_overtime_seconds: number
}

type QueueRow = {
  id: string
  status: string
  resolution_kind: string | null
  resolution_ref: Record<string, unknown> | null
  resolution_note: string | null
  resolved_by: string | null
  resolved_at: Date | null
  evidence: Record<string, unknown> | null
}

type RunRow = {
  trigger_kind: string
  record_count: number
  changed_count: number
  unchanged_count: number
  queue_items_opened: number
  queue_items_closed: number
}

async function seedWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const department = await seedDepartmentFixture({
    n: 1,
    siteId: org.siteId,
    code: 'P4FIX06',
    nameAr: 'قسم P4-FIX-06',
  })

  const personA = await seedPersonFixture({ n: 1 })
  const personB = await seedPersonFixture({ n: 2 })
  const target = await seedContractFixture({
    n: 1,
    personId: personA.id,
    siteId: org.siteId,
    departmentId: department.id,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
  })
  const control = await seedContractFixture({
    n: 2,
    personId: personB.id,
    siteId: org.siteId,
    departmentId: department.id,
    jobTitleId: lookups.jobTitleIds[1],
    gradeId: lookups.gradeIds[1],
  })

  // Both contracts carry an 8 h weekday roster, so a 13 h record is basic 8 / overtime 5
  // and neither day is out of roster (PD-137).
  await seedRosterCoverFixture({ contractIds: [target.id, control.id], period: PERIOD, hours: 8 })

  const targetRecord = await seedAttendanceRecordFixture({
    employmentContractId: target.id,
    departmentId: department.id,
    entryDate: ENTRY_DATE,
    payableSeconds: PAYABLE_SECONDS,
  })
  const controlRecord = await seedAttendanceRecordFixture({
    employmentContractId: control.id,
    departmentId: department.id,
    entryDate: CONTROL_DATE,
    payableSeconds: PAYABLE_SECONDS,
  })

  // The real rule layer: system `ot_authorization` defaults to `required`. The activation
  // stamps today as `effective_from`, so backdate it into the record period the way the
  // sibling gate specs do.
  await seedAttendanceRuleLayer()
  await ownerPool().query(
    `UPDATE rule_set SET effective_from = '2026-01-01' WHERE kind = 'system' AND status = 'active'`,
  )

  return {
    departmentId: department.id,
    targetContractId: target.id,
    targetRecordId: targetRecord.id,
    controlContractId: control.id,
    controlRecordId: controlRecord.id,
  }
}

async function dayRow(attendanceRecordId: string): Promise<DayRow> {
  const { rows } = await ownerPool().query<DayRow>(
    `SELECT basic_seconds, overtime_seconds, authorised_overtime_seconds, unauthorised_overtime_seconds
       FROM day_classification
      WHERE attendance_record_id = $1`,
    [attendanceRecordId],
  )
  const row = rows[0]
  if (!row) throw new Error(`no day_classification for attendance_record ${attendanceRecordId}`)
  return row
}

async function queueItemsFor(
  employmentContractId: string,
  entryDate: string,
): Promise<QueueRow[]> {
  const { rows } = await ownerPool().query<QueueRow>(
    `SELECT id, status, resolution_kind, resolution_ref, resolution_note, resolved_by, resolved_at,
            evidence
       FROM review_queue_item
      WHERE kind = 'unauthorised_overtime'
        AND subject_ref->>'employment_contract_id' = $1
        AND subject_ref->>'entry_date' = $2
      ORDER BY detected_at, id`,
    [employmentContractId, entryDate],
  )
  return rows
}

async function traceCount(): Promise<string> {
  const { rows } = await ownerPool().query<{ n: string }>(
    'SELECT count(*)::text AS n FROM resolution_trace',
  )
  return rows[0]?.n ?? '0'
}

async function runRow(runId: string): Promise<RunRow> {
  const { rows } = await ownerPool().query<RunRow>(
    `SELECT trigger_kind, record_count, changed_count, unchanged_count,
            queue_items_opened, queue_items_closed
       FROM classification_run
      WHERE id = $1`,
    [runId],
  )
  const row = rows[0]
  if (!row) throw new Error(`no classification_run ${runId}`)
  return row
}

type Lifecycle = {
  before: DayRow
  after: DayRow
  targetBefore: QueueRow[]
  targetAfter: QueueRow[]
  controlAfter: QueueRow[]
  authorisationRun: RunRow
  replayRun: RunRow
  targetReplay: QueueRow[]
  coverId: string
}

/** The full real lifecycle: classify → no cover opens an item → retroactive cover →
 *  `authorisation_change` rerun → unchanged rerun. No assertion lives here. */
async function runReconciliationLifecycle(): Promise<Lifecycle> {
  const world = await seedWorld()
  const runner = createClassificationRunner()
  const query: RunClassificationQuery = {
    scope: 'department',
    ref: world.departmentId,
    period: PERIOD,
  }

  await runner.run(query, CTX)
  const before = await dayRow(world.targetRecordId)
  const targetBefore = await queueItemsFor(world.targetContractId, ENTRY_DATE)

  // A real retroactive authorised cover, granted the day AFTER the entry date, for this
  // department and this date only.
  const cover = await seedOvertimeAuthorizationFixture({
    departmentId: world.departmentId,
    fromDate: ENTRY_DATE,
    toDate: ENTRY_DATE,
    hoursCeiling: '5.0000',
    consumedSeconds: 0,
    authorisedAt: '2026-05-15T09:00:00+03:00',
  })

  // The real typed dispatcher seam: an authorisation create re-runs the covered scope.
  const dispatch = await createClassificationTriggerDispatcher().dispatch(
    {
      kind: 'authorisation_change',
      authorisationId: cover.id,
      scope: { kind: 'department_period', ref: world.departmentId },
      fromDate: ENTRY_DATE,
      toDate: ENTRY_DATE,
    },
    CTX,
  )
  if (dispatch.runs.length !== 1) {
    throw new Error(`expected one authorisation run, got ${dispatch.runs.length}`)
  }
  const after = await dayRow(world.targetRecordId)
  const targetAfter = await queueItemsFor(world.targetContractId, ENTRY_DATE)
  const controlAfter = await queueItemsFor(world.controlContractId, CONTROL_DATE)
  const authorisationRun = await runRow(dispatch.runs[0]!.run_id)

  // The unchanged rerun: the same trigger over the same scope, cover unchanged.
  const replay = await createClassificationTriggerDispatcher().dispatch(
    {
      kind: 'authorisation_change',
      authorisationId: cover.id,
      scope: { kind: 'department_period', ref: world.departmentId },
      fromDate: ENTRY_DATE,
      toDate: ENTRY_DATE,
    },
    CTX,
  )
  const replayRun = await runRow(replay.runs[0]!.run_id)
  const targetReplay = await queueItemsFor(world.targetContractId, ENTRY_DATE)

  return {
    before,
    after,
    targetBefore,
    targetAfter,
    controlAfter,
    authorisationRun,
    replayRun,
    targetReplay,
    coverId: cover.id,
  }
}

describe('unauthorised-overtime-reconciliation · retroactive cover closes the open item', () => {
  it('moves the split and resolves the exact previously-open item with its fields', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: GATE_FROM }, async () => {
      const lifecycle = await runReconciliationLifecycle()

      // No cover: the day is wholly unauthorised and exactly one item is opened for the
      // exact {employment_contract_id, entry_date} subject.
      expect(lifecycle.before.basic_seconds, 'basic = roster seconds').toBe(ROSTER_SECONDS)
      expect(lifecycle.before.overtime_seconds, 'overtime = actual − basic').toBe(
        OVERTIME_SECONDS,
      )
      expect(lifecycle.before.authorised_overtime_seconds, 'no cover ⇒ nothing authorised').toBe(0)
      expect(
        lifecycle.before.unauthorised_overtime_seconds,
        'no cover ⇒ all unauthorised',
      ).toBe(OVERTIME_SECONDS)
      expect(
        lifecycle.before.authorised_overtime_seconds +
          lifecycle.before.unauthorised_overtime_seconds,
        'the halves sum to overtime (spec §2.4)',
      ).toBe(lifecycle.before.overtime_seconds)
      expect(lifecycle.targetBefore, 'exactly one item for the target subject').toHaveLength(1)
      expect(lifecycle.targetBefore[0]!.status, 'the target item is open').not.toBe('resolved')
      const targetItemId = lifecycle.targetBefore[0]!.id

      // The cover fully authorises the overtime.
      expect(lifecycle.after.authorised_overtime_seconds, 'the cover authorises the 5 h').toBe(
        OVERTIME_SECONDS,
      )
      expect(lifecycle.after.unauthorised_overtime_seconds, 'no unauthorised overtime remains').toBe(
        0,
      )
      expect(
        lifecycle.after.authorised_overtime_seconds + lifecycle.after.unauthorised_overtime_seconds,
      ).toBe(lifecycle.after.overtime_seconds)

      // THE RECONCILIATION. The exact previously-open item is resolved against the exact
      // real cover, with every database-required resolution field populated.
      expect(lifecycle.targetAfter, 'still exactly one item — not duplicated').toHaveLength(1)
      const resolved = lifecycle.targetAfter[0]!
      expect(resolved.id, 'the same item, not a replacement').toBe(targetItemId)
      expect(resolved.status, 'the stale item is closed').toBe('resolved')
      expect(resolved.resolution_kind, 'resolution_kind names the mechanism').toBe(
        'authorisation_attached',
      )
      expect(resolved.resolution_ref, 'resolution_ref names the real cover').toEqual({
        overtime_authorization_id: lifecycle.coverId,
      })
      expect(resolved.resolved_by, 'resolved_by is the run actor').toBe(CTX.actorId)
      expect(resolved.resolution_note, 'note populated').not.toBeNull()
      expect(
        (resolved.resolution_note ?? '').trim().length,
        'note is a non-empty string',
      ).toBeGreaterThan(0)
      expect(resolved.resolved_at, 'resolved_at is set').not.toBeNull()
    })
  })

  it('reports the closure, leaves the unrelated item open, and closes nothing on an unchanged rerun', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: GATE_FROM }, async () => {
      const lifecycle = await runReconciliationLifecycle()

      // The authorisation_change run opened nothing new and closed the stale item.
      expect(lifecycle.authorisationRun.trigger_kind).toBe('authorisation_change')
      expect(lifecycle.authorisationRun.queue_items_opened, 'the rerun opened no item').toBe(0)
      expect(lifecycle.authorisationRun.queue_items_closed, 'the rerun closed the stale item').toBe(1)

      // The negative control — a different contract/date in the same department, opened by
      // the same first run — is untouched by the department/date-scoped rerun.
      expect(lifecycle.controlAfter, 'the control subject still has one item').toHaveLength(1)
      expect(lifecycle.controlAfter[0]!.status, 'the unrelated item remains unresolved').not.toBe(
        'resolved',
      )

      // An unchanged rerun closes nothing more and does not reopen or duplicate the item.
      expect(lifecycle.replayRun.unchanged_count, 'the replayed record is unchanged').toBe(1)
      expect(lifecycle.replayRun.queue_items_opened, 'an unchanged rerun opens nothing').toBe(0)
      expect(lifecycle.replayRun.queue_items_closed, 'an unchanged rerun closes nothing').toBe(0)
      expect(lifecycle.targetReplay, 'still one item — no duplicate').toHaveLength(1)
      expect(lifecycle.targetReplay[0]!.id, 'the resolved item is not reopened').toBe(
        lifecycle.targetBefore[0]!.id,
      )
      expect(lifecycle.targetReplay[0]!.status, 'the resolved item stays resolved').toBe('resolved')
    })
  })

  it('reconciles a stale item even when the record’s input hash is unchanged', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: GATE_FROM }, async () => {
      const world = await seedWorld()
      const cover = await seedOvertimeAuthorizationFixture({
        departmentId: world.departmentId,
        fromDate: ENTRY_DATE,
        toDate: ENTRY_DATE,
        hoursCeiling: '5.0000',
        consumedSeconds: 0,
        authorisedAt: '2026-05-15T09:00:00+03:00',
      })
      const runner = createClassificationRunner()
      const query: RunClassificationQuery = {
        scope: 'contract',
        ref: world.targetContractId,
        period: PERIOD,
      }

      // A real fully-authorised classification: no `unauthorised_overtime` item is opened.
      await runner.run(query, CTX)
      const fullyAuthorised = await dayRow(world.targetRecordId)
      expect(fullyAuthorised.authorised_overtime_seconds).toBe(OVERTIME_SECONDS)
      expect(fullyAuthorised.unauthorised_overtime_seconds).toBe(0)
      expect(
        await queueItemsFor(world.targetContractId, ENTRY_DATE),
        'a fully-authorised run opens no item',
      ).toHaveLength(0)

      // A stale pre-fix persisted item for the exact subject. Seeded unresolved; never
      // UPDATEd or resolved directly.
      const stale = await seedReviewQueueItemFixture({
        kind: 'unauthorised_overtime',
        subjectRef: {
          employment_contract_id: world.targetContractId,
          entry_date: ENTRY_DATE,
        },
        evidence: { attendance_record_id: world.targetRecordId },
        departmentId: world.departmentId,
      })
      const tracesBefore = await traceCount()

      // Identical inputs: the day row is unchanged, so `persistPrepared` takes the
      // input-hash early return — reconciliation must still run and close the stale item.
      const rerun = await runner.run(query, CTX)
      const run = await runRow(rerun.run_id)
      expect(run.unchanged_count, 'the record is unchanged').toBe(1)
      expect(run.changed_count).toBe(0)
      expect(run.queue_items_opened, 'the rerun opened no item').toBe(0)
      expect(run.queue_items_closed, 'the rerun closed the stale item').toBe(1)

      const after = await queueItemsFor(world.targetContractId, ENTRY_DATE)
      expect(after, 'still exactly one item — not duplicated').toHaveLength(1)
      expect(after[0]!.id, 'the same stale item, not a replacement').toBe(stale.id)
      expect(after[0]!.status, 'the stale item is closed').toBe('resolved')
      expect(after[0]!.resolution_kind, 'resolution_kind names the mechanism').toBe(
        'authorisation_attached',
      )
      expect(after[0]!.resolution_ref, 'resolution_ref names the real cover').toEqual({
        overtime_authorization_id: cover.id,
      })
      expect(after[0]!.resolved_by, 'resolved_by is the run actor').toBe(CTX.actorId)
      expect(after[0]!.resolution_note, 'note populated').not.toBeNull()
      expect(
        (after[0]!.resolution_note ?? '').trim().length,
        'note is a non-empty string',
      ).toBeGreaterThan(0)
      expect(after[0]!.resolved_at, 'resolved_at is set').not.toBeNull()

      // The unchanged path wrote no new day-classification trace.
      expect(await traceCount(), 'no new resolution_trace on an unchanged hash').toBe(tracesBefore)
    })
  })

  it('E20 oracle: reclassification refreshes 1320 to 540 seconds on one unresolved item; resolved 900 remains history', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: GATE_FROM }, async () => {
      const world = await seedWorld()
      const historical = await seedReviewQueueItemFixture({
        kind: 'unauthorised_overtime',
        subjectRef: { employment_contract_id: world.targetContractId, entry_date: ENTRY_DATE },
        evidence: { unauthorised_seconds: 900 },
        departmentId: world.departmentId, status: 'resolved', resolutionKind: 'accepted_unauthorised',
      })
      const runner = createClassificationRunner()
      const query: RunClassificationQuery = { scope: 'contract', ref: world.targetContractId, period: PERIOD }
      let currentId: string | undefined
      for (const seconds of [1320, 540]) {
        const client = await ownerPool().connect()
        try {
          await client.query('BEGIN')
          await client.query(`UPDATE punch_pair SET out_at = in_at + make_interval(secs => $3), duration_seconds = $3
            WHERE employment_contract_id = $1 AND entry_date = $2::date AND superseded_by_pair_id IS NULL`,
            [world.targetContractId, ENTRY_DATE, ROSTER_SECONDS + seconds])
          await client.query(`SELECT set_config('tajwal.payable_recompute', 'on', true)`)
          await client.query('UPDATE attendance_record SET payable_seconds = $2 WHERE id = $1', [world.targetRecordId, ROSTER_SECONDS + seconds])
          await client.query('COMMIT')
        } catch (error) { await client.query('ROLLBACK'); throw error } finally { client.release() }
        await runner.run(query, CTX)
        const items = await queueItemsFor(world.targetContractId, ENTRY_DATE)
        expect(items).toHaveLength(2)
        const open = items.find((row) => row.status !== 'resolved')!
        if (currentId) expect(open.id).toBe(currentId)
        currentId = open.id
        expect(open.evidence?.unauthorised_seconds).toBe(seconds)
        expect(items.find((row) => row.id === historical.id)?.evidence?.unauthorised_seconds).toBe(900)
        const classified = (await ownerPool().query('SELECT unauthorised_overtime_seconds FROM day_classification WHERE attendance_record_id = $1', [world.targetRecordId])).rows[0]
        expect(classified.unauthorised_overtime_seconds).toBe(seconds)
      }
    })
  })

  it('refreshes open quantity evidence and preserves resolved history', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: GATE_FROM }, async () => {
      const world = await seedWorld()
      const historical = await seedReviewQueueItemFixture({
        kind: 'unauthorised_overtime',
        subjectRef: {
          employment_contract_id: world.targetContractId,
          entry_date: ENTRY_DATE,
        },
        evidence: { attendance_record_id: world.targetRecordId, unauthorised_seconds: 777 },
        departmentId: world.departmentId,
        status: 'resolved',
        resolutionKind: 'accepted_unauthorised',
      })
      const runner = createClassificationRunner()
      const query: RunClassificationQuery = {
        scope: 'contract',
        ref: world.targetContractId,
        period: PERIOD,
      }

      await runner.run(query, CTX)
      const first = await queueItemsFor(world.targetContractId, ENTRY_DATE)
      expect(first, 'history plus one current unresolved item').toHaveLength(2)
      const unresolved = first.find((item) => item.status === 'open')
      expect(unresolved?.evidence?.unauthorised_seconds, 'initially all 5 h are unauthorised').toBe(
        OVERTIME_SECONDS,
      )

      // A real 2 h cover leaves 3 h unauthorised, so the same unresolved subject must refresh.
      const cover = await seedOvertimeAuthorizationFixture({
        departmentId: world.departmentId,
        fromDate: ENTRY_DATE,
        toDate: ENTRY_DATE,
        hoursCeiling: '2.0000',
        consumedSeconds: 0,
        authorisedAt: '2026-05-15T09:00:00+03:00',
      })
      const dispatch = await createClassificationTriggerDispatcher().dispatch(
        {
          kind: 'authorisation_change',
          authorisationId: cover.id,
          scope: { kind: 'department_period', ref: world.departmentId },
          fromDate: ENTRY_DATE,
          toDate: ENTRY_DATE,
        },
        CTX,
      )
      expect(dispatch.runs, 'the partial cover re-derives this department/date').toHaveLength(1)

      const after = await queueItemsFor(world.targetContractId, ENTRY_DATE)
      expect(after, 'history plus the same current unresolved item').toHaveLength(2)
      const stillOpen = after.find((item) => item.status === 'open')
      const closedHistory = after.find((item) => item.id === historical.id)
      expect(stillOpen?.id, 'the current review remains on the same queue row').toBe(unresolved?.id)
      expect(
        stillOpen?.evidence,
        'the reviewer sees the current 3 h unauthorised quantity',
      ).toMatchObject({
          attendance_record_id: world.targetRecordId,
          unauthorised_seconds: 3 * HOUR,
          authorised_seconds: 2 * HOUR,
          authorization_id: cover.id,
        })
      expect(closedHistory?.status, 'resolved rows remain closed history').toBe('resolved')
      expect(closedHistory?.evidence, 'resolved evidence is immutable').toMatchObject({
        attendance_record_id: world.targetRecordId,
        unauthorised_seconds: 777,
      })
    })
  })
})
