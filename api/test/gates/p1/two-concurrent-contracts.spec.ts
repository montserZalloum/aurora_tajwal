import { createContractSchema, createPersonSchema } from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createContractService, createPersonService } from '../../../src/kernel/identity/index.js'
import { buildScopeContext, type ScopeContext } from '../../../src/kernel/iam/index.js'
import { allowedPermissions } from '../../authz/matrix.js'
import { fixtureId, seedSession, seedUser } from '../../fixtures/p0/index.js'
import {
  defaultLegalEntityId,
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
  seedTagFixture,
  type LookupsFixture,
  type OrgFixture,
} from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Phase-1 exit gate — gate.md §2, row `gates/p1/two-concurrent-contracts.spec.ts`, and
 * the PRD §9 gate SENTENCE for this phase: «a person with 2 concurrent contracts is
 * representable and queryable».
 *
 * Verbatim from gate.md: "a person created with two contracts (different sites, `شهري` +
 * `يوميات`) is returned by `GET /persons/{id}/contracts?as_of=` with both, by
 * `GET /persons?site=` under each site, and by `GET /tags/{id}/members` for a
 * contract-level tag on only one of them".
 *
 * The corpus is unambiguous about why this is the gate sentence rather than a nice-to-have:
 *
 *   **A3** — زيد المشاقبة is monthly in التعبئة and daily in الشافطة, in two files at the
 *   same time. The previous system could hold one row per man, so the two files could never
 *   be reconciled: whichever file was loaded second overwrote the first man's type, and his
 *   daily days were paid at a monthly rate for as long as nobody noticed.
 *
 *   **A4** — four «M» persons hold a live contract at Cementra Other and a live contract at
 *   another client's site. They were simply ABSENT from the July Cementra payroll because
 *   their money came from elsewhere, and the sheet had no way to say so.
 *
 *   **A2** — عتويل holds two live contracts at ONE site with different titles and two
 *   different hourly rates. «ممكن ميكانيكي يكون فيه أربعة ريتات» (س53).
 *
 * So FR-EMP-2's "many concurrent contracts per person is the NORMAL case" is asserted here
 * on all three of its halves — the schema admits it, the services return it, and the
 * endpoints the gate names answer it — because each half has its own way of quietly
 * failing. A schema that admits two rows is worth nothing if the read returns one; a
 * service that returns two is worth nothing if no route reaches it (phase 0 shipped an
 * authentication service with no `POST /api/auth/login` in front of it, and 820 tests
 * passed).
 *
 * Tags are on the CONTRACT (PD-10, third meeting §5.4) precisely because of this person: he
 * is annotated «يوجد بصمة» on one post and not on the other, and a person-level tag could
 * not express that. `tag_membership(subject_kind = 'contract')` is the only store —
 * `employment_contract.tags[]` was deliberately not created (0103's comment), so the read
 * model joins it at query time and cannot drift from the tag screen.
 *
 * Red until P1-T05 (persons) and P1-T06 (contracts) for the service block, and until the
 * phase-1 controllers exist for the HTTP block. The first block is GREEN today: migration
 * 0103 has landed and the schema half of the sentence is already true — it is here so that
 * a later tightening of `employment_contract_no_same_post_overlap` (widening the key to
 * `person_id` alone, say) fails this gate instead of a payroll run.
 */

/** Every contract below is live on this date, and every as-of read uses it. */
const AS_OF = '2026-05-15'

/** Before either contract starts (both open at `CONTRACT_EFFECTIVE_FROM` = 2026-01-01). */
const BEFORE_BOTH = '2025-12-31'

/**
 * The two rates, as decimal STRINGS (INV-5). They are INPUTS the spec supplies and reads
 * back — never a number the implementation computed — and they are kept apart so a read
 * that returned one contract twice is visible in the assertion rather than plausible.
 */
const MONTHLY_RATE = '600.0000'
const DAILY_RATE = '25.0000'

/** A10's annotation, reused because it is the corpus's own contract-level tag. */
const TAG_CODE = 'HAS_FINGERPRINT'
const TAG_NAME_AR = 'يوجد بصمة'

type World = { org: OrgFixture; other: OrgFixture; lookups: LookupsFixture }

/**
 * Two clients, two sites, one catalogue. Two ORGS rather than two departments of one site,
 * because the gate sentence says "different sites" — that is A4's shape, and it is the one
 * a `?site=` filter can actually be wrong about.
 */
async function seedWorld(): Promise<World> {
  const org = await seedOrgFixture({ n: 1 })
  const other = await seedOrgFixture({ n: 2 })
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  return { org, other, lookups }
}

/**
 * The HR context every service call in this file runs under. Permissions come from
 * `authz/matrix.ts` and not from a list here, so a spec cannot pass against a permission
 * the matrix denies; the data scope is the whole legal entity, because this gate is about
 * concurrency and not about scoping (`scoped-external-rep.spec.ts` owns that).
 */
async function hrContext(): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  const { id } = await seedUser({
    id: fixtureId('HRTWOCONTRACTS', 1),
    login: 'hr-two-concurrent-contracts',
    realm: 'staff',
    roles: [{ code: 'hr', permissions: [...allowedPermissions('hr')] }],
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
  })
  return buildScopeContext(await seedSession(id, { realm: 'staff' }), AS_OF)
}

async function countOf(sql: string, values: readonly unknown[] = []): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(sql, [...values])
  // pg hands counts back as STRINGS (the type-parser override in platform/db); `count(*)`
  // read as a number would be `NaN` here and every assertion below would be vacuous.
  return Number(rows[0]?.count ?? '0')
}

/** The two contracts of the man under test, seeded rather than created through a service. */
async function seedTheTwoContracts(world: World): Promise<{
  personId: string
  monthlyContractId: string
  dailyContractId: string
  tagId: string
}> {
  const person = await seedPersonFixture({
    n: 1,
    nameAr: 'زيد المشاقبة',
    masterJobNumber: '82402',
  })

  const monthly = await seedContractFixture({
    n: 1,
    personId: person.id,
    siteId: world.org.siteId,
    departmentId: world.org.openDepartmentId,
    jobTitleId: world.lookups.jobTitleIds[0],
    gradeId: world.lookups.gradeIds[0],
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
    gradeId: world.lookups.gradeIds[1],
    attendanceType: 'يوميات',
    payRateKind: 'daily',
    payRate: DAILY_RATE,
  })

  // On the MONTHLY contract only. The whole point of PD-10: this man is «يوجد بصمة» on one
  // post and not on the other, and a tag hanging off the person could not say that.
  const tag = await seedTagFixture({
    n: 1,
    code: TAG_CODE,
    nameAr: TAG_NAME_AR,
    appliesTo: ['contract'],
    subjectKind: 'contract',
    subjectRef: monthly.id,
  })

  return {
    personId: person.id,
    monthlyContractId: monthly.id,
    dailyContractId: daily.id,
    tagId: tag.tagId,
  }
}

describe('P1 gate · two concurrent contracts are representable at the schema', () => {
  // GREEN TODAY, deliberately. Migration 0103 has landed, so this block asserts the
  // property against the live database rather than against a service that does not exist
  // yet. It fails the day somebody widens `employment_contract_no_same_post_overlap` to
  // key on `person_id` alone — which is the "obvious" fix the first time a duplicate row
  // appears in the wild, and which would make A2, A3 and A4 unrepresentable.
  let world: World

  beforeEach(async () => {
    world = await seedWorld()
  })

  it('accepts a شهري and a يوميات contract for one man on the same day', async () => {
    const seeded = await seedTheTwoContracts(world)

    const live = await countOf(
      `SELECT count(*)::text AS count
         FROM employment_contract
        WHERE person_id = $1
          AND effective_from <= $2::date
          AND (effective_to IS NULL OR $2::date < effective_to)`,
      [seeded.personId, AS_OF],
    )
    expect(live, 'both contracts are live on the same day').toBe(2)

    const { rows } = await ownerPool().query<{
      site_id: string
      attendance_type: string
      pay_rate: string
    }>(
      `SELECT site_id, attendance_type, pay_rate::text AS pay_rate
         FROM employment_contract
        WHERE person_id = $1
        ORDER BY attendance_type`,
      [seeded.personId],
    )
    expect(rows.map((r) => r.attendance_type).toSorted()).toEqual(['شهري', 'يوميات'].toSorted())
    // Different SITES, which is A4's shape and the one the `?site=` filter can get wrong.
    expect(new Set(rows.map((r) => r.site_id)).size, 'one man, two sites').toBe(2)
    // Money is a decimal STRING at rest and on the wire (INV-5); `::text` is how it stays
    // one here, and a rate read as a float has already lost the argument.
    expect(rows.map((r) => r.pay_rate).toSorted()).toEqual(
      [MONTHLY_RATE, DAILY_RATE].toSorted(),
    )
  })

  it('still refuses the same post twice — the overlap that IS a data-entry error', async () => {
    // The mirror of the case above, and the reason the constraint is keyed the way it is.
    // «Two contracts» is normal; «two contracts for the same man, same site, same
    // department, same title, at the same time» is somebody entering a row twice, and 0103
    // rejects it with an exclusion violation rather than with a service check a later write
    // path could forget to run.
    const seeded = await seedTheTwoContracts(world)
    const legalEntityId = await defaultLegalEntityId()

    await expect(
      ownerPool().query(
        `INSERT INTO employment_contract
           (id, legal_entity_id, person_id, site_id, department_id, job_title_id,
            attendance_type, effective_from, pay_rate_kind, pay_rate, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, 'شهري', $7::date, 'monthly', $8::numeric, 'gate')`,
        [
          fixtureId('DUPPOST', 1),
          legalEntityId,
          seeded.personId,
          world.org.siteId,
          world.org.openDepartmentId,
          world.lookups.jobTitleIds[0],
          AS_OF,
          MONTHLY_RATE,
        ],
      ),
    ).rejects.toMatchObject({ code: '23P01' })
  })

  it('carries the contract-level tag on exactly one of the two posts', async () => {
    const seeded = await seedTheTwoContracts(world)

    const tagged = await countOf(
      `SELECT count(*)::text AS count
         FROM tag_membership
        WHERE tag_id = $1 AND subject_kind = 'contract'`,
      [seeded.tagId],
    )
    expect(tagged, 'one membership, on the monthly post only').toBe(1)

    const onTheOther = await countOf(
      `SELECT count(*)::text AS count
         FROM tag_membership
        WHERE tag_id = $1 AND subject_ref = $2`,
      [seeded.tagId, seeded.dailyContractId],
    )
    expect(onTheOther, 'the daily post carries nothing').toBe(0)
  })
})

describe('P1 gate · the identity services return both contracts', () => {
  // RED until P1-T05 (persons) and P1-T06 (contracts): both factories throw
  // "P1-Txx has not run". The point of driving the WRITE through the services rather than
  // seeding it is that "representable" has to include the path a user actually takes —
  // E-3's «إضافة عقد» on a man who already holds one.
  let world: World
  let ctx: ScopeContext

  beforeEach(async () => {
    world = await seedWorld()
    ctx = await hrContext()
  })

  it('BD-B19 · allocates distinct master numbers for concurrent person creates', async () => {
    const persons = createPersonService()
    const [first, second] = await Promise.all([
      persons.create(createPersonSchema.parse({ name_ar: 'شخص متزامن أول', hire_date: AS_OF }), ctx),
      persons.create(createPersonSchema.parse({ name_ar: 'شخص متزامن ثان', hire_date: AS_OF }), ctx),
    ])
    expect(first.master_job_number).toMatch(/^\d+$/)
    expect(second.master_job_number).toMatch(/^\d+$/)
    expect(first.master_job_number).not.toBe(second.master_job_number)
    expect(BigInt(second.master_job_number!)).toBeGreaterThan(BigInt(first.master_job_number!))
  })

  it('creates a person with two live contracts at two sites and reads both back', async () => {
    const persons = createPersonService()
    const contracts = createContractService()

    // `createPersonSchema.parse` rather than a hand-written object literal: the schema owns
    // the defaults (national_id null, ss_enrolled false …) and the A10 refusal, so a spec
    // that built the payload by hand could pass against a shape the API would reject.
    const person = await persons.create(
      createPersonSchema.parse({
        name_ar: 'زيد المشاقبة',
        hire_date: '2026-01-01',
        national_id: '9990000003',
      }),
      ctx,
    )

    const monthly = await contracts.create(
      person.id,
      createContractSchema.parse({
        site_id: world.org.siteId,
        department_id: world.org.openDepartmentId,
        job_title_id: world.lookups.jobTitleIds[0],
        grade_id: world.lookups.gradeIds[0],
        attendance_type: 'شهري',
        effective_from: '2026-01-01',
        pay_rate_kind: 'monthly',
        pay_rate: MONTHLY_RATE,
        is_primary: true,
      }),
      ctx,
    )
    expect(monthly.warnings, 'the first contract overlaps nothing').toEqual([])

    const daily = await contracts.create(
      person.id,
      createContractSchema.parse({
        site_id: world.other.siteId,
        department_id: world.other.openDepartmentId,
        job_title_id: world.lookups.jobTitleIds[1],
        grade_id: world.lookups.gradeIds[1],
        attendance_type: 'يوميات',
        effective_from: '2026-01-01',
        pay_rate_kind: 'daily',
        pay_rate: DAILY_RATE,
      }),
      ctx,
    )

    // The second contract is SAVED, and the overlap is reported rather than refused. E-3
    // renders this as the amber `Callout` naming the other contract — «مع أي عقد؟» is the
    // reviewer's actual question, and "an overlap exists" answers nobody (FR-EMP-2).
    expect(daily.contract.id).toBeTruthy()
    expect(daily.warnings, 'a cross-site overlap warns, it does not block').toHaveLength(1)
    expect(daily.warnings[0]?.code).toBe('overlap_other_site')
    expect(daily.warnings[0]?.contract_id).toBe(monthly.contract.id)
    expect(daily.warnings[0]?.site_id).toBe(world.org.siteId)

    const live = await contracts.forPerson(person.id, AS_OF, ctx)
    expect(live, 'both contracts live on 2026-05-15').toHaveLength(2)
    expect(live.map((row) => row.id).toSorted()).toEqual(
      [monthly.contract.id, daily.contract.id].toSorted(),
    )
    expect(live.map((row) => row.attendance_type).toSorted()).toEqual(
      ['شهري', 'يوميات'].toSorted(),
    )
    expect(live.map((row) => row.site_id).toSorted()).toEqual(
      [world.org.siteId, world.other.siteId].toSorted(),
    )
    // Rates are decimal strings, and they belong to the CONTRACT — never to the title
    // (`title-rate-not-in-money-path.spec.ts` is the other half of that rule).
    expect(live.map((row) => row.pay_rate).toSorted()).toEqual(
      [MONTHLY_RATE, DAILY_RATE].toSorted(),
    )
  })

  it('walks the as-of date rather than returning whatever is on the row today', async () => {
    // Half-open `[from, to)` everywhere (CONVENTIONS §3). A read that ignored `as_of` and
    // returned "the current contracts" would pass every assertion above and be wrong on
    // every historical question — which is exactly how A2's July rate swap became
    // unanswerable in the source sheets.
    const seeded = await seedTheTwoContracts(world)
    const contracts = createContractService()

    expect(await contracts.forPerson(seeded.personId, AS_OF, ctx)).toHaveLength(2)
    expect(
      await contracts.forPerson(seeded.personId, BEFORE_BOTH, ctx),
      'neither contract had started on 2025-12-31',
    ).toHaveLength(0)
  })

  it('lists the man under each of his two sites, once', async () => {
    const seeded = await seedTheTwoContracts(world)
    const persons = createPersonService()

    for (const siteId of [world.org.siteId, world.other.siteId]) {
      const page = await persons.list({ site: siteId, limit: 50, offset: 0 }, ctx)
      expect(page.rows.map((row) => row.id), `visible at ${siteId}`).toEqual([seeded.personId])
      // `total_row_count` spans the whole filtered set and never the page (INV-9,
      // CONVENTIONS §4). One man holds two contracts; he is one row, not two.
      expect(page.total_row_count, 'one man, not one row per contract').toBe(1)
    }

    const all = await persons.list({ limit: 50, offset: 0 }, ctx)
    expect(all.rows).toHaveLength(1)
    expect(all.rows[0]?.sites.toSorted(), 'both sites on the one row (A3, A4)').toEqual(
      [world.org.siteId, world.other.siteId].toSorted(),
    )
    expect(all.rows[0]?.attendance_types.toSorted()).toEqual(['شهري', 'يوميات'].toSorted())
  })

  it('joins the contract tag at query time, on the tagged post only', async () => {
    const seeded = await seedTheTwoContracts(world)
    const contracts = createContractService()

    const live = await contracts.forPerson(seeded.personId, AS_OF, ctx)
    const monthly = live.find((row) => row.id === seeded.monthlyContractId)
    const daily = live.find((row) => row.id === seeded.dailyContractId)

    // The membership is asserted by COUNT rather than by value: whether the read model
    // carries the tag's code or its Arabic name is the implementer's choice, and pinning it
    // here would be inventing a contract. What may not vary is which contract carries it.
    expect(monthly?.tags, 'the شهري post is «يوجد بصمة»').toHaveLength(1)
    expect(daily?.tags, 'the يوميات post carries nothing').toEqual([])
  })
})

describe('P1 gate · the endpoints gate.md names answer for both contracts', () => {
  // RED until the phase-1 controllers exist — a 404, not a "P1-Txx has not run".
  //
  // This block is seeded through the FIXTURES rather than through the services on purpose:
  // it must fail because the ROUTE is missing and for no other reason. Phase 0 shipped a
  // complete, tested `AuthService` behind no `POST /api/auth/login` at all; both lanes were
  // individually reasonable and nobody could log in. Every gate row that names a path now
  // gets asserted at the path.
  let app: TestApp
  let world: World
  let seeded: Awaited<ReturnType<typeof seedTheTwoContracts>>

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    // Seeded per TEST, never in `beforeAll`: `test/setup.ts` truncates in a `beforeEach`,
    // so anything seeded once per file is gone before the first `it` runs.
    world = await seedWorld()
    seeded = await seedTheTwoContracts(world)
  })

  it('GET /persons/{id}/contracts?as_of= returns both', async () => {
    const { agent } = await app.asStaff()
    const response = await agent.get(
      `/api/persons/${seeded.personId}/contracts?as_of=${AS_OF}`,
    )

    expect(response.status, 'the route must exist and answer').toBe(200)
    const ids = (response.body.rows as Array<{ id: string }>).map((row) => row.id)
    expect(ids.toSorted()).toEqual(
      [seeded.monthlyContractId, seeded.dailyContractId].toSorted(),
    )
    expect(response.body.total_row_count, 'CONVENTIONS §4: every list carries it').toBe(2)
  })

  it('GET /persons?site= lists him under each site', async () => {
    const { agent } = await app.asStaff()

    for (const siteId of [world.org.siteId, world.other.siteId]) {
      const response = await agent.get(`/api/persons?site=${siteId}`)
      expect(response.status).toBe(200)
      const ids = (response.body.rows as Array<{ id: string }>).map((row) => row.id)
      expect(ids, `E-1 under ${siteId}`).toEqual([seeded.personId])
      expect(response.body.total_row_count).toBe(1)
    }
  })

  it('GET /tags/{id}/members lists the tagged contract and not the other one', async () => {
    const { agent } = await app.asStaff()
    const response = await agent.get(`/api/tags/${seeded.tagId}/members?as_of=${AS_OF}`)

    expect(response.status, 'phase 0 shipped GET /tags; membership is this phase').toBe(200)
    expect(response.body.total_row_count, 'one member: the شهري post').toBe(1)

    // Shape-agnostic on purpose. Whether a member row is `{subject_ref}`, `{contract_id}`
    // or a joined contract projection is the implementer's call; that the MEMBER is the
    // monthly contract and not the daily one is the gate's.
    const body = JSON.stringify(response.body)
    expect(body).toContain(seeded.monthlyContractId)
    expect(body, 'the untagged post is not a member').not.toContain(seeded.dailyContractId)
  })

  it('GET /tags/{id}/members?subject_ref= narrows to that one subject', async () => {
    const { agent } = await app.asStaff()
    const tagged = await agent.get(`/api/tags/${seeded.tagId}/members?as_of=${AS_OF}&subject_ref=${seeded.monthlyContractId}`)
    expect(tagged.status).toBe(200)
    expect((tagged.body.rows as Array<{ subject_ref: string }>).map((row) => row.subject_ref)).toEqual([seeded.monthlyContractId])

    const untagged = await agent.get(`/api/tags/${seeded.tagId}/members?as_of=${AS_OF}&subject_ref=${seeded.dailyContractId}`)
    expect(untagged.status).toBe(200)
    expect(untagged.body.total_row_count, 'the daily post carries no membership').toBe(0)
  })

  it('GET /tags/{id}/members returns the reason the membership was granted with', async () => {
    const { agent } = await app.asStaff()
    // Dated far ahead so no other case's as-of read can see it.
    const granted = await agent.post(`/api/tags/${seeded.tagId}/members`).send({
      subject_kind: 'contract', subject_ref: seeded.dailyContractId, valid_from: '2099-01-01', reason: 'تكليف ليلي مؤقت',
    })
    expect(granted.status).toBe(201)
    expect(granted.body.reason).toBe('تكليف ليلي مؤقت')

    const listed = await agent.get(`/api/tags/${seeded.tagId}/members?as_of=2099-01-01&subject_ref=${seeded.dailyContractId}`)
    expect(listed.status).toBe(200)
    expect(listed.body.rows[0]?.reason, 'A-16 «السبب» reads this field').toBe('تكليف ليلي مؤقت')
    expect(listed.body.rows[0]?.granted_by).toBeTruthy()
  })
})
