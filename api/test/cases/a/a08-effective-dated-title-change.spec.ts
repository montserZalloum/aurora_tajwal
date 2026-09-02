import { amendContractSchema } from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { A8_EFFECTIVE_FROM, A8_MEMO_DATE } from '../../../db/seed/p1/witnesses.js'
import { createContractService } from '../../../src/kernel/identity/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { PERMISSIONS, SENSITIVE_PERMISSIONS } from '../../authz/matrix.js'
import {
  seedLookupsFixture,
  seedOrgFixture,
  witnessScaffolder,
  type LookupsFixture,
  type OrgFixture,
  type ScaffolderFixture,
} from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * **A8 — «فني سقايل من 29-4»: the effective-dated title change.**
 *
 * `docs/phases/phase-1-org-identity-access/gate.md` §2, row
 * `cases/a/a08-effective-dated-title-change.spec.ts`, verbatim:
 *
 *   "memo date 2026-04-29 ⇒ the form proposes `effective_from = 2026-04-30` (DD-9
 *    shipped default: the memo day is paid at the OLD rate); `amend` closes the row with
 *    `effective_to = 2026-04-30` and opens the successor from 2026-04-30 (`[from, to)`:
 *    0 overlapping days; 04-29 resolves the old rate, 04-30 the new); `amend` without
 *    `effective_from` → 422; a third `amend` reverting the title creates a third row and
 *    the as-of query walks all three"
 *
 * The corpus (requirements §10, case A8, source «Shutdown المباشرات/DATA»): title changes
 * arrived as memos — «فني سقايل من 29-4» — and were applied to a spreadsheet by hand.
 * Three distinct failures came out of the same practice, and all three are in this file:
 *
 *   the twin rows SPLIT cleanly, but the effective day was paid at the OLD rate. So the
 *   split date and the memo date are not the same date, and an API that took «the memo
 *   date» would be a day wrong on every promotion. DD-9's shipped default is that the
 *   memo day belongs to the old rate; the API therefore takes `effective_from` = the
 *   FIRST DAY AT THE NEW RATE, unambiguously, and E-3's form does the +1 (spec §2.2).
 *
 *   one memo was UNDATED and was never split at all — a man carried a new rate for a
 *   whole month backwards. `amendContractSchema` makes the date required, so an
 *   undated amendment is a 422 and never a silent split at today's date.
 *
 *   one title REVERTED. A history that overwrites in place cannot represent that: the
 *   revert either erases the promotion or the promotion erases the revert. Three rows,
 *   walked by date, is the only shape that answers «what was he on 15 May» after the
 *   fact.
 *
 * The reason is mandatory on top of all that: spec §7 lists a contract amendment among
 * the sensitive operations and `identity.contract.amend` is in `SENSITIVE_PERMISSIONS`,
 * so `amendContractSchema` requires `reason` and an amendment without one is a 422
 * naming the field — a form-bindable field error rather than a bare refusal from the
 * write path (the schema's own note says why it is enforced there).
 *
 * Red for: `createContractService()` throws «P1-T06 has not run», and no
 * `POST /api/contracts/{id}/amend` route is mounted. The two SCHEMA cases are green the
 * moment they are written — `packages/contracts` has landed — and say so where they are;
 * their HTTP twins are the red half.
 */

/** The memo said «من 29-4». It is not the split date, and that is the case. */
const MEMO_DATE = A8_MEMO_DATE

/** DD-9: the first day at the NEW rate, one day after the memo. */
const SPLIT_ON = A8_EFFECTIVE_FROM

/** The last day at the OLD rate — the memo day itself. */
const LAST_OLD_DAY = A8_MEMO_DATE

/** The daily rate `witnessScaffolder` writes on the original row… */
const OLD_DAILY_RATE = '30.0000'

/** …and the one its `withSuccessor` variant writes on the successor, so that the world
 *  this file AMENDS into existence is the same world the fixture can hand out ready-made. */
const NEW_DAILY_RATE = '40.0000'

/** The revert, some weeks later: «he is back on his old title». A second amendment, and
 *  the row it creates is the third. */
const REVERT_ON = '2026-06-01'
const AFTER_REVERT = '2026-06-15'
const BETWEEN_SPLIT_AND_REVERT = '2026-05-15'

/**
 * A fully permitted staff actor. Fully permitted for the reason `support/app.ts` gives
 * about `asStaff()`: this case is about DATES, not about authorisation — the matrix suite
 * owns that — and a 403 must never be able to masquerade as a failed amendment. Every
 * scope kind is granted because `scoped()` fails CLOSED per dimension (kernel/iam).
 */
function fullyPermitted(org: OrgFixture, asOf: string): ScopeContext {
  return {
    principal: {
      userAccountId: 'A08ACTOR000000000000000000',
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
      { kind: 'work_package', ref: org.workPackageId },
    ],
    asOf,
  }
}

type ContractProbe = {
  id: string
  job_title_id: string
  pay_rate: string
  effective_from: string
  effective_to: string | null
  supersedes_contract_id: string | null
  status: string
}

async function contractsOf(personId: string): Promise<ContractProbe[]> {
  const { rows } = await ownerPool().query<ContractProbe>(
    `SELECT id, job_title_id, pay_rate, effective_from::text AS effective_from,
            effective_to::text AS effective_to, supersedes_contract_id, status
       FROM employment_contract
      WHERE person_id = $1
      ORDER BY effective_from`,
    [personId],
  )
  return rows
}

/**
 * Overlap between every pair of the man's rows, as PAIRS and as DAYS.
 *
 * Both, because each covers the other's blind spot: an intersection with an unbounded
 * side has a NULL width and would sum to zero even when it is real, and a pair count
 * alone does not say «zero DAYS», which is the sentence gate.md uses.
 *
 * Note what does NOT protect this: `employment_contract_no_same_post_overlap` keys on
 * (person, site, department, TITLE), and the whole point of an A8 successor is that its
 * title is different — so an `amend` that left the two rows overlapping by a day would
 * be accepted by the database without complaint. The half-open convention is enforced
 * by the service or not at all.
 */
async function overlapOf(personId: string): Promise<{ pairs: number; days: number }> {
  const { rows } = await ownerPool().query<{ pairs: string; days: string }>(
    `SELECT count(*) FILTER (WHERE NOT isempty(r))::text AS pairs,
            coalesce(sum(upper(r) - lower(r)) FILTER (WHERE NOT isempty(r)), 0)::text AS days
       FROM (
         SELECT daterange(a.effective_from, a.effective_to, '[)')
              * daterange(b.effective_from, b.effective_to, '[)') AS r
           FROM employment_contract a
           JOIN employment_contract b ON a.person_id = b.person_id AND a.id < b.id
          WHERE a.person_id = $1
       ) pairs`,
    [personId],
  )
  return { pairs: Number(rows[0]?.pairs ?? '0'), days: Number(rows[0]?.days ?? '0') }
}

/** Adds one calendar day to a `yyyy-MM-dd` string, in UTC — the arithmetic DD-9 is about. */
function dayAfter(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
}

/** The paths a 422 names, from the shared error envelope (`details.fields[].path`). */
function fieldPaths(body: unknown): string[] {
  const fields = (body as { details?: { fields?: unknown } } | null)?.details?.fields
  return Array.isArray(fields)
    ? fields.map((field: unknown) => String((field as { path?: unknown }).path))
    : []
}

describe('A8 · «فني سقايل من 29-4»: the effective-dated title change', () => {
  let app: TestApp
  let org: OrgFixture
  let lookups: LookupsFixture
  let scaffolder: ScaffolderFixture

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  // Per TEST — `test/setup.ts` truncates in a beforeEach. The witness is seeded WITHOUT
  // its successor: `amend` producing the split is the assertion, so a fixture that
  // handed the split over ready-made would test the fixture.
  beforeEach(async () => {
    org = await seedOrgFixture()
    lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    scaffolder = await witnessScaffolder({ org, lookups })
  })

  it('proposes 04-30 for a memo dated 29-4: the memo day is paid at the OLD rate (DD-9)', () => {
    // Green today — this is arithmetic over the seed constants, not behaviour. It is
    // here because those constants are the shared source: `db/seed/p1/witnesses.ts` feeds
    // both `pnpm db:seed` and the E-3 form's default, and the ONE way this case is
    // silently lost is somebody "correcting" the split to the memo day, which reads
    // perfectly reasonable and costs a man a day of the higher rate on every promotion.
    expect(MEMO_DATE).toBe('2026-04-29')
    expect(SPLIT_ON).toBe(dayAfter(MEMO_DATE))
    expect(SPLIT_ON, 'the memo day belongs to the OLD rate, so it is not the split').not.toBe(
      MEMO_DATE,
    )
    expect(scaffolder.memoDate).toBe(MEMO_DATE)
    expect(scaffolder.effectiveFrom).toBe(SPLIT_ON)
  })

  it('starts from one open row at the old title and the old rate', async () => {
    // Green today (0103 landed). The world the amendment acts on, pinned so that a red
    // below is about `amend` and not about a fixture that changed shape.
    const rows = await contractsOf(scaffolder.personId)

    expect(rows).toHaveLength(1)
    expect(rows[0]?.id).toBe(scaffolder.contractId)
    expect(rows[0]?.effective_to, 'open-ended until the memo arrives').toBeNull()
    expect(rows[0]?.pay_rate).toBe(OLD_DAILY_RATE)
    expect(rows[0]?.job_title_id).toBe(lookups.jobTitleIds[0])
    expect(rows[0]?.job_title_id).not.toBe(scaffolder.scaffolderTitleId)
  })

  it('closes the predecessor at 04-30 and opens the successor from 04-30', async () => {
    // RED: `createContractService()` throws «P1-T06 has not run».
    const result = await createContractService().amend(
      scaffolder.contractId,
      {
        effective_from: SPLIT_ON,
        changes: { job_title_id: scaffolder.scaffolderTitleId, pay_rate: NEW_DAILY_RATE },
        reason: 'مذكرة ترقية فني سقايل بتاريخ 29-4',
      },
      fullyPermitted(org, SPLIT_ON),
    )

    // ONE date on both rows. `effective_to` is the first day NOT covered and
    // `effective_from` is the first day covered, so the same value on both is what
    // «cleanly split» means — not two dates a day apart, which is the arithmetic the
    // hand-kept sheets got wrong in the other direction.
    expect(result.closed.id).toBe(scaffolder.contractId)
    expect(result.closed.effective_to).toBe(SPLIT_ON)
    expect(result.successor.effective_from).toBe(SPLIT_ON)
    expect(result.successor.supersedes_contract_id).toBe(scaffolder.contractId)
    expect(result.successor.job_title_id).toBe(scaffolder.scaffolderTitleId)
    expect(result.successor.pay_rate).toBe(NEW_DAILY_RATE)
    // The predecessor keeps its own rate. An amendment that edited `pay_rate` in place
    // and dated the row afterwards would leave April looking like it was always 40.
    expect(result.closed.pay_rate).toBe(OLD_DAILY_RATE)
    expect(result.successor.id).not.toBe(result.closed.id)
  })

  it('leaves the two rows sharing ZERO days', async () => {
    await createContractService().amend(
      scaffolder.contractId,
      {
        effective_from: SPLIT_ON,
        changes: { job_title_id: scaffolder.scaffolderTitleId, pay_rate: NEW_DAILY_RATE },
        reason: 'مذكرة ترقية فني سقايل بتاريخ 29-4',
      },
      fullyPermitted(org, SPLIT_ON),
    )

    const rows = await contractsOf(scaffolder.personId)
    expect(rows).toHaveLength(2)

    // The corpus number, and gate.md's own words: 0 overlapping days. It is computed by
    // the DATABASE over the rows the service wrote, never by the service, and never
    // taken from the implementation's own arithmetic.
    const overlap = await overlapOf(scaffolder.personId)
    expect(overlap.pairs, 'no pair of this man s rows may intersect').toBe(0)
    expect(overlap.days).toBe(0)
  })

  it('resolves 04-29 to the OLD rate and 04-30 to the NEW one', async () => {
    const service = createContractService()
    await service.amend(
      scaffolder.contractId,
      {
        effective_from: SPLIT_ON,
        changes: { job_title_id: scaffolder.scaffolderTitleId, pay_rate: NEW_DAILY_RATE },
        reason: 'مذكرة ترقية فني سقايل بتاريخ 29-4',
      },
      fullyPermitted(org, SPLIT_ON),
    )

    // The consequence of DD-9, asserted where it is paid rather than where it is
    // configured: on the memo day itself the man is still on the old title and the old
    // rate, and one day later he is not. Both sides, because a convention can be got
    // wrong in either direction and only one of the two mistakes is visible.
    const memoDay = await service.forPerson(
      scaffolder.personId,
      LAST_OLD_DAY,
      fullyPermitted(org, LAST_OLD_DAY),
    )
    expect(memoDay).toHaveLength(1)
    expect(memoDay[0]?.id).toBe(scaffolder.contractId)
    expect(memoDay[0]?.pay_rate).toBe(OLD_DAILY_RATE)
    expect(memoDay[0]?.job_title_id).toBe(lookups.jobTitleIds[0])

    const splitDay = await service.forPerson(
      scaffolder.personId,
      SPLIT_ON,
      fullyPermitted(org, SPLIT_ON),
    )
    expect(splitDay).toHaveLength(1)
    expect(splitDay[0]?.id).not.toBe(scaffolder.contractId)
    expect(splitDay[0]?.pay_rate).toBe(NEW_DAILY_RATE)
    expect(splitDay[0]?.job_title_id).toBe(scaffolder.scaffolderTitleId)
  })

  it('refuses an amendment with no effective_from, at the schema, naming the field', () => {
    // GREEN today: `packages/contracts` has landed, and this is where the 422 is decided
    // — the validation pipe turns the ZodError into `details.fields[].path`. It is
    // asserted here as well as over HTTP because A8's undated memo is the case, and a
    // schema that quietly gained a default for `effective_from` would be exactly the
    // silent split at today's date the phase exists to prevent.
    const undated = amendContractSchema.safeParse({
      changes: { job_title_id: 'JOBTITLESCAFFOLDER00000001', pay_rate: NEW_DAILY_RATE },
      reason: 'مذكرة بلا تاريخ',
    })

    expect(undated.success).toBe(false)
    expect(undated.error?.issues.map((issue) => issue.path.join('.'))).toContain('effective_from')

    // The control: the SAME payload with the date is accepted. Without it, this case
    // would still pass against a schema that rejected everything.
    const dated = amendContractSchema.safeParse({
      effective_from: SPLIT_ON,
      changes: { job_title_id: 'JOBTITLESCAFFOLDER00000001', pay_rate: NEW_DAILY_RATE },
      reason: 'مذكرة ترقية',
    })
    expect(dated.success).toBe(true)
  })

  it('refuses an amendment with no reason — §7 makes an amendment reason-mandatory', () => {
    // GREEN today, same reasoning. `identity.contract.amend` is one of the sensitive
    // permissions, so the reason is not decoration: it is the only record of WHY a man's
    // obligation changed, and it is asked for months later, by someone who was not there.
    expect(SENSITIVE_PERMISSIONS).toContain('identity.contract.amend')

    const unexplained = amendContractSchema.safeParse({
      effective_from: SPLIT_ON,
      changes: { pay_rate: NEW_DAILY_RATE },
    })
    expect(unexplained.success).toBe(false)
    expect(unexplained.error?.issues.map((issue) => issue.path.join('.'))).toContain('reason')
  })

  it('answers 422 over HTTP for an UNDATED amendment, naming the field', async () => {
    // RED: there is no `POST /api/contracts/{id}/amend` in `AppModule` yet, so this comes
    // back 404 today. A schema is not a refusal until a route enforces it — phase 0
    // shipped a fully tested AuthService behind no login route at all.
    const { agent } = await app.asStaff()
    const response = await agent.post(`/api/contracts/${scaffolder.contractId}/amend`).send({
      changes: { job_title_id: scaffolder.scaffolderTitleId, pay_rate: NEW_DAILY_RATE },
      reason: 'مذكرة بلا تاريخ',
    })

    expect(response.status).toBe(422)
    expect(response.body.code).toBe('ValidationFailed')
    // The form has to be able to bind the error to a box. «البيانات غير صالحة» against
    // no field sends the user hunting.
    expect(fieldPaths(response.body)).toContain('effective_from')
  })

  it('answers 422 over HTTP for an amendment with no reason, naming the field', async () => {
    const { agent } = await app.asStaff()
    const response = await agent.post(`/api/contracts/${scaffolder.contractId}/amend`).send({
      effective_from: SPLIT_ON,
      changes: { job_title_id: scaffolder.scaffolderTitleId, pay_rate: NEW_DAILY_RATE },
    })

    expect(response.status).toBe(422)
    expect(response.body.code).toBe('ValidationFailed')
    expect(fieldPaths(response.body)).toContain('reason')
  })

  it('accepts a well-formed amendment over HTTP, so the two 422s mean what they say', async () => {
    // The control for both cases above. Without it they would pass against a route that
    // answered 422 to everything — including the promotion the memo actually authorised.
    const { agent } = await app.asStaff()
    const response = await agent.post(`/api/contracts/${scaffolder.contractId}/amend`).send({
      effective_from: SPLIT_ON,
      changes: { job_title_id: scaffolder.scaffolderTitleId, pay_rate: NEW_DAILY_RATE },
      reason: 'مذكرة ترقية فني سقايل بتاريخ 29-4',
    })

    expect(response.status).toBeLessThan(300)
    expect(response.body.closed?.effective_to).toBe(SPLIT_ON)
    expect(response.body.successor?.effective_from).toBe(SPLIT_ON)
  })

  it('creates a THIRD row when the title reverts, and walks all three by date', async () => {
    const service = createContractService()
    const promotion = await service.amend(
      scaffolder.contractId,
      {
        effective_from: SPLIT_ON,
        changes: { job_title_id: scaffolder.scaffolderTitleId, pay_rate: NEW_DAILY_RATE },
        reason: 'مذكرة ترقية فني سقايل بتاريخ 29-4',
      },
      fullyPermitted(org, SPLIT_ON),
    )

    // «رجع على مسماه القديم». The revert is an amendment like any other — not an undo,
    // not a delete of the promotion — because the promotion HAPPENED and April and May
    // still have to be explicable in July.
    const revert = await service.amend(
      promotion.successor.id,
      {
        effective_from: REVERT_ON,
        changes: { job_title_id: lookups.jobTitleIds[0], pay_rate: OLD_DAILY_RATE },
        reason: 'إلغاء الترقية والعودة للمسمى السابق',
      },
      fullyPermitted(org, REVERT_ON),
    )

    const rows = await contractsOf(scaffolder.personId)
    expect(rows, 'promotion, then revert: three rows, none of them overwritten').toHaveLength(3)
    expect(rows.map((row) => row.id)).toEqual([
      scaffolder.contractId,
      promotion.successor.id,
      revert.successor.id,
    ])
    // The chain: each row names the one it replaced, so the history is walkable
    // backwards from today as well as forwards from January.
    expect(rows[1]?.supersedes_contract_id).toBe(scaffolder.contractId)
    expect(rows[2]?.supersedes_contract_id).toBe(promotion.successor.id)
    expect(rows[1]?.effective_to).toBe(REVERT_ON)

    // Still zero overlapping days across all three — and this is the pair the exclusion
    // constraint cannot help with either, since rows 1 and 3 carry the SAME title and
    // would have been refused only if they also overlapped.
    const overlap = await overlapOf(scaffolder.personId)
    expect(overlap.pairs).toBe(0)
    expect(overlap.days).toBe(0)

    // The walk: three dates, three answers, one contract live at a time.
    const onMemoDay = await service.forPerson(
      scaffolder.personId,
      LAST_OLD_DAY,
      fullyPermitted(org, LAST_OLD_DAY),
    )
    const betweenSplitAndRevert = await service.forPerson(
      scaffolder.personId,
      BETWEEN_SPLIT_AND_REVERT,
      fullyPermitted(org, BETWEEN_SPLIT_AND_REVERT),
    )
    const afterRevert = await service.forPerson(
      scaffolder.personId,
      AFTER_REVERT,
      fullyPermitted(org, AFTER_REVERT),
    )

    expect(onMemoDay.map((row) => row.id)).toEqual([scaffolder.contractId])
    expect(betweenSplitAndRevert.map((row) => row.id)).toEqual([promotion.successor.id])
    expect(betweenSplitAndRevert[0]?.job_title_id).toBe(scaffolder.scaffolderTitleId)
    expect(betweenSplitAndRevert[0]?.pay_rate).toBe(NEW_DAILY_RATE)
    // The third row, NOT the first. A "revert" implemented by reopening the original row
    // would answer this assertion with `scaffolder.contractId` and quietly lose the fact
    // that he was a فني سقايل for five weeks.
    expect(afterRevert.map((row) => row.id)).toEqual([revert.successor.id])
    expect(afterRevert[0]?.job_title_id).toBe(lookups.jobTitleIds[0])
    expect(afterRevert[0]?.pay_rate).toBe(OLD_DAILY_RATE)
  })
})
