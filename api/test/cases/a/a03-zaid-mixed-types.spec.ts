import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { TargetingSubject } from '@tajwal/contracts'
import {
  createContractCohortSource,
  createContractService,
} from '../../../src/kernel/identity/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { PERMISSIONS } from '../../authz/matrix.js'
import {
  seedLookupsFixture,
  seedOrgFixture,
  witnessMashaqbeh,
  type LookupsFixture,
  type MashaqbehFixture,
  type OrgFixture,
} from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * **A3 — زيد المشاقبة: شهري in التعبئة and يوميات in الشافطة, on the same day.**
 *
 * `docs/phases/phase-1-org-identity-access/gate.md` §2, row
 * `cases/a/a03-zaid-mixed-types.spec.ts`, verbatim:
 *
 *   "one person with a `شهري` contract in التعبئة and a `يوميات` contract in الشافطة,
 *    both live on the same day; both appear in
 *    `GET /sites/{cementra}/departments/{x}/contracts`; `ContractCohortSource` yields
 *    two vectors with the same `person_id`"
 *
 * The corpus (requirements §10, case A3, source «Cementra 5»): زيد is monthly in packing
 * and daily on the suction unit, and he is in two files at once. In the source system
 * those were two different sheets with two different owners, and neither sheet knew the
 * other existed — so he was one man in packing's headcount and a different man in the
 * suction unit's, with no key joining them and no total that counted him once.
 *
 * The behaviour that closes it is not exotic: `employment_contract` is per POST, not per
 * person, and `attendance_type` is a mandatory COLUMN on that row rather than a tag
 * (PD-10, third meeting §5.4). Everything this file asserts follows from those two
 * decisions being real rather than intended:
 *
 *   the DATABASE lets one man hold both, and the exclusion constraint refuses only the
 *   same (site, department, title) twice — which these two are not.
 *
 *   the ORG-side listing sees both. A department's list is its own headcount; the
 *   site's list is both of زيد's rows and still ONE man, which is the sentence the two
 *   sheets could not say between them.
 *
 *   `ContractCohortSource` yields TWO vectors carrying the SAME `person_id`. This is the
 *   one with money behind it. A cohort source keyed on the person would collapse زيد to
 *   a single vector and the completeness check would certify a rule set that covers his
 *   monthly contract and says nothing at all about his daily one — the phase-0 failure
 *   (third meeting §5.3) repeated one layer down.
 *
 * Red for: `createContractService()` throws «P1-T06 has not run»,
 * `createContractCohortSource()` throws «P1-T07 has not run», and no contract listing
 * route is mounted. The DB-level cases are green today (migrations 0101/0103 landed) and
 * say so where they are.
 */

/** Both contracts open on 2026-01-01 and neither closes: any date in the year is «the
 *  same day». This one is chosen to sit inside the May file the case comes from. */
const AS_OF = '2026-05-15'

/** `enumerate()` takes a period, and the cohort's date is the period's first day
 *  (spec §6, `kernel/rules/completeness/cohort-source.ts`). May, for the same reason. */
const PERIOD = '2026-05'

/** The customer's own words for the two departments. Stored as written — a translation
 *  layer here is one more place for a sheet to stop matching a screen. */
const PACKING = 'التعبئة'
const SUCTION = 'الشافطة'

/**
 * A fully permitted staff reader over the whole estate. Fully permitted for the reason
 * `support/app.ts` gives about `asStaff()`: this case is about CONCURRENCY, not about
 * authorisation (`authz/matrix*.spec.ts` owns that), and a 403 must never be able to
 * masquerade as a missing contract. Every scope kind is granted because `scoped()` fails
 * CLOSED per dimension (kernel/iam): a context missing the dimension the query scopes on
 * returns no rows, which looks exactly like the bug this file hunts.
 */
function fullyPermitted(org: OrgFixture, extraDepartmentId: string): ScopeContext {
  return {
    principal: {
      userAccountId: 'A03READER00000000000000000',
      realm: 'staff',
      roles: ['hr'],
      permissions: [...PERMISSIONS],
      legalEntityId: org.legalEntityId,
    },
    scopes: [
      { kind: 'legal_entity', ref: org.legalEntityId },
      { kind: 'client', ref: org.clientId },
      { kind: 'site', ref: org.siteId },
      { kind: 'department', ref: org.openDepartmentId },
      { kind: 'department', ref: extraDepartmentId },
      { kind: 'work_package', ref: org.workPackageId },
    ],
    asOf: AS_OF,
  }
}

type ContractProbe = {
  id: string
  person_id: string
  site_id: string
  department_id: string | null
  department_name: string | null
  attendance_type: string
  pay_rate_kind: string
  pay_rate: string
  live: boolean
}

/** The man's contracts with their department NAMES joined, dates cast to text (pg turns
 *  `date` into a JS Date otherwise) and `pay_rate` left as the decimal string it is. */
async function contractsOf(personId: string): Promise<ContractProbe[]> {
  const { rows } = await ownerPool().query<ContractProbe>(
    `SELECT c.id, c.person_id, c.site_id, c.department_id, d.name_ar AS department_name,
            c.attendance_type, c.pay_rate_kind, c.pay_rate,
            daterange(c.effective_from, c.effective_to, '[)') @> $2::date AS live
       FROM employment_contract c
       LEFT JOIN department d ON d.id = c.department_id
      WHERE c.person_id = $1
      ORDER BY c.attendance_type`,
    [personId, AS_OF],
  )
  return rows
}

/** `{rows, total_row_count}` per CONVENTIONS §4, tolerating a bare array so that a
 *  convention slip fails in one named case rather than in all of them. */
function rowsOf(body: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(body)) return body as Array<Record<string, unknown>>
  const rows = (body as { rows?: unknown } | null)?.rows
  if (Array.isArray(rows)) return rows as Array<Record<string, unknown>>
  throw new Error(`expected a list of contracts, got ${JSON.stringify(body).slice(0, 200)}`)
}

describe('A3 · زيد المشاقبة: mixed attendance types on one man, one day', () => {
  let app: TestApp
  let org: OrgFixture
  let lookups: LookupsFixture
  let zaid: MashaqbehFixture

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  // Per TEST, not per file: `test/setup.ts` truncates in a beforeEach, so a world built
  // once would be gone before the first `it` ran.
  beforeEach(async () => {
    org = await seedOrgFixture()
    lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    zaid = await witnessMashaqbeh({ org, lookups })
  })

  it('holds ONE man with a شهري and a يوميات contract, both live on 2026-05-15', async () => {
    // Green today: 0103 has landed and nothing in the schema forces one contract per
    // person. Asserted anyway, because every case below is about this world — and
    // because "both live on the same day" is the clause the source sheets could not
    // represent at all.
    const rows = await contractsOf(zaid.personId)

    expect(rows).toHaveLength(2)
    expect(rows.every((row) => row.live)).toBe(true)
    expect(rows.every((row) => row.person_id === zaid.personId)).toBe(true)
    expect(rows.map((row) => row.attendance_type).toSorted()).toEqual(['شهري', 'يوميات'].toSorted())
    // The pay kind travels WITH the attendance type — a monthly man on a monthly rate, a
    // daily man on a daily one. Money is a decimal string either way (INV-5).
    const byType = new Map(rows.map((row) => [row.attendance_type, row]))
    expect(byType.get('شهري')?.pay_rate_kind).toBe('monthly')
    expect(byType.get('يوميات')?.pay_rate_kind).toBe('daily')
    expect(typeof byType.get('شهري')?.pay_rate).toBe('string')
  })

  it('puts them in ONE site and TWO departments, named as the customer names them', async () => {
    const rows = await contractsOf(zaid.personId)
    const byType = new Map(rows.map((row) => [row.attendance_type, row]))

    expect(new Set(rows.map((row) => row.site_id))).toEqual(new Set([org.siteId]))
    expect(byType.get('شهري')?.department_id).toBe(zaid.packingDepartmentId)
    expect(byType.get('يوميات')?.department_id).toBe(zaid.suctionDepartmentId)
    // «التعبئة» and «الشافطة» are the case, not decoration: departments are dated rows
    // per site (spec §1.4), never a flat lookup of tidied-up names.
    expect(byType.get('شهري')?.department_name).toBe(PACKING)
    expect(byType.get('يوميات')?.department_name).toBe(SUCTION)
    // …and the pair is legal because the posts differ. The exclusion constraint keys on
    // (person, site, department, title): same man, same site, different department.
    expect(byType.get('شهري')?.department_id).not.toBe(byType.get('يوميات')?.department_id)
  })

  it('lists BOTH contracts on the site — one man, counted once, in two rows', async () => {
    // RED: `createContractService()` throws «P1-T06 has not run».
    //
    // gate.md names the route `GET /sites/{cementra}/departments/{x}/contracts`; spec §4's
    // endpoint table has no row for it, and `ContractService.list()` is the org-side
    // listing both must be served by ("the same rows read from the org side — a site's or
    // a department's live headcount (A3)"). So the substance is asserted here, at the
    // service, and the route itself in the HTTP case below.
    const result = await createContractService().list(
      { site_id: org.siteId, as_of: AS_OF, limit: 50, offset: 0 },
      fullyPermitted(org, zaid.suctionDepartmentId),
    )

    expect(result.rows.map((row) => row.id).toSorted()).toEqual(
      [zaid.monthlyContractId, zaid.dailyContractId].toSorted(),
    )
    // `total_row_count` spans the filtered set and not the page (CONVENTIONS §4, INV-9).
    // Two is the whole population of this site in this test: `seedOrgFixture` and
    // `seedLookupsFixture` create no contracts, and زيد's are the only two written.
    expect(result.total_row_count).toBe(2)
    expect(new Set(result.rows.map((row) => row.person_id))).toEqual(new Set([zaid.personId]))
    expect(result.rows.every((row) => row.person_name_ar === 'زيد المشاقبة')).toBe(true)
    expect(result.rows.every((row) => row.site_name_ar === 'موقع 01')).toBe(true)
    expect(result.rows.find((row) => row.attendance_type === 'شهري')).toMatchObject({
      job_title_ar: 'فني',
      department_name_ar: PACKING,
    })
    expect(result.rows.find((row) => row.attendance_type === 'يوميات')).toMatchObject({
      job_title_ar: 'ميكانيكي',
      department_name_ar: SUCTION,
    })
  })

  it('gives each department its OWN headcount — one row each, not two', async () => {
    const service = createContractService()
    const ctx = fullyPermitted(org, zaid.suctionDepartmentId)

    const page = { as_of: AS_OF, limit: 50, offset: 0 }
    const packing = await service.list(
      { site_id: org.siteId, department_id: zaid.packingDepartmentId, ...page },
      ctx,
    )
    const suction = await service.list(
      { site_id: org.siteId, department_id: zaid.suctionDepartmentId, ...page },
      ctx,
    )

    // This is the half the two sheets got right and the reason nobody noticed the other
    // half: each department's list is correct on its own. The man is in both.
    expect(packing.rows.map((row) => row.id)).toEqual([zaid.monthlyContractId])
    expect(packing.total_row_count).toBe(1)
    expect(packing.rows[0]?.attendance_type).toBe('شهري')
    expect(suction.rows.map((row) => row.id)).toEqual([zaid.dailyContractId])
    expect(suction.total_row_count).toBe(1)
    expect(suction.rows[0]?.attendance_type).toBe('يوميات')
  })

  it('serves the department contract listing over HTTP at the path gate.md names', async () => {
    // gate.md is the authority for this row and it names
    // `GET /sites/{site}/departments/{department}/contracts`. Asserted over HTTP because
    // phase 0 shipped a fully tested AuthService with no login ROUTE at all — every spec
    // had called the service directly, 826 tests were green, and nobody could get in.
    const { agent } = await app.asStaff()
    const path = `/api/sites/${org.siteId}/departments/${zaid.suctionDepartmentId}/contracts`
    const response = await agent.get(`${path}?as_of=${AS_OF}`)

    expect(response.status).toBe(200)
    const rows = rowsOf(response.body)
    expect(rows.map((row) => row['id'])).toEqual([zaid.dailyContractId])
    expect(rows[0]?.['attendance_type']).toBe('يوميات')
    expect(rows[0]?.['person_id']).toBe(zaid.personId)
    expect(rows[0]).toMatchObject({
      person_name_ar: 'زيد المشاقبة',
      site_name_ar: 'موقع 01',
      department_name_ar: SUCTION,
      job_title_ar: 'ميكانيكي',
    })
  })

  it('yields TWO cohort vectors carrying the SAME person_id', async () => {
    // RED: `createContractCohortSource()` throws «P1-T07 has not run».
    //
    // The clause with money behind it. `person_id` is IN the vector (spec §2.6, PRD §4.6)
    // and the reduction to equivalence classes is by the FULL vector — so زيد's two
    // contracts are two cohorts, and a rule set that covers only one of them is
    // INCOMPLETE and must be reported as such. A source that keyed on the person would
    // collapse the pair and certify that set complete: the phase-0 blindness (third
    // meeting §5.3) one layer down, and this time it is a daily man's whole rate.
    const cohorts: TargetingSubject[] = await createContractCohortSource().enumerate(PERIOD)
    const his = cohorts.filter((cohort) => cohort.person_id === zaid.personId)

    expect(his, 'two contracts, two cohorts').toHaveLength(2)
    expect(new Set(his.map((cohort) => cohort.person_id))).toEqual(new Set([zaid.personId]))
    // Distinguished by what actually differs about the two posts, so the pair cannot
    // have survived the reduction by accident.
    expect(new Set(his.map((cohort) => cohort.attendance_type))).toEqual(
      new Set(['شهري', 'يوميات']),
    )
    expect(new Set(his.map((cohort) => cohort.department)).size).toBe(2)
    // Not collapsed: two DISTINCT vectors, not the same vector twice.
    expect(new Set(his.map((cohort) => JSON.stringify(cohort))).size).toBe(2)
  })

  it('carries the person key as the person ROW id, not as the job number', async () => {
    // Spec §2.6 selects `person_id` from the contract ⋈ person join. Phase 0's seed
    // source projected the job NUMBER into the same field because that was all the seed
    // data had; a phase-1 source that did the same would make every person-scope rule
    // written against a real id silently match nothing, and «nothing matched» is the one
    // failure the completeness check cannot distinguish from «nothing to match».
    const cohorts = await createContractCohortSource().enumerate(PERIOD)
    const his = cohorts.filter((cohort) => cohort.person_id === zaid.personId)

    expect(his.length).toBeGreaterThan(0)
    const { rows } = await ownerPool().query<{ master_job_number: string | null }>(
      'SELECT master_job_number FROM person WHERE id = $1',
      [zaid.personId],
    )
    expect(rows[0]?.master_job_number).toBe('82402')
    expect(
      cohorts.map((cohort) => cohort.person_id),
      'the job number is a chain value, not the person key',
    ).not.toContain(rows[0]?.master_job_number)
  })
})
