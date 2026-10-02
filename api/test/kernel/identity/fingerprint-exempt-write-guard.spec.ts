import { DOMAIN_ERROR_CODES, type CreateContractInput } from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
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
  type LookupsFixture,
  type OrgFixture,
} from '../../fixtures/p1/index.js'
import { createTestApp } from '../../support/app.js'
import { ownerPool } from '../../setup.js'

/**
 * PD-673 R9 / study §12.0b (OD-6) **Prevent** — the E-2 and E-3 write-time refusals.
 *
 * ## The rule under test
 * «fingerprint-exempt» is ONE dated, per-contract predicate (`operations/attendance/facts/
 * fixed-pay-exempt.ts`): the person flag AND `pay_rate_kind = 'monthly'` AND a
 * `fixed_salary_no_premiums` policy resolved for that contract on that date. A person
 * flagged exempt on a يوميات/hourly contract is a CONFIGURATION CONFLICT (§12.0), not a
 * business case: their pay IS attendance-based, so the fixed-salary path must never run.
 * §12.0b refuses the two writes that create one:
 *
 *   - **E-2** — setting `fingerprint_exempt = true` on a person holding a live
 *     non-monthly contract.
 *   - **E-3** — creating or amending a contract to a non-monthly pay rate kind for a
 *     person whose flag is set.
 *
 * Both are ONE refusal with ONE message («الإعفاء من البصمة يتطلب أجرًا شهريًا ثابتًا»),
 * because an operator told two different things about one fault will assume there are
 * two faults.
 *
 * ## Why the rate clause and not the policy clause
 * Only the RATE is judged here, and that is §12.0b's own split: the policy is dated and
 * rule-resolved, so it cannot be judged on a write that is editing a DRAFT rule set and
 * not the rules in force. The policy half is Detect (`exempt-conflicts.spec.ts`) and the
 * A-9/A-10 rule warning. This file pins the split by proving a `standard` policy does not
 * block a monthly exempt contract here.
 *
 * ## Why the service, not the pipe
 * E-8's bulk mobilization builds a `CreateContractInput` in process and hands it to
 * `ContractService.create` without passing through a validation pipe, so a check that
 * lived only in a schema would hold for the one contract HR types and not for the
 * hundreds a mobilization sheet writes (`contract-shape-rules.spec.ts` states the same
 * reason for the same two layers).
 */

const AS_OF = '2026-05-15'
const FROM = '2026-05-01'
const MONTHLY_RATE = '600.0000'
/** The ONE message both refusals carry (study §12.0b). */
const MESSAGE_AR = 'الإعفاء من البصمة يتطلب أجرًا شهريًا ثابتًا'

type World = { org: OrgFixture; lookups: LookupsFixture }

let world: World
let hr: ScopeContext

async function hrContext(): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  const { id } = await seedUser({
    id: fixtureId('HREXEMPTWRITE', 1),
    login: 'hr-exempt-write-guard',
    realm: 'staff',
    roles: [{ code: 'hr', permissions: [...allowedPermissions('hr')] }],
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
  })
  return buildScopeContext(await seedSession(id, { realm: 'staff' }), AS_OF)
}

function bodyFor(overrides: Partial<CreateContractInput> = {}): CreateContractInput {
  return {
    site_id: world.org.siteId,
    department_id: world.org.openDepartmentId,
    work_package_id: null,
    job_title_id: world.lookups.jobTitleIds[0] as string,
    grade_id: null,
    contract_type_id: null,
    // «يوميات» prices per day, so `daily` is the shape-legal pairing; the refusal must be
    // the EXEMPT one, not the shape one, which is why the shapes here are all legal.
    attendance_type: 'يوميات',
    effective_from: FROM,
    effective_to: null,
    pay_rate_kind: 'daily',
    pay_rate: '25.0000',
    billing_title_id: null,
    billing_rate: null,
    overtime_eligible: true,
    is_primary: false,
    pay_model_override_id: null,
    device_work_code: null,
    ...overrides,
  }
}

type Refusal = { status?: number; code?: string; messageAr?: string; details?: Record<string, unknown> }

async function refusalOf(promise: Promise<unknown>): Promise<Refusal | null> {
  try {
    await promise
    return null
  } catch (error) {
    return error as Refusal
  }
}

// `beforeEach`, not `beforeAll`: `test/setup.ts` truncates every table before each TEST.
beforeEach(async () => {
  const org = await seedOrgFixture({ n: 1 })
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  world = { org, lookups }
  hr = await hrContext()
})

describe('E-2 — flagging a person who holds a live non-monthly contract', () => {
  it('refuses with 422 and the §12.0b message, naming the offending contract', async () => {
    const person = await seedPersonFixture({ n: 61, fingerprintExempt: false })
    const contract = await seedContractFixture({
      n: 61,
      personId: person.id,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '25.0000',
      effectiveFrom: '2026-05-01',
      effectiveTo: null,
    })

    const failure = await refusalOf(
      createPersonService().update(person.id, { fingerprint_exempt: true, reason: 'طلب من الموارد البشرية' }, hr),
    )

    expect(failure, '§12.0b E-2 — the flag is refused, not written').not.toBeNull()
    expect(failure?.status).toBe(422)
    expect(failure?.code).toBe(DOMAIN_ERROR_CODES.FingerprintExemptRequiresFixedPay)
    expect(failure?.messageAr).toBe(MESSAGE_AR)
    const details = failure?.details as { refusal?: string; contracts?: { employment_contract_id: string }[] }
    expect(details.refusal).toBe('E-2')
    expect(details.contracts?.map((c) => c.employment_contract_id)).toContain(contract.id)

    // And nothing was written: the flag is still false.
    const { rows } = await ownerPool().query<{ fingerprint_exempt: boolean }>(
      'SELECT fingerprint_exempt FROM person WHERE id = $1',
      [person.id],
    )
    expect(rows[0]?.fingerprint_exempt, '§12.0b E-2 — the refused write left no trace').toBe(false)
  })

  it('accepts the same flag on a person whose only contract is monthly', async () => {
    const person = await seedPersonFixture({ n: 62, fingerprintExempt: false })
    await seedContractFixture({
      n: 62,
      personId: person.id,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: MONTHLY_RATE,
      effectiveFrom: '2026-05-01',
      effectiveTo: null,
    })

    const saved = await createPersonService().update(
      person.id,
      { fingerprint_exempt: true, reason: 'طلب من الموارد البشرية' },
      hr,
    )
    expect(saved.fingerprint_exempt).toBe(true)
  })

  it('ignores a non-monthly contract that is NOT live on the date', async () => {
    // A contract that ended before today cannot conflict today: liveness is
    // `effective_from <= on AND (effective_to IS NULL OR effective_to > on)`, half-open.
    const person = await seedPersonFixture({ n: 63, fingerprintExempt: false })
    await seedContractFixture({
      n: 63,
      personId: person.id,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '25.0000',
      effectiveFrom: '2026-01-01',
      effectiveTo: '2026-02-01',
    })

    const saved = await createPersonService().update(
      person.id,
      { fingerprint_exempt: true, reason: 'طلب من الموارد البشرية' },
      hr,
    )
    expect(saved.fingerprint_exempt).toBe(true)
  })
})

describe('E-3 — a non-monthly contract for a person flagged exempt', () => {
  it('refuses the CREATE with 422 and the same §12.0b message', async () => {
    const person = await seedPersonFixture({ n: 64, fingerprintExempt: true })

    const failure = await refusalOf(
      createContractService().create(person.id, bodyFor(), hr),
    )

    expect(failure, '§12.0b E-3 — the daily contract is refused').not.toBeNull()
    expect(failure?.status).toBe(422)
    expect(failure?.code).toBe(DOMAIN_ERROR_CODES.FingerprintExemptRequiresFixedPay)
    expect(failure?.messageAr).toBe(MESSAGE_AR)
    const details = failure?.details as { refusal?: string; contracts?: { pay_rate_kind: string }[] }
    expect(details.refusal).toBe('E-3')
    expect(details.contracts?.[0]?.pay_rate_kind).toBe('daily')

    const { rows } = await ownerPool().query<{ n: string }>(
      'SELECT count(*)::text AS n FROM employment_contract WHERE person_id = $1',
      [person.id],
    )
    expect(rows[0]?.n, '§12.0b E-3 — the refused write left no contract behind').toBe('0')
  })

  it('refuses the AMEND when the MERGED successor lands on a non-monthly rate', async () => {
    // The predecessor is monthly, so this is exactly the inheritance §12.0b warns about:
    // an amendment naming only `attendance_type` inherits the predecessor's rate kind,
    // and «شهري at a daily rate» is what that produces.
    const person = await seedPersonFixture({ n: 65, fingerprintExempt: true })
    const contract = await seedContractFixture({
      n: 65,
      personId: person.id,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: MONTHLY_RATE,
      effectiveFrom: '2026-01-01',
      effectiveTo: null,
    })

    const failure = await refusalOf(
      createContractService().amend(
        contract.id,
        {
          effective_from: '2026-06-01',
          changes: { attendance_type: 'يوميات', pay_rate_kind: 'daily', pay_rate: '25.0000' },
          reason: 'تغيير نظام الأجر',
        },
        hr,
      ),
    )

    expect(failure, '§12.0b E-3 — the amendment is refused').not.toBeNull()
    expect(failure?.status).toBe(422)
    expect(failure?.messageAr).toBe(MESSAGE_AR)

    // The predecessor is still OPEN: the check runs before the close, not after.
    const { rows } = await ownerPool().query<{ effective_to: Date | null }>(
      'SELECT effective_to FROM employment_contract WHERE id = $1',
      [contract.id],
    )
    expect(rows[0]?.effective_to, '§12.0b E-3 — the predecessor was never closed').toBeNull()
  })

  it('accepts a monthly contract for the same flagged person', async () => {
    const person = await seedPersonFixture({ n: 66, fingerprintExempt: true })
    const created = await createContractService().create(
      person.id,
      bodyFor({ attendance_type: 'شهري', pay_rate_kind: 'monthly', pay_rate: MONTHLY_RATE }),
      hr,
    )
    expect(created.contract.pay_rate_kind).toBe('monthly')
  })

  it('accepts a non-monthly contract for a person who is NOT flagged', async () => {
    // The negative control: the refusal is about the FLAG, not about daily pay itself.
    const person = await seedPersonFixture({ n: 67, fingerprintExempt: false })
    const created = await createContractService().create(person.id, bodyFor(), hr)
    expect(created.contract.pay_rate_kind).toBe('daily')
  })

  it('is reachable over HTTP — the 422 an operator actually sees', async () => {
    const app = await createTestApp()
    try {
      const person = await seedPersonFixture({ n: 68, fingerprintExempt: true })
      const { agent } = await app.asStaff()
      const response = await agent.post(`/api/persons/${person.id}/contracts`).send(bodyFor())
      expect(response.status, response.text).toBe(422)
      // CONVENTIONS §4: ONE flat envelope for every failure — `{ code, message_ar, … }`.
      const envelope = response.body as { code?: string; message_ar?: string }
      expect(envelope.code).toBe(DOMAIN_ERROR_CODES.FingerprintExemptRequiresFixedPay)
      expect(envelope.message_ar).toBe(MESSAGE_AR)
    } finally {
      await app.close()
    }
  })
})
