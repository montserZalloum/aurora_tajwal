import { createContractSchema, type CreateContractInput } from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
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
import { createTestApp, seedSecondLegalEntity } from '../../support/app.js'

/**
 * The two cross-field rules the client settled in the call of 21 Sep 2026, asserted at
 * the layer that actually decides them.
 *
 *   **The rate unit follows the attendance type.** «ما رح يكون شهري ويكون ريته يومي»:
 *   شهري ⇒ per month, يوميات ⇒ per day, شفتات ⇒ per month (E2E-006: the salary the
 *   shifts model prorates by المطلوب). The roster he works (4x4,
 *   6x1, 12x2, 7x7) is a separate entity and changes nothing — «بس ستل الريت واحد».
 *
 *   **مقطوع is never eligible for overtime.** «في إشي اسمه مقطوع عندي مش مسموح له عمل
 *   إضافي» — a lump sum buys the work, not the hours.
 *
 * ## Why these live in the SERVICE and not in a CHECK constraint
 *
 * A constraint is retroactive by construction: it must be true of every row already in
 * the table, and it is not. The seed generator alone writes مقطوع contracts with
 * `overtime_eligible = true` (`packages/seed-data/src/employees.ts`, `rnd() > 0.12`),
 * and `overtime_eligible` is read by phase-3 classification and phase-5 payroll — so
 * correcting those rows re-prices months that are already closed. The client asked for
 * the rule on new and amended contracts with the historical rows REPORTED, not
 * corrected (`scripts/report-contract-shape-violations.ts`), and that is the shape
 * asserted here: writes refuse, the table keeps its history.
 *
 * ## Why they are asserted twice
 *
 * `createContractSchema` is the pipe and catches every HTTP caller. E-8's bulk
 * mobilization does not go through a pipe — it builds a `CreateContractInput` in
 * process and hands it to `ContractService.create` — so a rule that lived only in the
 * schema would hold for the one contract HR types and not for the four hundred a
 * mobilization sheet writes. Both layers are exercised below, and the service block is
 * the one that would go red if somebody moved the check into the controller.
 */

const AS_OF = '2026-05-15'
const FROM = '2026-05-01'
const MONTHLY_RATE = '600.0000'

type World = { org: OrgFixture; lookups: LookupsFixture }

let world: World
let hr: ScopeContext

async function hrContext(): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  const { id } = await seedUser({
    id: fixtureId('HRCONTRACTSHAPE', 1),
    login: 'hr-contract-shape-rules',
    realm: 'staff',
    roles: [{ code: 'hr', permissions: [...allowedPermissions('hr')] }],
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
  })
  return buildScopeContext(await seedSession(id, { realm: 'staff' }), AS_OF)
}

/** A complete, LEGAL body; each case below changes exactly the field it is about. */
function bodyFor(overrides: Partial<CreateContractInput> = {}): CreateContractInput {
  return {
    site_id: world.org.siteId,
    department_id: world.org.openDepartmentId,
    work_package_id: null,
    job_title_id: world.lookups.jobTitleIds[0] as string,
    grade_id: null,
    contract_type_id: null,
    attendance_type: 'شهري',
    effective_from: FROM,
    effective_to: null,
    pay_rate_kind: 'monthly',
    pay_rate: MONTHLY_RATE,
    billing_title_id: null,
    billing_rate: null,
    overtime_eligible: true,
    is_primary: false,
    pay_model_override_id: null,
    device_work_code: null,
    ...overrides,
  }
}

/** The `details.fields[]` paths of a refusal, or `[]` when the call did not refuse. */
async function refusalPaths(promise: Promise<unknown>): Promise<string[]> {
  try {
    await promise
    return []
  } catch (error) {
    const details = (error as { details?: { fields?: { path: string }[] } }).details
    return (details?.fields ?? []).map((field) => field.path)
  }
}

// `beforeEach`, not `beforeAll`: `test/setup.ts` truncates every table before each
// TEST, so a world built once would be gone by the second case in this file.
beforeEach(async () => {
  const org = await seedOrgFixture({ n: 1 })
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  world = { org, lookups }
  hr = await hrContext()
})

it('BD-B16: an entity-B staff contract carries B after creating its client, site and person', async () => {
  const app = await createTestApp()
  try {
    const second = await seedSecondLegalEntity()
    const { agent } = await app.asStaffOf(second.id)
    const client = await agent.post('/api/clients').send({
      code: 'BD-B16-CONTRACT-CLIENT', name_ar: 'عميل العقد الثاني',
      name_en: null, tags: [], status: 'active',
    })
    expect(client.status, client.text).toBe(201)
    const site = await agent.post('/api/sites').send({
      client_id: client.body.id, code: 'BD-B16-CONTRACT-SITE',
      name_ar: 'موقع الشركة الثانية', name_en: null,
    })
    expect(site.status, site.text).toBe(201)
    const person = await agent.post('/api/persons').send({
      name_ar: 'عامل الشركة الثانية للعقد', hire_date: '2026-05-01',
    })
    expect(person.status, person.text).toBe(201)
    const contract = await agent.post(`/api/persons/${person.body.id}/contracts`).send(
      bodyFor({ site_id: site.body.id, department_id: null }),
    )
    expect(contract.status, contract.text).toBe(201)
    expect(contract.body.contract.legal_entity_id).toBe(second.id)
    const firstPerson = await seedPersonFixture({ n: 3 })
    const foreignPerson = await agent.post(`/api/persons/${firstPerson.id}/contracts`).send(
      bodyFor({ site_id: site.body.id, department_id: null }),
    )
    expect(foreignPerson.status, foreignPerson.text).toBe(404)
    const foreignSite = await agent.post(`/api/persons/${person.body.id}/contracts`).send(
      bodyFor({ site_id: world.org.siteId, department_id: null }),
    )
    expect(foreignSite.status, foreignSite.text).toBe(404)
  } finally {
    await app.close()
  }
})

describe('the rate unit follows the attendance type — the validation pipe', () => {
  it.each([
    ['شهري', 'monthly'],
    ['يوميات', 'daily'],
    ['شفتات', 'monthly'],
  ] as const)('accepts %s priced per %s', (attendance_type, pay_rate_kind) => {
    const parsed = createContractSchema.safeParse(bodyFor({ attendance_type, pay_rate_kind }))
    expect(parsed.success, JSON.stringify(parsed.error?.issues ?? [])).toBe(true)
  })

  it.each([
    ['شهري', 'daily'],
    ['شهري', 'hourly'],
    ['يوميات', 'monthly'],
    ['يوميات', 'hourly'],
    ['شفتات', 'hourly'],
    ['شفتات', 'daily'],
  ] as const)('refuses %s priced per %s, on the pay_rate_kind field', (attendance_type, pay_rate_kind) => {
    const parsed = createContractSchema.safeParse(bodyFor({ attendance_type, pay_rate_kind }))
    expect(parsed.success).toBe(false)
    // The path matters as much as the refusal: E-3 binds the message under the box that
    // is wrong. A form-wide «تعذّر الحفظ» leaves the operator to guess which of eleven
    // inputs the server meant, and the answer is never the one he would guess.
    expect(parsed.error?.issues.map((issue) => issue.path.join('.'))).toContain('pay_rate_kind')
  })

  it.each(['monthly', 'daily', 'hourly'] as const)(
    'leaves مقطوع free to be priced per %s, because the client has not ruled it',
    (pay_rate_kind) => {
      // The negative control for the block above. If this ever goes red, somebody has
      // guessed the fourth unit in code instead of asking — which is exactly how E-3's
      // browser map came to say `monthly` while the seed generator said `ساعة`.
      const parsed = createContractSchema.safeParse(
        bodyFor({ attendance_type: 'مقطوع', pay_rate_kind, overtime_eligible: false }),
      )
      expect(parsed.success, JSON.stringify(parsed.error?.issues ?? [])).toBe(true)
    },
  )
})

describe('مقطوع is never eligible for overtime — the validation pipe', () => {
  it('refuses a مقطوع contract that claims overtime eligibility', () => {
    const parsed = createContractSchema.safeParse(
      bodyFor({ attendance_type: 'مقطوع', pay_rate_kind: 'monthly', overtime_eligible: true }),
    )
    expect(parsed.success).toBe(false)
    expect(parsed.error?.issues.map((issue) => issue.path.join('.'))).toContain('overtime_eligible')
  })

  it.each(['شهري', 'يوميات', 'شفتات'] as const)(
    'leaves %s eligible, which is the operator\'s own choice',
    (attendance_type) => {
      const pay_rate_kind = attendance_type === 'يوميات' ? 'daily' : 'monthly'
      const parsed = createContractSchema.safeParse(
        bodyFor({ attendance_type, pay_rate_kind, overtime_eligible: true }),
      )
      expect(parsed.success, JSON.stringify(parsed.error?.issues ?? [])).toBe(true)
    },
  )
})

describe('the service refuses the same pairs, for the callers that reach no pipe', () => {
  it('refuses a شهري contract at a daily rate', async () => {
    const person = await seedPersonFixture({ n: 41, masterJobNumber: '84101' })
    const contracts = createContractService()
    // Straight to the service, exactly as `mobilization.service.ts` calls it. A rule
    // that lived only in `createContractSchema` would let this through.
    const paths = await refusalPaths(
      contracts.create(
        person.id,
        bodyFor({ attendance_type: 'شهري', pay_rate_kind: 'daily' }),
        hr,
      ),
    )
    expect(paths).toContain('pay_rate_kind')
  })

  it('refuses a مقطوع contract that claims overtime eligibility', async () => {
    const person = await seedPersonFixture({ n: 42, masterJobNumber: '84102' })
    const contracts = createContractService()
    const paths = await refusalPaths(
      contracts.create(
        person.id,
        bodyFor({ attendance_type: 'مقطوع', pay_rate_kind: 'monthly', overtime_eligible: true }),
        hr,
      ),
    )
    expect(paths).toContain('overtime_eligible')
  })

  it('writes the legal pair without complaint', async () => {
    const person = await seedPersonFixture({ n: 43, masterJobNumber: '84103' })
    const contracts = createContractService()
    const written = await contracts.create(
      person.id,
      bodyFor({ attendance_type: 'يوميات', pay_rate_kind: 'daily', pay_rate: '25.0000' }),
      hr,
    )
    expect(written.contract.attendance_type).toBe('يوميات')
    expect(written.contract.pay_rate_kind).toBe('daily')
  })
})

describe('an amendment is judged on the MERGED successor, not on `changes`', () => {
  it('refuses an amendment that names only the attendance type and inherits the old unit', async () => {
    const person = await seedPersonFixture({ n: 44, masterJobNumber: '84104' })
    const seeded = await seedContractFixture({
      n: 44,
      personId: person.id,
      siteId: world.org.siteId,
      departmentId: world.org.openDepartmentId,
      jobTitleId: world.lookups.jobTitleIds[0],
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '25.0000',
    })

    // The whole reason the check is on the merged row. `changes` here is legal read on
    // its own — it names one enum value — and the pair it PRODUCES is «شهري at a daily
    // rate», which is the sentence the client said cannot exist.
    const paths = await refusalPaths(
      createContractService().amend(
        seeded.id,
        {
          effective_from: '2026-06-01',
          changes: { attendance_type: 'شهري' },
          reason: 'نقل الرجل إلى دوام شهري',
        },
        hr,
      ),
    )
    expect(paths).toContain('pay_rate_kind')
  })

  it('accepts the same amendment when it carries the unit with it', async () => {
    const person = await seedPersonFixture({ n: 45, masterJobNumber: '84105' })
    const seeded = await seedContractFixture({
      n: 45,
      personId: person.id,
      siteId: world.org.siteId,
      departmentId: world.org.openDepartmentId,
      jobTitleId: world.lookups.jobTitleIds[0],
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '25.0000',
    })

    const amended = await createContractService().amend(
      seeded.id,
      {
        effective_from: '2026-06-01',
        changes: { attendance_type: 'شهري', pay_rate_kind: 'monthly', pay_rate: MONTHLY_RATE },
        reason: 'نقل الرجل إلى دوام شهري بأجر شهري',
      },
      hr,
    )
    expect(amended.successor.attendance_type).toBe('شهري')
    expect(amended.successor.pay_rate_kind).toBe('monthly')
    // Close plus successor, `[from, to)`, zero shared days — unchanged by this work.
    expect(amended.closed.effective_to).toBe('2026-06-01')
  })

  it('lets a historical violator be amended only into line, and leaves the row itself alone', async () => {
    const person = await seedPersonFixture({ n: 46, masterJobNumber: '84106' })
    // A row that predates the ruling: مقطوع and overtime-eligible. Seeded straight into
    // the table, which is how the real ones got there — the rule is on writes through
    // the service, and nothing retro-fits what is already stored.
    const legacy = await seedContractFixture({
      n: 46,
      personId: person.id,
      siteId: world.org.siteId,
      departmentId: world.org.openDepartmentId,
      jobTitleId: world.lookups.jobTitleIds[0],
      attendanceType: 'مقطوع',
      payRateKind: 'monthly',
      payRate: MONTHLY_RATE,
      overtimeEligible: true,
    })

    // It is still readable, and still says what it always said. The client asked for
    // these to be reported and not corrected, so a read that quietly returned `false`
    // here would be the back-fill he declined, performed at query time.
    const rows = await createContractService().forPerson(person.id, AS_OF, hr)
    expect(rows.find((row) => row.id === legacy.id)?.overtime_eligible).toBe(true)

    // An amendment that leaves the violation in place is refused …
    const refused = await refusalPaths(
      createContractService().amend(
        legacy.id,
        { effective_from: '2026-06-01', changes: { pay_rate: '700.0000' }, reason: 'رفع الأجر' },
        hr,
      ),
    )
    expect(refused).toContain('overtime_eligible')

    // … and the predecessor is still OPEN, because the shape is checked before the close.
    // A refused amendment that had already closed the row would leave the man with no
    // live contract and a 422 on the screen.
    const afterRefusal = await createContractService().forPerson(person.id, AS_OF, hr)
    expect(afterRefusal.find((row) => row.id === legacy.id)?.effective_to ?? null).toBeNull()

    // The same amendment, correcting the pair, goes through.
    const amended = await createContractService().amend(
      legacy.id,
      {
        effective_from: '2026-06-01',
        changes: { pay_rate: '700.0000', overtime_eligible: false },
        reason: 'رفع الأجر وتصحيح أهلية الإضافي',
      },
      hr,
    )
    expect(amended.successor.overtime_eligible).toBe(false)
  })
})
