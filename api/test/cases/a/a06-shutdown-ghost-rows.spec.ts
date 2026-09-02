import type {
  AttendanceType,
  CreateMobilizationBatchInput,
  MobilizationRow,
} from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  A6_BATCH_ROWS,
  A6_DUPLICATE_VARIANTS,
  A6_TRUE_PERSONS,
} from '../../../db/seed/p1/witnesses.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createMergeService } from '../../../src/kernel/identity/index.js'
import { createMobilizationService } from '../../../src/kernel/identity/onboarding/index.js'
import { fixtureId } from '../../fixtures/p0/index.js'
import {
  defaultLegalEntityId,
  mobilizationBatchFixture,
  type MobilizationBatchFixture,
} from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Case A6 — «كشف المباشرات» at bulk scale, gate.md §2 row `a06-shutdown-ghost-rows.spec.ts`:
 *
 *   "a 456-row mobilization batch preview yields 452 `new_person` + 4 `duplicate_candidate`
 *    (national id equal, name spelled differently); commit creates 452 persons and leaves 4
 *    rows uncommitted with the candidate id; the scanner then lists the 4 as `pending` with
 *    `matched_on = [national_id]`"
 *
 * The corpus (requirements §10 A6; `analysis/excel-05-analysis.md`, the Shutdown workbook):
 * the shutdown sheet went in as 456 rows and the site held 452 men. The four extras were the
 * same four men under a second spelling of their names. Nothing caught them at import. They
 * were found by hand MONTHS later, in an advances aggregation, by which time eleven other
 * spelling pairs had already been merged by somebody reading names off a screen — so four
 * men had two files each, two of everything hanging off those files, and the aggregation
 * that finally exposed them was about money.
 *
 * Three properties, and the whole case is the difference between them:
 *
 *   **The preview counts before anything is written.** 452 + 4 = 456 and the four are named
 *   in the preview the operator actually looks at. A bulk import that reports "456 rows
 *   imported" is the system that produced this corpus.
 *
 *   **The four are decided by the NATIONAL ID and never by the name** (INV-8). Each of the
 *   four rows carries the national id of a man already in the population and his name spelled
 *   differently — «محمد العبد الله ٣» against «محمد عبدالله ٣». The name is the annotation a
 *   human reads; the id is the evidence the machine is allowed to act on. `matched_on` has
 *   two members (`MOBILIZATION_MATCH_KEYS`) and neither is a name.
 *
 *   **A duplicate is presented, never resolved.** Commit writes the 452 and leaves the four
 *   sitting on the batch with their `candidate_person_id`, for a human to settle in E-5. A
 *   machine may present evidence; it may not reach a verdict.
 *
 * RED because `createMobilizationService()` and `createMergeService()` throw — "P1-T10 has
 * not run" and "P1-T08 has not run". The world these cases run against is real: the four
 * colliding men and the 456-row sheet come from `mobilizationBatchFixture()`, which seeds
 * them the way `pnpm db:seed` does.
 *
 * A note on the sheet: the fixture stores the batch already previewed, so its rows are the
 * corpus shape. These cases re-SUBMIT those rows through `create()` rather than reading the
 * fixture's stored preview back, because the property under test is that the SERVER decides
 * an outcome. A test that read the fixture's own `outcome` column would prove the fixture
 * can write a column.
 */

/**
 * The business date the 60-day backdate window (`MOBILIZATION_MAX_BACKDATE_DAYS`) is measured
 * from. The fixture's rows start on the org's `valid_from` (2026-01-01), so a February as-of
 * keeps every row inside the window and no row becomes `invalid` for age — which would move
 * a count this case is about.
 */
const AS_OF = '2026-02-01'

const OPERATOR = 'a6-shutdown-operator'

/** The shutdown crew is daily labour; commit denominates the row's rate per day (§2.4). */
const ATTENDANCE: AttendanceType = 'يوميات'

/** Counts arrive from pg as STRINGS (`platform/db` keeps NUMERIC and INT8 unparsed). */
async function countOf(sql: string, values: readonly unknown[] = []): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(sql, [...values])
  return Number(rows[0]?.count ?? '0')
}

/**
 * A context wide enough to see the whole estate. These cases are not about authorisation —
 * `authz/matrix.spec.ts` owns that — so the scope is the legal entity and the assertions are
 * about counts, not about who may see them.
 */
async function estateContext(): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: fixtureId('ACTRA6', 1),
      realm: 'staff',
      roles: ['hr'],
      permissions: ['identity.person.read', 'identity.merge.execute'],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf: AS_OF,
  }
}

/**
 * The 456 rows as an operator pastes them: the fixture's sheet, read back out of
 * `mobilization_row` WITHOUT its outcome. `outcome`, `matched_on` and `candidate_person_id`
 * are deliberately not carried over — a client that sends them is sending an opinion, and
 * the preview is not an opinion (`mobilizationRowPreviewSchema`).
 */
async function sheetOf(batch: MobilizationBatchFixture): Promise<CreateMobilizationBatchInput> {
  const { rows } = await ownerPool().query<{
    row_no: number
    name_ar: string
    national_id: string | null
    job_title_id: string | null
    grade_id: string | null
    daily_rate: string | null
    start_date: string
  }>(
    `SELECT row_no, name_ar, national_id, job_title_id, grade_id, daily_rate,
            to_char(start_date, 'YYYY-MM-DD') AS start_date
       FROM mobilization_row
      WHERE batch_id = $1
      ORDER BY row_no`,
    [batch.batchId],
  )

  const sheet: MobilizationRow[] = rows.map((row) => ({
    row_no: row.row_no,
    name_ar: row.name_ar,
    national_id: row.national_id,
    id_or_passport: null,
    job_title_id: row.job_title_id,
    grade_id: row.grade_id,
    daily_rate: row.daily_rate,
    start_date: row.start_date,
    readiness: { medical: false, safety: false, equipment: false },
    notes: null,
  }))

  // If this ever fires, the fixture stopped being case A6 and every count below is about
  // some other sheet — a failure worth naming here rather than reading off a count of 455.
  expect(sheet, 'the A6 sheet is 456 rows').toHaveLength(A6_BATCH_ROWS)

  return {
    site_id: batch.siteId,
    work_package_id: batch.workPackageId,
    department_id: batch.departmentId,
    attendance_type: ATTENDANCE,
    rows: sheet,
  }
}

describe('A6 · 456 rows, 452 men, four spellings', () => {
  let batch: MobilizationBatchFixture

  beforeEach(async () => {
    // Seeded per TEST, not per file: `setup.ts` truncates in a `beforeEach`, so a world
    // built in `beforeAll` would be gone before the first `it` ran.
    batch = await mobilizationBatchFixture()
  })

  it('previews 452 new people and four duplicate candidates', async () => {
    const preview = await createMobilizationService().create(await sheetOf(batch), OPERATOR, AS_OF)

    // The corpus arithmetic, and the reason the preview exists at all: the operator has to
    // be told 452 before anything is written, not 456 afterwards.
    expect(preview.total_row_count).toBe(A6_BATCH_ROWS)
    expect(preview.counts.new_person).toBe(A6_TRUE_PERSONS)
    expect(preview.counts.duplicate_candidate).toBe(A6_DUPLICATE_VARIANTS)
    // Nothing is `matched_existing` here, and the distinction is the case. A row whose id
    // matches a man already on the books, under HIS spelling, is a second contract for one
    // man. These four carry his id under ANOTHER spelling, which is either a duplicate file
    // or a mistyped id — the machine cannot tell which, so it presents the pair and stops.
    expect(preview.counts.matched_existing).toBe(0)
    // Every row is well formed: same site, same title, same start date, inside the 60-day
    // window. A count of `invalid` above zero would mean these numbers are about something
    // else, and the arithmetic 452 + 4 = 456 would still «work».
    expect(preview.counts.invalid).toBe(0)

    expect(preview.status).toBe('previewed')
    expect(preview.preview_hash.length, 'the operator gets a receipt to commit with')
      .toBeGreaterThanOrEqual(16)
  })

  it('decides the four by national id and names the man each one collides with', async () => {
    const preview = await createMobilizationService().create(await sheetOf(batch), OPERATOR, AS_OF)
    const flagged = preview.rows.filter((row) => row.outcome === 'duplicate_candidate')

    expect(flagged).toHaveLength(A6_DUPLICATE_VARIANTS)
    for (const row of flagged) {
      // INV-8, at the row: the reason a duplicate was proposed is an ID KEY, never a name.
      // «محمد العبد الله» and «محمد عبدالله» are the same man; سامي العموش written twice is
      // two men (A5). A system that scored on spelling gets exactly one of those right.
      expect(row.matched_on, 'a name decides nothing in either direction').toBe('national_id')
      // The row is EVIDENCE, so it names the file it collides with — that link is what E-5
      // opens on, and without it the operator is told "duplicate" and left to search.
      expect(batch.existingPersonIds).toContain(row.candidate_person_id)
      // Nothing was created for it: `person_id` is what commit fills in, and this row will
      // not be committed.
      expect(row.person_id).toBeNull()
    }

    // Four rows, four DIFFERENT men — not one man flagged four times, which is what a
    // scanner keyed on the most common name in the sheet would produce.
    const collidedWith = new Set(flagged.map((row) => row.candidate_person_id))
    expect(collidedWith.size).toBe(A6_DUPLICATE_VARIANTS)

    // …and the other 452 name nobody, because nothing matched them.
    for (const row of preview.rows.filter((row) => row.outcome === 'new_person')) {
      expect(row.matched_on).toBeNull()
      expect(row.candidate_person_id).toBeNull()
    }
  })

  it('commits 452 persons and leaves the four rows uncommitted', async () => {
    const service = createMobilizationService()
    const preview = await service.create(await sheetOf(batch), OPERATOR, AS_OF)
    const before = await countOf('SELECT count(*)::text AS count FROM person')

    const result = await service.commit(
      preview.batch_id,
      { preview_hash: preview.preview_hash },
      OPERATOR,
    )

    // Commit applies EXACTLY what was previewed (CONVENTIONS §4), so its counts are the
    // preview's counts and not a fresh opinion about the same rows.
    expect(result.counts).toEqual(preview.counts)
    expect(result.total_row_count).toBe(A6_BATCH_ROWS)
    expect(result.rows.filter((row) => row.committed)).toHaveLength(A6_TRUE_PERSONS)

    const after = await countOf('SELECT count(*)::text AS count FROM person')
    expect(after - before, '452 men arrived, not 456').toBe(A6_TRUE_PERSONS)
    // Spec §2.4: a mobilized man enters at `probation`, like every other person this system
    // creates for somebody else — HR approval, not a bulk paste, is what makes him active.
    expect(
      await countOf("SELECT count(*)::text AS count FROM person WHERE status = 'probation'"),
    ).toBe(A6_TRUE_PERSONS)
    expect(
      await countOf('SELECT count(*)::text AS count FROM employment_contract WHERE site_id = $1', [
        batch.siteId,
      ]),
    ).toBe(A6_TRUE_PERSONS)

    // The four that were NOT written. `committed: false` is the whole of the improvement
    // over the corpus: the shutdown import had no way to say "I am not going to do this
    // one", so it did all 456 and told nobody.
    const held = result.rows.filter((row) => !row.committed)
    expect(held).toHaveLength(A6_DUPLICATE_VARIANTS)
    for (const row of held) {
      expect(row.outcome).toBe('duplicate_candidate')
      expect(row.person_id, 'nothing was created for a row a human has not settled').toBeNull()
      expect(row.contract_id).toBeNull()
    }

    // …and they are still on the batch afterwards, carrying the link. A row that vanished on
    // commit is a duplicate nobody will ever be shown again.
    const { rows: parked } = await ownerPool().query<{
      candidate_person_id: string | null
      person_id: string | null
      contract_id: string | null
    }>(
      `SELECT candidate_person_id, person_id, contract_id
         FROM mobilization_row
        WHERE batch_id = $1 AND outcome = 'duplicate_candidate'
        ORDER BY row_no`,
      [preview.batch_id],
    )
    expect(parked).toHaveLength(A6_DUPLICATE_VARIANTS)
    for (const row of parked) {
      expect(batch.existingPersonIds).toContain(row.candidate_person_id)
      expect(row.person_id).toBeNull()
      expect(row.contract_id).toBeNull()
    }
  })

  it('leaves the four in the merge queue, pending, matched on the national id', async () => {
    const mobilization = createMobilizationService()
    const preview = await mobilization.create(await sheetOf(batch), OPERATOR, AS_OF)
    await mobilization.commit(preview.batch_id, { preview_hash: preview.preview_hash }, OPERATOR)

    const ctx = await estateContext()
    const merge = createMergeService()
    const report = await merge.scan(ctx)

    // `scanned` is reported so that an empty queue reads as «لا يوجد تطابق» and not as a job
    // that never ran — which, over a population of 456, is the difference the corpus turns on.
    expect(report.scanned, 'a scan that examined nothing is not a scan').toBeGreaterThan(0)
    expect(report.created).toBe(A6_DUPLICATE_VARIANTS)

    const pending = await merge.candidates({ status: 'pending', limit: 50, offset: 0 }, ctx)
    expect(pending.total_row_count).toBe(A6_DUPLICATE_VARIANTS)
    expect(pending.rows).toHaveLength(A6_DUPLICATE_VARIANTS)

    for (const candidate of pending.rows) {
      // `merge_candidate_matched_on_is_evidence` (0103) refuses the value `name` at the
      // schema, so a scorer that used spelling could not even write down its reason. This
      // asserts the other half: the reason it DOES write down is the national id, alone —
      // a candidate carrying two signals here would mean the scorer found something the
      // case is not about and the score stopped being 0.60.
      expect(candidate.matched_on).toEqual(['national_id'])
      expect(candidate.status).toBe('pending')
      expect(candidate.person_a_id).not.toBe(candidate.person_b_id)
    }

    // One candidate per colliding man — the four men whose national ids the blocked rows
    // repeat, each named exactly once. The counterpart in each pair is left to the
    // implementation: `person_national_id_live` forbids a second LIVE person holding that
    // national id, so what the queue pairs the blocked row WITH is a design decision this
    // case does not make. What it does insist on is that four blocked rows do not evaporate
    // — they arrive in the queue a human reviews, keyed on the id and never on the name.
    const named = new Set(pending.rows.flatMap((row) => [row.person_a_id, row.person_b_id]))
    for (const existing of batch.existingPersonIds) {
      expect(named, 'every man the sheet collided with is in the queue').toContain(existing)
    }
  })
})
