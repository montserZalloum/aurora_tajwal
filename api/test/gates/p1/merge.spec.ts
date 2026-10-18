import { DOMAIN_ERROR_CODES, DomainError, mergeExecuteSchema, type MergeExecuteInput } from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  createIdentityResolver,
  createMergeService,
  createPersonService,
  moverRegistry,
  type Mover,
} from '../../../src/kernel/identity/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  ORG_VALID_FROM,
  defaultLegalEntityId,
  seedContractFixture,
  seedDisbursementFixture,
  seedDocumentFixture,
  seedIdentifierFixture,
  seedLookupsFixture,
  seedMergeCandidateFixture,
  seedOrgFixture,
  seedPersonFixture,
  seedTagFixture,
} from '../../fixtures/p1/index.js'
import {
  seedAccountingPeriodFixture,
  seedPaymentFileFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
  seedSettlementFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase-1 exit gate — gate.md §2, row `gates/p1/merge.spec.ts`, `FR-EMP-5`:
 *
 * > preview lists every mover's counts; execute without the preview hash → 409; after
 * > execute every identifier, contract, tag membership, document and disbursement
 * > profile points at the survivor; `GET /persons/by-job-number/{merged}` returns the
 * > survivor with `merged: true`; the merged person's old badge still resolves;
 * > `audit_event(action = merge)` carries the reason.
 *
 * ## Why a merge is the most dangerous write in the identity module
 *
 * The corpus already did this by hand and left the evidence. Case A6: the shutdown
 * sheet went in as 456 rows of which 452 were real men, and the four spelling variants
 * were not found by the import — they surfaced months later inside an advances
 * aggregation, by which time ELEVEN pairs had been merged by somebody reading names off
 * a screen. Case A5 is the mirror: سامي العموش is ONE name string and TWO men, so a
 * merge decided by a name is a merge of two human beings who never met.
 *
 * Everything below follows from that. A merge is irreversible, so it is previewed and
 * the operator's receipt — the preview hash — is carried back; nobody merges two files
 * having seen a picture of a third. It is a verdict, so it carries a reason code and
 * lands in `audit_event(action = merge)`. And it must LOSE NOTHING: the merged man's
 * rows are repointed rather than deleted (INV-10), his job number keeps resolving
 * because it is printed on paper the client is still holding, and — the property this
 * whole redirect exists for — HIS OLD BADGE STILL PUNCHES. A merge that dropped one
 * identifier would stop a man's attendance resolving silently, and the first person to
 * notice would be him, holding a short payslip.
 *
 * ## What is red, and why that is the right red
 *
 * Three factories owe this file a body, and the spec calls all three on purpose,
 * because the gate row is not satisfied by any one of them alone:
 *
 *   `createMergeService()` / `moverRegistry()` — P1-T08
 *   `createPersonService()`                    — P1-T05 (the by-job-number redirect)
 *   `createIdentityResolver()`                 — P1-T07 (the old badge)
 *
 * Each throws `P1-Txx has not run: …` today. The last two describes are the only ones
 * in the file that are GREEN before any of that lands: `merge` became a legal
 * `audit_event.action` in migration 0107, and a migration that has run is a fact the
 * gate may assert today.
 *
 * Anchors: PRD §3.2.2, FR-EMP-5, INV-8, INV-10; spec §2.3; migrations 0103 (`person`,
 * `person_merge`, `merge_candidate`), 0104 (documents, disbursement) and 0107 (the
 * `merge` action); `api/src/kernel/identity/index.ts` (`MergeService`, `Mover`).
 */

/** The business date the merge is performed on. Fixed, so no assertion reads a clock. */
const MERGE_DATE = '2026-05-15'

/** The 06:00 out-punch of a night shift — the badge assertion's own instant. */
const PUNCHED_AT = '2026-05-15T06:00:00+03:00'

/** A1's Attarat reader. Both badges below are scoped to it, so the scope is not the variable. */
const DEVICE_SERIAL = 'ATR-DEV-01'

/** The survivor's badge, and the merged man's. Different digits: they are two live rows. */
const SURVIVOR_BADGE = 'TB121'
const MERGED_BADGE = 'TB199'

const ACTOR = 'p1-t08-merge-actor'

/** «الملف مكرر — نفس جواز السفر» — the reason the merge is performed for. */
const MERGE_NOTE = 'ملفان لرجل واحد: نفس رقم جواز السفر وتاريخ الميلاد'

type MergeWorld = {
  survivorId: string
  mergedId: string
  survivorJobNumber: string
  mergedJobNumber: string
  siteId: string
  departmentId: string
  survivorContractId: string
  mergedContractId: string
  /** The merged man's two identifier rows: his internal reference and his badge. */
  mergedIdentifierIds: readonly string[]
  mergedBadgeIdentifierId: string
  mergedDocumentId: string
  mergedDisbursementId: string
  /** The PERSON-scoped membership, the one that has to be repointed. */
  mergedPersonTagMembershipId: string
  /** The CONTRACT-scoped membership, which follows its contract instead. */
  mergedContractTagMembershipId: string
  reasonCodeId: string
  candidateId: string
}

/**
 * Two files for one man, each carrying a row in every table the gate row names.
 *
 * Three shapes here are deliberate rather than incidental, and each one is a constraint
 * this fixture would trip over if it were built the obvious way:
 *
 *   **Different national ids, the same passport.** `person_national_id_live` is a unique
 *   index over non-archived persons, so two LIVE duplicates cannot share a national id —
 *   the duplicate that survives long enough to be merged is the one whose strongest
 *   shared signal is something else. Passport (0.50) + birth date and phone (0.30) is
 *   0.80, above `MERGE_CANDIDATE_THRESHOLD`, so the pair is `pending` and E-5 opens on
 *   it. A name is not a signal and never will be (INV-8, A5).
 *
 *   **Different job titles on the two contracts.** `employment_contract_no_same_post_overlap`
 *   excludes an overlap on (person, site, department, title); after the merge the survivor
 *   holds both, which is legal only because the titles differ (A2's عتويل is the same
 *   shape). A fixture that gave both men the same title would fail inside `execute` and
 *   report it as a merge defect.
 *
 *   **Disbursement profiles that do not overlap.** `person_disbursement_profile_no_overlap`
 *   allows one live profile per person, so the merged man's cash profile is CLOSED at the
 *   day the survivor's bank profile opens. Two open-ended profiles would make this a test
 *   of the preview's `conflicts`, which is a different assertion than the one gate.md
 *   asks for here.
 */
async function seedMergeWorld(): Promise<MergeWorld> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })

  const survivor = await seedPersonFixture({
    n: 1,
    nameAr: 'محمد العبد الله',
    masterJobNumber: '82501',
    nationalId: '9995000001',
    passportNo: 'P4471123',
    birthDate: '1988-03-04',
    phone: '0790000001',
    nationalityId: lookups.nationalityIds[0],
  })
  const merged = await seedPersonFixture({
    n: 2,
    // The same man, spelled without the definite article — the A6 variant exactly.
    nameAr: 'محمد عبدالله',
    masterJobNumber: '82502',
    nationalId: '9995000002',
    passportNo: 'P4471123',
    birthDate: '1988-03-04',
    phone: '0790000001',
    nationalityId: lookups.nationalityIds[0],
  })

  const survivorContract = await seedContractFixture({
    n: 1,
    personId: survivor.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
    isPrimary: true,
  })
  const mergedContract = await seedContractFixture({
    n: 2,
    personId: merged.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[1],
    gradeId: lookups.gradeIds[1],
    attendanceType: 'يوميات',
    payRateKind: 'daily',
    payRate: '25.0000',
  })

  await seedIdentifierFixture({
    n: 1,
    personId: survivor.id,
    kind: 'client_badge',
    value: SURVIVOR_BADGE,
    scopeDeviceSerial: DEVICE_SERIAL,
  })
  const mergedBadge = await seedIdentifierFixture({
    n: 2,
    personId: merged.id,
    kind: 'client_badge',
    value: MERGED_BADGE,
    scopeDeviceSerial: DEVICE_SERIAL,
  })

  await seedDocumentFixture({ n: 1, personId: survivor.id })
  const mergedDocument = await seedDocumentFixture({
    n: 2,
    personId: merged.id,
    kind: 'id_passport',
  })

  await seedDisbursementFixture({ n: 1, personId: survivor.id, channel: 'bank' })
  const mergedDisbursement = await seedDisbursementFixture({
    n: 2,
    personId: merged.id,
    channel: 'cash',
    bankId: null,
    validFrom: '2025-01-01',
    validTo: ORG_VALID_FROM,
  })

  const personTag = await seedTagFixture({
    n: 1,
    code: 'MERGE_PERSON_TAG',
    nameAr: 'حالة خاصة',
    appliesTo: ['person'],
    subjectKind: 'person',
    subjectRef: merged.id,
  })
  const contractTag = await seedTagFixture({
    n: 2,
    code: 'MERGE_CONTRACT_TAG',
    nameAr: 'يوجد بصمة',
    appliesTo: ['contract'],
    subjectKind: 'contract',
    subjectRef: mergedContract.id,
  })

  const reasonCodeId = await seedReasonCode({ domain: 'identity', code: 'DUPLICATE_PERSON' })
  const candidate = await seedMergeCandidateFixture({
    n: 1,
    personAId: survivor.id,
    personBId: merged.id,
    // 0.50 (passport) + 0.30 (birth date and phone) — the weights in MERGE_SIGNAL_WEIGHTS,
    // not a number this file invented, and above MERGE_CANDIDATE_THRESHOLD.
    score: '0.80',
    matchedOn: ['passport_no', 'birth_date_phone'],
  })

  const { rows: identifierRows } = await ownerPool().query<{ id: string }>(
    'SELECT id FROM person_identifier WHERE person_id = $1 ORDER BY id',
    [merged.id],
  )

  return {
    survivorId: survivor.id,
    mergedId: merged.id,
    survivorJobNumber: '82501',
    mergedJobNumber: '82502',
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    survivorContractId: survivorContract.id,
    mergedContractId: mergedContract.id,
    mergedIdentifierIds: identifierRows.map((row) => row.id),
    mergedBadgeIdentifierId: mergedBadge.id,
    mergedDocumentId: mergedDocument.id,
    mergedDisbursementId: mergedDisbursement.id,
    mergedPersonTagMembershipId: nonNull(personTag.membershipId, 'person tag membership'),
    mergedContractTagMembershipId: nonNull(contractTag.membershipId, 'contract tag membership'),
    reasonCodeId,
    candidateId: candidate.id,
  }
}

function nonNull<T>(value: T | null, what: string): T {
  if (value === null) throw new Error(`merge fixture: ${what} was not seeded`)
  return value
}

/**
 * A hand-built staff context.
 *
 * Deliberately not `app.asStaff()` and not `seedUser()`: this file is about what a merge
 * DOES, and `api/test/authz/matrix*.spec.ts` owns who may perform one. PD-25 says a
 * hand-built context projects every field as visible, which is what a merge assertion
 * wants — a masked national id arriving in the middle of a mover count tells nobody
 * anything.
 */
async function mergeContext(): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: ACTOR,
      realm: 'staff',
      roles: ['hr'],
      permissions: [
        'identity.merge.preview',
        'identity.merge.execute',
        'identity.person.read',
        'identity.resolve.run',
      ],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf: MERGE_DATE,
  }
}

async function countOf(sql: string, params: readonly unknown[]): Promise<number> {
  // pg hands `count(*)` back as a STRING (the type-parser override in platform/db keeps
  // bigints exact), so every count in this file is cast and parsed rather than compared
  // to a number that would never be equal.
  const { rows } = await ownerPool().query<{ count: string }>(sql, [...params])
  return Number(rows[0]?.count ?? '0')
}

/**
 * Runs something that must be REFUSED, and reports a success as the failure it is.
 * Returning a value here is the bug the caller is testing for, so the message names what
 * came back — «expected a rejection» alone would not tell the implementer that their
 * execute ran to completion without a hash.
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
    `the call returned ${JSON.stringify(value)} instead of refusing; an unpreviewed merge ` +
      'is the one thing FR-EMP-5 may never do',
  )
}

/**
 * The execute payload, with `preview_hash` deliberately ABSENT.
 *
 * The cast is the point rather than a shortcut: `mergeExecuteSchema` makes the field
 * required, so TypeScript would refuse to write this call — and a refusal that only
 * TypeScript enforces is no refusal at all, because the payload arrives over HTTP from a
 * client that was never compiled. The service has to answer 409 on its own.
 */
function executeWithoutHash(world: MergeWorld): MergeExecuteInput {
  const payload: Record<string, unknown> = {
    a: world.survivorId,
    b: world.mergedId,
    survivor: world.survivorId,
    reason_code_id: world.reasonCodeId,
    note: MERGE_NOTE,
  }
  return payload as unknown as MergeExecuteInput
}

function executeWithHash(world: MergeWorld, previewHash: string): MergeExecuteInput {
  return {
    a: world.survivorId,
    b: world.mergedId,
    survivor: world.survivorId,
    reason_code_id: world.reasonCodeId,
    note: MERGE_NOTE,
    preview_hash: previewHash,
  }
}

/**
 * Every row of the merged man's, still his. Asserted after each refusal, because "409"
 * on its own is compatible with a service that moved half the rows and then threw.
 */
async function expectMergedManUntouched(
  world: MergeWorld,
  expected: { identifiers: number } = { identifiers: 2 },
): Promise<void> {
  const { rows } = await ownerPool().query<{
    status: string
    merged_into_person_id: string | null
    archived_at: string | null
  }>('SELECT status, merged_into_person_id, archived_at FROM person WHERE id = $1', [
    world.mergedId,
  ])
  expect(rows[0]?.status, 'a refused merge does not archive anybody').toBe('active')
  expect(rows[0]?.merged_into_person_id).toBeNull()
  expect(rows[0]?.archived_at).toBeNull()

  expect(
    await countOf('SELECT count(*)::text FROM person_identifier WHERE person_id = $1', [
      world.mergedId,
    ]),
  ).toBe(expected.identifiers)
  expect(
    await countOf('SELECT count(*)::text FROM employment_contract WHERE person_id = $1', [
      world.mergedId,
    ]),
  ).toBe(1)
  expect(
    await countOf('SELECT count(*)::text FROM person_document WHERE person_id = $1', [
      world.mergedId,
    ]),
  ).toBe(1)
  expect(
    await countOf(
      'SELECT count(*)::text FROM person_disbursement_profile WHERE person_id = $1',
      [world.mergedId],
    ),
  ).toBe(1)
  expect(
    await countOf(
      "SELECT count(*)::text FROM tag_membership WHERE subject_kind = 'person' AND subject_ref = $1",
      [world.mergedId],
    ),
  ).toBe(1)

  expect(await countOf('SELECT count(*)::text FROM person_merge', []), 'no merge record').toBe(0)
  expect(
    await countOf("SELECT count(*)::text FROM audit_event WHERE action = 'merge'", []),
    'a merge that did not happen is not audited as one',
  ).toBe(0)
}

/** Previews and then executes, the way E-5 does — the only supported route to a merge. */
async function performMerge(world: MergeWorld, ctx: ScopeContext) {
  const merge = createMergeService()
  const preview = await merge.preview(
    { a: world.survivorId, b: world.mergedId, survivor: world.survivorId },
    ctx,
  )
  const result = await merge.execute(executeWithHash(world, preview.preview_hash), ctx)
  return { preview, result }
}

/** The registered mover for a table, or a failure that says which table has none. */
function moverForTable(movers: readonly Mover[], table: string): Mover {
  const mover = movers.find((candidate) => candidate.table === table)
  if (!mover) {
    throw new Error(
      `no Mover registered for ${table}; FR-EMP-5 moves history, and an unregistered ` +
        'table is rows left pointing at an archived man',
    )
  }
  return mover
}

describe('E-5 · the preview lists every mover and what it would move', () => {
  let world: MergeWorld
  let ctx: ScopeContext

  beforeEach(async () => {
    // Seeded per TEST, not per file: setup.ts truncates in a `beforeEach`, so anything
    // built in a `beforeAll` is gone before the first assertion runs.
    world = await seedMergeWorld()
    ctx = await mergeContext()
  })

  it('names a count and a sample for each of the five tables gate.md lists', async () => {
    const movers = moverRegistry().all()
    const merge = createMergeService()

    const preview = await merge.preview(
      { a: world.survivorId, b: world.mergedId, survivor: world.survivorId },
      ctx,
    )

    expect(preview.survivor).toBe(world.survivorId)
    expect(preview.preview_hash, 'the operator’s receipt').toEqual(expect.any(String))
    expect(preview.preview_hash.length).toBeGreaterThan(0)

    // The counts are the FIXTURE's, never the implementation's: one badge plus one
    // internal reference, one contract, one person-scoped tag membership, one document,
    // one disbursement profile. A preview that computed its own idea of the truth and
    // then asserted against it would agree with itself while moving nothing.
    const expected: ReadonlyArray<{ table: string; count: number; ids: readonly string[] }> = [
      { table: 'person_identifier', count: 2, ids: world.mergedIdentifierIds },
      { table: 'employment_contract', count: 1, ids: [world.mergedContractId] },
      { table: 'tag_membership', count: 1, ids: [world.mergedPersonTagMembershipId] },
      { table: 'person_document', count: 1, ids: [world.mergedDocumentId] },
      { table: 'person_disbursement_profile', count: 1, ids: [world.mergedDisbursementId] },
    ]

    const byEntity = new Map(preview.movers.map((mover) => [mover.entity, mover]))
    for (const row of expected) {
      // Looked up through the REGISTRY rather than by a hard-coded entity name: the
      // registry is the list of covered tables (`Mover.table` is declared as data for
      // exactly this reason), and a second list here could only ever drift from it.
      const mover = moverForTable(movers, row.table)
      const shown = byEntity.get(mover.entity)
      expect(shown, `the preview must show ${mover.entity} (${row.table})`).toBeDefined()
      expect(shown?.count, `rows ${mover.entity} would move`).toBe(row.count)
      // A sample, because E-5's reviewer decides by looking at actual rows — a bare
      // count is a number nobody can check against the two files on the screen.
      expect(shown?.sample.length, `${mover.entity} must sample real rows`).toBeGreaterThan(0)
      for (const sampled of shown?.sample ?? []) {
        expect(row.ids, `${mover.entity} sampled a row that is not the merged man's`).toContain(
          sampled,
        )
      }
    }
  })

  it('moves nothing by itself — a preview that wrote would be a merge', async () => {
    const merge = createMergeService()
    await merge.preview(
      { a: world.survivorId, b: world.mergedId, survivor: world.survivorId },
      ctx,
    )

    await expectMergedManUntouched(world)
  })
})

describe('an execute without the preview hash is a 409, and moves nothing', () => {
  let world: MergeWorld
  let ctx: ScopeContext

  beforeEach(async () => {
    world = await seedMergeWorld()
    ctx = await mergeContext()
  })

  it('refuses when the hash is absent from the payload', async () => {
    // `kernel/identity/index.ts` on `MergeService.execute`: "`input.preview_hash` is
    // required: an execute without one is a 409". Not a 422 from the schema — the
    // refusal has to survive a caller that never went through the schema.
    const merge = createMergeService()
    const refusal = await expectRefusal(() => merge.execute(executeWithoutHash(world), ctx))

    expect(refusal.status).toBe(409)
    await expectMergedManUntouched(world)
  })

  it('refuses a hash the server never issued', async () => {
    const merge = createMergeService()
    const refusal = await expectRefusal(() =>
      merge.execute(executeWithHash(world, 'a'.repeat(64)), ctx),
    )

    expect(refusal.status).toBe(409)
    await expectMergedManUntouched(world)
  })

  it('refuses a hash whose population has moved underneath it', async () => {
    // The case the hash exists for. The operator read a preview that said two
    // identifiers; between reading it and pressing execute, a third arrived. Applying
    // the old preview would move a row nobody looked at — «nobody merges two files
    // having seen a picture of a third».
    const merge = createMergeService()
    const preview = await merge.preview(
      { a: world.survivorId, b: world.mergedId, survivor: world.survivorId },
      ctx,
    )

    await seedIdentifierFixture({
      n: 3,
      personId: world.mergedId,
      kind: 'biotime_id',
      value: '61',
      scopeDeviceSerial: null,
      scopeSiteId: world.siteId,
    })

    const refusal = await expectRefusal(() =>
      merge.execute(executeWithHash(world, preview.preview_hash), ctx),
    )

    expect(refusal.status).toBe(409)
    await expectMergedManUntouched(world, { identifiers: 3 })
  })
})

describe('after execute every row points at the survivor', () => {
  let world: MergeWorld
  let ctx: ScopeContext

  beforeEach(async () => {
    world = await seedMergeWorld()
    ctx = await mergeContext()
  })

  it('repoints the identifiers, contracts, documents and disbursement profiles', async () => {
    await performMerge(world, ctx)

    for (const table of [
      'person_identifier',
      'employment_contract',
      'person_document',
      'person_disbursement_profile',
    ]) {
      expect(
        await countOf(`SELECT count(*)::text FROM "${table}" WHERE person_id = $1`, [
          world.mergedId,
        ]),
        `${table} still names the merged man`,
      ).toBe(0)
    }

    // The survivor now holds both men's rows — his own plus the merged man's. Nothing is
    // deleted anywhere in this system (INV-10), so these are additions, not replacements.
    expect(
      await countOf('SELECT count(*)::text FROM person_identifier WHERE person_id = $1', [
        world.survivorId,
      ]),
    ).toBe(4)
    expect(
      await countOf('SELECT count(*)::text FROM employment_contract WHERE person_id = $1', [
        world.survivorId,
      ]),
    ).toBe(2)
    expect(
      await countOf('SELECT count(*)::text FROM person_document WHERE person_id = $1', [
        world.survivorId,
      ]),
    ).toBe(2)
    expect(
      await countOf(
        'SELECT count(*)::text FROM person_disbursement_profile WHERE person_id = $1',
        [world.survivorId],
      ),
    ).toBe(2)
  })

  it('repoints a person tag, and lets a contract tag follow its contract', async () => {
    await performMerge(world, ctx)

    const { rows: personTag } = await ownerPool().query<{ subject_ref: string }>(
      'SELECT subject_ref FROM tag_membership WHERE id = $1',
      [world.mergedPersonTagMembershipId],
    )
    expect(personTag[0]?.subject_ref, 'a person tag is repointed at the survivor').toBe(
      world.survivorId,
    )

    // A CONTRACT tag is not repointed and must not be: its subject is the contract, and
    // the contract is what moved. A man with two concurrent contracts is tagged
    // differently on each (third meeting §5.4), so rewriting the subject to a person
    // would collapse two annotations into one.
    const { rows: contractTag } = await ownerPool().query<{ subject_ref: string }>(
      'SELECT subject_ref FROM tag_membership WHERE id = $1',
      [world.mergedContractTagMembershipId],
    )
    expect(contractTag[0]?.subject_ref).toBe(world.mergedContractId)
    const { rows: owner } = await ownerPool().query<{ person_id: string }>(
      'SELECT person_id FROM employment_contract WHERE id = $1',
      [world.mergedContractId],
    )
    expect(owner[0]?.person_id, 'so the tag now belongs to the survivor').toBe(world.survivorId)
  })

  it('leaves no table with a person_id column still naming the merged man', async () => {
    // The forward-compatible half. `movers-registered.spec.ts` diffs the REGISTRY against
    // the catalogue; this walks the DATA. A later phase that adds a table with a
    // `person_id` and forgets its mover fails here with the table named.
    const { rows: tables } = await ownerPool().query<{ table_name: string }>(
      `SELECT c.table_name
         FROM information_schema.columns c
         JOIN pg_class pc ON pc.relname = c.table_name
         JOIN pg_namespace n ON n.oid = pc.relnamespace AND n.nspname = 'public'
        WHERE c.table_schema = 'public'
          AND c.column_name = 'person_id'
          AND pc.relkind IN ('r', 'p')
          AND pc.relispartition = false
        ORDER BY 1`,
    )

    // The anti-vacuity guard, which is the failure mode of every scan: a query that
    // matched nothing passes silently, and «no rows left behind» is trivially true of a
    // man who never had any. Before the merge he must actually be in these four.
    //
    // FOUR, not the five gate.md names: `tag_membership` is keyed on `subject_ref` and a
    // `subject_kind`, not on a `person_id` column, so it is invisible to this scan by
    // construction — which is exactly why the test above asserts it directly.
    const before: string[] = []
    for (const { table_name } of tables) {
      const rows = await countOf(
        `SELECT count(*)::text FROM "${table_name}" WHERE person_id = $1`,
        [world.mergedId],
      )
      if (rows > 0) before.push(table_name)
    }
    expect(before.toSorted(), 'the scan found nothing to move — check the fixture').toEqual(
      expect.arrayContaining([
        'employment_contract',
        'person_disbursement_profile',
        'person_document',
        'person_identifier',
      ]),
    )

    await performMerge(world, ctx)

    const after: string[] = []
    for (const { table_name } of tables) {
      const rows = await countOf(
        `SELECT count(*)::text FROM "${table_name}" WHERE person_id = $1`,
        [world.mergedId],
      )
      if (rows > 0) after.push(table_name)
    }
    expect(after, 'tables whose rows were left pointing at an archived man').toEqual([])
  })

  it('archives the merged person, points him at the survivor, and records what moved', async () => {
    const { result } = await performMerge(world, ctx)

    const { rows } = await ownerPool().query<{
      status: string
      merged_into_person_id: string | null
      archived_at: string | null
    }>('SELECT status, merged_into_person_id, archived_at FROM person WHERE id = $1', [
      world.mergedId,
    ])
    // `person_merged_is_archived` makes the two inseparable at the schema; asserting both
    // says the service set them together rather than relying on a later cleanup.
    expect(rows[0]?.status).toBe('archived')
    expect(rows[0]?.merged_into_person_id).toBe(world.survivorId)
    expect(rows[0]?.archived_at).not.toBeNull()

    expect(result.survivor.id).toBe(world.survivorId)
    expect(result.merged.id).toBe(world.mergedId)
    expect(result.merged.merged_into_person_id).toBe(world.survivorId)

    // `person_merge.moved` is written in the SAME transaction as the moves, so the record
    // cannot disagree with the rows — and this asserts that it does not.
    const { rows: recorded } = await ownerPool().query<{
      surviving_person_id: string
      merged_person_id: string
      moved: Record<string, number>
      actor_id: string
      reason_code_id: string
    }>(
      `SELECT surviving_person_id, merged_person_id, moved, actor_id, reason_code_id
         FROM person_merge WHERE id = $1`,
      [result.id],
    )
    expect(recorded[0]?.surviving_person_id).toBe(world.survivorId)
    expect(recorded[0]?.merged_person_id).toBe(world.mergedId)
    expect(recorded[0]?.reason_code_id).toBe(world.reasonCodeId)
    expect(recorded[0]?.moved).toEqual(result.moved)

    const movers = moverRegistry().all()
    expect(result.moved[moverForTable(movers, 'person_identifier').entity]).toBe(2)
    expect(result.moved[moverForTable(movers, 'employment_contract').entity]).toBe(1)
  })

  it('closes the E-5 candidate that opened the merge', async () => {
    const { result } = await performMerge(world, ctx)

    const { rows } = await ownerPool().query<{ status: string; merge_id: string | null }>(
      'SELECT status, merge_id FROM merge_candidate WHERE id = $1',
      [world.candidateId],
    )
    // `merged` is terminal and carries the merge that closed it; the row is kept, because
    // a dismissed or settled candidate is the evidence for a decision about two people.
    expect(rows[0]?.status).toBe('merged')
    expect(rows[0]?.merge_id).toBe(result.id)
  })
})

describe('the merged job number still finds the man', () => {
  let world: MergeWorld
  let ctx: ScopeContext

  beforeEach(async () => {
    world = await seedMergeWorld()
    ctx = await mergeContext()
  })

  it('returns the survivor with merged = true for the merged number', async () => {
    await performMerge(world, ctx)

    // E-1's F3 lookup. A merged job number is NEVER a 404: the number is printed on
    // paper the client is still holding, and «غير موجود» in front of an HR clerk holding
    // that paper is how a second duplicate gets created.
    const persons = createPersonService()
    const row = await persons.byJobNumber(world.mergedJobNumber, ctx)

    expect(row.id, 'the redirect lands on the survivor').toBe(world.survivorId)
    expect(row.merged, 'the «مدموج» badge on E-1').toBe(true)
    expect(row.master_job_number, 'the survivor’s own file, not the number typed').toBe(
      world.survivorJobNumber,
    )
    expect(row.merged_into_person_id, 'the survivor is not himself merged').toBeNull()
  })

  it('does not put the badge on an ordinary lookup of the survivor', async () => {
    await performMerge(world, ctx)

    const persons = createPersonService()
    const row = await persons.byJobNumber(world.survivorJobNumber, ctx)

    expect(row.id).toBe(world.survivorId)
    // `merged` says "you got here through the redirect", not "this person absorbed
    // somebody". A flag that meant the second would mark the survivor's file forever and
    // tell the clerk nothing about the number they typed.
    expect(row.merged).toBe(false)
  })
})

describe('the merged man’s old badge still resolves', () => {
  let world: MergeWorld
  let ctx: ScopeContext

  beforeEach(async () => {
    world = await seedMergeWorld()
    ctx = await mergeContext()
  })

  it('resolves the merged man’s badge to the survivor', async () => {
    await performMerge(world, ctx)

    // THE PROPERTY THE WHOLE REDIRECT EXISTS FOR. The badge in the man's pocket did not
    // change when two rows in a database were joined. A merge that closed or dropped his
    // identifier would quarantine every punch from that reader as `unknown_badge`, and
    // nobody would find out until his payslip was short a fortnight later.
    const resolver = createIdentityResolver({
      // No pending in-punch, so the punch's own local date is the entry date — the
      // pairing state is phase 3's and this file is not testing BR-5.
      pendingInPunch: async () => undefined,
    })

    const resolution = await resolver.resolve(
      DEVICE_SERIAL,
      world.siteId,
      MERGED_BADGE,
      PUNCHED_AT,
    )

    expect(resolution.status).toBe('resolved')
    if (resolution.status !== 'resolved') return
    expect(resolution.person_id, 'already followed through merged_into_person_id').toBe(
      world.survivorId,
    )
    // The identifier row is the merged man's own, now owned by the survivor: the chain is
    // repointed, never rewritten, so a punch resolved last month still traces to the row
    // it was resolved through.
    expect(resolution.identifier_id).toBe(world.mergedBadgeIdentifierId)
  })

  it('leaves the survivor’s own badge resolving as it did', async () => {
    await performMerge(world, ctx)

    const resolver = createIdentityResolver({ pendingInPunch: async () => undefined })
    const resolution = await resolver.resolve(
      DEVICE_SERIAL,
      world.siteId,
      SURVIVOR_BADGE,
      PUNCHED_AT,
    )

    // Two live badges on one device for one man is legal — uniqueness holds only within
    // (kind, value, scope, period) — so the merge must not have turned the survivor's own
    // badge into an `ambiguous_badge` by moving a second one onto him.
    expect(resolution.status).toBe('resolved')
    if (resolution.status !== 'resolved') return
    expect(resolution.person_id).toBe(world.survivorId)
  })
})

describe('audit_event(action = merge) carries the reason', () => {
  let world: MergeWorld
  let ctx: ScopeContext

  beforeEach(async () => {
    world = await seedMergeWorld()
    ctx = await mergeContext()
  })

  it('writes exactly one merge event naming the reason code and the note', async () => {
    const { result } = await performMerge(world, ctx)

    const { rows } = await ownerPool().query<{
      entity_type: string
      entity_id: string | null
      actor_id: string | null
      reason: string | null
      reason_code_id: string | null
    }>(
      `SELECT entity_type, entity_id, actor_id, reason, reason_code_id
         FROM audit_event WHERE action = 'merge' ORDER BY at`,
    )

    // One event, not one per moved row: the act is the merge. Recording it as an
    // `update` — which is what a system without the 0107 vocabulary would have to do —
    // would make the one event nobody may lose indistinguishable from a corrected
    // spelling.
    expect(rows).toHaveLength(1)
    expect(rows[0]?.entity_type).toBe('person')
    expect(rows[0]?.actor_id).toBe(ACTOR)
    expect(rows[0]?.reason_code_id, '§5.8: a merge’s reason is mandatory').toBe(
      world.reasonCodeId,
    )
    expect(rows[0]?.reason).toBe(MERGE_NOTE)
    // The event has to point at one of the two files a reader can open. Either end is
    // defensible; naming neither is not.
    expect([world.mergedId, world.survivorId, result.id]).toContain(rows[0]?.entity_id)
  })
})

describe('the audit vocabulary knows the word (migration 0107)', () => {
  // GREEN TODAY, and deliberately so: 0107 has run, so `merge` is already a legal
  // `audit_event.action` and the gate may assert it now rather than after P1-T08.
  // What fails this pair: a merge of 0107 that dropped `merge` from the CHECK, or a
  // later migration that reopened the vocabulary — at which point `merged`, `merging`
  // and `merge` would all be insertable and no report could count them.

  it('accepts action = merge', async () => {
    await expect(
      ownerPool().query(
        `INSERT INTO audit_event (id, at, entity_type, entity_id, action, actor_id)
         VALUES ('01AUDITMERGEPROBE000000001', now(), 'person', 'p', 'merge', $1)`,
        [ACTOR],
      ),
    ).resolves.toBeDefined()
  })

  it('still refuses an action outside the closed vocabulary', async () => {
    await expect(
      ownerPool().query(
        `INSERT INTO audit_event (id, at, entity_type, entity_id, action, actor_id)
         VALUES ('01AUDITMERGEPROBE000000002', now(), 'person', 'p', 'merged', $1)`,
        [ACTOR],
      ),
      // 23514 — a CHECK violation, asserted by SQLSTATE rather than by message text.
    ).rejects.toMatchObject({ code: '23514' })
  })
})

describe('the merge pair itself is refused by the schema', () => {
  // Also green today (0103), and here rather than in a fixture because it is the floor
  // under everything above: a "merge" of a man with himself would archive him and point
  // him at nobody, and `execute` is not the only path that could ever write this row.

  it('refuses a person_merge whose two sides are the same man', async () => {
    const world = await seedMergeWorld()
    await expect(
      ownerPool().query(
        `INSERT INTO person_merge (id, surviving_person_id, merged_person_id, actor_id,
                                   reason_code_id)
         VALUES ('01MERGESELFPROBE0000000001', $1, $1, $2, $3)`,
        [world.survivorId, ACTOR, world.reasonCodeId],
      ),
    ).rejects.toMatchObject({ code: '23514' })
  })

  it('refuses a person pointed at himself by the redirect', async () => {
    const world = await seedMergeWorld()
    await expect(
      ownerPool().query(
        `UPDATE person SET status = 'archived', merged_into_person_id = id WHERE id = $1`,
        [world.mergedId],
      ),
    ).rejects.toMatchObject({ code: '23514' })
  })
})

describe('the merge execute contract requires the audit note', () => {
  it('rejects null, blank, and under-length notes before the audit writer', () => {
    const base = {
      a: 'person-a',
      b: 'person-b',
      survivor: 'person-a',
      reason_code_id: 'reason-code',
      preview_hash: 'preview-hash',
    }

    for (const note of [null, '   ', 'أ', '  أ  ']) {
      expect(
        mergeExecuteSchema.safeParse({ ...base, note }).success,
        `mergeExecuteSchema accepted an invalid note: ${JSON.stringify(note)}`,
      ).toBe(false)
    }
    expect(mergeExecuteSchema.parse({ ...base, note: 'سبب واضح' }).note).toBe('سبب واضح')
  })
})

describe('E-5 · two files that cannot be made into one are REFUSED, not half-merged', () => {
  // P1-FIX-15. Repointing every row at the survivor can collide with an exclusion
  // constraint that was written about ONE person, and
  // `employment_contract_no_same_post_overlap` is the one an operator meets: both men
  // posted to the same (site, department, job title) over overlapping dates is not a
  // merge the database can perform, because «which of these two postings is the man's?»
  // is a real question and a merge cannot answer it.
  //
  // Before the fix the operator got that as the raw constraint failure — a 500 on the
  // most dangerous write in the module, on a screen whose whole purpose is that nobody
  // merges two files having seen a picture of a third. `seedMergeWorld` deliberately puts
  // the two men on DIFFERENT titles so the ordinary cases can merge; this one puts them
  // on the same post, which is the shape E-5's `conflicts` list warns about.
  let world: MergeWorld
  let ctx: ScopeContext

  beforeEach(async () => {
    world = await seedMergeWorld()
    ctx = await mergeContext()
    // Repoint the merged man's contract onto the survivor's exact post. Straight SQL: the
    // service would refuse it as an overlap for the MERGED man, and the state being set up
    // is two men each legitimately holding the same post — which is legal, and is exactly
    // why the merge cannot proceed.
    const { rows } = await ownerPool().query<{ job_title_id: string; grade_id: string | null }>(
      'SELECT job_title_id, grade_id FROM employment_contract WHERE id = $1',
      [world.survivorContractId],
    )
    await ownerPool().query(
      'UPDATE employment_contract SET job_title_id = $2, grade_id = $3 WHERE id = $1',
      [world.mergedContractId, rows[0]?.job_title_id, rows[0]?.grade_id],
    )
  })

  it('answers 409 MergeConflict naming the constraint, and moves nothing', async () => {
    const failure = await expectRefusal(() => performMerge(world, ctx))
    expect(failure.code).toBe(DOMAIN_ERROR_CODES.MergeConflict)
    expect(failure.status).toBe(409)
    expect(
      failure.details['constraint'],
      'the refusal names WHAT stopped it — «an error occurred» sends the operator nowhere',
    ).toBe('employment_contract_no_same_post_overlap')

    // Nothing half-applied: the merged man is still himself, still holding his own
    // contract, and no `person_merge` row was written.
    await expectMergedManUntouched(world)
    expect(
      await countOf('SELECT count(*)::text AS count FROM person_merge WHERE merged_person_id = $1', [
        world.mergedId,
      ]),
      'a refused merge leaves no record of having happened',
    ).toBe(0)
    expect(
      await countOf(
        'SELECT count(*)::text AS count FROM employment_contract WHERE id = $1 AND person_id = $2',
        [world.mergedContractId, world.mergedId],
      ),
      'his contract is still his',
    ).toBe(1)
  })

  it('and the same pair merges once the collision is settled', async () => {
    // The control. A refusal that could not be lifted would be a merge screen nobody can
    // use, and a guard that refuses everything passes the case above for the wrong reason.
    //
    // «Settled» here is the operator correcting the posting — the second file's contract
    // goes back to the title it was entered under before somebody duplicated the man.
    // Note what does NOT settle it: closing the second contract at today's date still
    // leaves the two rows sharing every day from the start of the year, and `[from, to)`
    // over an OPEN survivor contract means the overlap is the history, not the future.
    const { rows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM job_title WHERE id <> (
         SELECT job_title_id FROM employment_contract WHERE id = $1
       ) LIMIT 1`,
      [world.survivorContractId],
    )
    await ownerPool().query('UPDATE employment_contract SET job_title_id = $2 WHERE id = $1', [
      world.mergedContractId,
      rows[0]?.id,
    ])

    const { result } = await performMerge(world, ctx)
    expect(result.id, 'the merge went through once the two men held different posts').toBeTruthy()
    expect(result.merged.status).toBe('archived')
  })
})

describe('BD-B23 · two active primary contracts need a reviewable merge conflict', () => {
  it('returns MergeConflict for the primary unique index and rolls back the merge', async () => {
    const world = await seedMergeWorld()
    const ctx = await mergeContext()
    // Different posts avoid the exclusion constraint. The second primary is legal while
    // the contracts belong to different people; repointing creates the 23505 collision.
    await ownerPool().query(
      'UPDATE employment_contract SET is_primary = true WHERE id = $1',
      [world.mergedContractId],
    )

    const preview = await createMergeService().preview(
      { a: world.survivorId, b: world.mergedId, survivor: world.survivorId },
      ctx,
    )
    expect(preview.conflicts).toContainEqual({
      entity: 'contracts',
      reason: 'عقدان أساسيان نشطان',
      sample: [world.survivorContractId, world.mergedContractId],
    })

    const failure = await expectRefusal(() => performMerge(world, ctx))
    expect(failure.code).toBe(DOMAIN_ERROR_CODES.MergeConflict)
    expect(failure.status).toBe(409)
    expect(failure.details['constraint']).toBe('employment_contract_one_primary')
    await expectMergedManUntouched(world)
  })
})

describe('PD-774 · transmitted differences follow the person through a merge', () => {
  it('changes only person_id on the transmitted-difference history row', async () => {
    const world = await seedMergeWorld()
    const ctx = await mergeContext()
    await seedPayrollRuleLayer()
    const period = await seedAccountingPeriodFixture({
      departmentId: world.departmentId,
      yearMonth: '2026-05',
    })
    const oldRun = await seedPayrollRunFixture({
      accountingPeriodId: period.id,
      versionKind: 'payment',
      sequence: 1,
      status: 'completed',
    })
    const oldSlip = await seedPayslipFixture({
      payrollRunId: oldRun.id,
      personId: world.mergedId,
      contractId: world.mergedContractId,
      periodRef: '2026-05',
      gross: '100.0000',
      deductions: '0.0000',
      net: '100.0000',
    })
    const run = await seedPayrollRunFixture({
      accountingPeriodId: period.id,
      versionKind: 'payment',
      sequence: 2,
      status: 'frozen',
    })
    const settlement = await seedSettlementFixture({
      personId: world.mergedId,
      periodRef: '2026-05',
      payslipIds: [oldSlip.id],
      gross: '100.0000',
      deductions: '0.0000',
      net: '100.0000',
      settled: true,
    })
    const file = await seedPaymentFileFixture({
      channel: 'bank',
      scopeRef: '2026-05',
      status: 'transmitted',
    })
    await ownerPool().query(
      `INSERT INTO payroll_transmitted_difference
         (id, legal_entity_id, person_id, accounting_period_id, period_ref,
          old_settlement_id, transmitted_file_id, old_net, new_payroll_run_id,
          new_net, signed_delta, status)
       VALUES ('MERGE-TRANSMITTED-DIFFERENCE', $1, $2, $3, '2026-05', $4, $5,
               100.0000, $6, 110.0000, 10.0000, 'open')`,
      [
        await defaultLegalEntityId(),
        world.mergedId,
        period.id,
        settlement.id,
        file.id,
        run.id,
      ],
    )
    const before = await ownerPool().query<{ row: Record<string, unknown> }>(
      'SELECT to_jsonb(d) AS row FROM payroll_transmitted_difference d WHERE id = $1',
      ['MERGE-TRANSMITTED-DIFFERENCE'],
    )

    const { result } = await performMerge(world, ctx)

    const after = await ownerPool().query<{ row: Record<string, unknown> }>(
      'SELECT to_jsonb(d) AS row FROM payroll_transmitted_difference d WHERE id = $1',
      ['MERGE-TRANSMITTED-DIFFERENCE'],
    )
    expect(result.merged.status).toBe('archived')
    expect(after.rows[0]?.row['person_id']).toBe(world.survivorId)
    const withoutPerson = (row: Record<string, unknown> | undefined) =>
      Object.fromEntries(Object.entries(row ?? {}).filter(([column]) => column !== 'person_id'))
    expect(withoutPerson(after.rows[0]?.row)).toEqual(withoutPerson(before.rows[0]?.row))
  })
})
