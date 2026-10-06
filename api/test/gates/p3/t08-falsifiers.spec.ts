import {
  Hours,
  gracePolicyParameters,
  roundingParameters,
  type TargetingSubject,
} from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import {
  createAlertsService,
  createAttributionService,
  createPayableService,
} from '../../../src/operations/attendance/index.js'
import { createResolver } from '../../../src/kernel/rules/index.js'
import { inTransaction } from '../../../src/platform/db/tx.js'
import { appPool } from '../../../src/platform/db/pool.js'
import { seedRuleTemplates, templateId } from '../../../db/seed/templates.js'
import { activateSeededRuleSet, seedDraftRuleSet, target } from '../../fixtures/p0/index.js'
import {
  defaultLegalEntityId,
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  seedAttendanceRecordFixture,
  seedAttendanceRuleLayer,
  seedImportBatchFixture,
  seedPunchEventsFixture,
  seedPunchPairFixture,
} from '../../fixtures/p3/index.js'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { ownerPool } from '../../setup.js'

/**
 * The orchestrator's own four falsifiers, owed before sub-wave C dispatches (PD-191,
 * ORCHESTRATION §2.5 A; `tasks.md` row P3-T08's own file list names this file). FAL-1,
 * FAL-2, FAL-5 and FAL-6 of PD-194/PD-201/PD-202/PD-199/PD-204 — FAL-3, FAL-4 and FAL-7 are
 * edits to landed files (B2, B3, B4), not new `it()`s here.
 *
 * Every fixture below copies the setup shape of the specs already in `P3-T08`'s cell —
 * `c7-rounding-is-a-choice.spec.ts` (`activateRounding`, `seedWitnessContract`),
 * `grace-vs-discretion.spec.ts` (`activateGraceAndRounding`, roster cover then a manual
 * from-to pair), `person-day-alerts.spec.ts` (`seedTwoContractWorld`, the 12 h + 13 h day)
 * and `attribution-chain.spec.ts` (punches → a pair → `attribute()`) — never their
 * constants, which would make a fixture unfalsifiable (ORCHESTRATION §2.5 A's own
 * distinction). `api/test/setup.ts`'s `beforeEach` truncates every business table before
 * EACH test (PD-147), so every `it()` below rebuilds its own small world.
 *
 * WHERE THE RED COMES FROM, ALL FOUR CASES. `createPayableService()` / `createAlertsService()`
 * / `createAttributionService()` (`records.factories.ts`) each throw `owedBy(<Service>,
 * 'P3-T08')` (`not-implemented.ts:11-13`) the INSTANT they are called — before the method on
 * the returned value is ever reached. Every `expect` above that call in each `it()` runs
 * today, for real, against real seeded rows, and is GREEN; every line after it documents the
 * FUTURE correct behaviour and is red only because of that one throw, never a `.toThrow()` or
 * a status code. None of the four calls an HTTP route — `AttributionService`, `PayableService`
 * and `AlertsService` have no controller in `spec.md` §4 (`index.ts:342-397`) — so no
 * `createTestApp()` and no tenancy probe applies here (ORCHESTRATION §2.5 A's sixth check is
 * N/A for this file; the by-id routes sub-wave C registers get their probes in
 * `tenancy-probe.spec.ts`, B4).
 *
 * THE SIX §2.5 A CHECKS, ONE LINE PER `it()`, BELOW EACH ONE'S OWN HEADER COMMENT: red for the
 * right reason (the `owedBy` throw, never a fixture error); reaches the writer (every row a
 * case asserts — `attendance_record.payable_seconds`, `attendance_adjustment` rows,
 * `review_queue_item.evidence`, the summed `device_seconds` — is left at its fixture DEFAULT
 * or is read back off the SUBJECT the fixture wrote, never pre-written as the OUTCOME); golden
 * not from the SUT (every number is `gate.md`/PD-cited, a PD-cited fixture constant via
 * `Hours.fromDecimalHours`, or this file's own arithmetic — FAL-5's `evidence.total_payable_
 * seconds`/`threshold_seconds` are pinned to `Hours.fromDecimalHours('25'/'24').seconds`,
 * never to `alert.total_seconds`/`alert.threshold_seconds`, which would compare the SUT to
 * itself); negative control reachable — HONESTLY STATED: like every assertion in this file
 * past its own `owedBy` throw, FAL-2's case (a), FAL-1's rollback-then-`appPool()` UPDATE
 * check and FAL-6's third `attribute()` call are WELL-FORMED and will run the day the
 * relevant service lands, exercising a real forbidden or accumulating path against the real
 * constraint — but none of them executes TODAY, because the throw fires first, exactly like
 * everything else below it; pins sourced (PD numbers on every describe block); tenancy probe
 * — N/A, no by-id route.
 */

/** This file's own arithmetic — never an implementation's (CONVENTIONS §5). Adds whole
 *  minutes to an `HH:MM(:SS)` clock string, wrapping within one day; every caller below
 *  stays hours from midnight, so the wrap is never exercised for real. */
function shiftClock(hhmmss: string, deltaMinutes: number): string {
  const parts = hhmmss.split(':').map(Number)
  const hour = parts[0] ?? 0
  const minute = parts[1] ?? 0
  const total = (((hour * 60 + minute + deltaMinutes) % (24 * 60)) + 24 * 60) % (24 * 60)
  const hh = Math.floor(total / 60)
  const mm = total % 60
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}

/** ISO-instant arithmetic, this file's own — never an implementation's (CONVENTIONS §5). */
function addSeconds(instant: string, seconds: number): string {
  return new Date(new Date(instant).getTime() + seconds * 1000).toISOString()
}

/** `resolve(kind, subject, date)`'s subject — only `legal_entity`, `tags` and `date` matter
 *  here, the same shape `grace-vs-discretion.spec.ts:186-188`'s own `subject()` uses. */
function subjectAt(entryDate: string): TargetingSubject {
  return { legal_entity: 'TAJWAL', tags: [], date: entryDate }
}

/** PD-138: no incumbent to supersede — a fresh minimal `system` set carrying only `rounding`,
 *  mirroring `c7-rounding-is-a-choice.spec.ts`'s own `activateRounding` (`setup.ts` truncates
 *  `rule_set` per test, PD-147). FAL-1 does not test rounding's own arithmetic — an exact
 *  multiple of every `ROUNDING_STEP_SECONDS` is chosen below. OD-6's default is already exact;
 *  the fixture also stays stable if an explicit supported mode is selected. It tests whether
 *  the layer PERSISTS what it computed. */
async function activateRoundingOnly(): Promise<void> {
  await seedRuleTemplates()
  const { id } = await seedDraftRuleSet({
    rules: [
      {
        kind: 'rounding',
        targeting: target('legal_entity', 'eq', 'TAJWAL'),
        scopeLevel: 0,
        templateId: templateId('rounding'),
        parameters: roundingParameters.parse({}),
      },
    ],
  })
  await activateSeededRuleSet(id)
}

/** PD-138: the same shape as `grace-vs-discretion.spec.ts:205-226`'s own
 *  `activateGraceAndRounding` — both rule kinds `PayableService` needs (spec.md:336),
 *  neither overridden, so a fresh minimal draft is authored and activated directly. */
async function activateGraceAndRounding(): Promise<void> {
  await seedRuleTemplates()
  const { id } = await seedDraftRuleSet({
    rules: [
      {
        kind: 'rounding',
        targeting: target('legal_entity', 'eq', 'TAJWAL'),
        scopeLevel: 0,
        templateId: templateId('rounding'),
        parameters: roundingParameters.parse({}),
      },
      {
        kind: 'grace_policy',
        targeting: target('legal_entity', 'eq', 'TAJWAL'),
        scopeLevel: 0,
        templateId: templateId('grace_policy'),
        parameters: gracePolicyParameters.parse({}),
      },
    ],
  })
  await activateSeededRuleSet(id)
}

/** PD-137/R-6: roster cover first, or every payable second is withheld to 0
 *  (`PayableOutOfRosterGate`) — mirrors `c7-rounding-is-a-choice.spec.ts`'s own
 *  `seedWitnessContract`. `hours` is passed through to `seedRosterCoverFixture`
 *  (`p2/index.ts:701-705`'s `COVER_SHIFT_BY_HOURS`, verified: `8 → officeId` at :345 /
 *  :702, `12 → dailyId` at :347 / :703), and the resulting `shiftTypeId` is handed back so
 *  a caller can read the shift's own window rather than hardcoding it (FAL-2). */
async function seedCoveredContract(
  period: string,
  hours: number,
): Promise<{ contractId: string; departmentId: string; shiftTypeId: string }> {
  const contract = await seedContractFixture()
  if (contract.departmentId === null) {
    throw new Error(
      't08-falsifiers fixture: seedContractFixture returned a NULL departmentId — ' +
        'seedOrgFixture always writes one, so this would be a fixture error, not a red test.',
    )
  }
  const cover = await seedRosterCoverFixture({ contractIds: [contract.id], period, hours })
  return { contractId: contract.id, departmentId: contract.departmentId, shiftTypeId: cover.shiftTypeId }
}

/** The shift's own `window_start`, read back rather than assumed (FAL-2's own instruction:
 *  never hardcode a `SHIFT_START_HOUR`). */
async function shiftWindowStart(shiftTypeId: string): Promise<string> {
  const { rows } = await ownerPool().query<{ window_start: string }>(
    'SELECT window_start::text FROM shift_type WHERE id = $1',
    [shiftTypeId],
  )
  const windowStart = rows[0]?.window_start
  if (!windowStart) {
    throw new Error(
      `t08-falsifiers fixture: no shift_type row for id ${shiftTypeId} — a fixture error, not a red test.`,
    )
  }
  return windowStart
}

type GraceAdjustmentRow = { id: string; from_seconds: number; to_seconds: number; rule_id: string | null }

/** Every `attendance_adjustment` row of kind `grace` on a record — the SUBJECT `payable()`
 *  is meant to write; this file never writes one itself (CONVENTIONS §5). */
async function graceAdjustmentsFor(recordId: string): Promise<GraceAdjustmentRow[]> {
  const { rows } = await ownerPool().query<GraceAdjustmentRow>(
    `SELECT id, from_seconds, to_seconds, rule_id
       FROM attendance_adjustment
      WHERE attendance_record_id = $1 AND kind = 'grace'`,
    [recordId],
  )
  return rows
}

type QueueEvidenceRow = { id: string; status: string; evidence: Record<string, unknown> }

/** `review_queue_item`, by id — the same plain read-back `attribution-chain.spec.ts`'s own
 *  `queueItemById` uses, never the service that would one day let a human act on it. */
async function queueItemEvidence(id: string): Promise<QueueEvidenceRow | undefined> {
  const { rows } = await ownerPool().query<QueueEvidenceRow>(
    'SELECT id, status, evidence FROM review_queue_item WHERE id = $1',
    [id],
  )
  return rows[0]
}

/** `person-day-alerts.spec.ts:166-195`'s own `seedTwoContractWorld`, replicated rather than
 *  imported (each gate file owns its fixtures) — one person, two contracts differing only by
 *  job title (`employment_contract_no_same_post_overlap`, `0103:178-183`), one roster covering
 *  both. */
async function seedTwoContractWorld(): Promise<{
  personId: string
  departmentId: string
  contractAId: string
  contractBId: string
}> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const person = await seedPersonFixture()
  const contractA = await seedContractFixture({
    n: 1,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
  })
  const contractB = await seedContractFixture({
    n: 2,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[1],
  })
  await seedRosterCoverFixture({
    contractIds: [contractA.id, contractB.id],
    period: '2026-08',
    hours: 8,
  })
  return {
    personId: person.id,
    departmentId: org.openDepartmentId,
    contractAId: contractA.id,
    contractBId: contractB.id,
  }
}

describe('t08-falsifiers.spec.ts — the orchestrator\'s own falsifiers, owed before sub-wave C (PD-191, PD-194, PD-201, PD-202, PD-199, PD-204)', () => {
  describe('FAL-1 (PD-194) — payable() persists payable_seconds and resets the recompute flag', () => {
    it('the fixture leaves payable_seconds at 0 (the SUBJECT); payable() must write it, in the same transaction, and reset the GUC — RED, P3-T08 owes PayableService', async () => {
      await activateRoundingOnly()
      const period = '2026-08'
      const entryDate = '2026-08-14'
      const NONZERO_SECONDS = 8 * 3_600 // an exact multiple of every ROUNDING_STEP_SECONDS

      const { contractId, departmentId } = await seedCoveredContract(period, 8)
      const record = await seedAttendanceRecordFixture({
        employmentContractId: contractId,
        departmentId,
        entryDate,
        deviceSeconds: NONZERO_SECONDS,
        // payableSeconds LEFT AT ITS DEFAULT (0) — the fixture creates the SUBJECT, never the
        // OUTCOME this test is about (CONVENTIONS §5; ORCHESTRATION §2.5 A).
      })
      expect(
        record.outOfRoster,
        'PD-137 — an out-of-roster record withholds every second and this case would prove nothing',
      ).toBe(false)
      expect(record.payableSeconds, 'the fixture wrote nothing here — PayableService is the writer').toBe(0)

      // M2 (review): a plain "read it back inside the same transaction" does NOT prove the
      // write happened INSIDE the caller's own transaction — an implementation that opens
      // and commits its OWN transaction passes the same reads. So this deliberately ROLLS
      // BACK the outer transaction (a sentinel thrown out of inTransaction's callback, never
      // let escape past this block) and then asserts, from a FRESH ownerPool() query outside
      // any transaction, that payable_seconds is back at 0 — which can only be true if the
      // write lived inside the transaction this test rolled back.
      const ROLLBACK_SENTINEL = new Error(
        't08-falsifiers FAL-1: deliberate rollback to prove same-transaction persistence',
      )
      let capturedGuc: string | null = null

      // THE RED (PD-194): createPayableService() throws owedBy('PayableService', 'P3-T08')
      // the instant it is called, before recordId is ever read. Everything below documents
      // the FUTURE correct behaviour and never runs today.
      try {
        await inTransaction(async (tx) => {
          const trace = await createPayableService().payable(record.id)

          const { rows } = await tx.query<{ payable_seconds: number }>(
            'SELECT payable_seconds FROM attendance_record WHERE id = $1',
            [record.id],
          )
          expect(
            rows[0]?.payable_seconds,
            'PD-194 — persisted in the SAME transaction the caller opened',
          ).toBe(trace.payable_seconds.seconds)
          expect(rows[0]?.payable_seconds, 'the whole point of NONZERO_SECONDS').not.toBe(0)

          const { rows: guc } = await tx.query<{ v: string | null }>(
            `SELECT current_setting('tajwal.payable_recompute', true) AS v`,
          )
          capturedGuc = guc[0]?.v ?? null
          expect(
            capturedGuc === 'off' || capturedGuc === null || capturedGuc === '',
            "PD-194 — the finally is load-bearing: SET LOCAL must leave 'off' (or unset), " +
              "never 'on', or 0301:341-346's leak comes back — got " + JSON.stringify(capturedGuc),
          ).toBe(true)

          throw ROLLBACK_SENTINEL
        })
      } catch (error) {
        if (error !== ROLLBACK_SENTINEL) throw error
      }

      const { rows: afterRollback } = await ownerPool().query<{ payable_seconds: number }>(
        'SELECT payable_seconds FROM attendance_record WHERE id = $1',
        [record.id],
      )
      expect(
        afterRollback[0]?.payable_seconds,
        'PD-194 — the write lived INSIDE the outer transaction: rolling it back undoes it. An ' +
          'implementation that opened and committed its own transaction would leave this non-zero',
      ).toBe(0)

      // As the APP role: 0301:366-371's UPDATE branch fires whenever `NEW.payable_seconds IS
      // DISTINCT FROM OLD.payable_seconds`, whatever the old value was (the INSERT branch,
      // :359-364, is the one narrowed to a nonzero attempt) — so the rolled-back record above
      // (back at 0) is not a special case here. 0301:353-379's guard refuses a direct write
      // that does not go through the layer.
      await expect(
        appPool().query(
          'UPDATE attendance_record SET payable_seconds = payable_seconds + 1 WHERE id = $1',
          [record.id],
        ),
        'attendance_payable_only_by_layer (0301:353-379) — SQLSTATE 23001, PD-151',
      ).rejects.toMatchObject({ code: '23001' })
    })
  })

  describe('FAL-2 (PD-201/PD-202) — grace is written only when late-within-grace, and only once', () => {
    it('before window_start: no grace row; 5 minutes past it: exactly one, idempotent on a second call — RED, P3-T08 owes PayableService', async () => {
      await activateGraceAndRounding()
      const period = '2026-08'
      const entryDateEarly = '2026-08-12'
      const entryDateLate = '2026-08-13'
      const NOMINAL_SHIFT_SECONDS = 12 * 3_600
      const LATE_MINUTES = 5

      // M3 (review): `hours: 12` → `dailyId` (`p2/index.ts:701-705`'s `COVER_SHIFT_BY_HOURS`),
      // never the default `officeId`/07:00 — a service that hardcoded `SHIFT_START_HOUR = 7`
      // would otherwise pass by accident. `windowStart` is read back off THIS shift, never
      // assumed from either shift's own literal.
      const { contractId, departmentId, shiftTypeId } = await seedCoveredContract(period, 12)
      const windowStart = await shiftWindowStart(shiftTypeId)

      const graceResolution = await createResolver().resolve(
        'grace_policy',
        subjectAt(entryDateLate),
        entryDateLate,
      )
      const graceParams = gracePolicyParameters.parse(graceResolution.parameters)
      expect(
        LATE_MINUTES,
        'this case only means something if 5 minutes is inside the RESOLVED grace window',
      ).toBeLessThanOrEqual(graceParams.lateness_grace_minutes)

      const earlyInAt = ammanInstant(entryDateEarly, shiftClock(windowStart, -10))
      const lateInAt = ammanInstant(entryDateLate, shiftClock(windowStart, LATE_MINUTES))

      // Case (a): in_at BEFORE window_start.
      const recordEarly = await seedAttendanceRecordFixture({
        employmentContractId: contractId,
        departmentId,
        entryDate: entryDateEarly,
        deviceSeconds: NOMINAL_SHIFT_SECONDS,
        segments: [{ inAt: earlyInAt, outAt: addSeconds(earlyInAt, NOMINAL_SHIFT_SECONDS), origin: 'supervisor_typed' }],
      })
      expect(recordEarly.outOfRoster).toBe(false)

      // Case (b): in_at inside the resolved grace window.
      const recordLate = await seedAttendanceRecordFixture({
        employmentContractId: contractId,
        departmentId,
        entryDate: entryDateLate,
        deviceSeconds: NOMINAL_SHIFT_SECONDS,
        segments: [{ inAt: lateInAt, outAt: addSeconds(lateInAt, NOMINAL_SHIFT_SECONDS), origin: 'supervisor_typed' }],
      })
      expect(recordLate.outOfRoster).toBe(false)

      // THE RED (PD-201/PD-202): createPayableService() throws the instant it is called.
      // Everything below documents the FUTURE correct behaviour and never runs today.
      await createPayableService().payable(recordEarly.id)
      const earlyGrace = await graceAdjustmentsFor(recordEarly.id)
      expect(earlyGrace, 'in_at is before window_start — zero grace rows, ever').toHaveLength(0)

      await createPayableService().payable(recordLate.id)
      const lateGrace = await graceAdjustmentsFor(recordLate.id)
      expect(
        lateGrace,
        'in_at is 5 minutes past window_start, inside the resolved grace window — exactly one row',
      ).toHaveLength(1)
      expect(
        lateGrace[0]?.from_seconds,
        "attendance_adjustment_grace_adds_nothing (0301:191-192) — grace adds no hours",
      ).toBe(lateGrace[0]?.to_seconds)
      expect(
        lateGrace[0]?.rule_id,
        "record.ts:513-515 — the operator's next question is always \"says who\"",
      ).toBe(graceResolution.rule.id)

      // Case (c): a SECOND call on the same record must not duplicate the row — the partial
      // UNIQUE INDEX (0301:206-208) plus ON CONFLICT DO NOTHING (PD-201) is what makes this so.
      await createPayableService().payable(recordLate.id)
      const lateGraceAgain = await graceAdjustmentsFor(recordLate.id)
      expect(lateGraceAgain, 'idempotent — still exactly one grace row after a second call').toHaveLength(1)
    })
  })

  describe('FAL-5 (PD-199) — the person-day alert carries its own evidence, and a second call reuses the same item', () => {
    it("evidence.total_payable_seconds/threshold_seconds/contributions match the alert; a second personDay() call reuses the item's id — RED, P3-T08 owes AlertsService", async () => {
      await seedAttendanceRuleLayer()
      const world = await seedTwoContractWorld()
      const entryDate = '2026-08-17'

      const twelve = Hours.fromDecimalHours('12')
      const thirteen = Hours.fromDecimalHours('13')
      const recordA = await seedAttendanceRecordFixture({
        employmentContractId: world.contractAId,
        departmentId: world.departmentId,
        entryDate,
        deviceSeconds: twelve.seconds,
        payableSeconds: twelve.seconds,
      })
      const recordB = await seedAttendanceRecordFixture({
        employmentContractId: world.contractBId,
        departmentId: world.departmentId,
        entryDate,
        deviceSeconds: thirteen.seconds,
        payableSeconds: thirteen.seconds,
      })
      expect(recordA.outOfRoster).toBe(false)
      expect(recordB.outOfRoster).toBe(false)

      // THE RED (person-day-alerts.spec.ts's own reason): createAlertsService() throws the
      // instant it is called. Everything below documents the FUTURE correct behaviour.
      const alertsService = createAlertsService()
      const legalEntityId = await defaultLegalEntityId()
      const alerts = await alertsService.personDay(world.personId, entryDate, legalEntityId)
      const alert = alerts.find((candidate) => candidate.kind === 'over_24h_person_day')
      expect(alert, 'no over_24h_person_day alert for a 25 h day').toBeDefined()
      if (!alert) throw new Error('unreachable — asserted defined above')
      expect(alert.review_queue_item_id, 'a queue item was raised beside the flag').not.toBeNull()
      const itemId = alert.review_queue_item_id
      if (!itemId) throw new Error('unreachable — asserted non-null above')

      const item = await queueItemEvidence(itemId)
      if (!item) throw new Error('personDay() must write the review_queue_item itself')
      // S2 (review): pinned to the fixture's OWN constants (12 h + 13 h = 25 h; the
      // over_24h_person_day threshold is 24 h — gate.md:57), never to `alert.total_seconds`/
      // `alert.threshold_seconds` — comparing the evidence to the alert's own fields would be
      // comparing the SUT to itself and could not catch either one being wrong the same way.
      expect(item.evidence.total_payable_seconds, 'PD-199').toBe(Hours.fromDecimalHours('25').seconds)
      expect(item.evidence.threshold_seconds, 'PD-199').toBe(Hours.fromDecimalHours('24').seconds)
      const contributions = item.evidence.contributions
      expect(Array.isArray(contributions), 'PD-199 — evidence.contributions is an array').toBe(true)
      const contributionRows = (contributions ?? []) as ReadonlyArray<{ attendance_record_id?: string }>
      expect(contributionRows, 'PD-199 — one entry per contributing record').toHaveLength(2)
      expect(
        contributionRows.map((c) => c.attendance_record_id).toSorted(),
        'both the 12 h and the 13 h row are named',
      ).toEqual([recordA.id, recordB.id].toSorted())

      // A SECOND call must reuse the same item, never mint a second one (PD-199's "id trap":
      // raiseQueueItems is ON CONFLICT ... DO NOTHING with no RETURNING, so the id must come
      // back from a SELECT, not the INSERT).
      const secondAlerts = await alertsService.personDay(world.personId, entryDate, legalEntityId)
      const secondAlert = secondAlerts.find((candidate) => candidate.kind === 'over_24h_person_day')
      expect(secondAlert, 'the second call must still answer with the alert').toBeDefined()
      if (!secondAlert) throw new Error('unreachable — asserted defined above')
      expect(secondAlert.review_queue_item_id, 'PD-199 — the id trap').toBe(alert.review_queue_item_id)
      expect(secondAlert.review_queue_item_id).not.toBeNull()

      const { rows: openRows } = await ownerPool().query<{ count: string }>(
        `SELECT count(*)::text AS count
           FROM review_queue_item
          WHERE kind = 'over_24h_person_day' AND status = 'open' AND person_id = $1`,
        [world.personId],
      )
      expect(Number(openRows[0]?.count ?? '0'), 'exactly ONE open row for this kind').toBe(1)
    })
  })

  describe("FAL-6 (PD-204's surviving half) — device_seconds is the Σ of the day's pairs, never the single pair just attributed", () => {
    it('two shifts on one entry day attribute to the same sole contract; the record carries the SUM, on one row — RED, P3-T08 owes AttributionService', async () => {
      const entryDate = '2026-08-18'

      // A sole active contract, no work code, no roster: step 3 ('sole_active_contract',
      // attribution-chain.spec.ts's STEP 3 shape) resolves both pairs to the same contract
      // deterministically — this case is about the SUM, never about which step answers.
      const contract = await seedContractFixture()
      if (contract.departmentId === null) {
        throw new Error(
          't08-falsifiers FAL-6 fixture: seedContractFixture returned a NULL departmentId — a ' +
            'fixture error, not a red test.',
        )
      }
      const batch = await seedImportBatchFixture({ siteId: contract.siteId })

      const morningIn = ammanInstant(entryDate, '06:00')
      const morningOut = ammanInstant(entryDate, '10:00')
      const eveningIn = ammanInstant(entryDate, '12:00')
      const eveningOut = ammanInstant(entryDate, '18:00')

      const { events: morningEvents } = await seedPunchEventsFixture(
        batch.id,
        [
          {
            deviceSerial: 'FAL6-DEV',
            rawBadge: 'FAL6-BADGE',
            punchedAt: morningIn,
            punchState: 'check_in',
            entryDateProvisional: entryDate,
            personId: contract.personId,
            resolutionStatus: 'resolved',
          },
          {
            deviceSerial: 'FAL6-DEV',
            rawBadge: 'FAL6-BADGE',
            punchedAt: morningOut,
            punchState: 'check_out',
            entryDateProvisional: entryDate,
            personId: contract.personId,
            resolutionStatus: 'resolved',
          },
        ],
        { deviceSiteId: contract.siteId },
      )
      const [morningInPunch, morningOutPunch] = morningEvents
      if (!morningInPunch || !morningOutPunch) {
        throw new Error(
          'FAL-6 beforeEach: seedPunchEventsFixture did not return the morning pair\'s punches',
        )
      }

      const { events: eveningEvents } = await seedPunchEventsFixture(
        batch.id,
        [
          {
            deviceSerial: 'FAL6-DEV',
            rawBadge: 'FAL6-BADGE',
            punchedAt: eveningIn,
            punchState: 'check_in',
            entryDateProvisional: entryDate,
            personId: contract.personId,
            resolutionStatus: 'resolved',
          },
          {
            deviceSerial: 'FAL6-DEV',
            rawBadge: 'FAL6-BADGE',
            punchedAt: eveningOut,
            punchState: 'check_out',
            entryDateProvisional: entryDate,
            personId: contract.personId,
            resolutionStatus: 'resolved',
          },
        ],
        { deviceSiteId: contract.siteId },
      )
      const [eveningInPunch, eveningOutPunch] = eveningEvents
      if (!eveningInPunch || !eveningOutPunch) {
        throw new Error(
          'FAL-6 beforeEach: seedPunchEventsFixture did not return the evening pair\'s punches',
        )
      }

      const morningPair = await seedPunchPairFixture({
        inEventId: morningInPunch.id,
        inEventPunchedAt: morningInPunch.punchedAt,
        outEventId: morningOutPunch.id,
        outEventPunchedAt: morningOutPunch.punchedAt,
        inAt: morningIn,
        outAt: morningOut,
        entryDate,
        personId: contract.personId,
        importBatchId: batch.id,
      })
      const eveningPair = await seedPunchPairFixture({
        inEventId: eveningInPunch.id,
        inEventPunchedAt: eveningInPunch.punchedAt,
        outEventId: eveningOutPunch.id,
        outEventPunchedAt: eveningOutPunch.punchedAt,
        inAt: eveningIn,
        outAt: eveningOut,
        entryDate,
        personId: contract.personId,
        importBatchId: batch.id,
      })
      expect(morningPair.duration_seconds, '06:00–10:00').toBe(4 * 3_600)
      expect(eveningPair.duration_seconds, '12:00–18:00').toBe(6 * 3_600)

      // THE RED (attribution-chain.spec.ts's own reason): createAttributionService() throws
      // owedBy('AttributionService', 'P3-T08') the instant it is called.
      const service = createAttributionService()
      const first = await service.attribute(morningPair.id)
      expect(first.outcome).toBe('attributed')
      if (first.outcome !== 'attributed') throw new Error('expected an attributed outcome')

      const second = await service.attribute(eveningPair.id)
      expect(second.outcome).toBe('attributed')
      if (second.outcome !== 'attributed') throw new Error('expected an attributed outcome')
      expect(second.employment_contract_id, 'both pairs attribute to the same sole contract').toBe(
        first.employment_contract_id,
      )
      expect(
        second.record_id,
        "PD-204 — one record on the key, recomputed, never a second row",
      ).toBe(first.record_id)

      const { rows } = await ownerPool().query<{ device_seconds: number }>(
        `SELECT device_seconds
           FROM attendance_record
          WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date`,
        [contract.personId, contract.id, entryDate],
      )
      expect(rows, 'ONE attendance_record on the key, never two').toHaveLength(1)
      const expectedSum = (morningPair.duration_seconds ?? 0) + (eveningPair.duration_seconds ?? 0)
      expect(
        rows[0]?.device_seconds,
        "PD-204 — Σ of the day's pairs, never the single pair just attributed",
      ).toBe(expectedSum)

      // S1 (review): a THIRD call, re-attributing the SAME morning pair. An
      // accumulate-on-each-call implementation (base + this pair's seconds, rather than a
      // real Σ over the key's distinct pairs) would move the total to
      // expectedSum + morningPair.duration_seconds here; the correct answer is unchanged.
      const third = await service.attribute(morningPair.id)
      expect(third.outcome).toBe('attributed')
      if (third.outcome !== 'attributed') throw new Error('expected an attributed outcome')
      expect(third.record_id, 'still the same one record').toBe(first.record_id)

      const { rows: afterThird } = await ownerPool().query<{ device_seconds: number }>(
        `SELECT device_seconds
           FROM attendance_record
          WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date`,
        [contract.personId, contract.id, entryDate],
      )
      expect(afterThird, 'still ONE row after the third call').toHaveLength(1)
      expect(
        afterThird[0]?.device_seconds,
        'a third re-attribution of an already-attributed pair must not accumulate — still the ' +
          'Σ of the two DISTINCT pairs, never three',
      ).toBe(expectedSum)
    })
  })
})
