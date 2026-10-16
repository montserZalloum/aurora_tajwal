import {
  DOMAIN_ERROR_CODES,
  DomainError,
  MOBILIZATION_OUTCOMES,
  MOBILIZATION_PAY_RATE_KIND,
  type CreateMobilizationBatchInput,
  type MobilizationOutcome,
  type MobilizationRow,
} from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  PREVIEW_STALE_CODE,
  createMobilizationService,
} from '../../../src/kernel/identity/onboarding/index.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
  seedTagFixture,
  type LookupsFixture,
  type OrgFixture,
} from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase-1 exit gate — gate.md §2, row `gates/p1/mobilization-preview.spec.ts`,
 * CONVENTIONS §4:
 *
 * > preview returns the four outcomes with counts; commit with a stale hash → 409
 * > `PreviewStale`; commit applies exactly the previewed outcomes (row-by-row diff)
 *
 * ## The corpus behind «no bulk change without a preview»
 *
 * Case A6. The shutdown mobilization went in as 456 rows. 452 of them were real men;
 * the other four were the same four men spelled a second way. Nothing caught it at
 * import — the four surfaced months later inside an advances aggregation, by which time
 * eleven pairs had already been merged by hand by somebody reading names off a screen.
 *
 * Two rules come out of that, and this file is about both:
 *
 *   **A row is decided by an ID and never by a name** (INV-8). `MOBILIZATION_MATCH_KEYS`
 *   has exactly two members and no `name`. سامي العموش is one name string and two men
 *   (A5); A6's four variants are one man under two spellings. A name decides nothing in
 *   either direction, which is why the sheet below contains a row whose NAME matches a
 *   live person exactly and whose national id is new — it is a `new_person`, and any
 *   implementation that says otherwise has re-created the failure.
 *
 *   **Commit applies exactly what was previewed, keyed on the hash the operator saw.**
 *   If the population moved between the screen and the button, the hash no longer
 *   matches and the commit is refused. A bulk action that applies something other than
 *   what was previewed is worse than one that fails, because 456 rows is more than
 *   anybody re-reads.
 *
 * ## Why the row-by-row diff, and not the counts
 *
 * Counts are the tempting assertion and they are not sufficient: swap the outcomes of
 * two rows and all four counts are identical while two different men have been created.
 * `commit applies EXACTLY the previewed outcomes` is therefore asserted as a map from
 * `row_no` to the outcome, and separately against `mobilization_row` itself.
 *
 * Red until P1-T10: `createMobilizationService()` throws
 * `P1-T10 has not run: bulk mobilization is declared but not implemented`. Two
 * assertions in the file are green today and say so where they sit — `PreviewStale`
 * exists in `DOMAIN_ERROR_CODES` as of P1-T02, and `mobilization_batch` /
 * `mobilization_row` landed in migration 0104.
 *
 * Anchors: CONVENTIONS §4; phase-1 spec §1.3, §2.4; FR-EMP-8; INV-8, INV-9;
 * migration 0104_person_adjacent.sql; `api/src/kernel/identity/onboarding/index.ts`.
 */

/** The business date the 60-day backdate window is measured from. Passed in, never read
 *  from a clock: a spec that has to wait for midnight to test a boundary is a spec
 *  nobody runs (CONVENTIONS §3). */
const AS_OF = '2026-05-15'

const ACTOR = 'p1-t10-mobilization-actor'

/** The daily rate every sheet row below carries — a decimal STRING, never a number. */
const DAILY_RATE = '25.0000'

/** The live man row 2 matches, and whose NAME row 5 also carries. */
const LIVE_NAME = 'سالم أحمد الحوامدة'
const LIVE_NATIONAL_ID = '9960000001'

/** The DRAFT man row 3 collides with — an id that belongs to somebody not yet approved. */
const DRAFT_NATIONAL_ID = '9960000002'

type Fixture = {
  org: OrgFixture
  lookups: LookupsFixture
  livePersonId: string
  draftPersonId: string
}

/**
 * The population the sheet is previewed against: one LIVE man and one DRAFT man.
 *
 * The two statuses are what separate `matched_existing` from `duplicate_candidate` in
 * the module's own words — "a national id or passport matched a live person" versus
 * "the id belongs to a draft or archived person". A draft is a man field onboarding
 * created and HR has not approved (FR-EMP-8); a sheet row carrying his id is not a
 * second contract for a colleague, it is two half-finished records of one arrival, and
 * a human settles it.
 */
async function seedPopulation(): Promise<Fixture> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })

  const live = await seedPersonFixture({
    n: 1,
    nameAr: LIVE_NAME,
    masterJobNumber: '82601',
    nationalId: LIVE_NATIONAL_ID,
    nationalityId: lookups.nationalityIds[0],
    status: 'active',
  })

  const draft = await seedPersonFixture({
    n: 2,
    nameAr: 'خالد يوسف الشرع',
    // A draft has no master job number: FR-EMP-8 assigns it on HR approval, not before.
    masterJobNumber: null,
    nationalId: DRAFT_NATIONAL_ID,
    nationalityId: lookups.nationalityIds[0],
    status: 'draft',
  })

  return { org, lookups, livePersonId: live.id, draftPersonId: draft.id }
}

/**
 * One row of «كشف المباشرات», with every field the schema's output type requires. The
 * helper exists because `MobilizationRow` is the OUTPUT of a zod schema — its defaults
 * are already applied — so a partial object literal would not compile, and five copies
 * of the same ten fields would hide the one field each row is actually about.
 */
function sheetRow(
  rowNo: number,
  nameAr: string,
  nationalId: string | null,
  jobTitleId: string | null,
  gradeId: string | null,
  deviceWorkCode: string | null = null,
): MobilizationRow {
  return {
    row_no: rowNo,
    name_ar: nameAr,
    national_id: nationalId,
    id_or_passport: null,
    job_title_id: jobTitleId,
    grade_id: gradeId,
    device_work_code: deviceWorkCode,
    daily_rate: DAILY_RATE,
    start_date: AS_OF,
    readiness: { medical: true, safety: true, equipment: false },
    notes: null,
  }
}

/**
 * Five rows chosen so that every one of the four outcomes is produced, and so that the
 * count is not enough to tell them apart:
 *
 *   1  a national id nobody holds                         → `new_person`
 *   2  the LIVE man's national id, his name spelled the
 *      same way                                           → `matched_existing`
 *   3  the DRAFT man's national id, a different spelling   → `duplicate_candidate`
 *   4  no national id and no passport at all               → `invalid` (`no_id_document`)
 *   5  the LIVE man's NAME, a national id nobody holds     → `new_person` (INV-8)
 *
 * Row 5 is the one that bites. It is the exact shape of A5 — one name string, two men —
 * and an implementation that scored names would call it `matched_existing` or
 * `duplicate_candidate`, keep all four counts plausible, and quietly refuse to mobilize
 * a real arrival.
 */
function sheet(fixture: Fixture): CreateMobilizationBatchInput {
  const jobTitleId = fixture.lookups.jobTitleIds[0] ?? null
  const gradeId = fixture.lookups.gradeIds[0] ?? null
  return {
    site_id: fixture.org.siteId,
    work_package_id: fixture.org.workPackageId,
    department_id: fixture.org.openDepartmentId,
    // Required with no default: how a man's attendance is counted decides how he is
    // paid, and a silent default is how a crew of شفتات becomes a crew of يوميات.
    attendance_type: 'يوميات',
    rows: [
      sheetRow(1, 'عمر فياض المجالي', '9960000010', jobTitleId, gradeId),
      sheetRow(2, LIVE_NAME, LIVE_NATIONAL_ID, jobTitleId, gradeId),
      sheetRow(3, 'خالد الشرع', DRAFT_NATIONAL_ID, jobTitleId, gradeId),
      sheetRow(4, 'رجل بلا وثيقة', null, jobTitleId, gradeId),
      sheetRow(5, LIVE_NAME, '9960000011', jobTitleId, gradeId),
    ],
  }
}

/** What the corpus says each row is, keyed by the operator's own row number. */
const EXPECTED_OUTCOMES: ReadonlyMap<number, MobilizationOutcome> = new Map([
  [1, 'new_person'],
  [2, 'matched_existing'],
  [3, 'duplicate_candidate'],
  [4, 'invalid'],
  [5, 'new_person'],
])

/** The rows a commit may apply. `duplicate_candidate` and `invalid` stay for a human. */
const COMMITTABLE: ReadonlySet<MobilizationOutcome> = new Set<MobilizationOutcome>([
  'new_person',
  'matched_existing',
])

async function countOf(sql: string, params: readonly unknown[] = []): Promise<number> {
  // pg returns `count(*)` as a STRING, so it is cast and parsed rather than compared to
  // a number it could never equal.
  const { rows } = await ownerPool().query<{ count: string }>(sql, [...params])
  return Number(rows[0]?.count ?? '0')
}

/**
 * Runs a commit that must be REFUSED. A commit that succeeds here is the failure the
 * hash exists to prevent, so the message says what it returned rather than only that a
 * rejection was expected.
 */
async function expectRefusal(run: () => Promise<unknown>): Promise<DomainError> {
  let value: unknown
  try {
    value = await run()
  } catch (error) {
    if (error instanceof DomainError) return error
    throw error
  }
  throw new Error(
    `commit returned ${JSON.stringify(value)} instead of refusing a stale preview; ` +
      'applying something other than what was previewed is the A6 failure',
  )
}

describe('E-8 · the preview returns the four outcomes with counts', () => {
  let fixture: Fixture

  beforeEach(async () => {
    // Seeded per TEST: `api/test/setup.ts` truncates in a `beforeEach`, so a population
    // built once per file would be gone before the first assertion.
    fixture = await seedPopulation()
  })

  it('names all four outcomes and counts every row into exactly one', async () => {
    const mobilization = createMobilizationService()

    const preview = await mobilization.create(sheet(fixture), ACTOR, AS_OF)

    // All four keys, always — including the ones that are zero. An operator reading
    // «452 جديد» has to be able to see that `invalid` is 0 rather than absent, because
    // an absent count and a zero count look identical on a screen and mean different
    // things about whether the check ran.
    expect(Object.keys(preview.counts).toSorted()).toEqual([...MOBILIZATION_OUTCOMES].toSorted())
    expect(preview.counts).toEqual({
      new_person: 2,
      matched_existing: 1,
      duplicate_candidate: 1,
      invalid: 1,
    })
    // INV-9: the count spans the whole batch, not the page that fitted on the screen.
    expect(preview.total_row_count).toBe(5)
    expect(preview.status).toBe('previewed')
    expect(preview.preview_hash.length).toBeGreaterThanOrEqual(16)
  })

  it('decides each row on an id, and says which id decided it', async () => {
    const mobilization = createMobilizationService()

    const preview = await mobilization.create(sheet(fixture), ACTOR, AS_OF)
    const byRow = new Map(preview.rows.map((row) => [row.row_no, row]))

    expect([...byRow.keys()].toSorted()).toEqual([1, 2, 3, 4, 5])
    for (const [rowNo, outcome] of EXPECTED_OUTCOMES) {
      expect(byRow.get(rowNo)?.outcome, `row ${rowNo}`).toBe(outcome)
    }

    // The matched row names the person AND the key that matched it, because the operator's
    // question is «على أي أساس؟» and the only admissible answer is an id.
    expect(byRow.get(2)?.person_id).toBe(fixture.livePersonId)
    expect(byRow.get(2)?.person_name_ar).toBe(LIVE_NAME)
    expect(byRow.get(2)?.matched_on).toBe('national_id')

    // The duplicate names the man it collides with, so E-8 can open his file rather than
    // leaving the operator to search for a name that is spelled two ways.
    expect(byRow.get(3)?.candidate_person_id).toBe(fixture.draftPersonId)
    expect(byRow.get(3)?.candidate_person_name_ar).toBe('خالد يوسف الشرع')
    expect(byRow.get(3)?.matched_on).toBe('national_id')

    // An invalid row says WHY. The operator fixes the sheet; «مرفوض» fixes nothing.
    expect(byRow.get(4)?.invalid_reasons).toEqual(['no_id_document'])
    expect(byRow.get(4)?.matched_on, 'nothing matched, so no key may be named').toBeNull()
  })

  it('does not let a name decide anything (INV-8, case A5)', async () => {
    const mobilization = createMobilizationService()

    const preview = await mobilization.create(sheet(fixture), ACTOR, AS_OF)
    const row5 = preview.rows.find((row) => row.row_no === 5)

    // Row 5 carries the live man's name EXACTLY and a national id nobody holds. He is a
    // different man arriving on site, and this is the row سامي العموش would have been:
    // a scanner that scored on name similarity would have folded two men into one, and
    // the second one's hours would then have been read off the first one's file.
    expect(row5?.name_ar, 'the fixture must actually share the name').toBe(LIVE_NAME)
    expect(row5?.outcome).toBe('new_person')
    expect(row5?.matched_on).toBeNull()
    expect(row5?.candidate_person_id).toBeNull()
    expect(row5?.person_id).toBeNull()
  })

  it('stores the preview and its hash on the batch, and creates nobody', async () => {
    const mobilization = createMobilizationService()

    const preview = await mobilization.create(sheet(fixture), ACTOR, AS_OF)

    const { rows } = await ownerPool().query<{
      status: string
      preview_hash: string
      committed_at: string | null
      site_id: string
    }>('SELECT status, preview_hash, committed_at, site_id FROM mobilization_batch WHERE id = $1', [
      preview.batch_id,
    ])
    expect(rows[0]?.status).toBe('previewed')
    expect(rows[0]?.preview_hash, 'the hash the operator must echo back').toBe(preview.preview_hash)
    expect(rows[0]?.committed_at).toBeNull()
    expect(rows[0]?.site_id).toBe(fixture.org.siteId)

    // A preview that created a person would be a commit wearing a preview's name. Only
    // the two men `seedPopulation` wrote exist.
    expect(await countOf('SELECT count(*)::text FROM person')).toBe(2)
    expect(await countOf('SELECT count(*)::text FROM employment_contract')).toBe(0)
  })

  it('re-reads as the same preview and the same hash', async () => {
    const mobilization = createMobilizationService()

    const created = await mobilization.create(sheet(fixture), ACTOR, AS_OF)
    const reread = await mobilization.get(created.batch_id)

    // E-8 reopens the batch on a tablet that went offline mid-review. A re-read that
    // produced a new hash would refuse every commit; one that produced a DIFFERENT
    // preview would show a screen nobody approved.
    expect(reread.preview_hash).toBe(created.preview_hash)
    expect(reread.counts).toEqual(created.counts)
    expect(reread.rows.map((row) => [row.row_no, row.outcome])).toEqual(
      created.rows.map((row) => [row.row_no, row.outcome]),
    )
  })
})

describe('commit with a stale hash is 409 PreviewStale', () => {
  let fixture: Fixture

  beforeEach(async () => {
    fixture = await seedPopulation()
  })

  it('carries a row device work code onto the contract at commit', async () => {
    const mobilization = createMobilizationService()
    const input = sheet(fixture)
    input.rows[0]!.device_work_code = 'CEMO05-07'
    const preview = await mobilization.create(input, ACTOR, AS_OF)
    await mobilization.commit(preview.batch_id, { preview_hash: preview.preview_hash }, ACTOR)

    const { rows } = await ownerPool().query<{
      row_device_work_code: string | null
      contract_device_work_code: string | null
    }>(
      "SELECT mr.device_work_code AS row_device_work_code, " +
        "ec.device_work_code AS contract_device_work_code " +
        "FROM mobilization_row mr JOIN employment_contract ec ON ec.id = mr.contract_id " +
        "WHERE mr.batch_id = $1 AND mr.row_no = 1",
      [preview.batch_id],
    )
    expect(rows[0]?.row_device_work_code).toBe('CEMO05-07')
    expect(rows[0]?.contract_device_work_code).toBe('CEMO05-07')
  })

  it('allows two people at one site to share a device work code at commit', async () => {
    const mobilization = createMobilizationService()
    const input = sheet(fixture)
    input.rows[0]!.device_work_code = 'C07'
    input.rows[4]!.device_work_code = 'C07'
    const preview = await mobilization.create(input, ACTOR, AS_OF)

    const result = await mobilization.commit(
      preview.batch_id,
      { preview_hash: preview.preview_hash },
      ACTOR,
    )

    expect(result.rows.filter((row) => row.row_no === 1 || row.row_no === 5)
      .every((row) => row.committed)).toBe(true)
    const { rows } = await ownerPool().query<{
      person_id: string
      site_id: string
      device_work_code: string | null
    }>(
      `SELECT ec.person_id, ec.site_id, ec.device_work_code
         FROM mobilization_row mr JOIN employment_contract ec ON ec.id = mr.contract_id
        WHERE mr.batch_id = $1 AND mr.row_no IN (1, 5) ORDER BY mr.row_no`,
      [preview.batch_id],
    )
    expect(rows).toHaveLength(2)
    expect(rows.map((row) => row.device_work_code)).toEqual(['C07', 'C07'])
    expect(new Set(rows.map((row) => row.person_id)).size).toBe(2)
    expect(rows.every((row) => row.site_id === fixture.org.siteId)).toBe(true)
  })

  it('refuses a same-person overlapping work-code conflict on a matched-person commit', async () => {
    await seedContractFixture({
      n: 901,
      personId: fixture.livePersonId,
      siteId: fixture.org.siteId,
      departmentId: fixture.org.openDepartmentId,
      jobTitleId: fixture.lookups.jobTitleIds[0],
      deviceWorkCode: 'C07',
    })
    const mobilization = createMobilizationService()
    const input = sheet(fixture)
    input.rows[1]!.device_work_code = 'C07'
    const preview = await mobilization.create(input, ACTOR, AS_OF)
    const peopleBefore = await countOf('SELECT count(*)::text FROM person')
    const contractsBefore = await countOf('SELECT count(*)::text FROM employment_contract')

    const refusal = await expectRefusal(() =>
      mobilization.commit(preview.batch_id, { preview_hash: preview.preview_hash }, ACTOR),
    )

    expect(refusal.status).toBe(422)
    expect(JSON.stringify(refusal)).toContain('مستخدم في عقد آخر ساري لنفس الشخص')
    expect(await countOf('SELECT count(*)::text FROM person')).toBe(peopleBefore)
    expect(await countOf('SELECT count(*)::text FROM employment_contract')).toBe(contractsBefore)
    const { rows } = await ownerPool().query<{ status: string; row_contracts: number }>(
      `SELECT mb.status,
              count(mr.contract_id)::int AS row_contracts
         FROM mobilization_batch mb JOIN mobilization_row mr ON mr.batch_id = mb.id
        WHERE mb.id = $1 GROUP BY mb.status`,
      [preview.batch_id],
    )
    expect(rows[0]).toEqual({ status: 'previewed', row_contracts: 0 })
  })

  it('refuses a hash the server never issued', async () => {
    const mobilization = createMobilizationService()
    const preview = await mobilization.create(sheet(fixture), ACTOR, AS_OF)

    const refusal = await expectRefusal(() =>
      mobilization.commit(preview.batch_id, { preview_hash: 'f'.repeat(64) }, ACTOR),
    )

    expect(refusal.status).toBe(409)
    expect(refusal.code).toBe(DOMAIN_ERROR_CODES.PreviewStale)
    await expectNothingCommitted(preview.batch_id, { persons: 2 })
  })

  it('refuses the operator’s own hash once the population has moved', async () => {
    // The case the hash exists for, and the only one that catches a real bug. The
    // operator approved «2 جديد، 1 مطابق، 1 مكرر، 1 غير صالح»; while that screen was
    // open somebody created the man in row 1. Committing the old preview would now
    // create a SECOND record of him — which is precisely the shutdown's 456 rows again.
    const mobilization = createMobilizationService()
    const preview = await mobilization.create(sheet(fixture), ACTOR, AS_OF)

    await seedPersonFixture({
      n: 3,
      nameAr: 'عمر فياض المجالي',
      masterJobNumber: '82603',
      nationalId: '9960000010',
      nationalityId: fixture.lookups.nationalityIds[0],
      status: 'active',
    })

    const refusal = await expectRefusal(() =>
      mobilization.commit(preview.batch_id, { preview_hash: preview.preview_hash }, ACTOR),
    )

    expect(refusal.status).toBe(409)
    expect(refusal.code).toBe(DOMAIN_ERROR_CODES.PreviewStale)
    // Three persons now: the two seeded plus the one that arrived in the meantime. None
    // of them came from the commit, and no contract did either.
    await expectNothingCommitted(preview.batch_id, { persons: 3 })
  })

  it('refuses a second commit of a batch that has already been applied', async () => {
    const mobilization = createMobilizationService()
    const preview = await mobilization.create(sheet(fixture), ACTOR, AS_OF)
    await mobilization.commit(preview.batch_id, { preview_hash: preview.preview_hash }, ACTOR)

    const personsAfterFirst = await countOf('SELECT count(*)::text FROM person')
    const contractsAfterFirst = await countOf('SELECT count(*)::text FROM employment_contract')

    const refusal = await expectRefusal(() =>
      mobilization.commit(preview.batch_id, { preview_hash: preview.preview_hash }, ACTOR),
    )

    // `previewed` is the only state a commit may start from. A retry after a dropped
    // connection must not double a crew — and the assertion that matters is not the
    // status code but that the second call created nothing.
    expect(refusal.status).toBe(409)
    expect(await countOf('SELECT count(*)::text FROM person')).toBe(personsAfterFirst)
    expect(await countOf('SELECT count(*)::text FROM employment_contract')).toBe(
      contractsAfterFirst,
    )
  })
})

/** Nothing was applied: the batch is still previewed and no contract exists. */
async function expectNothingCommitted(
  batchId: string,
  expected: { persons: number },
): Promise<void> {
  const { rows } = await ownerPool().query<{ status: string; committed_at: string | null }>(
    'SELECT status, committed_at FROM mobilization_batch WHERE id = $1',
    [batchId],
  )
  expect(rows[0]?.status, 'a refused commit leaves the batch reviewable').toBe('previewed')
  expect(rows[0]?.committed_at).toBeNull()
  expect(await countOf('SELECT count(*)::text FROM person')).toBe(expected.persons)
  expect(await countOf('SELECT count(*)::text FROM employment_contract')).toBe(0)
  expect(
    await countOf('SELECT count(*)::text FROM mobilization_row WHERE contract_id IS NOT NULL', []),
  ).toBe(0)
}

describe('commit applies exactly the previewed outcomes, row by row', () => {
  let fixture: Fixture

  beforeEach(async () => {
    fixture = await seedPopulation()
  })

  it('returns the same outcome for every row number the preview showed', async () => {
    const mobilization = createMobilizationService()
    const preview = await mobilization.create(sheet(fixture), ACTOR, AS_OF)

    const result = await mobilization.commit(
      preview.batch_id,
      { preview_hash: preview.preview_hash },
      ACTOR,
    )

    // ROW BY ROW, not count by count. Swapping the outcomes of rows 2 and 5 leaves all
    // four counts identical and mobilizes a man who was already on the payroll while
    // refusing one who was not — so the diff is on the map, and the counts are asserted
    // afterwards only as a cross-check of the same fact.
    const previewed = new Map(preview.rows.map((row) => [row.row_no, row.outcome]))
    const committed = new Map(result.rows.map((row) => [row.row_no, row.outcome]))
    expect([...committed.entries()].toSorted()).toEqual([...previewed.entries()].toSorted())
    expect(result.counts).toEqual(preview.counts)
    expect(result.total_row_count).toBe(preview.total_row_count)
    expect(result.preview_hash).toBe(preview.preview_hash)

    // `committed` is false for `duplicate_candidate` and `invalid`: those rows stay on
    // the batch with their candidate id for a human to settle (A6: 452 committed, 4 left).
    for (const row of result.rows) {
      expect(row.committed, `row ${row.row_no} (${row.outcome})`).toBe(
        COMMITTABLE.has(row.outcome),
      )
    }
  })

  it('creates a person only for the rows the preview called new_person', async () => {
    const mobilization = createMobilizationService()
    const preview = await mobilization.create(sheet(fixture), ACTOR, AS_OF)

    const result = await mobilization.commit(
      preview.batch_id,
      { preview_hash: preview.preview_hash },
      ACTOR,
    )
    const byRow = new Map(result.rows.map((row) => [row.row_no, row]))

    // Two new men, and they enter at `probation` — never `active`, and never `draft`,
    // because 0106's trigger refuses a contract to a draft and this batch gives them one.
    expect(await countOf('SELECT count(*)::text FROM person')).toBe(4)
    expect(
      await countOf("SELECT count(*)::text FROM person WHERE status = 'probation'"),
    ).toBe(2)

    // The matched row creates NO second person — «a new contract only» — which is the
    // whole difference between this outcome and `new_person`.
    expect(byRow.get(2)?.person_id).toBe(fixture.livePersonId)
    expect(byRow.get(1)?.person_name_ar).toBe('عمر فياض المجالي')
    expect(byRow.get(2)?.person_name_ar).toBe(LIVE_NAME)
    expect(byRow.get(5)?.person_name_ar).toBe(LIVE_NAME)

    // Nothing at all for the duplicate and the invalid row.
    expect(byRow.get(3)?.person_id).toBeNull()
    expect(byRow.get(3)?.person_name_ar).toBeNull()
    expect(byRow.get(3)?.contract_id).toBeNull()
    expect(byRow.get(4)?.person_id).toBeNull()
    expect(byRow.get(4)?.person_name_ar).toBeNull()
    expect(byRow.get(4)?.contract_id).toBeNull()

    // The draft man was NOT promoted by a bulk import. Only HR approval moves a person
    // out of `draft` (FR-EMP-8), and a batch that did it silently would put somebody on
    // a payroll nobody approved.
    const { rows: draft } = await ownerPool().query<{ status: string }>(
      'SELECT status FROM person WHERE id = $1',
      [fixture.draftPersonId],
    )
    expect(draft[0]?.status).toBe('draft')
  })

  it('writes one contract per committed row, on the batch’s own posting', async () => {
    const mobilization = createMobilizationService()
    const preview = await mobilization.create(sheet(fixture), ACTOR, AS_OF)

    const result = await mobilization.commit(
      preview.batch_id,
      { preview_hash: preview.preview_hash },
      ACTOR,
    )

    const contractIds = result.rows
      .filter((row) => row.committed)
      .map((row) => row.contract_id)
      .filter((id): id is string => id !== null)
    expect(contractIds, 'rows 1, 2 and 5').toHaveLength(3)

    const { rows } = await ownerPool().query<{
      site_id: string
      department_id: string | null
      work_package_id: string | null
      attendance_type: string
      pay_rate_kind: string
      pay_rate: string
    }>(
      `SELECT site_id, department_id, work_package_id, attendance_type, pay_rate_kind, pay_rate
         FROM employment_contract WHERE id = ANY($1::text[]) ORDER BY id`,
      [contractIds],
    )
    expect(rows).toHaveLength(3)
    for (const row of rows) {
      // Site, work package and department come from the BATCH, not from the row: a
      // mobilization sheet is one crew arriving at one place, and per-row copies are 456
      // chances to mistype a site.
      expect(row.site_id).toBe(fixture.org.siteId)
      expect(row.department_id).toBe(fixture.org.openDepartmentId)
      expect(row.work_package_id).toBe(fixture.org.workPackageId)
      expect(row.attendance_type).toBe('يوميات')
      expect(row.pay_rate_kind).toBe(MOBILIZATION_PAY_RATE_KIND)
      // Money is a decimal STRING at rest and on the wire (INV-5) — never a JS number,
      // and never rounded on the way through a commit.
      expect(row.pay_rate).toBe(DAILY_RATE)
    }
  })

  it('attaches only readiness tags selected on the row, by system kind', async () => {
    const medical = await seedTagFixture({ n: 901, nameAr: 'جاهزية طبية اختبارية', appliesTo: ['contract'] })
    const safety = await seedTagFixture({ n: 902, nameAr: 'جاهزية السلامة اختبارية', appliesTo: ['contract'] })
    const equipment = await seedTagFixture({ n: 903, nameAr: 'جاهزية المعدات اختبارية', appliesTo: ['contract'] })
    await ownerPool().query(
      `UPDATE tag SET system_kind = CASE id WHEN $1 THEN 'ready_medical'
        WHEN $2 THEN 'ready_safety' WHEN $3 THEN 'ready_equipment' END
       WHERE id = ANY($4::text[])`,
      [medical.tagId, safety.tagId, equipment.tagId, [medical.tagId, safety.tagId, equipment.tagId]],
    )

    const input = sheet(fixture)
    input.rows[0]!.readiness = { medical: true, safety: false, equipment: false }
    const mobilization = createMobilizationService()
    const preview = await mobilization.create(input, ACTOR, AS_OF)
    const result = await mobilization.commit(
      preview.batch_id,
      { preview_hash: preview.preview_hash },
      ACTOR,
    )
    const firstContract = result.rows.find((row) => row.row_no === 1)?.contract_id
    expect(firstContract).toBeTruthy()

    const { rows: attached } = await ownerPool().query<{ tag_id: string }>(
      `SELECT tag_id FROM tag_membership
       WHERE subject_kind = 'contract' AND subject_ref = $1 ORDER BY tag_id`,
      [firstContract],
    )
    expect(attached.map((row) => row.tag_id)).toEqual([medical.tagId])
  })

  it('records the previewed outcome on every mobilization_row', async () => {
    const mobilization = createMobilizationService()
    const preview = await mobilization.create(sheet(fixture), ACTOR, AS_OF)

    await mobilization.commit(preview.batch_id, { preview_hash: preview.preview_hash }, ACTOR)

    // The stored rows are what E-8 reopens on and what the merge scanner later reads the
    // four leftovers from, so the diff is asserted against the TABLE and not only against
    // the response body: a commit that answered correctly and stored something else would
    // pass every in-memory assertion above.
    const { rows } = await ownerPool().query<{
      row_no: number
      outcome: string
      person_id: string | null
      contract_id: string | null
      candidate_person_id: string | null
    }>(
      `SELECT row_no, outcome, person_id, contract_id, candidate_person_id
         FROM mobilization_row WHERE batch_id = $1 ORDER BY row_no`,
      [preview.batch_id],
    )

    expect(rows.map((row) => [row.row_no, row.outcome])).toEqual(
      [...EXPECTED_OUTCOMES.entries()].toSorted((a, b) => a[0] - b[0]),
    )
    expect(rows[1]?.person_id, 'the matched row names the man it matched').toBe(
      fixture.livePersonId,
    )
    expect(rows[2]?.candidate_person_id, 'the duplicate keeps its candidate for a human').toBe(
      fixture.draftPersonId,
    )
    expect(rows[2]?.contract_id).toBeNull()
    expect(rows[3]?.contract_id).toBeNull()

    const { rows: batch } = await ownerPool().query<{
      status: string
      committed_by: string | null
      committed_at: string | null
    }>('SELECT status, committed_by, committed_at FROM mobilization_batch WHERE id = $1', [
      preview.batch_id,
    ])
    expect(batch[0]?.status).toBe('committed')
    expect(batch[0]?.committed_by).toBe(ACTOR)
    expect(batch[0]?.committed_at).not.toBeNull()
  })
})

describe('the refusal code is the shared one', () => {
  // GREEN TODAY. `PreviewStale` was added to `DOMAIN_ERROR_CODES` by P1-T02 and the
  // onboarding module re-exports it rather than declaring a literal of its own.
  //
  // What fails this: somebody writing `throw new DomainError({ code: 'PreviewStale' … })`
  // as a module-local string — which compiles, reads identically, and is how one refusal
  // comes to be spelled two ways, so that the client's `switch` on `code` handles the
  // merge path and silently falls through on the mobilization one.
  it('re-exports DOMAIN_ERROR_CODES.PreviewStale and does not restate it', () => {
    expect(PREVIEW_STALE_CODE).toBe(DOMAIN_ERROR_CODES.PreviewStale)
  })
})

describe('the batch tables landed with migration 0104', () => {
  // Also green today, and the floor under every assertion above: the row-by-row diff is
  // only meaningful because `mobilization_row` is keyed on (batch_id, row_no) — the
  // operator's OWN row number — so a commit cannot renumber the sheet it was given.
  it('keys a mobilization row on the batch and the operator’s row number', async () => {
    const { rows } = await ownerPool().query<{ attname: string }>(
      `SELECT a.attname
         FROM pg_index i
         JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
        WHERE i.indrelid = 'mobilization_row'::regclass AND i.indisprimary
        ORDER BY a.attname`,
    )
    expect(rows.map((row) => row.attname)).toEqual(['batch_id', 'row_no'])
  })

  it('refuses an outcome outside the four', async () => {
    const org = await seedOrgFixture()
    await ownerPool().query(
      `INSERT INTO mobilization_batch (id, site_id, submitted_by, preview, preview_hash)
       VALUES ('01MOBPROBEBATCH00000000001', $1, 'probe', '{}'::jsonb, 'probe-hash')`,
      [org.siteId],
    )
    await expect(
      ownerPool().query(
        `INSERT INTO mobilization_row (batch_id, row_no, name_ar, outcome)
         VALUES ('01MOBPROBEBATCH00000000001', 1, 'اسم', 'maybe')`,
      ),
      // 23514 — the CHECK, by SQLSTATE. A fifth outcome invented in a service is an
      // outcome no screen renders and no count includes.
    ).rejects.toMatchObject({ code: '23514' })
  })
})
