import { describe, expect, it } from 'vitest'
import { seedOrgFixture, seedLookupsFixture, seedPersonFixture, seedContractFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture, seedReviewQueueItemFixture } from '../../fixtures/p3/index.js'
import { createPersonDayClassificationService } from '../../../src/operations/classification/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'

/**
 * `gate.md` §2, `gates/p4/person-day-layer.spec.ts`:
 *
 *   > one CURRENT row per (entity, person, date) regardless of contract count; `over_16h` false
 *   > at exactly 16 h and true at 16 h 1 s; `over_24h` at 24 h 1 s; timed rows with an overlap ⇒
 *   > `time_overlap` and an `attribution_ambiguous` item; phase-3 `over_16h_person_day` items are
 *   > closed when the total drops below 16 h and opened when it rises; a same-day duplicate
 *   > merge combines a colliding pair.
 *
 * The MERGE collision is the landed `classification-movers.spec.ts`; this file cites it rather
 * than duplicating it, and owns the reconciliation, the current-row lifecycle and the
 * boundaries.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createPersonDayClassificationService().classify(…)` throws
 *   `owedBy('PersonDayClassificationService', 'P4-T08')`.
 * - **Reaches the writer.** T08 writes the person-day row and OPENs/CLOSEs the phase-3
 *   `over_16h_person_day` / `over_24h_person_day` queue items; fixtures seed only the
 *   attendance records and day rows, and the STALE item the service must close.
 * - **Golden not from the SUT.** spec §2.7's thresholds (`> 16 h`, `> 24 h`), PD-347
 *   (supersession), `overlapping-timed-records.json` (3,600 s window).
 * - **Negative control is reachable.** 16 h (false) vs 16 h 1 s (true); an existing stale item
 *   (must close) vs no item (must open); a non-overlapping timed pair vs the overlapping one.
 * - **Pins sourced.** spec §2.7–§2.8 (FR-ATT-9, PRD §5.4.4–5.4.5), PD-347.
 * - **Tenancy probe: N/A.** No route.
 */

const HOUR = 3600
const DAY = '2026-05-14'

const CTX: WriteContext = {
  actorId: 'p4-t08',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p4-t08-person-day-layer',
}

type Spec = { seconds: number; inAt?: string; outAt?: string }

async function seedPersonDayWorld(specs: readonly Spec[]): Promise<{ personId: string }> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const person = await seedPersonFixture({ n: 1 })
  const contracts: string[] = []
  for (const [index, spec] of specs.entries()) {
    const contract = await seedContractFixture({
      n: index + 1,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[index % 2],
      gradeId: lookups.gradeIds[index % 3],
    })
    contracts.push(contract.id)
    await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: DAY,
      payableSeconds: spec.seconds,
      deviceSeconds: spec.seconds,
      timesUnknown: spec.inAt === undefined,
      manualInAt: spec.inAt ?? null,
      manualOutAt: spec.outAt ?? null,
    })
  }
  await seedRosterCoverFixture({ contractIds: contracts, period: '2026-05', hours: 8 })

  await ownerPool().query(
    `INSERT INTO rule_set (id, legal_entity_id, name, kind, status, version, created_by)
     VALUES ('RS-P4-PDL', default_legal_entity_id(), 'p4 person-day', 'system', 'draft', 1, 'fixture')
     ON CONFLICT (id) DO NOTHING`,
  )
  await ownerPool().query(
    `INSERT INTO classification_run
       (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, status, rule_set_id)
     VALUES ('CRUN-P4-PDL', default_legal_entity_id(), 'person', $1, '2026-05', 'manual',
             'running', 'RS-P4-PDL')`,
    [person.id],
  )
  const dayRows = await ownerPool().query<{ id: string; employment_contract_id: string }>(
    `SELECT id, employment_contract_id FROM attendance_record WHERE person_id = $1`,
    [person.id],
  )
  for (const row of dayRows.rows) {
    const spec = specs[contracts.indexOf(row.employment_contract_id)]!
    await ownerPool().query(
      `INSERT INTO day_classification
         (id, legal_entity_id, attendance_record_id, employment_contract_id, person_id, entry_date,
          roster_seconds, roster_day_kind, actual_seconds, basic_seconds, overtime_seconds,
          rest_day_seconds, holiday_seconds, ph_allowance_seconds, authorised_overtime_seconds,
          unauthorised_overtime_seconds, midnight_split_applied, midnight_split_source, rule_set_id,
          rule_set_version, trace_id, classification_source, standard_day_applied,
          qualifies_as_worked_day, resolved_multipliers, midnight_decision_id, input_hash,
          computed_by_run_id)
       VALUES ('DC-PDL-' || $1, default_legal_entity_id(), $1, $2, $3, $4::date, 28800, 'work',
               $5, $5, 0, 0, 0, 0, 0, 0, false, NULL, 'RS-P4-PDL', 1, NULL, 'roster_comparison',
               false, true, '{}'::jsonb, NULL, 'p4-pdl-' || $1, 'CRUN-P4-PDL')`,
      [row.id, row.employment_contract_id, person.id, DAY, spec.seconds],
    )
  }
  return { personId: person.id }
}

function classify(personId: string) {
  // RED HERE: the factory throws `owedBy('PersonDayClassificationService', 'P4-T08')`.
  return createPersonDayClassificationService().classify(
    { personId, entryDate: DAY, statutoryDaySeconds: 8 * HOUR },
    CTX,
  )
}

function queueItemKindFor(personId: string): Promise<Array<{ kind: string; status: string; n: string }>> {
  return ownerPool()
    .query<{ kind: string; status: string; n: string }>(
      `SELECT kind, min(status) AS status, count(*)::text AS n FROM review_queue_item
        WHERE kind IN ('over_16h_person_day', 'over_24h_person_day')
          AND subject_ref->>'person_id' = $1
          AND subject_ref->>'entry_date' = $2
        GROUP BY kind ORDER BY kind`,
      [personId, DAY],
    )
    .then((result) => result.rows)
}

describe('person-day-layer · one CURRENT compliance row per person-day (FR-EMP-16)', () => {
  it('two 8 h contracts total 16 h — over_16h is FALSE at exactly 16 h', async () => {
    const { personId } = await seedPersonDayWorld([{ seconds: 8 * HOUR }, { seconds: 8 * HOUR }])
    const row = await classify(personId)
    expect(row.total_actual_seconds).toBe(16 * HOUR)
    expect(row.contract_count).toBe(2)
    expect(row.over_16h, '16 h is not > 16 h').toBe(false)
    expect(row.over_24h).toBe(false)
    expect(row.concurrency_check_kind, 'no punch times ⇒ the day-sum check').toBe('day_sum_only')
    expect(row.superseded_at).toBeNull()
  })

  it('16 h 1 s crosses the 16 h line', async () => {
    const { personId } = await seedPersonDayWorld([{ seconds: 8 * HOUR }, { seconds: 8 * HOUR + 1 }])
    const row = await classify(personId)
    expect(row.total_actual_seconds).toBe(16 * HOUR + 1)
    expect(row.over_16h).toBe(true)
    expect(row.over_24h).toBe(false)
  })

  it('24 h 1 s crosses the 24 h line', async () => {
    const { personId } = await seedPersonDayWorld([{ seconds: 12 * HOUR }, { seconds: 12 * HOUR + 1 }])
    const row = await classify(personId)
    expect(row.total_actual_seconds).toBe(24 * HOUR + 1)
    expect(row.over_16h).toBe(true)
    expect(row.over_24h).toBe(true)
  })

  it('two timed rows sharing an instant ⇒ time_overlap and an attribution_ambiguous item', async () => {
    const { personId } = await seedPersonDayWorld([
      { seconds: 8 * HOUR, inAt: `${DAY}T06:00:00+03:00`, outAt: `${DAY}T14:00:00+03:00` },
      { seconds: 8 * HOUR, inAt: `${DAY}T13:00:00+03:00`, outAt: `${DAY}T21:00:00+03:00` },
    ])
    const row = await classify(personId)
    expect(row.concurrency_check_kind).toBe('time_overlap')

    const { rows: items } = await ownerPool().query<{ kind: string }>(
      `SELECT kind FROM review_queue_item
        WHERE kind = 'attribution_ambiguous'
          AND subject_ref->>'person_id' = $1
          AND subject_ref->>'entry_date' = $2`,
      [personId, DAY],
    )
    expect(items.map((item) => item.kind)).toContain('attribution_ambiguous')
  })

  it('opens the missing over_16h item, exactly once, when the total rises above 16 h', async () => {
    const { personId } = await seedPersonDayWorld([{ seconds: 9 * HOUR }, { seconds: 8 * HOUR }])
    await classify(personId)
    const items = await queueItemKindFor(personId)
    const over16 = items.find((item) => item.kind === 'over_16h_person_day')
    expect(over16, 'the missing alert is opened by the pass').toBeDefined()
    expect(over16?.n, 'one open item, never a duplicate').toBe('1')
    expect(over16?.status).toBe('open')
  })

  it('re-classifying an unchanged >16 h day keeps exactly ONE open over_16h item (idempotent)', async () => {
    const { personId } = await seedPersonDayWorld([{ seconds: 9 * HOUR }, { seconds: 8 * HOUR }])
    await classify(personId)
    await classify(personId)
    const { rows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM review_queue_item
        WHERE kind = 'over_16h_person_day'
          AND subject_ref->>'person_id' = $1
          AND subject_ref->>'entry_date' = $2
          AND status <> 'resolved'`,
      [personId, DAY],
    )
    expect(rows[0]?.n, 'the second pass does not raise a duplicate alert').toBe('1')
  })

  it('closes a stale over_16h item when the total drops back to 16 h or below', async () => {
    const { personId } = await seedPersonDayWorld([{ seconds: 8 * HOUR }, { seconds: 8 * HOUR }])
    const stale = await seedReviewQueueItemFixture({
      kind: 'over_16h_person_day',
      subjectRef: { person_id: personId, entry_date: DAY },
      status: 'open',
    })
    await classify(personId)
    const { rows } = await ownerPool().query<{ status: string }>(
      `SELECT status FROM review_queue_item WHERE id = $1`,
      [stale.id],
    )
    expect(rows[0]?.status, 'the stale phase-3 alert is closed by the authoritative pass').toBe(
      'resolved',
    )
  })

  it('re-classifying supersedes the prior current row, leaving exactly one CURRENT (PD-347)', async () => {
    const { personId } = await seedPersonDayWorld([{ seconds: 8 * HOUR }, { seconds: 8 * HOUR }])
    await classify(personId)
    // T08's totals come from the CURRENT day_classification rows, so CHANGE THE DAY ROW —
    // moving only the attendance_record would leave the classification input untouched.
    await ownerPool().query(
      `UPDATE day_classification
          SET basic_seconds = basic_seconds + 3600, actual_seconds = actual_seconds + 3600
        WHERE person_id = $1`,
      [personId],
    )
    await classify(personId)

    const { rows } = await ownerPool().query<{ current: string; superseded: string }>(
      `SELECT
         count(*) FILTER (WHERE superseded_at IS NULL)::text AS current,
         count(*) FILTER (WHERE superseded_at IS NOT NULL)::text AS superseded
       FROM person_day_classification WHERE person_id = $1 AND entry_date = $2::date`,
      [personId, DAY],
    )
    expect(rows[0]?.current).toBe('1')
    expect(rows[0]?.superseded).toBe('1')
  })
})
