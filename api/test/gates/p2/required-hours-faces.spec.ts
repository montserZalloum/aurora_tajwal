import { requiredHoursQuerySchema, rosterHoursQuerySchema } from '@tajwal/contracts'
import type { BreakdownEntry, RequiredHoursResponse, RosterHoursResponse } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  RAMADAN_FROM,
  RAMADAN_TO,
  datesOf,
  seedAssignmentFixture,
  seedContractFixture,
  seedOrgFixture,
  seedPatternFixture,
  seedShiftTypesFixture,
  seedSpecialPeriodFixture,
  weekdayMonth,
  type ShiftTypesFixture,
} from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Phase-2 exit gate, gate.md §2 — `gates/p2/required-hours-faces.spec.ts`:
 * «`face=payroll` vs `face=billing` differ exactly by the special-period rule of the
 * contract; the `breakdown` names the window on every affected day».
 *
 * FR-ROS-5a(c) (`requirements.md` §5, line 136) is one sentence a client said out loud:
 *
 *   > «لا دخل لي، أنا أحاسبكم على العشر ساعات»
 *
 * He is not disputing the roster. He is saying that whatever Ramadan does to his
 * contractor's employees is the contractor's business, and his invoice is for the hours he
 * bought. The employee is credited the reduced day as a full day; the client is billed the
 * original month; and **both are correct at the same time**. That is what "two independent
 * faces" means, and it is the shape the corpus could not hold: one stored المطلوب per month
 * is one number, so the difference between what a man was credited and what his client was
 * billed had to be reconstructed by hand every Ramadan, or not at all — and FR-ROS-5a(d)
 * asks for exactly that difference as a profitability line in phase 7. A projection that
 * cannot answer twice cannot feed it.
 *
 * The ratio is the one the corpus confirms and the only one it confirms twice: ×0.75, which
 * reproduces 12 → 9 and 8 → 6 (س7, `spec.md` §2.5). Twelve-hour days are used here so the
 * arithmetic is the confirmed mapping and not an inference.
 *
 * The world is deliberately dull — one site each for two clients, a twelve-hour daily every
 * day of March 2026, no rest days, no public holiday, no flip. Nothing in it can move the
 * number except the window and the face, which is the only way «differ EXACTLY by the
 * special-period rule» is assertable rather than approximately true.
 *
 * PD-62 is the column this row turns on. `spec.md` §1.4 resolves the billing face through
 * `commercial_contract.special_month_billing_face` and calls it a phase-1 column; that
 * column exists and its vocabulary is `{value, ratio}` — which ADJUSTMENT MODE the contract
 * is written in, not whether the client accepts the adjustment. Migration 0200 added
 * `special_period_billing_face ∈ {accept_adjustment, bill_original}` for the accept/refuse
 * fact instead, defaulting to `accept_adjustment`. Both halves of that default are asserted
 * below: the accepting client is never written to at all.
 *
 * Red until P2-T09 (`operations/rostering/projections/*` and `GET /required-hours`,
 * `GET /roster-hours`), which answers 404 today.
 */

// --------------------------------------------------------------------- the world

/** March 2026: 31 days, and Ramadan covers the first 19 of them. */
const PERIOD = '2026-03'
const PERIOD_START = '2026-03-01'

/** Live before the month opens and never closed, so `employed_days` is all 31 days. */
const CONTRACT_FROM = '2026-01-01'

const HOUR = 3600

/** The daily every day of the month: twelve hours, no rest day to argue about. */
const PATTERN_SECONDS = 12 * HOUR

/** ×0.75 on twelve hours — 12 → 9, one of the two mappings the corpus confirms (س7). */
const REDUCED_SECONDS = 9 * HOUR

/** ×0.90 on twelve hours = 10.8 h, written as seconds because 10.8 is not a binary float. */
const OVERRIDDEN_SECONDS = 38_880

const RAMADAN_RATIO = '0.7500'
const RAMADAN_NAME_AR = 'رمضان ٢٠٢٦'

/** The row-level BILLING override. No corpus number fixes it; it is the mechanism on test. */
const BILLING_OVERRIDE_RATIO = '0.9000'

/**
 * The dates the window covers, derived from its half-open bounds rather than counted off by
 * hand: `[2026-02-18, 2026-03-20)` (PD-64) takes 1–19 March and leaves 20–31 alone.
 */
const IN_WINDOW = datesOf(PERIOD).filter((date) => date >= RAMADAN_FROM && date < RAMADAN_TO)
const OUT_OF_WINDOW = datesOf(PERIOD).filter((date) => date < RAMADAN_FROM || date >= RAMADAN_TO)

/** 19 × 9 h + 12 × 12 h = 171 + 144 = 315 h. What the employee is credited, always. */
const PAYROLL_FACE_SECONDS = 1_134_000

/** 31 × 12 h = 372 h. What «أنا أحاسبكم على العشر ساعات» is billed. */
const BILL_ORIGINAL_SECONDS = 1_339_200

/** 19 × 10.8 h + 12 × 12 h = 205.2 + 144 = 349.2 h — the row-level override's own answer. */
const ROW_OVERRIDE_SECONDS = 1_257_120

/** FR-ROS-5a(d)'s line: 19 days × 3 h = 57 h the client pays for and nobody was credited. */
const FACE_GAP_SECONDS = 205_200

type BillingFace = 'accept_adjustment' | 'bill_original'

type ClientWorld = {
  /** The commercial contract — the row PD-62's column lives on. */
  commercialContractId: string
  /** The employment contract the projection is asked about. */
  employmentContractId: string
  siteId: string
  patternId: string
  /**
   * The Ramadan window scoped to THIS client's site. One window per client rather than one
   * shared window, because case 3 puts a billing override on one of them and a shared row
   * would move both faces at once — which would prove nothing about either.
   */
  windowId: string
  /** What `pattern_day` demands before any window touches it. */
  unadjustedSeconds: number
}

type World = {
  /** `special_period_billing_face = 'accept_adjustment'` — never written to; it is the default. */
  accepting: ClientWorld
  /** `bill_original`. «لا دخل لي، أنا أحاسبكم على العشر ساعات». */
  refusing: ClientWorld
}

/**
 * One client, one site, one man, one twelve-hour pattern for March, one open-ended segment
 * and one Ramadan window over the site.
 *
 * Built per TEST and never in `beforeAll`: `api/test/setup.ts` truncates in a `beforeEach`
 * and `legal_entity` is the only table that survives it.
 */
async function buildClient(
  n: number,
  billingFace: BillingFace,
  shifts: ShiftTypesFixture,
): Promise<ClientWorld> {
  const org = await seedOrgFixture({ n })

  // Only the refusing client is written to. `accept_adjustment` is the column's DEFAULT
  // (migration 0200), so leaving the other row exactly as the org fixture wrote it is what
  // makes the default part of the assertion instead of a claim in a comment.
  if (billingFace !== 'accept_adjustment') {
    await ownerPool().query(
      'UPDATE commercial_contract SET special_period_billing_face = $2 WHERE id = $1',
      [org.commercialContractId, billingFace],
    )
  }

  const contract = await seedContractFixture({
    n,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    // FR-BIL-9: an employment contract's commercial contract is its work package's, falling
    // back to the client's live one. This client holds exactly one, so both routes name the
    // same row and the walk may take either without changing what this file means.
    workPackageId: org.workPackageId,
    effectiveFrom: CONTRACT_FROM,
  })

  const pattern = await seedPatternFixture({
    n,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    code: `Y12-${n}`,
    nameAr: 'يوميات ١٢ ساعة — آذار',
    days: weekdayMonth(PERIOD, { hours: 12, shiftTypeId: shifts.dailyId }),
  })

  await seedAssignmentFixture({
    n,
    employmentContractId: contract.id,
    rosterPatternId: pattern.id,
    validFrom: PERIOD_START,
  })

  const window = await seedSpecialPeriodFixture({
    n,
    scopeKind: 'site',
    scopeRef: org.siteId,
    validFrom: RAMADAN_FROM,
    validTo: RAMADAN_TO,
    adjustKind: 'ratio',
    adjustValue: RAMADAN_RATIO,
    nameAr: RAMADAN_NAME_AR,
  })

  return {
    commercialContractId: org.commercialContractId,
    employmentContractId: contract.id,
    siteId: org.siteId,
    patternId: pattern.id,
    windowId: window.id,
    unadjustedSeconds: pattern.requiredSeconds,
  }
}

async function buildWorld(): Promise<World> {
  // One catalogue of shift types for both clients: `site_id` is NULL on every row, which is
  // what "a catalog entry usable by every site" means (spec §1.1).
  const shifts = await seedShiftTypesFixture()
  return {
    accepting: await buildClient(1, 'accept_adjustment', shifts),
    refusing: await buildClient(2, 'bill_original', shifts),
  }
}

// ------------------------------------------------------------------- the endpoints

/**
 * The projections answer in the LIST ENVELOPE, `{ rows, total_row_count, totals }`, like
 * every other list endpoint in this system (CONVENTIONS §4, INV-9) and as
 * `ProjectionService.requiredHours(): Promise<ListResult<RequiredHoursResponse>>` declares.
 * A query naming one contract answers with one row; the envelope is what lets the same
 * endpoint answer for a department without a second shape.
 */
async function requiredOn(
  agent: Agent,
  contractId: string,
  face?: 'payroll' | 'billing',
): Promise<RequiredHoursResponse> {
  const query = face === undefined ? '' : `&face=${face}`
  const response = await agent.get(`/api/required-hours?contract=${contractId}&period=${PERIOD}${query}`)
  expect(response.status, response.text).toBe(200)
  const body = response.body as { rows: RequiredHoursResponse[]; total_row_count: number }
  expect(body.total_row_count, 'one contract, one row — counted over the whole filtered set').toBe(1)
  const row = body.rows[0]
  expect(row, `no projection row for ${contractId} in ${PERIOD}`).toBeDefined()
  return row!
}

/** The window as the breakdown must name it on a day it covers. */
function windowNamedAs(
  windowId: string,
  face: 'payroll' | 'billing',
  adjustValue: string,
): NonNullable<BreakdownEntry['special_period']> {
  return {
    id: windowId,
    name_ar: RAMADAN_NAME_AR,
    adjust_kind: 'ratio',
    adjust_value: adjustValue,
    face,
  }
}

/** Every entry of the breakdown that names a window, in date order. */
function named(breakdown: readonly BreakdownEntry[]): BreakdownEntry[] {
  return breakdown.filter((entry) => entry.special_period !== null).toSorted(byDate)
}

/** Every entry that names none. */
function unnamed(breakdown: readonly BreakdownEntry[]): BreakdownEntry[] {
  return breakdown.filter((entry) => entry.special_period === null).toSorted(byDate)
}

function byDate(a: BreakdownEntry, b: BreakdownEntry): number {
  return a.date.localeCompare(b.date)
}

/** `n` copies of one expected value — `toEqual` then names the day that broke rank. */
function repeated<T>(value: T, times: number): T[] {
  return Array.from({ length: times }, () => value)
}

// ------------------------------------------------------------------------- cases

describe('phase-2 gate · the two faces of a special period (FR-ROS-5a(c), PD-62)', () => {
  let app: TestApp
  let agent: Agent
  let world: World

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    world = await buildWorld()
    // Fully permitted on purpose: `rostering.projection.read` is not the subject here, and a
    // 403 arriving in the middle of a faces assertion tells nobody anything useful.
    ;({ agent } = await app.asStaff())
  })

  it('is built on the window the corpus fixes and the two contract settings PD-62 distinguishes', () => {
    // The premise the other five cases rest on. If the window were read as a CLOSED range
    // the count would be 20, and every number below would be wrong by one nine-hour day in
    // the same direction — which is the failure mode PD-64 exists to make impossible.
    expect(
      [RAMADAN_FROM, RAMADAN_TO],
      'Ramadan 2026 is half-open [from, to) like every other dated row in this schema (PD-64)',
    ).toEqual(['2026-02-18', '2026-03-20'])
    expect(
      [IN_WINDOW.length, OUT_OF_WINDOW.length],
      'the window takes 1–19 March and leaves 20–31: 19 nine-hour days and 12 twelve-hour ones',
    ).toEqual([19, 12])
    expect(
      [IN_WINDOW.at(-1), OUT_OF_WINDOW[0]],
      '`valid_to` is the first EXCLUDED day, so the 19th is inside the window and the 20th is not',
    ).toEqual(['2026-03-19', '2026-03-20'])

    // And the pattern, before any window touches it: 31 × 12 h. Every number in this file is
    // this one reduced on 19 of its days, so a pattern that was not 372 h would make the
    // faces differ for a reason that has nothing to do with the faces.
    expect(
      [world.accepting.unadjustedSeconds, world.refusing.unadjustedSeconds],
      'both men are on the same twelve-hour daily, 31 worked days, 372 h before Ramadan',
    ).toEqual([BILL_ORIGINAL_SECONDS, BILL_ORIGINAL_SECONDS])
  })

  it('records the two contract settings, one of them by never being written to', async () => {
    const { rows } = await ownerPool().query<{ id: string; face: string }>(
      `SELECT id, special_period_billing_face AS face
         FROM commercial_contract
        WHERE id = ANY($1::text[])
        ORDER BY id`,
      [[world.accepting.commercialContractId, world.refusing.commercialContractId].toSorted()],
    )
    const faces = new Map(rows.map((row) => [row.id, row.face]))

    expect(
      faces.get(world.accepting.commercialContractId),
      'PD-62: `accept_adjustment` is the column DEFAULT — this row was never written to, and ' +
        'a client who said nothing accepts the roster his contractor keeps',
    ).toBe('accept_adjustment')
    expect(
      faces.get(world.refusing.commercialContractId),
      'and this one refuses the reduction, which is the whole subject of this file',
    ).toBe('bill_original')
  })

  it('answers the PAYROLL face 315 h for BOTH clients — it never asks what the client agreed to', async () => {
    const accepting = await requiredOn(agent, world.accepting.employmentContractId, 'payroll')
    const refusing = await requiredOn(agent, world.refusing.employmentContractId, 'payroll')

    expect(
      accepting.required.seconds,
      '19 × 9 h + 12 × 12 h = 315 h: the employee is credited the reduced day as a full day',
    ).toBe(PAYROLL_FACE_SECONDS)
    expect(
      refusing.required.seconds,
      'and the SAME 315 h for the client who refuses the reduction — what his client agreed ' +
        'to bill is not a term of his employment, and a payroll face that moved with it ' +
        'would pay two men differently for one identical month',
    ).toBe(PAYROLL_FACE_SECONDS)

    expect(
      [accepting.employed_days, refusing.employed_days],
      'both contracts were live every day of March, so 315 h is out of 31 days and not out of a stub',
    ).toEqual([31, 31])
    expect(
      [accepting.face, refusing.face],
      'the answer says which face it was computed on — a reader cannot otherwise tell which ' +
        'of the two numbers he is holding',
    ).toEqual(['payroll', 'payroll'])

    // `face` defaults to payroll (`requiredHoursQuerySchema`), so the caller who does not
    // know about faces gets the employee's number rather than an error or a client's.
    const defaulted = await requiredOn(agent, world.refusing.employmentContractId)
    expect(
      [defaulted.face, defaulted.required.seconds],
      'omitting `face` answers the payroll face — the default is the employee, not the invoice',
    ).toEqual(['payroll', PAYROLL_FACE_SECONDS])
  })

  it('answers the BILLING face per contract: 315 h accepted, 372 h billed original', async () => {
    const accepting = await requiredOn(agent, world.accepting.employmentContractId, 'billing')
    const refusing = await requiredOn(agent, world.refusing.employmentContractId, 'billing')

    expect(
      accepting.required.seconds,
      'a client on `accept_adjustment` is invoiced the reduced month — the billing face falls ' +
        'through to the window\'s own (kind, value), which is 315 h',
    ).toBe(PAYROLL_FACE_SECONDS)
    expect(
      refusing.required.seconds,
      '«لا دخل لي، أنا أحاسبكم على العشر ساعات»: `bill_original` drops the adjustment on the ' +
        'billing face only, and the invoice is for the 31 × 12 h he bought',
    ).toBe(BILL_ORIGINAL_SECONDS)

    // FR-ROS-5a(d). The gap is not a discrepancy to reconcile away — it is a quantity phase 7
    // posts as its own profitability line, and it exists only because both faces are
    // computable from the same walk.
    const payroll = await requiredOn(agent, world.refusing.employmentContractId, 'payroll')
    expect(
      refusing.required.seconds - payroll.required.seconds,
      'the face gap for this contract is 19 days × 3 h = 57 h — hours the client pays for and ' +
        'no employee was credited (FR-ROS-5a(d), phase 7 prices it)',
    ).toBe(FACE_GAP_SECONDS)

    // …and it is zero for the client who accepted, which is what makes the gap a per-contract
    // fact rather than a property of the window.
    const acceptingPayroll = await requiredOn(agent, world.accepting.employmentContractId, 'payroll')
    expect(
      accepting.required.seconds - acceptingPayroll.required.seconds,
      'a client who accepts the reduction has no gap — the two faces coincide for him',
    ).toBe(0)
  })

  it('lets a row-level billing override beat the contract setting, on the billing face only', async () => {
    // spec §2.4: `w.billing_* ?? (contract.special_period_billing_face = bill_original ? none
    // : (w.adjust_kind, w.adjust_value))`. The pair on the ROW is consulted first, so a single
    // negotiated window overrides the standing arrangement without rewriting the contract.
    await ownerPool().query(
      `UPDATE special_period_adjustment
          SET billing_adjust_kind = 'ratio', billing_adjust_value = $2::numeric
        WHERE id = $1`,
      [world.refusing.windowId, BILLING_OVERRIDE_RATIO],
    )

    const billing = await requiredOn(agent, world.refusing.employmentContractId, 'billing')
    expect(
      billing.required.seconds,
      '19 × 10.8 h + 12 × 12 h = 349.2 h: the window\'s own billing pair wins over ' +
        '`bill_original`, which would have billed the full 372 h',
    ).toBe(ROW_OVERRIDE_SECONDS)
    expect(
      billing.required.seconds,
      'and it is not the contract setting quietly still in force',
    ).not.toBe(BILL_ORIGINAL_SECONDS)

    const payroll = await requiredOn(agent, world.refusing.employmentContractId, 'payroll')
    expect(
      payroll.required.seconds,
      'the pair is a BILLING override: the employee is still credited the ×0.75 the roster ran on',
    ).toBe(PAYROLL_FACE_SECONDS)

    const untouched = await requiredOn(agent, world.accepting.employmentContractId, 'billing')
    expect(
      untouched.required.seconds,
      'and it reached one window over one site — the other client\'s month did not move',
    ).toBe(PAYROLL_FACE_SECONDS)

    // The breakdown has to say which number it resolved, or R-7's face switch shows a total
    // changing for a reason the trace does not contain.
    expect(
      named(billing.breakdown).map((entry) => entry.special_period),
      'every covered day names the ×0.90 the billing face actually resolved, not the ×0.75 ' +
        'the payroll face ran on',
    ).toEqual(repeated(windowNamedAs(world.refusing.windowId, 'billing', BILLING_OVERRIDE_RATIO), 19))
    expect(
      named(billing.breakdown).map((entry) => entry.required_seconds),
      '10.8 h on each of the nineteen covered days',
    ).toEqual(repeated(OVERRIDDEN_SECONDS, 19))
  })

  it('names the window in the breakdown on every affected day and on no other', async () => {
    const payroll = await requiredOn(agent, world.accepting.employmentContractId, 'payroll')
    const breakdown = payroll.breakdown

    // The floor. A breakdown that lost days, or that stopped at the window's edge, would let
    // every partition below pass over a set of two entries.
    expect(
      breakdown.map((entry) => entry.date).toSorted(),
      'one entry per employed date — all 31 days of March, which is also the projection\'s ' +
        '31-entry cap exactly (spec §7)',
    ).toEqual(datesOf(PERIOD))

    expect(
      named(breakdown).map((entry) => entry.date),
      'the window is named on the nineteen days it covers',
    ).toEqual(IN_WINDOW)
    expect(
      unnamed(breakdown).map((entry) => entry.date),
      'and on none of the twelve it does not — «on every affected day» is only half the row; ' +
        'a trace that named March 20 would be explaining a reduction that never happened',
    ).toEqual(OUT_OF_WINDOW)

    expect(
      named(breakdown).map((entry) => entry.special_period),
      'each covered day carries the window\'s id, its name, its (kind, value) and the FACE it ' +
        'was resolved on — R-7 renders this through <WhyThisNumber> and the face switch is ' +
        'unreadable without the last field',
    ).toEqual(repeated(windowNamedAs(world.accepting.windowId, 'payroll', RAMADAN_RATIO), 19))

    expect(
      named(breakdown).map((entry) => entry.required_seconds),
      '12 h × 0.75 = 9 h on each covered day — the mapping the corpus confirms',
    ).toEqual(repeated(REDUCED_SECONDS, 19))
    expect(
      unnamed(breakdown).map((entry) => entry.required_seconds),
      'and a full twelve-hour day on each of the other twelve',
    ).toEqual(repeated(PATTERN_SECONDS, 12))

    // The boundary, on both sides of it. This is the positive control for the partition
    // above: a detector that named every day, or that named none, fails exactly here.
    const nineteenth = breakdown.find((entry) => entry.date === '2026-03-19')
    const twentieth = breakdown.find((entry) => entry.date === '2026-03-20')
    expect(
      nineteenth?.special_period?.id,
      'the last day inside a half-open [2026-02-18, 2026-03-20) window is the 19th',
    ).toBe(world.accepting.windowId)
    expect(
      twentieth?.special_period,
      'and the 20th is outside it — `valid_to` is the first excluded day (PD-64)',
    ).toBeNull()
    expect(
      twentieth?.required_seconds,
      'so the 20th demands its full twelve hours',
    ).toBe(PATTERN_SECONDS)

    // The same nineteen days on the billing face, resolved on that face. This is what the
    // gate row means by «differ exactly by the special-period rule»: the days the two faces
    // disagree on are precisely the days the window covers, and the trace says so.
    const billing = await requiredOn(agent, world.accepting.employmentContractId, 'billing')
    expect(
      named(billing.breakdown).map((entry) => entry.date),
      'the billing face is adjusted on the same nineteen days for a client who accepts it',
    ).toEqual(IN_WINDOW)
    expect(
      named(billing.breakdown).map((entry) => entry.special_period),
      'and each entry records that it was resolved on the BILLING face, at the same ×0.75',
    ).toEqual(repeated(windowNamedAs(world.accepting.windowId, 'billing', RAMADAN_RATIO), 19))
  })

  it('does not make roster-hours face-aware — BR-6a asks what the pattern demanded of the man', async () => {
    // The schemas first, as a pair. One carries `face` and one does not, so the absence below
    // is a decision and not an empty object or a broken property read.
    expect(
      Object.keys(requiredHoursQuerySchema.shape),
      'المطلوب has two faces and its query says so',
    ).toContain('face')
    expect(
      Object.keys(rosterHoursQuerySchema.shape).toSorted(),
      '`roster_hours` has one quantity and one query: the population filters (R-7) and period — no face',
    ).toEqual(['client', 'contract', 'department', 'period', 'person', 'site'])

    const plain = await agent.get(
      `/api/roster-hours?contract=${world.refusing.employmentContractId}&period=${PERIOD}`,
    )
    expect(plain.status, plain.text).toBe(200)
    const plainBody = plain.body as { rows: RosterHoursResponse[]; total_row_count: number }
    expect(plainBody.total_row_count, 'one contract, one row').toBe(1)
    const roster = plainBody.rows[0]!
    expect(
      roster.roster.seconds,
      'the same walk as المطلوب (spec §2.4), so the window applies and the answer is 315 h — ' +
        'and this month has no public holiday, which is the only thing that separates the two',
    ).toBe(PAYROLL_FACE_SECONDS)
    expect(
      roster.roster.seconds,
      'BR-6a prorates rest pay against what the PATTERN demanded of the man. Ramadan changed ' +
        'that; his client\'s billing preference did not, and a denominator that moved with it ' +
        'would pay two men different rest pay for one identical roster',
    ).not.toBe(BILL_ORIGINAL_SECONDS)

    // A `face` on this endpoint may be refused or dropped. It may never be honoured — that is
    // the property, and the third outcome is the one that would be silent in production.
    const withFace = await agent.get(
      `/api/roster-hours?contract=${world.refusing.employmentContractId}&period=${PERIOD}&face=billing`,
    )
    const faceBody = withFace.body as { rows?: Partial<RosterHoursResponse>[] }
    const outcome =
      withFace.status === 422
        ? 'refused'
        : withFace.status === 200 && faceBody.rows?.[0]?.roster?.seconds === PAYROLL_FACE_SECONDS
          ? 'dropped'
          : `honoured — ${withFace.status} ${withFace.text}`
    expect(
      outcome,
      '`roster_hours` takes no `face` parameter at all. Passing one may be rejected (422) or ' +
        'ignored (the payroll-face number), never answered: BR-6a\'s rest proration is about ' +
        'what the pattern demanded of the man, and a client\'s billing preference is not part ' +
        'of that',
    ).toMatch(/^(refused|dropped)$/)
  })
})
