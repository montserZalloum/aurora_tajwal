import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createContractService } from '../../../src/kernel/identity/index.js'
import { buildScopeContext, type ScopeContext } from '../../../src/kernel/iam/index.js'
import { allowedPermissions } from '../../authz/matrix.js'
import { fixtureId, seedSession, seedUser } from '../../fixtures/p0/index.js'
import {
  defaultLegalEntityId,
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
  type LookupsFixture,
  type OrgFixture,
} from '../../fixtures/p1/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `overlaps[]` on the person's contract rows — the PERSISTENT half of FR-EMP-2's overlap
 * report, and the reason E-3 can badge a row «عقد متداخل» on a page the operator merely
 * opened.
 *
 * The rule under test is a LIFETIME, not a new permission. `warnings[]` already answers a
 * write and `two-concurrent-contracts.spec.ts` pins it; it lives for exactly one response,
 * so a reviewer opening the file the next morning is told nothing at all — and with many
 * concurrent contracts per person being the NORMAL case (FR-EMP-2), that reviewer is
 * precisely the one who needs to know that the شهري row in front of him is not the whole
 * of the man's month. So the same overlap is computed from the STORED rows on every read.
 *
 * Every case below therefore READS and never writes. A `warnings[]` copied onto the read
 * path would pass a spec that saved something first and fail all of these.
 *
 * Three properties are the case bank rather than style:
 *
 *   **Overlap is the RANGE intersection, not liveness on the as-of date.** The customer's
 *   own file that prompted this: a man carries a contract from 09-22 and another from
 *   09-23, and on 09-22 the list shows one row. That row still overlaps the row it does
 *   not show, and a badge computed from "what else is on this page" would say it does not.
 *
 *   **The vocabulary is `warningsFor`'s.** `overlap_same_site` and `overlap_other_site`
 *   mean here what they mean in the write's response, off ONE closed set
 *   (`CONTRACT_OVERLAP_CODES`) — the reviewer's next question is «هل المسميان مختلفان؟»
 *   for the first and «من أي موقع يُدفع له؟» for the second, and two vocabularies for one
 *   fact get reconciled by believing neither.
 *
 *   **Absent is not empty.** A row with no overlap carries no `overlaps` key. `[]` on
 *   every row of every read would promise the field is computed on the org-side list and
 *   the single-contract read too, and it is not.
 *
 * Nothing here changes what is allowed: `employment_contract_no_same_post_overlap` still
 * refuses the same (site, department, title) overlap and this file never sees one, because
 * a refused row is not a stored row and cannot be reported about.
 */

/** Both contracts of the cross-site pair are live on this date. */
const AS_OF = '2026-05-15'

/** The corpus's own rates, as decimal STRINGS (INV-5). */
const MONTHLY_RATE = '600.0000'
const DAILY_RATE = '25.0000'

type World = { org: OrgFixture; other: OrgFixture; lookups: LookupsFixture }

async function seedWorld(): Promise<World> {
  const org = await seedOrgFixture({ n: 1 })
  const other = await seedOrgFixture({ n: 2 })
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  return { org, other, lookups }
}

async function hrContext(): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  const { id } = await seedUser({
    id: fixtureId('HROVERLAPBADGE', 1),
    login: 'hr-persistent-overlap',
    realm: 'staff',
    roles: [{ code: 'hr', permissions: [...allowedPermissions('hr')] }],
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
  })
  return buildScopeContext(await seedSession(id, { realm: 'staff' }), AS_OF)
}

type Overlap = NonNullable<
  Awaited<ReturnType<ReturnType<typeof createContractService>['forPerson']>>[number]['overlaps']
>[number]

/**
 * زيد (A3): شهري at one site, يوميات at another, the same days. Seeded rather than
 * written through the service, so no `warnings[]` is ever produced in this file.
 */
async function seedCrossSitePair(world: World) {
  const person = await seedPersonFixture({ n: 1, nameAr: 'زيد المشاقبة', masterJobNumber: '82402' })
  const monthly = await seedContractFixture({
    n: 1,
    personId: person.id,
    siteId: world.org.siteId,
    departmentId: world.org.openDepartmentId,
    jobTitleId: world.lookups.jobTitleIds[0],
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: MONTHLY_RATE,
    isPrimary: true,
  })
  const daily = await seedContractFixture({
    n: 2,
    personId: person.id,
    siteId: world.other.siteId,
    departmentId: world.other.openDepartmentId,
    jobTitleId: world.lookups.jobTitleIds[1],
    attendanceType: 'يوميات',
    payRateKind: 'daily',
    payRate: DAILY_RATE,
  })
  return { personId: person.id, monthlyId: monthly.id, dailyId: daily.id }
}

/**
 * عتويل (A2): two posts at ONE site, different titles, overlapping. The pair the
 * EXCLUDE constraint deliberately permits — «ممكن ميكانيكي يكون فيه أربعة ريتات» (س53).
 */
async function seedSameSitePair(world: World) {
  const person = await seedPersonFixture({ n: 3, nameAr: 'عتويل', masterJobNumber: '82403' })
  const first = await seedContractFixture({
    n: 3,
    personId: person.id,
    siteId: world.org.siteId,
    departmentId: world.org.openDepartmentId,
    jobTitleId: world.lookups.jobTitleIds[0],
    attendanceType: 'شفتات',
    payRateKind: 'hourly',
    payRate: '2.2500',
  })
  const second = await seedContractFixture({
    n: 4,
    personId: person.id,
    siteId: world.org.siteId,
    departmentId: world.org.openDepartmentId,
    jobTitleId: world.lookups.jobTitleIds[1],
    attendanceType: 'شفتات',
    payRateKind: 'hourly',
    payRate: '3.1000',
  })
  return { personId: person.id, firstId: first.id, secondId: second.id }
}

function overlapsOf(
  rows: ReadonlyArray<{ id: string; overlaps?: readonly Overlap[] }>,
  id: string,
): readonly Overlap[] | undefined {
  const row = rows.find((candidate) => candidate.id === id)
  if (!row) throw new Error(`no contract row for ${id}`)
  return row.overlaps
}

describe('the overlap a person\'s file reports comes off the stored rows', () => {
  let world: World
  let ctx: ScopeContext

  beforeEach(async () => {
    world = await seedWorld()
    ctx = await hrContext()
  })

  it('names the other contract on both rows of A3\'s cross-site pair, on a plain read', async () => {
    const seeded = await seedCrossSitePair(world)
    const rows = await createContractService().forPerson(seeded.personId, AS_OF, ctx)

    expect(rows).toHaveLength(2)
    const onMonthly = overlapsOf(rows, seeded.monthlyId) ?? []
    const onDaily = overlapsOf(rows, seeded.dailyId) ?? []

    expect(onMonthly.map((o) => o.contract_id)).toEqual([seeded.dailyId])
    expect(onDaily.map((o) => o.contract_id)).toEqual([seeded.monthlyId])
    // A3's vocabulary: «من أي موقع يُدفع له؟».
    expect(onMonthly[0]?.code).toBe('overlap_other_site')
    expect(onDaily[0]?.code).toBe('overlap_other_site')
    expect(onMonthly[0]?.site_id).toBe(world.other.siteId)
    expect(onDaily[0]?.site_id).toBe(world.org.siteId)
  })

  it('names A2\'s same-site pair with the same-site code', async () => {
    const seeded = await seedSameSitePair(world)
    const rows = await createContractService().forPerson(seeded.personId, AS_OF, ctx)

    // The pair the constraint PERMITS — two titles at one site. It is reported and it is
    // not a defect: عتويل's file is correct and has been for years.
    expect(overlapsOf(rows, seeded.firstId)?.[0]?.code).toBe('overlap_same_site')
    expect(overlapsOf(rows, seeded.secondId)?.[0]?.code).toBe('overlap_same_site')
    expect(overlapsOf(rows, seeded.firstId)?.[0]?.contract_id).toBe(seeded.secondId)
  })

  it('carries the other post and its period, so the badge can answer «مع أي عقد؟»', async () => {
    const seeded = await seedCrossSitePair(world)
    const rows = await createContractService().forPerson(seeded.personId, AS_OF, ctx)
    const overlap = overlapsOf(rows, seeded.monthlyId)?.[0]

    expect(overlap?.site_name_ar, 'the site the other post is at').toBeTruthy()
    expect(overlap?.job_title_ar, 'which of his titles it is').toBeTruthy()
    expect(overlap?.effective_from).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    // A business date is a `yyyy-MM-dd` STRING all the way to the wire (CONVENTIONS §3):
    // an open-ended contract says `null` and never a UTC-midnight instant.
    expect(overlap?.effective_to).toBeNull()
  })

  it('reports an overlap with a contract the as-of read does not RETURN', async () => {
    // The customer's own file, 22 Sep: one contract opens today and the next opens
    // tomorrow, so «كما في تاريخ = اليوم» lists exactly one row. The row it lists still
    // overlaps the row it does not, and a badge computed from the rows on the page would
    // be silent on the one file that most needs it.
    const person = await seedPersonFixture({ n: 5, nameAr: 'منتصر', masterJobNumber: '960002' })
    const today = await seedContractFixture({
      n: 5,
      personId: person.id,
      siteId: world.org.siteId,
      departmentId: world.org.openDepartmentId,
      jobTitleId: world.lookups.jobTitleIds[0],
      effectiveFrom: AS_OF,
      payRate: '650.0000',
    })
    const tomorrow = await seedContractFixture({
      n: 6,
      personId: person.id,
      siteId: world.org.siteId,
      departmentId: world.org.openDepartmentId,
      jobTitleId: world.lookups.jobTitleIds[1],
      effectiveFrom: '2026-05-16',
      payRate: '400.0000',
    })

    const rows = await createContractService().forPerson(person.id, AS_OF, ctx)
    expect(rows.map((row) => row.id), 'only the row live on the as-of date').toEqual([today.id])
    expect(overlapsOf(rows, today.id)?.map((o) => o.contract_id)).toEqual([tomorrow.id])
  })

  it('leaves the key off a row that overlaps nothing, rather than sending []', async () => {
    // «Absent» and «empty» are different facts and the screen renders both as silence —
    // but `[]` everywhere would claim the field is computed on reads that never ask for it.
    const person = await seedPersonFixture({ n: 7, nameAr: 'وحيد العقد', masterJobNumber: '82407' })
    const only = await seedContractFixture({
      n: 7,
      personId: person.id,
      siteId: world.org.siteId,
      departmentId: world.org.openDepartmentId,
      jobTitleId: world.lookups.jobTitleIds[0],
    })

    const rows = await createContractService().forPerson(person.id, AS_OF, ctx)
    expect(rows).toHaveLength(1)
    expect(overlapsOf(rows, only.id)).toBeUndefined()
  })

  it('does not report a contract whose period ended before this one opened', async () => {
    // `[from, to)` — the closed row's last day is the day BEFORE the successor's first,
    // so the two share zero days and neither is the other's overlap (A8, DD-9).
    const person = await seedPersonFixture({ n: 8, nameAr: 'مُعدَّل', masterJobNumber: '82408' })
    const closed = await seedContractFixture({
      n: 8,
      personId: person.id,
      siteId: world.org.siteId,
      departmentId: world.org.openDepartmentId,
      jobTitleId: world.lookups.jobTitleIds[0],
      effectiveFrom: '2026-01-01',
      effectiveTo: AS_OF,
    })
    const successor = await seedContractFixture({
      n: 9,
      personId: person.id,
      siteId: world.org.siteId,
      departmentId: world.org.openDepartmentId,
      jobTitleId: world.lookups.jobTitleIds[0],
      effectiveFrom: AS_OF,
    })

    const live = await createContractService().forPerson(person.id, AS_OF, ctx)
    expect(live.map((row) => row.id)).toEqual([successor.id])
    expect(overlapsOf(live, successor.id)).toBeUndefined()

    const before = await createContractService().forPerson(person.id, '2026-03-01', ctx)
    expect(before.map((row) => row.id)).toEqual([closed.id])
    expect(overlapsOf(before, closed.id)).toBeUndefined()
  })

  it('reports the same overlap on the PAGED read the screen actually calls', async () => {
    const seeded = await seedCrossSitePair(world)
    const page = await createContractService().forPersonPage(seeded.personId, AS_OF, ctx, {
      page: 1,
      limit: 50,
      offset: 0,
    })

    expect(page.total_row_count).toBe(2)
    expect(overlapsOf(page.rows, seeded.monthlyId)?.[0]?.contract_id).toBe(seeded.dailyId)
  })
})

describe('GET /persons/{id}/contracts carries the overlap to the screen', () => {
  let app: TestApp
  let world: World

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    world = await seedWorld()
  })

  it('puts overlaps[] on the row, on a GET with no write before it', async () => {
    const seeded = await seedCrossSitePair(world)
    const { agent } = await app.asStaff()
    const response = await agent.get(
      `/api/persons/${seeded.personId}/contracts?as_of=${AS_OF}`,
    )

    expect(response.status).toBe(200)
    const rows = response.body.rows as Array<{ id: string; overlaps?: Overlap[] }>
    const monthly = rows.find((row) => row.id === seeded.monthlyId)
    expect(monthly?.overlaps, 'the row the badge hangs on').toHaveLength(1)
    expect(monthly?.overlaps?.[0]?.contract_id).toBe(seeded.dailyId)
    expect(monthly?.overlaps?.[0]?.code).toBe('overlap_other_site')
  })
})
