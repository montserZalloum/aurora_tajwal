import type {
  DeclarationImportPreview,
  DeclarationRow,
  ImportDeclarationInput,
  VarianceRow,
} from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedLookupsFixture } from '../../fixtures/p1/index.js'
import {
  MAY,
  MAY_PH_BLOCK,
  datesOf,
  daysInMonth,
  isoWeekday,
  seedAssignmentFixture,
  seedContractFixture,
  seedDeclarationFixture,
  seedOrgFixture,
  seedPatternDays,
  seedPatternFixture,
  seedPersonFixture,
  seedShiftTypesFixture,
  weekdayMonth,
} from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * **Case B6** — «Maint client roster D/N/OFF + "12*2"/"6*1" translated to MHD1–19; **client
 * declares 24/39 on shifts, payroll computes all as monthly**» ⇒ *the translation layer is
 * a policy (س62)* (`docs/requirements.md` line 486; source: the Maint MP sheet).
 *
 * `gate.md` §2, row `cases/b/b6-client-roster-translation.spec.ts`, verbatim:
 *
 *   > a Maint-style import (D/N/OFF calendar + `"12*2"`, `"6*1"`) parses to declarations;
 *   > the preview lists unmapped codes before writing; mapping `"12*2"` → an internal 12×2
 *   > pattern; the variance for that department reads **declared 24 heads on 12×2 vs 39
 *   > employed** with declared and roster seconds; nothing in payroll-side tables changed
 *
 * ## THE POINT
 *
 * Maint's client declares 24 of 39 workers on 12×2 while payroll computes ALL 39 as monthly
 * 8 h + 1.25 OT, and **BOTH ARE CORRECT**. One is a coverage commitment the client bought;
 * the other is the employment agreement the men are paid under. They are statements about
 * two different objects, and they are not two readings of one number that somebody fumbled.
 *
 * So this is a **MAPPING WITH AN INTENTIONAL GAP, not a reconciliation**. The gap is the
 * margin — phase 7 prices it (`B-4`, third meeting §4.5) — and a screen that presents it as
 * a discrepancy to be closed is a screen that will get somebody to close it. Whoever closes
 * it destroys the only figure in the system that says what the deal is worth, and does it
 * while believing he is fixing a data-quality problem. That is why `it('mapping a code does
 * not close the gap')` exists below: it asserts, over the real endpoints, that translating
 * `"12*2"` onto MHD1 moves `unmapped_codes` and moves NOTHING ELSE.
 *
 * ## THE DECLARED-SECONDS FORMULA
 *
 * `spec.md` §2.7 defines it as «heads × duty × days», and this plan's own reading of that,
 * stated here so the number below can be CHECKED rather than believed:
 *
 *     declared_seconds = declared_headcount × hours_from_the_duty_string × 3600 × days_in_period
 *
 * The duty string is what the client writes: `"12*2"` is twelve hours over two shifts,
 * `"6*1"` six hours over one. **The hours are the first number; the second is how many
 * shifts of coverage, and it multiplies nothing here** — 24 men are not 48 men because the
 * post is covered twice. For 24 heads on `"12*2"` in May 2026 (31 days):
 *
 *     24 × 12 × 3600 × 31 = 32,140,800 s = 8,928 h
 *
 * ## WHICH NUMBERS ARE THE CORPUS'S
 *
 * Three, and no others: **24** declared on 12×2, **39** employed, and **168 h** — `M` at
 * Cementra and Maint (case B1, `requirements.md` line 481), which in May 2026 is 21 work
 * days × 8 h once Friday and Saturday are rest. Everything else in this file is either
 * derived from those by the formula above or an AUTHORED fixture input, and every authored
 * input is labelled where it is declared. The one authored headcount (8 on `"6*1"`) is
 * chosen so no sum in this file lands on 24 or 39: a total that coincided with a golden
 * number would let a wrong reading pass.
 *
 * ## WHAT IS RED AND WHY
 *
 * Red until **P2-T08** (`operations/rostering/declarations/*` and the four endpoints), which
 * answers 404 today. One case is green now and is meant to be: the fingerprint control under
 * «nothing payroll-side moved» touches no endpoint at all, and it is there because an
 * unchanged-checksum assertion whose checksum cannot notice a change is an assertion that
 * passes forever the day the reading breaks.
 */

// ------------------------------------------------------------- the corpus's numbers

/** May 2026 — the month the whole B-group PH story lives in, and B6's declared period. */
const PERIOD = MAY
const PERIOD_START = '2026-05-01'
const DAYS_IN_PERIOD = 31

const HOUR = 3600

/** The client's declaration: 24 heads on a 12×2 duty. `gate.md` §2, `requirements.md` 486. */
const DECLARED_HEADS = 24

/** The employment side: 39 men in the department, every one of them on a monthly agreement. */
const EMPLOYED_HEADS = 39

/**
 * DECLARED minus EMPLOYED — `24 − 39 = −15`, and the sign is the point.
 *
 * This constant read `EMPLOYED_HEADS - DECLARED_HEADS` until P2-T08 landed and the two
 * specs contradicted each other. `gates/p2/roster-variance-hours.spec.ts` owns the shape
 * of this response and fixes the orientation in three independently-derived scenarios —
 * `PACKING_SECONDS_GAP = 8,481,600 − 2,880,000` and `MAINT_SECONDS_GAP = 0 − 1,209,600`
 * are both DECLARED minus the roster side — so `head_gap` running the other way would put
 * two opposite conventions in one response. The corpus numbers here are 24 and 39; the gap
 * was arithmetic of this file's own, and it was the half that was wrong (PD-91).
 *
 * NOT an error to be closed either way — the men the client did not buy shift coverage
 * for. Negative here because the client declared fewer than the department employs, which
 * is BR-24's whole point: a coverage commitment and an employment agreement are different
 * promises, and the gap between them is the margin.
 */
const HEAD_GAP = DECLARED_HEADS - EMPLOYED_HEADS

/** «12 hours, two shifts», exactly as the client's sheet writes it. */
const DUTY_12X2 = '12*2'
const DUTY_12X2_HOURS = 12

/** «6 hours, one shift» — the code with no internal pattern behind it. */
const DUTY_6X1 = '6*1'
const DUTY_6X1_HOURS = 6

/** 24 × 12 h × 31 days. The coverage the client bought, in seconds. */
const DECLARED_SECONDS = 32_140_800

/** B1: `M` is 168 h at Cementra and Maint — 21 work days × 8 h in May 2026. */
const MONTHLY_HOURS = 168
const MONTHLY_ROSTER_SECONDS = MONTHLY_HOURS * HOUR

/**
 * المطلوب for the same pattern: 136 h. Four of the Eid block's six days fall on work days
 * (25–28 May are Monday–Thursday); 29 and 30 are Friday and Saturday and stay rest (PD-66).
 *
 * It is asserted only as a PREMISE. The variance reads `roster_seconds`, which is
 * PH-INCLUSIVE — a different quantity with a different branded type (PRD-INV-22) — and the
 * gap between 168 and 136 is what makes «reads roster_seconds» a claim with teeth instead
 * of a coincidence.
 */
const MONTHLY_REQUIRED_SECONDS = 136 * HOUR

/** Σ over the 39 contracts with a segment in May: 39 × 168 h. */
const ROSTER_SECONDS = EMPLOYED_HEADS * MONTHLY_ROSTER_SECONDS

// ----------------------------------------------------------- the authored inputs

/**
 * AUTHORED, not corpus. The corpus fixes 24 on 12×2 and says nothing about how many heads
 * the client put on `"6*1"`; what B6 needs from that row is only that it exists and cannot
 * be mapped. 8 is used because 24 + 8 = 32 lands on neither 24 nor 39.
 */
const DECLARED_HEADS_6X1 = 8

/** The client's own sheet, named on the row so a failure says which file it came from. */
const MAINT_SHEET = 'MP'

/** One import, one batch ref — the key a second confirm must NOT duplicate against. */
const BATCH_REF = 'MP-2026-05'

/** The internal pattern `"12*2"` is translated ONTO. `requirements.md` 486: MHD1–MHD19. */
const TWELVE_BY_TWO_CODE = 'MHD1'

/** The employment agreement all 39 are actually paid under. B1's `M`. */
const MONTHLY_CODE = 'M'

/**
 * The client's file as it is written: one letter per day of the month.
 *
 * Where the OFF letters fall is NOT fixed by the corpus — Fridays are used so that the
 * thing being imported is a D/N/OFF calendar and not a wall of one letter. Nothing in this
 * file reads it. It is posted as `raw_source` and asserted only to be stored verbatim,
 * because keeping the client's own file beside the parse is what makes a disputed
 * declaration answerable a year later.
 */
function clientCalendar(letter: 'D' | 'N'): string[] {
  return datesOf(PERIOD).map((date) => (isoWeekday(date) === 5 ? 'OFF' : letter))
}

function rawSourceOf(letter: 'D' | 'N', duty: string): Record<string, unknown> {
  return { sheet: MAINT_SHEET, code: letter, duty, calendar: clientCalendar(letter) }
}

const RAW_SOURCE_D = rawSourceOf('D', DUTY_12X2)
const RAW_SOURCE_N = rawSourceOf('N', DUTY_6X1)

// ------------------------------------------------------------------------ the world

type World = {
  commercialContractId: string
  departmentId: string
  siteId: string
  /** `M` — monthly 8 h, Friday and Saturday rest, the Eid block marked PH. 168 h. */
  monthlyPatternId: string
  monthlyRosterSeconds: number
  monthlyRequiredSeconds: number
  /** `MHD1` — the internal 12×2 pattern `"12*2"` is mapped onto. */
  twelveByTwoPatternId: string
  /** The 39 employment contracts that hold a segment covering May. */
  employedContractIds: string[]
  /** A 40th contract whose segment CLOSES at 2026-05-01 — live, but not rostered in May. */
  segmentEndedBeforePeriod: string
  /** A 41st with no `pattern_assignment` row at all. */
  neverAssigned: string
}

/** `pattern_assignment` rows the world holds: 39 covering May + 1 that closed before it. */
const ASSIGNMENT_ROWS = EMPLOYED_HEADS + 1

/** `roster_pattern` rows: `M` and `MHD1`. */
const PATTERN_ROWS = 2

/** `pattern_day` rows: 31 days each for `M` and `MHD1`. */
const PATTERN_DAY_ROWS = PATTERN_ROWS * DAYS_IN_PERIOD

/** Contracts in the department. 41, of which 39 are rostered in May. */
const CONTRACT_ROWS = EMPLOYED_HEADS + 2

/**
 * One client, one site, one department, two patterns and forty-one men.
 *
 * Built per TEST and never in `beforeAll`: `api/test/setup.ts` truncates in a `beforeEach`
 * and `legal_entity` is the only table that survives it.
 *
 * The two spare contracts are the anti-constant control for `employed_heads`. Spec §2.7
 * defines it as «contracts with a segment in the period», so a reading that counted
 * CONTRACTS would answer 41 and a reading that returned the declared figure would answer
 * 24. Both are wrong in a way the number 39 alone could never expose.
 *
 * No declarations are seeded here. Each case seeds the declaration rows it is about, so a
 * variance case cannot be made to pass by an importer and an import case cannot be made to
 * pass by a fixture.
 */
async function buildWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const shifts = await seedShiftTypesFixture()

  // What payroll computes for all 39: a monthly eight-hour day, Friday and Saturday rest,
  // the Eid block laid over the shape it already had (PD-66 — a holiday converts a WORK day
  // only, and `weekdayMonth` enforces that rather than leaving it to this file).
  const monthly = await seedPatternFixture({
    n: 1,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    code: MONTHLY_CODE,
    nameAr: 'شهري ٨ ساعات — أيار',
    days: weekdayMonth(PERIOD, {
      hours: 8,
      restWeekdays: [5, 6],
      publicHolidays: MAY_PH_BLOCK,
      shiftTypeId: shifts.officeId,
    }),
  })

  // The translation TARGET. Its own shape is immaterial to every number this file asserts,
  // and saying so is not a shrug: the declared side comes from the client's duty string and
  // the roster side from the men's own patterns, so mapping a code onto MHD1 can never move
  // either. That is the intentional gap, expressed in the fixture.
  const twelveByTwo = await seedPatternFixture({
    n: 2,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    code: TWELVE_BY_TWO_CODE,
    nameAr: 'MHD1 — ١٢ ساعة × ورديتان',
    days: weekdayMonth(PERIOD, {
      hours: DUTY_12X2_HOURS,
      restWeekdays: [5],
      shiftTypeId: shifts.morningId,
    }),
  })

  const employedContractIds: string[] = []
  let segmentEndedBeforePeriod = ''
  let neverAssigned = ''

  for (let index = 0; index < CONTRACT_ROWS; index += 1) {
    const n = 601 + index
    const person = await seedPersonFixture({ n, nameAr: `عامل صيانة ${n}` })
    const contract = await seedContractFixture({
      n,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      workPackageId: org.workPackageId,
      jobTitleId: lookups.jobTitleIds[0],
    })

    if (index < EMPLOYED_HEADS) {
      await seedAssignmentFixture({
        n,
        employmentContractId: contract.id,
        rosterPatternId: monthly.id,
      })
      employedContractIds.push(contract.id)
    } else if (index === EMPLOYED_HEADS) {
      // Half-open [from, to): a segment closing AT 2026-05-01 covers no day of May.
      await seedAssignmentFixture({
        n,
        employmentContractId: contract.id,
        rosterPatternId: monthly.id,
        validTo: PERIOD_START,
      })
      segmentEndedBeforePeriod = contract.id
    } else {
      neverAssigned = contract.id
    }
  }

  return {
    commercialContractId: org.commercialContractId,
    departmentId: org.openDepartmentId,
    siteId: org.siteId,
    monthlyPatternId: monthly.id,
    monthlyRosterSeconds: monthly.rosterSeconds,
    monthlyRequiredSeconds: monthly.requiredSeconds,
    twelveByTwoPatternId: twelveByTwo.id,
    employedContractIds,
    segmentEndedBeforePeriod,
    neverAssigned,
  }
}

// --------------------------------------------------------------------- the endpoints

type ListBody<T> = { rows: T[]; total_row_count: number; totals: Record<string, unknown> }

/**
 * The Maint-style file, as the API receives it.
 *
 * `spec.md` §4 calls the endpoint multipart; the contract's own comment says the rows are
 * «parsed from the uploaded file by the API; posted directly by tests and by R-9's editor»,
 * so the parse of the workbook is not this case's subject and the rows go up as JSON.
 */
function maintImport(world: World): ImportDeclarationInput {
  return {
    commercial_contract_id: world.commercialContractId,
    department_id: world.departmentId,
    period: PERIOD,
    rows: [
      {
        declared_shift_code: 'D',
        duty_string: DUTY_12X2,
        declared_headcount: DECLARED_HEADS,
        raw_source: RAW_SOURCE_D,
      },
      {
        declared_shift_code: 'N',
        duty_string: DUTY_6X1,
        declared_headcount: DECLARED_HEADS_6X1,
        raw_source: RAW_SOURCE_N,
      },
    ],
    import_batch_ref: BATCH_REF,
  }
}

/**
 * No `Idempotency-Key` header anywhere in this file, deliberately — the same reasoning
 * `gates/p2/generate-idempotent.spec.ts` gives. CONVENTIONS §4's replay cache would answer
 * the second confirm out of `idempotency_key` without the importer running at all, and the
 * property under test is that the IMPORT does not duplicate against its own
 * `import_batch_ref`, which is what R-9 depends on when the operator re-uploads the same
 * file after fixing a mapping.
 */
async function importDeclarations(
  agent: Agent,
  world: World,
  options: { confirm?: boolean } = {},
): Promise<DeclarationImportPreview> {
  const query = options.confirm === true ? '?confirm=true' : ''
  const response = await agent
    .post(`/api/client-roster-declarations/import${query}`)
    .send(maintImport(world))
  // 200 or 201 is P2-T08's to choose; what this file is about is the BODY and the table.
  expect(response.status, response.text).toBeLessThan(300)
  return response.body as DeclarationImportPreview
}

async function listDeclarations(agent: Agent, world: World): Promise<ListBody<DeclarationRow>> {
  const response = await agent.get(
    `/api/client-roster-declarations?department=${world.departmentId}&period=${PERIOD}`,
  )
  expect(response.status, response.text).toBe(200)
  return response.body as ListBody<DeclarationRow>
}

async function putMapping(agent: Agent, id: string, patternId: string | null): Promise<void> {
  const response = await agent
    .put(`/api/client-roster-declarations/${id}/mapping`)
    .send({ mapped_pattern_id: patternId })
  expect(response.status, response.text).toBeLessThan(300)
}

async function varianceFor(agent: Agent, world: World): Promise<ListBody<VarianceRow>> {
  const response = await agent.get(
    `/api/roster-variance?department=${world.departmentId}&period=${PERIOD}`,
  )
  expect(response.status, response.text).toBe(200)
  return response.body as ListBody<VarianceRow>
}

/** One row and exactly one, named, so a list of two fails here rather than three lines down. */
function onlyRow<T>(body: ListBody<T>, what: string): T {
  expect(body.total_row_count, `${what}: one department and one period is exactly one row`).toBe(1)
  const row = body.rows[0]
  if (!row) throw new Error(`${what}: the response carried no row`)
  return row
}

// ---------------------------------------------------------------------- the readings

const PAYROLL_SIDE_TABLES = ['pattern_assignment', 'roster_pattern', 'pattern_day'] as const
type PayrollSideTable = (typeof PAYROLL_SIDE_TABLES)[number]

type Fingerprint = { count: number; checksum: string }

/**
 * A table's count AND a checksum over every row of it, cast to text.
 *
 * The count alone would miss an in-place UPDATE, which is the shape a translation layer
 * would most plausibly take if somebody decided the mapping should "align" the roster.
 */
async function fingerprintOf(
  table: PayrollSideTable | 'client_roster_declaration',
): Promise<Fingerprint> {
  const { rows } = await ownerPool().query<{ count: string; checksum: string }>(
    `SELECT count(*)::text AS count,
            coalesce(md5(string_agg(t.row_text, '|' ORDER BY t.row_text)), '') AS checksum
       FROM (SELECT r::text AS row_text FROM ${table} r) t`,
  )
  return { count: Number(rows[0]?.count ?? '0'), checksum: rows[0]?.checksum ?? '' }
}

async function payrollSideFingerprints(): Promise<Record<PayrollSideTable, Fingerprint>> {
  const entries: Array<readonly [PayrollSideTable, Fingerprint]> = []
  for (const table of PAYROLL_SIDE_TABLES) entries.push([table, await fingerprintOf(table)] as const)
  return Object.fromEntries(entries) as Record<PayrollSideTable, Fingerprint>
}

async function declarationCount(): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(
    'SELECT count(*)::text AS count FROM client_roster_declaration',
  )
  return Number(rows[0]?.count ?? '0')
}

type StoredDeclaration = {
  id: string
  declared_shift_code: string
  duty_string: string | null
  declared_headcount: number
  mapped_pattern_id: string | null
  import_batch_ref: string | null
  raw_source: Record<string, unknown>
}

/** The declaration rows as the database holds them, in code order. */
async function storedDeclarations(): Promise<StoredDeclaration[]> {
  const { rows } = await ownerPool().query<StoredDeclaration>(
    `SELECT id, declared_shift_code, duty_string, declared_headcount, mapped_pattern_id,
            import_batch_ref, raw_source
       FROM client_roster_declaration
      ORDER BY declared_shift_code`,
  )
  return rows
}

/** One contract's segments, as `[valid_from, valid_to)` pairs in date order. */
async function segmentsOf(employmentContractId: string): Promise<Array<[string, string | null]>> {
  const { rows } = await ownerPool().query<{ from: string; to: string | null }>(
    `SELECT valid_from::text AS from, valid_to::text AS to
       FROM pattern_assignment
      WHERE employment_contract_id = $1
      ORDER BY valid_from`,
    [employmentContractId],
  )
  return rows.map((row) => [row.from, row.to])
}

/** Contracts filed against the department, rostered in May or not. */
async function contractsInDepartment(departmentId: string): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(
    'SELECT count(*)::text AS count FROM employment_contract WHERE department_id = $1',
    [departmentId],
  )
  return Number(rows[0]?.count ?? '0')
}

/** The seeded declaration for `"12*2"`, mapped or not, as the cases below need it. */
async function seedTwelveByTwoDeclaration(
  world: World,
  options: { mapped: boolean },
): Promise<string> {
  const { ids } = await seedDeclarationFixture({
    commercialContractId: world.commercialContractId,
    departmentId: world.departmentId,
    period: PERIOD,
    importBatchRef: BATCH_REF,
    rows: [
      {
        declaredShiftCode: 'D',
        dutyString: DUTY_12X2,
        declaredHeadcount: DECLARED_HEADS,
        mappedPatternId: options.mapped ? world.twelveByTwoPatternId : null,
      },
    ],
  })
  const id = ids[0]
  if (!id) throw new Error('the declaration fixture wrote no row')
  return id
}

// ------------------------------------------------------------------------- the cases

describe('B6 · the client declares 24 of 39 on 12×2 and payroll computes all 39 monthly', () => {
  let app: TestApp
  let agent: Agent
  let world: World
  let staffDisplayName: string

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    world = await buildWorld()
    // Fully permitted on purpose: `rostering.declaration.*` is not this case's subject, and a
    // 403 arriving in the middle of a variance assertion tells nobody anything useful.
    const staff = await app.asStaff()
    agent = staff.agent
    const { rows } = await ownerPool().query<{ display_name: string }>(
      'SELECT display_name FROM user_account WHERE id = $1',
      [staff.userAccountId],
    )
    staffDisplayName = rows[0]?.display_name ?? ''
  })

  it('rests on three corpus numbers, and states the formula that turns 24 into 8,928 h', async () => {
    expect(
      [DECLARED_HEADS, EMPLOYED_HEADS, HEAD_GAP],
      'requirements.md 486: the client declares 24 of the 39 men employed in the department; ' +
        'the gap is DECLARED minus EMPLOYED and is negative here (PD-91)',
    ).toEqual([24, 39, -15])

    expect(daysInMonth(PERIOD), 'May 2026 has 31 days, and the formula multiplies by them').toBe(
      DAYS_IN_PERIOD,
    )
    expect(
      DECLARED_SECONDS,
      'spec §2.7 «heads × duty × days»: 24 heads × 12 h × 3600 × 31 days',
    ).toBe(DECLARED_HEADS * DUTY_12X2_HOURS * HOUR * DAYS_IN_PERIOD)
    expect(DECLARED_SECONDS, 'and that is 8,928 h of coverage the client bought').toBe(8_928 * HOUR)

    // The employment side, from the pattern the fixture actually wrote — B1's `M` at Maint.
    expect(
      world.monthlyRosterSeconds,
      'B1: `M` is 168 h at Cementra and Maint — 21 work days × 8 h in May 2026',
    ).toBe(MONTHLY_ROSTER_SECONDS)
    expect(
      world.monthlyRequiredSeconds,
      'المطلوب EXCLUDES the four Eid days that fell on work days; roster_hours does not (PRD-INV-22)',
    ).toBe(MONTHLY_REQUIRED_SECONDS)
    expect(
      MAY_PH_BLOCK.filter((date) => isoWeekday(date) <= 4),
      'PD-66: 29 and 30 May are Friday and Saturday and stay rest — a holiday converts a WORK day only',
    ).toEqual(['2026-05-25', '2026-05-26', '2026-05-27', '2026-05-28'])
    expect(ROSTER_SECONDS, 'Σ over the 39 rostered contracts: 39 × 168 h').toBe(
      EMPLOYED_HEADS * MONTHLY_ROSTER_SECONDS,
    )

    // And the population, before any endpoint is asked about it.
    expect(
      [world.employedContractIds.length, await contractsInDepartment(world.departmentId)],
      '39 contracts hold a May segment; 41 are filed against the department',
    ).toEqual([EMPLOYED_HEADS, CONTRACT_ROWS])
  })

  describe('the import — a preview before anything is written', () => {
    it('writes nothing without confirm=true', async () => {
      // The mapping the operator already made on an earlier pass of R-9's flow. It is also
      // the floor: «unchanged» over an empty table would be true of a no-op importer too.
      await seedTwelveByTwoDeclaration(world, { mapped: true })
      const before = await fingerprintOf('client_roster_declaration')
      expect(before.count, 'the floor: there is a row here for «unchanged» to be about').toBe(1)

      const preview = await importDeclarations(agent, world)

      expect(
        preview.written,
        'CONVENTIONS §4: no bulk change without a preview — the first call PARSES and says so',
      ).toBe(false)
      expect(
        [preview.commercial_contract_id, preview.department_id, preview.period],
        'the preview names the (contract, department, period) it would write into',
      ).toEqual([world.commercialContractId, world.departmentId, PERIOD])
      expect(
        preview.declared_headcount_total,
        'the total is what the file declares: 24 on 12×2 plus 8 on 6×1',
      ).toBe(DECLARED_HEADS + DECLARED_HEADS_6X1)

      const after = await fingerprintOf('client_roster_declaration')
      expect(await declarationCount(), 'a preview that wrote a row is not a preview').toBe(1)
      expect(
        after,
        'not one row added, and not one row edited in place either — the checksum says both',
      ).toEqual(before)
    })

    it('answers with the unmapped codes first, and does not name the one that maps', async () => {
      await seedTwelveByTwoDeclaration(world, { mapped: true })

      const preview = await importDeclarations(agent, world)

      expect(
        preview.unmapped_codes,
        'the codes it could not translate are the whole reason a human is looking at this screen',
      ).toEqual([
        {
          declared_shift_code: 'N',
          duty_string: DUTY_6X1,
          declared_headcount: DECLARED_HEADS_6X1,
        },
      ])
      expect(
        preview.unmapped_codes.map((entry) => entry.duty_string),
        '«12*2» is mapped onto MHD1 and must not be reported as work still to do',
      ).not.toContain(DUTY_12X2)

      const mapped = preview.rows.find((row) => row.declared_shift_code === 'D')
      expect(
        [mapped?.mapped_pattern_id, mapped?.mapped_pattern_code, mapped?.mapped_pattern_name_ar],
        'the D row carries the pattern the earlier mapping put behind it',
      ).toEqual([world.twelveByTwoPatternId, TWELVE_BY_TWO_CODE, 'MHD1 — ١٢ ساعة × ورديتان'])
      expect(mapped?.change, 'D already stands at 24 heads — this import is not adding it').not.toBe(
        'added',
      )

      const unmapped = preview.rows.find((row) => row.declared_shift_code === 'N')
      expect(
        [unmapped?.mapped_pattern_id, unmapped?.mapped_pattern_code, unmapped?.mapped_pattern_name_ar, unmapped?.change],
        '«6*1» has no internal pattern behind it and is new to this period',
      ).toEqual([null, null, null, 'added'])
    })

    it('writes on confirm=true, and a second confirm on the same batch ref adds nothing', async () => {
      expect(await declarationCount(), 'the world seeds no declarations of its own').toBe(0)

      const first = await importDeclarations(agent, world, { confirm: true })
      expect(first.written, 'confirm=true is the call that writes').toBe(true)
      expect(
        first.rows.map((row) => row.change),
        'both codes are new to this (contract, department, period)',
      ).toEqual(['added', 'added'])

      const written = await storedDeclarations()
      expect(
        written.map((row) => [row.declared_shift_code, row.duty_string, row.declared_headcount]),
        'the two rows the client’s file declares, D before N',
      ).toEqual([
        ['D', DUTY_12X2, DECLARED_HEADS],
        ['N', DUTY_6X1, DECLARED_HEADS_6X1],
      ])
      expect(
        written.map((row) => row.import_batch_ref),
        'both rows carry the batch the operator uploaded',
      ).toEqual([BATCH_REF, BATCH_REF])
      expect(
        written.map((row) => row.raw_source),
        'the client’s own D/N/OFF calendar is kept verbatim beside the parse',
      ).toEqual([RAW_SOURCE_D, RAW_SOURCE_N])

      // The re-upload R-9 invites: same file, same batch ref, a fresh request with no
      // Idempotency-Key, so the answer comes from the importer and not from the replay cache.
      const second = await importDeclarations(agent, world, { confirm: true })
      expect(
        second.rows.map((row) => row.change),
        'the same file twice changes nothing the second time',
      ).toEqual(['unchanged', 'unchanged'])

      const afterSecond = await storedDeclarations()
      expect(await declarationCount(), 'two codes declared, two rows — not four').toBe(2)
      expect(
        afterSecond.map((row) => row.id),
        'the same rows, not new ones beside them',
      ).toEqual(written.map((row) => row.id))
      const listed = await listDeclarations(agent, world)
      expect(listed.rows.map((row) => row.import_batch_label)).toEqual([
        `دفعة استيراد ${BATCH_REF}`,
        `دفعة استيراد ${BATCH_REF}`,
      ])
      expect(listed.rows.map((row) => row.imported_by_display_name)).toEqual([
        staffDisplayName,
        staffDisplayName,
      ])
    })
  })

  describe('the mapping — a code onto an internal 12×2 pattern', () => {
    it('sets mapped_pattern_id and brings the pattern code back on the list', async () => {
      const declarationId = await seedTwelveByTwoDeclaration(world, { mapped: false })
      const before = onlyRow(await listDeclarations(agent, world), 'the unmapped declaration')
      expect(
        [before.mapped_pattern_id, before.mapped_pattern_code, before.mapped_pattern_name_ar],
        'nothing is mapped until a human maps it — the translation is a POLICY, not an inference (س62)',
      ).toEqual([null, null, null])

      await putMapping(agent, declarationId, world.twelveByTwoPatternId)

      const after = onlyRow(await listDeclarations(agent, world), 'the mapped declaration')
      expect(
        [after.mapped_pattern_id, after.mapped_pattern_code, after.mapped_pattern_name_ar, after.import_batch_label],
        'R-9 shows the operator WHICH pattern he chose, so the id alone is not enough',
      ).toEqual([
        world.twelveByTwoPatternId,
        TWELVE_BY_TWO_CODE,
        'MHD1 — ١٢ ساعة × ورديتان',
        `دفعة استيراد ${BATCH_REF}`,
      ])
      expect(
        [after.declared_shift_code, after.duty_string, after.declared_headcount],
        'mapping records a translation; it does not restate what the client declared',
      ).toEqual(['D', DUTY_12X2, DECLARED_HEADS])
    })
  })

  describe('the variance — 24 declared on 12×2 against 39 employed', () => {
    it('reads the heads and the seconds of both sides', async () => {
      await seedTwelveByTwoDeclaration(world, { mapped: true })

      const row = onlyRow(await varianceFor(agent, world), 'the department’s variance')

      expect(
        [row.declared_heads, row.employed_heads, row.head_gap],
        'gate.md: declared 24 heads on 12×2 vs 39 employed — the 15 is the margin, not an error',
      ).toEqual([DECLARED_HEADS, EMPLOYED_HEADS, HEAD_GAP])
      expect(
        row.declared_seconds,
        'heads × duty × days: 24 × 12 h × 31 = 8,928 h of coverage the client bought',
      ).toBe(DECLARED_SECONDS)
      expect(
        row.roster_seconds,
        'Σ of the 39 contracts’ projections at 168 h each — PH-INCLUSIVE, so 168 and not 136',
      ).toBe(ROSTER_SECONDS)
      expect(
        row.period,
        'the variance is per department AND period: KK is 248 h in May and 208 h in July (B2)',
      ).toBe(PERIOD)
      expect(row.department_name_ar, 'the row names the department a person will read').toBe(
        'التعبئة',
      )
      expect(
        row.unmapped_codes,
        'every declared code here maps — the case below feeds this list a real unmapped code',
      ).toEqual([])
    })

    it('counts employed_heads from segments, so 41 contracts still read 39', async () => {
      await seedTwelveByTwoDeclaration(world, { mapped: true })

      const row = onlyRow(await varianceFor(agent, world), 'the department’s variance')

      expect(
        await contractsInDepartment(world.departmentId),
        'the floor: 41 contracts are filed against this department, two of them not rostered in May',
      ).toBe(CONTRACT_ROWS)
      expect(
        await segmentsOf(world.segmentEndedBeforePeriod),
        'the 40th man’s segment closes AT 2026-05-01, and [from, to) makes that the first day NOT covered',
      ).toEqual([['2026-01-01', PERIOD_START]])
      expect(
        await segmentsOf(world.neverAssigned),
        'the 41st holds a live contract and no roster at all',
      ).toEqual([])
      expect(
        row.employed_heads,
        'spec §2.7: contracts WITH A SEGMENT in the period — a segment closed at 2026-05-01 covers no day of May, and a contract with no segment is not on the roster at all',
      ).toBe(EMPLOYED_HEADS)
      expect(
        row.roster_seconds,
        'and the seconds follow the same 39: a 40th man’s pattern must not enter the Σ',
      ).toBe(ROSTER_SECONDS)
    })

    it('lists an unmapped code, and mapping it does not close the gap', async () => {
      const declarationId = await seedTwelveByTwoDeclaration(world, { mapped: false })

      const before = onlyRow(await varianceFor(agent, world), 'the variance before the mapping')
      expect(
        before.unmapped_codes,
        'the positive control for the empty list above: an unmapped D is named here',
      ).toEqual(['D'])

      await putMapping(agent, declarationId, world.twelveByTwoPatternId)
      const after = onlyRow(await varianceFor(agent, world), 'the variance after the mapping')

      expect(
        after.unmapped_codes,
        'translating the code is the only thing the mapping does',
      ).toEqual([])
      expect(
        [after.declared_heads, after.employed_heads, after.head_gap],
        'BR-24: a MAPPING WITH AN INTENTIONAL GAP. Translating «12*2» onto MHD1 must not move the 24, the 39 or the 15 — a variance that converges on mapping is a reconciliation, and a reconciliation invites somebody to close the margin',
      ).toEqual([before.declared_heads, before.employed_heads, before.head_gap])
      expect(
        [after.declared_seconds, after.roster_seconds],
        'and the seconds do not move either: the declared side is the client’s duty string, the roster side is the men’s own patterns, and MHD1’s hours enter neither',
      ).toEqual([before.declared_seconds, before.roster_seconds])
    })

    it('computes declared_seconds from the duty string rather than from a constant', async () => {
      // The same 24 on 12×2, plus the 8 on 6×1 the import brings. If `declared_seconds` were
      // the remembered 32,140,800 — or heads × a fixed eight-hour day — this is where it shows.
      await seedDeclarationFixture({
        commercialContractId: world.commercialContractId,
        departmentId: world.departmentId,
        period: PERIOD,
        importBatchRef: BATCH_REF,
        rows: [
          {
            declaredShiftCode: 'D',
            dutyString: DUTY_12X2,
            declaredHeadcount: DECLARED_HEADS,
            mappedPatternId: world.twelveByTwoPatternId,
          },
          {
            declaredShiftCode: 'N',
            dutyString: DUTY_6X1,
            declaredHeadcount: DECLARED_HEADS_6X1,
            mappedPatternId: null,
          },
        ],
      })

      const row = onlyRow(await varianceFor(agent, world), 'the two-code variance')

      expect(row.declared_heads, '24 on 12×2 and 8 on 6×1').toBe(
        DECLARED_HEADS + DECLARED_HEADS_6X1,
      )
      expect(
        row.declared_seconds,
        '24 × 12 h × 31 + 8 × 6 h × 31 — the hours come from each row’s own duty string, and the «*2» is shifts of coverage and multiplies nothing',
      ).toBe(DECLARED_SECONDS + DECLARED_HEADS_6X1 * DUTY_6X1_HOURS * HOUR * DAYS_IN_PERIOD)
      expect(
        row.roster_seconds,
        'the employment side did not move: still the same 39 men on the same 168 h',
      ).toBe(ROSTER_SECONDS)
      expect(row.unmapped_codes, '«6*1» has no internal pattern behind it').toEqual(['N'])
    })

    it('has no priced field — phase 7 adds it, and an empty one would read as zero margin', async () => {
      await seedTwelveByTwoDeclaration(world, { mapped: true })

      const body = await varianceFor(agent, world)
      const row = onlyRow(body, 'the department’s variance')
      const keys = Object.keys(row)

      // The floor for the enumeration below: the same reading finds the keys that ARE there,
      // so `not.toContain('priced')` cannot pass against an empty or misparsed object.
      expect(keys, 'the row carries the heads and the seconds spec §2.7 specifies').toEqual(
        expect.arrayContaining([
          'department_id',
          'period',
          'declared_heads',
          'employed_heads',
          'declared_seconds',
          'roster_seconds',
          'head_gap',
          'unmapped_codes',
        ]),
      )
      expect(
        keys,
        'the priced column is phase 7 (B-4, third meeting §4.5); a `priced` arriving empty here would be read as ZERO MARGIN by the first report that touched it',
      ).not.toContain('priced')
      expect(
        Object.keys(body.totals ?? {}),
        'and it is not smuggled in through the totals either',
      ).not.toContain('priced')
    })
  })

  describe('nothing payroll-side moved', () => {
    it('the fingerprint can notice one pattern_day, so «unchanged» means something', async () => {
      const before = await payrollSideFingerprints()
      expect(
        [before.pattern_assignment.count, before.roster_pattern.count, before.pattern_day.count],
        'the floor: an assertion about tables that are empty would hold vacuously',
      ).toEqual([ASSIGNMENT_ROWS, PATTERN_ROWS, PATTERN_DAY_ROWS])

      // One day, on a pattern nothing else in this test reads.
      await seedPatternDays(world.twelveByTwoPatternId, [
        { date: '2026-06-01', day_kind: 'work', seconds: DUTY_12X2_HOURS * HOUR },
      ])
      const mutated = await payrollSideFingerprints()

      expect(
        mutated.pattern_day.count,
        'the control: one row added is one row the reading must see',
      ).toBe(PATTERN_DAY_ROWS + 1)
      expect(
        mutated.pattern_day.checksum,
        'and the checksum moves with it — a checksum that could not move would make every «byte-identical» assertion in this file pass forever',
      ).not.toBe(before.pattern_day.checksum)
      expect(
        [mutated.roster_pattern, mutated.pattern_assignment],
        'while the tables that were not touched stay exactly where they were',
      ).toEqual([before.roster_pattern, before.pattern_assignment])
    })

    it('a confirmed import leaves the roster tables byte-identical', async () => {
      const before = await payrollSideFingerprints()
      expect(
        [before.pattern_assignment.count, before.roster_pattern.count, before.pattern_day.count],
        'the floor again: 40 segments, 2 patterns and 62 days for the import to leave alone',
      ).toEqual([ASSIGNMENT_ROWS, PATTERN_ROWS, PATTERN_DAY_ROWS])

      const preview = await importDeclarations(agent, world, { confirm: true })
      expect(preview.written, 'this is the writing call — the one with something to prove').toBe(
        true,
      )
      expect(await declarationCount(), 'the import wrote its own two rows and only those').toBe(2)

      expect(
        await payrollSideFingerprints(),
        'BR-24: the client’s declared roster is a SECOND roster beside payroll’s, never an edit to it. PHASE 5 MUST EXTEND THIS ASSERTION TO `payslip*` when those tables exist — they do not yet, and an assertion about tables that do not exist would pass vacuously',
      ).toEqual(before)
    })

    it('mapping a code writes nothing payroll-side either', async () => {
      const declarationId = await seedTwelveByTwoDeclaration(world, { mapped: false })
      const before = await payrollSideFingerprints()
      expect(
        before.pattern_day.count,
        'the floor: there are 62 pattern days for the mapping to leave alone',
      ).toBe(PATTERN_DAY_ROWS)

      await putMapping(agent, declarationId, world.twelveByTwoPatternId)

      expect(
        await payrollSideFingerprints(),
        'pointing a client code at MHD1 does not assign one man to it — no `pattern_assignment` is written, and phase 5 must extend this to `payslip*` too',
      ).toEqual(before)
    })
  })
})
