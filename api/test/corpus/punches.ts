import type { WriteContext } from '../../src/platform/db/repository.js'
import {
  createAttributionService,
  createCleaningEngine,
  createPairingService,
  createPayableService,
} from '../../src/operations/attendance/index.js'
import { createClassificationRunner } from '../../src/operations/classification/index.js'
import {
  PHOSPHATE_FINGERPRINT_IDS,
  PHOSPHATE_JULY_CELLS,
  TADAMON_FINGERPRINT_IDS,
  TRANSACTION_JULY,
} from '../fixtures/corpus/index.js'
import { seedOrgFixture } from '../fixtures/p1/index.js'
import { JULY, seedRosterCoverFixture } from '../fixtures/p2/index.js'
import { seedCorpusIdentitiesFixture, seedCorpusPunchesFixture } from '../fixtures/p3/index.js'
import { seedPayrollRuleLayer } from '../fixtures/p5/index.js'
import { ownerPool } from '../setup.js'
import type { CorpusEntity, CorpusUnit } from './harness.js'

/**
 * `api/test/corpus/punches.ts` — the seeding path for `07/transaction-fingerprint`,
 * the one corpus unit whose expected side is a MACHINE PRESENCE GRID (`D01`…`D31`)
 * rather than a salary sheet. The p5 month fixture's grid cannot build it: this
 * unit's `inputs.employees[]` carry no `hours_by_day`, so `loadInputs` seeds no
 * attendance and `diffClassification` reads a `day_classification` table nothing
 * wrote (656 `file=1` cells, every one a (d) row).
 *
 * THIS MODULE RUNS THE REAL PHASE-3/4 PIPELINE instead (spec §6.4 «re-run over
 * the fixture grids»; PD-409):
 *
 *   1. the phase-3 attendance rule layer (`seedPayrollRuleLayer`, which composes
 *      `seedAttendanceRuleLayer`) — templates, the system set and the cleaning
 *      windows the engine reads;
 *   2. the 37 BioTime identities (`seedCorpusIdentitiesFixture`, SITE-scoped per
 *      PD-133) and the roster cover the pairing-rate gate uses;
 *   3. the 1,560 committed punches (`seedCorpusPunchesFixture`) — the SAME
 *      `transaction-july.json` the phase-3 corpus fixtures load, never the unit's
 *      own flat `inputs.punches[]`;
 *   4. cleaning (`CleaningEngine.clean`) then pairing
 *      (`PairingService.pair(batchId, 'oldest_plausible')`) — exactly the phase-3
 *      gate's composition;
 *   5. attribution and payable (`AttributionService.attribute` →
 *      `PayableService.payable`) — station C/D, the only writers of
 *      `attendance_record.payable_seconds`, without which there is nothing for
 *      phase 4 to classify;
 *   6. the phase-4 classification run over the shared department-month
 *      (`createClassificationRunner().run`), the scoped run the batch import path
 *      uses rather than one run per record.
 *
 * THE JOIN KEY IS `inputs.employees[].employee_no` ↔ `TRANSACTION_JULY.employees[].biotime_id`
 * (the unit's `latin_name`/`arabic_name` cross-check the corpus employee's `name`).
 * `person_key` is the unit's workbook name («ناجح المعايطة»), NOT the identity's
 * badge; an employee with no BioTime id is a NOTE and its cells are (d).
 *
 * PRESENCE READING (PD-409 ruling 2; pinned here and in `hours-diff.ts`): the
 * classification gives `day_classification.actual_seconds`, so `Dnn = 1` when EITHER a
 * `day_classification` row for the person on that Amman date carries `actual_seconds > 0`
 * (the paired-shift half, credited to the shift's start day) OR a check-in punch
 * attributed to that person-day exists (the orphan-in half the pairing state machine
 * cannot represent). Both halves together are the machine's «any check-in that day».
 */

/** The unit's own employee block, as `inputs.json` writes it. */
type FingerprintEmployee = {
  person_key: string
  employee_no: number
  latin_name?: string
  arabic_name?: string | null
}

const HARNESS_CTX: WriteContext = {
  actorId: 'corpus-punches',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'corpus-punches',
}

export type FingerprintSeeding = {
  /** `person_key` → `person.id`, what `diffClassification` reads. */
  people: Record<string, string>
  /** The one `biotime_export` batch the 1,560 punches landed in. */
  batchId: string
  /** Rows the file PARSED (`import_batch.row_count`) — PD-128's 1,560. */
  parsedRows: number
  /** New natural keys (1,557) and the three byte-identical rejections. */
  inserted: number
  alreadyPresent: number
  /** Same-state duplicates the cleaner moved (45 — 48 file duplicates less the 3 refused). */
  duplicatesCollapsed: number
  /** Pairs the `oldest_plausible` machine formed. */
  pairsCreated: number
  /** Per-employee notes (a missing identity, a name cross-check miss). */
  notes: string[]
}

function normalizeName(value: string): string {
  return value.replace(/[\s,]+/g, ' ').trim()
}

/** `A B Male` → `A B`; the corpus header carries the trailing `,,Male` too. */
function latinStem(value: string | undefined): string {
  return normalizeName((value ?? '').replace(/\s*Male\s*$/i, ''))
}

/**
 * Seed `07/transaction-fingerprint` through the phase-3 corpus fixtures and run the
 * real cleaning → pairing → attribution → phase-4 classification chain. Read the
 * module header for the pipeline and the join key.
 */
export async function seedFingerprintUnit(
  unit: CorpusUnit,
  _entity: CorpusEntity,
): Promise<FingerprintSeeding> {
  const notes: string[] = []
  const people: Record<string, string> = {}

  // (1) The rule layer: cleaning windows AND every classification kind. This unit's
  // profile carries no rules of its own (spec §6.5 «—»), so the classification below
  // runs on the layer's defaults; `configureProfile` (called by the spec afterwards)
  // touches nothing the run already read.
  await seedPayrollRuleLayer()

  const org = await seedOrgFixture()
  const values = [...PHOSPHATE_FINGERPRINT_IDS, ...TADAMON_FINGERPRINT_IDS]

  // (2) The 37 BioTime identities, SITE-scoped (PD-133), on the org's open department so
  // the whole population is one department-month the classification run can price.
  const identities = await seedCorpusIdentitiesFixture({
    kind: 'biotime_id',
    values,
    scope: { siteId: org.siteId },
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
  })

  const contractIds: string[] = []
  for (const id of values) {
    const identity = identities.get(id)
    if (!identity) throw new Error(`seedFingerprintUnit: biotime_id ${id} seeded no identity`)
    if (identity.contractId === null) {
      throw new Error(`seedFingerprintUnit: biotime_id ${id} has no contract to cover`)
    }
    contractIds.push(identity.contractId)
  }

  // (2b) The roster cover the pairing-rate gate uses: one uniform 12 h cover over the
  // month, no rest weekdays (seedRosterCoverFixture's own default).
  await seedRosterCoverFixture({
    contractIds,
    period: JULY,
    hours: 12,
    siteId: org.siteId,
  })

  // (3) The 1,560 committed punches, pre-resolved to the seeded persons.
  const written = await seedCorpusPunchesFixture(TRANSACTION_JULY.punches, {
    siteId: org.siteId,
    personBy: (biotimeId) => identities.get(biotimeId)?.personId ?? null,
  })

  // (4) Cleaning then pairing — the phase-3 gate's own composition.
  const cleaning = createCleaningEngine()
  const cleaningSummary = await cleaning.clean(written.importBatchId)
  const pairing = createPairingService()
  const pairSummary = await pairing.pair(written.importBatchId, 'oldest_plausible')

  // (5) Station C/D over every pair that names a person. `punch_pair` is the pairing
  // engine's output; `attendance_record` is what phase 4 reads.
  const { rows: pairs } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM punch_pair
      WHERE import_batch_id = $1 AND person_id IS NOT NULL
      ORDER BY in_at`,
    [written.importBatchId],
  )
  const attribution = createAttributionService()
  const payable = createPayableService()
  for (const pair of pairs) {
    const outcome = await attribution.attribute(pair.id)
    if (outcome.outcome === 'attributed') await payable.payable(outcome.record_id)
  }

  // (6) The phase-4 classification: ONE scoped run over the shared department-month, the
  // shape the batch import path uses. This is what writes `day_classification`.
  const runner = createClassificationRunner()
  await runner.run(
    { scope: 'department', ref: org.openDepartmentId, period: JULY },
    HARNESS_CTX,
  )

  // (d) The join. `employee_no` is the BioTime id; `person_key` is the workbook name the
  // unit's `expected.cells` are keyed on. `latin_name` cross-checks the corpus header.
  const corpusById = new Map(TRANSACTION_JULY.employees.map((employee) => [employee.biotime_id, employee]))
  for (const employee of unit.inputs.employees as unknown as FingerprintEmployee[]) {
    const biotimeId = String(employee.employee_no)
    const identity = identities.get(biotimeId)
    if (identity === undefined) {
      notes.push(
        `employee_no ${biotimeId} (${employee.person_key}): no BioTime identity — its day cells are (d)`,
      )
      continue
    }
    const corpusEmployee = corpusById.get(biotimeId)
    const stem = latinStem(employee.latin_name)
    if (corpusEmployee && stem.length > 0 && !normalizeName(corpusEmployee.name).includes(stem)) {
      notes.push(
        `employee_no ${biotimeId} (${employee.person_key}): latin name ${JSON.stringify(employee.latin_name)} ` +
          `does not appear in the corpus header ${JSON.stringify(corpusEmployee.name)}`,
      )
    }
    people[employee.person_key] = identity.personId
  }

  return {
    people,
    batchId: written.importBatchId,
    parsedRows: TRANSACTION_JULY.punches.length,
    inserted: written.inserted,
    alreadyPresent: written.alreadyPresent,
    duplicatesCollapsed: cleaningSummary.duplicates_collapsed,
    pairsCreated: pairSummary.pairs_created,
    notes,
  }
}

export type PhosphatePairGuard = {
  total: number
  mismatches: number
  matched: number
  detail: string[]
}

/**
 * PD-129's 1,054-cell pairing ratio, read off `punch_pair` exactly as
 * `gates/p3/pairing-rate.spec.ts` computes it: the `entry_date` of every pair of the
 * 34 Phosphate ids, windowed to `TRANSACTION_JULY.window` (never a hand-typed July
 * literal, so the 40 August-dated punches stay out of July's cells), against
 * `phosphate-july-cells.json`'s `worked_days`. A seeding that paired 30 people or
 * attributes nothing fails here before the diff reports anything.
 */
export async function phosphatePairGuard(batchId: string): Promise<PhosphatePairGuard> {
  const { rows: pairs } = await ownerPool().query<{ person_id: string; entry_date: string }>(
    `SELECT DISTINCT person_id, entry_date::text AS entry_date
       FROM punch_pair
      WHERE import_batch_id = $1
        AND entry_date >= $2::date AND entry_date < $3::date`,
    [batchId, TRANSACTION_JULY.window.start, TRANSACTION_JULY.window.end],
  )
  const daysByPerson = new Map<string, Set<number>>()
  for (const row of pairs) {
    const days = daysByPerson.get(row.person_id) ?? new Set<number>()
    days.add(Number(row.entry_date.slice(8, 10)))
    daysByPerson.set(row.person_id, days)
  }
  // person_id → biotime_id, read from the resolved punches themselves rather than
  // re-derived from the fixture's join.
  const { rows: badgeRows } = await ownerPool().query<{ person_id: string; biotime_id: string }>(
    `SELECT DISTINCT person_id, raw_badge AS biotime_id
       FROM punch_event
      WHERE import_batch_id = $1 AND person_id IS NOT NULL`,
    [batchId],
  )
  const personOfBiotime = new Map(badgeRows.map((row) => [row.biotime_id, row.person_id]))

  let total = 0
  let mismatches = 0
  const detail: string[] = []
  for (const biotimeId of PHOSPHATE_FINGERPRINT_IDS) {
    const row = PHOSPHATE_JULY_CELLS.rows.find(
      (candidate) => candidate.index === PHOSPHATE_JULY_CELLS.biotime_id_to_row[biotimeId],
    )
    if (!row) {
      throw new Error(`phosphatePairGuard: biotime_id ${biotimeId} has no row in phosphate-july-cells`)
    }
    const personId = personOfBiotime.get(biotimeId)
    const paired = personId === undefined ? new Set<number>() : (daysByPerson.get(personId) ?? new Set<number>())
    const worked = new Set(row.worked_days)
    for (let day = 1; day <= row.days.length; day += 1) {
      total += 1
      if (worked.has(day) !== paired.has(day)) {
        mismatches += 1
        detail.push(`biotime_id ${biotimeId} day ${day} (sheet ${worked.has(day) ? 1 : 0}, paired ${paired.has(day) ? 1 : 0})`)
      }
    }
  }
  return { total, mismatches, matched: total - mismatches, detail }
}
