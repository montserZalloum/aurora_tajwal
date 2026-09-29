/**
 * W3-14 / FR-EMP-5 — a merge follows a man onto the temporary coverage exception.
 *
 * Main's `roster_coverage_exception` (0745) names the covering man (`person_id`) and the
 * absent colleague whose shift was covered (`absent_person_id`). Both are claims about a
 * person, so both must follow him when two files turn out to be one man — the same rule the
 * phase-1 gate (`gates/p1/movers-registered.spec.ts`) enforces for every person-keyed table.
 *
 * 0745 makes the header immutable "except for its decision", so a plain repoint is refused.
 * Migration 0851 widens that ONE rule: `person_id` / `absent_person_id` may change only onto
 * the person the old one was merged into (`person.merged_into_person_id` of the OLD value =
 * the NEW value). The real `MergeService.execute` writes that redirect BEFORE its movers run,
 * so the predicate is true when the mover's UPDATE fires. A direct UPDATE onto an unrelated
 * person is still refused — the exception's identifying columns stay a historical record.
 *
 * Every subject here is synthetic and labelled so.
 */
import { expect, it } from 'vitest'
import { ulid } from 'ulid'
import { createMergeService } from '../../../src/kernel/identity/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { inTransaction } from '../../../src/platform/db/tx.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  defaultLegalEntityId,
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

/** SQLSTATE 23001 — the `restrict_violation` the immutability trigger raises. */
const RESTRICT_VIOLATION = '23001'

async function mergeContext(): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: 'w3fix-merge-actor',
      realm: 'staff',
      roles: ['hr'],
      permissions: ['identity.merge.preview', 'identity.merge.execute', 'identity.person.read'],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf: '2026-05-15',
  }
}

/**
 * One synthetic coverage exception over a single rest day — the smallest window the deferred
 * balance trigger (0745) accepts: one day row, both totals zero. The header and its day row
 * share one transaction because the balance check is DEFERRED to commit.
 */
async function seedCoverageException(input: {
  legalEntityId: string
  contractId: string
  personId: string
  absentContractId: string | null
  absentPersonId: string | null
}): Promise<string> {
  const id = ulid()
  const date = '2026-05-10'
  await inTransaction(async (tx) => {
    await tx.query(
      `INSERT INTO roster_coverage_exception
         (id, legal_entity_id, employment_contract_id, person_id, from_date, to_date, status,
          reason, absent_employment_contract_id, absent_person_id, baseline_seconds,
          proposed_seconds, baseline_hash, requested_by)
       VALUES ($1, $2, $3, $4, $5::date, $5::date, 'pending', 'تغطية اصطناعية للاختبار',
               $6, $7, 0, 0, $8, $9)`,
      [
        id,
        input.legalEntityId,
        input.contractId,
        input.personId,
        date,
        input.absentContractId,
        input.absentPersonId,
        'synthetic-baseline',
        'w3fix-fixture',
      ],
    )
    await tx.query(
      `INSERT INTO roster_coverage_exception_day
         (coverage_exception_id, legal_entity_id, employment_contract_id, date, baseline_source,
          baseline_day_kind, baseline_seconds, day_kind, seconds)
       VALUES ($1, $2, $3, $4::date, 'segment', 'rest', 0, 'rest', 0)`,
      [id, input.legalEntityId, input.contractId, date],
    )
  })
  return id
}

it('W3-14: a merge repoints both coverage-exception person columns, and no other repoint is allowed', async () => {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const legalEntityId = await defaultLegalEntityId()

  const survivor = await seedPersonFixture({
    n: 411,
    nameAr: 'شخص باق اصطناعي',
    masterJobNumber: 'SYN-W3FIX-411',
    nationalId: null,
  })
  const merged = await seedPersonFixture({
    n: 412,
    nameAr: 'شخص مدمج اصطناعي',
    masterJobNumber: 'SYN-W3FIX-412',
    nationalId: null,
  })
  const unrelated = await seedPersonFixture({
    n: 413,
    nameAr: 'شخص ثالث اصطناعي',
    masterJobNumber: 'SYN-W3FIX-413',
    nationalId: null,
  })

  // Different job titles: the merge moves both contracts onto the survivor and
  // `employment_contract_no_same_post_overlap` forbids the same (site, department, title).
  const survivorContract = await seedContractFixture({
    n: 11,
    personId: survivor.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
    isPrimary: true,
  })
  const mergedContract = await seedContractFixture({
    n: 12,
    personId: merged.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[1],
    gradeId: lookups.gradeIds[1],
  })

  // The merged man is the COVERING person on one row and the ABSENT colleague on the other,
  // so both person columns are exercised by one mover statement.
  const coveringId = await seedCoverageException({
    legalEntityId,
    contractId: mergedContract.id,
    personId: merged.id,
    absentContractId: survivorContract.id,
    absentPersonId: survivor.id,
  })
  const absentId = await seedCoverageException({
    legalEntityId,
    contractId: survivorContract.id,
    personId: survivor.id,
    absentContractId: mergedContract.id,
    absentPersonId: merged.id,
  })

  // Before any merge, a direct repoint onto an unrelated person is still refused — for the
  // covering column and for the absent one. This is 0745's immutability, kept by 0851.
  await expect(
    ownerPool().query('UPDATE roster_coverage_exception SET person_id = $2 WHERE id = $1', [
      coveringId,
      unrelated.id,
    ]),
    'person_id is immutable except onto the survivor a merge names',
  ).rejects.toMatchObject({ code: RESTRICT_VIOLATION })
  await expect(
    ownerPool().query('UPDATE roster_coverage_exception SET absent_person_id = $2 WHERE id = $1', [
      absentId,
      unrelated.id,
    ]),
    'absent_person_id is immutable except onto the survivor a merge names',
  ).rejects.toMatchObject({ code: RESTRICT_VIOLATION })

  const reasonCodeId = await seedReasonCode({ domain: 'identity', code: 'W3FIX_MERGE' })
  const ctx = await mergeContext()
  const merge = createMergeService()
  const preview = await merge.preview(
    { a: survivor.id, b: merged.id, survivor: survivor.id },
    ctx,
  )
  const result = await merge.execute(
    {
      a: survivor.id,
      b: merged.id,
      survivor: survivor.id,
      reason_code_id: reasonCodeId,
      note: 'W3-14 synthetic merge witness',
      preview_hash: preview.preview_hash,
    },
    ctx,
  )
  expect(
    result.moved.coverage_exceptions,
    'both coverage-exception rows followed the merged man',
  ).toBe(2)

  const { rows } = await ownerPool().query<{
    id: string
    person_id: string
    absent_person_id: string | null
  }>(
    `SELECT id, person_id, absent_person_id FROM roster_coverage_exception
      WHERE id = ANY($1::text[])`,
    [[coveringId, absentId]],
  )
  const byId = new Map(rows.map((row) => [row.id, row]))
  expect(byId.get(coveringId), 'the covering person followed the survivor').toMatchObject({
    person_id: survivor.id,
    absent_person_id: survivor.id,
  })
  expect(byId.get(absentId), 'the absent colleague followed the survivor').toMatchObject({
    person_id: survivor.id,
    absent_person_id: survivor.id,
  })
})
