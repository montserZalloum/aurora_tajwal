import { createContractSchema, createOnboardingSchema } from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import { createContractService } from '../../../src/kernel/identity/index.js'
import {
  createOnboardingService,
  type ObjectStore,
  type OcrAssist,
} from '../../../src/kernel/identity/onboarding/index.js'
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
import { ownerPool } from '../../setup.js'

/**
 * Phase-1 exit gate — gate.md §2, row `gates/p1/draft-person-guard.spec.ts` (`FR-EMP-8`):
 * "inserting an `employment_contract` for a `draft` person fails at the trigger; approving
 * the draft assigns a master job number and allows it".
 *
 * A man created by field onboarding (E-7) or bulk mobilization (E-8) EXISTS — he is on the
 * site, he is working, an engineer has photographed his identity document — and he is not
 * yet somebody the payroll knows how to pay. HR approval is the act that turns the first
 * into the second: it assigns the master job number, writes the matching
 * `internal_reference` chain in the same transaction (spec §2.2), and moves him to
 * `probation`.
 *
 * The phase-1 README lists "the draft person leaks into payroll" as a named risk, and the
 * guard is a TRIGGER rather than a service check for the reason 0106 gives out loud: a
 * screen that hides the button is not the guarantee. Bulk mobilization, the seed, an
 * import and phase 3's sync replay all write `employment_contract` rows without going near
 * E-3, and each of them is a path somebody could write next year without ever reading this
 * rule. The trigger is what makes «a draft holds no contract» true of every write path
 * instead of true of the one screen somebody remembered.
 *
 * Three blocks, and they fail for three different reasons on purpose:
 *
 *   1. the trigger — GREEN TODAY. Migration 0106 has landed, so this is asserted against
 *      the live database by attempting the violation, the way INV-10 is. It fails the day
 *      the trigger is dropped, or narrowed to `BEFORE INSERT` (losing the repoint case), or
 *      quietly turned into a `WHEN` clause that no longer covers `draft`.
 *   2. the contract service — RED until P1-T06. A refusal the database raises is only half
 *      the guarantee: the service must not carry on as though the row had been written.
 *   3. approval — RED until P1-T10. The other half of the gate row, and the half that makes
 *      the guard humane rather than merely obstructive.
 *
 * The trigger's refusal is asserted by MESSAGE and not by SQLSTATE deliberately. 0106
 * raises with `ERRCODE = 'restrict_violation'` (23001), which any future `ON DELETE
 * RESTRICT` would raise too: the code says an operation was refused, the message says WHICH
 * rule refused it and about WHOM — and the person id in that message is what an operator
 * reading a failed mobilization actually needs.
 */

/** The refusal 0106 raises, verbatim enough to pin the rule and loose enough to allow rewording. */
const DRAFT_REFUSAL = /is a draft and cannot hold an employment contract/i

/** The rule the message must cite, so the person reading it can look it up. */
const DRAFT_REFUSAL_CITES_RULE = /FR-EMP-8/

const EFFECTIVE_FROM = '2026-01-01'
const HIRE_DATE = '2026-01-01'
const AS_OF = '2026-05-15'
const PAY_RATE = '600.0000'

type World = { org: OrgFixture; lookups: LookupsFixture }

async function seedWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  return { org, lookups }
}

/**
 * The HR context. Approval is HR's alone (the matrix denies `identity.onboarding.approve`
 * to every other role, including `super_admin`): it is the boundary between "somebody
 * photographed a document" and "somebody can be paid".
 */
async function hrContext(): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  const { id } = await seedUser({
    id: fixtureId('HRDRAFTGATE', 1),
    login: 'hr-draft-person-guard',
    realm: 'staff',
    roles: [{ code: 'hr', permissions: [...allowedPermissions('hr')] }],
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
  })
  return buildScopeContext(await seedSession(id, { realm: 'staff' }), AS_OF)
}

/** A raw contract INSERT — the write path the trigger has to cover, with no service in it. */
async function insertContract(
  world: World,
  personId: string,
  contractId: string,
): Promise<void> {
  await ownerPool().query(
    `INSERT INTO employment_contract
       (id, legal_entity_id, person_id, site_id, department_id, job_title_id, attendance_type,
        effective_from, pay_rate_kind, pay_rate, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, 'شهري', $7::date, 'monthly', $8::numeric, 'gate')`,
    [
      contractId,
      world.org.legalEntityId,
      personId,
      world.org.siteId,
      world.org.openDepartmentId,
      world.lookups.jobTitleIds[0],
      EFFECTIVE_FROM,
      PAY_RATE,
    ],
  )
}

async function countOf(sql: string, values: readonly unknown[] = []): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(sql, [...values])
  // pg returns counts as STRINGS; read as a number this would be NaN and "nothing was
  // written" would be true of every possible database.
  return Number(rows[0]?.count ?? '0')
}

async function personRow(personId: string): Promise<{
  status: string
  master_job_number: string | null
}> {
  const { rows } = await ownerPool().query<{ status: string; master_job_number: string | null }>(
    'SELECT status, master_job_number FROM person WHERE id = $1',
    [personId],
  )
  const row = rows[0]
  if (!row) throw new Error(`no person ${personId}`)
  return row
}

/** Runs a promise and hands back whatever it rejected with — `undefined` when it resolved. */
async function failureOf(run: () => Promise<unknown>): Promise<unknown> {
  return run().then(
    () => undefined,
    (error: unknown) => error,
  )
}

describe('FR-EMP-8 · the trigger refuses a contract for a draft person', () => {
  // GREEN TODAY (migration 0106). Asserted by attempting the violation as a write path that
  // has never heard of the rule — which is the only assertion that distinguishes a guard
  // from a convention.
  let world: World
  let draftPersonId: string

  beforeEach(async () => {
    world = await seedWorld()
    const draft = await seedPersonFixture({
      n: 1,
      nameAr: 'عامل قيد الاعتماد',
      // A draft has no master job number: it is assigned on approval, never before, and a
      // number the caller could name is a number two callers can name (spec §2.2).
      masterJobNumber: null,
      status: 'draft',
      hireDate: HIRE_DATE,
    })
    draftPersonId = draft.id
  })

  it('raises, naming the rule and the man', async () => {
    const failure = await failureOf(() =>
      insertContract(world, draftPersonId, fixtureId('DRAFTC', 1)),
    )

    expect(failure, 'the INSERT must not succeed').toBeInstanceOf(Error)
    const message = (failure as Error).message
    expect(message).toMatch(DRAFT_REFUSAL)
    expect(message, 'cite the rule so it can be looked up').toMatch(DRAFT_REFUSAL_CITES_RULE)
    // The person id, because the operator reading this is looking at a mobilization sheet
    // of several hundred rows and needs to know which man to go and approve.
    expect(message).toContain(draftPersonId)
  })

  it('leaves no contract row behind', async () => {
    await failureOf(() => insertContract(world, draftPersonId, fixtureId('DRAFTC', 2)))

    expect(
      await countOf('SELECT count(*)::text AS count FROM employment_contract WHERE person_id = $1', [
        draftPersonId,
      ]),
    ).toBe(0)
  })

  it('refuses a live contract being REPOINTED at a draft, not only a fresh insert', async () => {
    // The trigger fires `BEFORE INSERT OR UPDATE OF person_id`, and the UPDATE half is the
    // one an implementer is most likely to drop as redundant. It is not: a merge, a
    // correction of "this contract belongs to the other man", and a data fix are all
    // UPDATEs of `person_id`, and each of them could land a live post on a man nobody has
    // approved — with no INSERT anywhere in sight.
    const employed = await seedPersonFixture({ n: 2, nameAr: 'عامل معتمد', status: 'active' })
    const contract = await seedContractFixture({
      n: 1,
      personId: employed.id,
      siteId: world.org.siteId,
      departmentId: world.org.openDepartmentId,
      jobTitleId: world.lookups.jobTitleIds[0],
      gradeId: world.lookups.gradeIds[0],
      effectiveFrom: EFFECTIVE_FROM,
    })

    const failure = await failureOf(() =>
      ownerPool().query('UPDATE employment_contract SET person_id = $2 WHERE id = $1', [
        contract.id,
        draftPersonId,
      ]),
    )

    expect(failure, 'repointing at a draft is the same violation').toBeInstanceOf(Error)
    expect((failure as Error).message).toMatch(DRAFT_REFUSAL)
  })

  it('lets an approved man hold one — the guard is about drafts, not about everything', async () => {
    // The mirror-image failure, and the one nobody would notice for a week: a guard that
    // refused every contract would also be "safe". `probation` is the state approval moves
    // a man INTO, so it is the state that must work.
    const approved = await seedPersonFixture({
      n: 3,
      nameAr: 'عامل تحت التجربة',
      status: 'probation',
      hireDate: HIRE_DATE,
    })

    await insertContract(world, approved.id, fixtureId('PROBC', 1))

    expect(
      await countOf('SELECT count(*)::text AS count FROM employment_contract WHERE person_id = $1', [
        approved.id,
      ]),
    ).toBe(1)
  })
})

describe('FR-EMP-8 · the contract service refuses a draft rather than reporting a save', () => {
  // RED until P1-T06: `createContractService()` throws "P1-T06 has not run".
  //
  // The database refusing the row is necessary and not sufficient. What E-3 and E-8 do with
  // that refusal is the difference between an operator who goes and approves the draft and
  // an operator who is told the contract was created.
  let world: World
  let draftPersonId: string
  let ctx: ScopeContext

  beforeEach(async () => {
    world = await seedWorld()
    ctx = await hrContext()
    draftPersonId = (
      await seedPersonFixture({
        n: 1,
        nameAr: 'عامل قيد الاعتماد',
        masterJobNumber: null,
        status: 'draft',
        hireDate: HIRE_DATE,
      })
    ).id
  })

  it('rejects, writes nothing, and does not promote the man on its way past', async () => {
    const contracts = createContractService()

    const failure = await failureOf(() =>
      contracts.create(
        draftPersonId,
        createContractSchema.parse({
          site_id: world.org.siteId,
          department_id: world.org.openDepartmentId,
          job_title_id: world.lookups.jobTitleIds[0],
          grade_id: world.lookups.gradeIds[0],
          attendance_type: 'شهري',
          effective_from: EFFECTIVE_FROM,
          pay_rate_kind: 'monthly',
          pay_rate: PAY_RATE,
        }),
        ctx,
      ),
    )

    expect(failure, 'a draft person may not be given a contract').toBeInstanceOf(Error)
    // The refusal has to be ABOUT the draft. Its `DomainErrorCode` is deliberately not
    // pinned here — no member of `DOMAIN_ERROR_CODES` names this refusal today, and
    // inventing one in a test would be specifying a contract the implementer has no way to
    // discover. What may not happen is a refusal that says nothing, or none at all.
    expect(String(failure)).toMatch(/draft|FR-EMP-8/i)

    expect(
      await countOf('SELECT count(*)::text AS count FROM employment_contract WHERE person_id = $1', [
        draftPersonId,
      ]),
    ).toBe(0)

    // And the service does not "helpfully" approve him to make the write succeed. Approval
    // is HR's act, on a document HR has read; a service that promoted a man in order to
    // give him a contract would have made FR-EMP-8 unenforceable from inside.
    const person = await personRow(draftPersonId)
    expect(person.status).toBe('draft')
    expect(person.master_job_number).toBeNull()
  })
})

describe('FR-EMP-8 · approving the draft assigns a master job number and allows the contract', () => {
  // RED until P1-T10: `createOnboardingService()` throws "P1-T10 has not run".
  let world: World
  let ctx: ScopeContext

  /**
   * The two ports `createOnboardingService` takes, supplied here rather than through their
   * own factories on purpose: `createStubOcrAssist()` also throws "P1-T10 has not run", and
   * this spec must fail on ONBOARDING and not on the OCR stub — `onboarding.spec.ts` owns
   * that one. Neither port is exercised by the approval path.
   */
  const objects: ObjectStore = {
    async put() {
      throw new Error('this gate uploads nothing')
    },
    async get() {
      throw new Error('this gate reads no bytes')
    },
  }
  const ocr: OcrAssist = {
    async suggest() {
      throw new Error('this gate runs no OCR')
    },
  }

  beforeEach(async () => {
    world = await seedWorld()
    ctx = await hrContext()
  })

  it('creates a draft person with no job number, then employs him once HR approves', async () => {
    const onboarding = createOnboardingService({ objects, ocr })
    const contracts = createContractService()

    // E-7's flow, in the order the tablet walks it. `hire_date` is required although almost
    // nothing else is (case A10: Tadamon kept hire dates INSIDE the name string, so end of
    // service could not be computed for anybody).
    const draft = await onboarding.create(
      createOnboardingSchema.parse({
        site_id: world.org.siteId,
        name_ar: 'عامل الميدان',
        hire_date: HIRE_DATE,
        national_id: '9990000091',
      }),
      'site-engineer',
    )
    expect(draft.person_name_ar).toBe('عامل الميدان')

    const before = await personRow(draft.person_id)
    expect(before.status, 'a man entering from the field starts as a draft').toBe('draft')
    expect(before.master_job_number, 'the number is assigned on approval, not before').toBeNull()

    await onboarding.submit(draft.id, 'site-engineer')
    const approval = await onboarding.approve(draft.id, ctx.principal.userAccountId)

    expect(approval.personId).toBe(draft.person_id)
    expect(approval.personNameAr).toBe('عامل الميدان')
    expect(approval.masterJobNumber, 'approval is what produces the number').toBeTruthy()

    const after = await personRow(draft.person_id)
    expect(after.status, 'approved into probation, which can hold a contract').toBe('probation')
    expect(after.master_job_number).toBe(approval.masterJobNumber)

    // Spec §2.2: the matching `internal_reference` chain is written in the SAME transaction,
    // so the four chains are uniform from the first row. A job number that is a column but
    // not a chain is a job number `resolve()` cannot follow.
    expect(
      await countOf(
        `SELECT count(*)::text AS count
           FROM person_identifier
          WHERE person_id = $1 AND kind = 'internal_reference' AND value = $2`,
        [draft.person_id, approval.masterJobNumber],
      ),
      'the job number is also an identifier chain',
    ).toBe(1)

    // And now the contract the trigger refused ten minutes ago is accepted. This is the
    // whole of FR-EMP-8: not "drafts are blocked" but "approval is the thing that unblocks
    // them", and the two halves have to be asserted together or the guard is just an
    // obstacle nobody can get past.
    const created = await contracts.create(
      approval.personId,
      createContractSchema.parse({
        site_id: world.org.siteId,
        department_id: world.org.openDepartmentId,
        job_title_id: world.lookups.jobTitleIds[0],
        grade_id: world.lookups.gradeIds[0],
        attendance_type: 'شهري',
        effective_from: EFFECTIVE_FROM,
        pay_rate_kind: 'monthly',
        pay_rate: PAY_RATE,
        is_primary: true,
      }),
      ctx,
    )

    expect(created.contract.person_id).toBe(approval.personId)
    expect(
      await countOf('SELECT count(*)::text AS count FROM employment_contract WHERE person_id = $1', [
        approval.personId,
      ]),
    ).toBe(1)
  })
})
