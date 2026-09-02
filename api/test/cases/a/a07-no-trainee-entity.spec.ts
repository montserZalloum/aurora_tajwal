import { beforeEach, describe, expect, it } from 'vitest'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createContractService } from '../../../src/kernel/identity/index.js'
import { createDisbursementService } from '../../../src/kernel/identity/onboarding/index.js'
import { fixtureId } from '../../fixtures/p0/index.js'
import {
  A7_EFFECTIVE_TO,
  defaultLegalEntityId,
  TRAINING_JOB_TITLE_NAME,
  witnessTrainees,
  type TraineesFixture,
} from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Case A7 — the trainees, gate.md §2 row `a07-no-trainee-entity.spec.ts`:
 *
 *   "«تدريب التعبئة» is a `job_title`; the two persons hold ordinary contracts with it,
 *    `attendance_type = شهري`, `ss_enrolled = false`, cash disbursement profile; contracts
 *    closed 2026-06-30; `information_schema` has no table or column matching `trainee%`"
 *
 * The corpus (requirements §10 A7, question س47; the Cementra 5 workbook): سامر and علاء فواز
 * appear in the June sheet under «تدريب التعبئة», at the ordinary monthly rate, paid in cash,
 * with no social security, no allowances and no reference numbers — and they are simply not
 * in the July sheet. The customer was asked whether a trainee is a different KIND of person
 * (س47). He is not. He is a man on a job title, for a while.
 *
 * FR-EMP-14 is the answer written down: there is no trainee entity, no `is_trainee` flag, no
 * `trainee` table, no branch anywhere that asks whether somebody is one. Everything the two
 * men are is an ordinary value in an ordinary column — a job title, an attendance type, a
 * disbursement channel, a date the contract closed. That is the whole design, and it is worth
 * defending: a `trainee` flag is cheap to add and impossible to remove, because within a
 * month there is a rule reading it, a report grouping by it and a payslip branching on it.
 *
 * **The boundary is the other half of this case, and it is the half that pays people.**
 * gate.md says «contracts closed 2026-06-30», which reads either way in English and only one
 * way in this schema: ranges are half-open `[from, to)` everywhere (CONVENTIONS §3), so
 * `effective_to` is the first day NOT covered. Closing AT 06-30 would make 06-29 the last
 * paid day and drop a day of June from two men's pay, silently, in a row that looks correct.
 * So `A7_EFFECTIVE_TO` is 2026-07-01, and these cases assert the PROPERTY from both sides —
 * live on 06-30, not live on 07-01 — rather than the constant, because a convention can be
 * got wrong twice in the same direction and a constant asserted against itself will agree.
 *
 * The schema scan is GREEN today (migrations 0101–0107 have landed and none of them contains
 * the word) and stays green only for as long as nobody adds the column. That is what it is
 * for: it fails the moment a later phase writes `ALTER TABLE employment_contract ADD COLUMN
 * is_trainee` or creates `trainee_stipend`, which is months before anybody notices that
 * «تدريب التعبئة» has quietly become an entity. The two-sided date cases and the two service
 * reads are RED — `createContractService()` and `createDisbursementService()` throw,
 * "P1-T06 has not run" and "P1-T10 has not run".
 */

/** The last day of the June sheet: the two men are on it. */
const LAST_JUNE_DAY = '2026-06-30'

/** «gone by July» — the first day they are not. `[from, to)` makes this `effective_to`. */
const FIRST_JULY_DAY = '2026-07-01'

/**
 * gate.md names `trainee%`; this scans for the substring, which is strictly stronger and
 * catches the version somebody actually writes — `is_trainee`, `has_trainee_allowance`,
 * `person_trainee_status`. A prefix match would let every one of those through.
 */
const FORBIDDEN = '%trainee%'

async function estateContext(asOf: string): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: fixtureId('ACTRA7', 1),
      realm: 'staff',
      roles: ['hr'],
      permissions: ['identity.person.read', 'identity.contract.read'],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf,
  }
}

describe('A7 · a trainee is a man on a job title', () => {
  let trainees: TraineesFixture

  beforeEach(async () => {
    // Per TEST: `setup.ts` truncates in a `beforeEach`, so a `beforeAll` world is gone
    // before the first `it` runs.
    trainees = await witnessTrainees()
  })

  it('carries «تدريب التعبئة» as an ordinary job title', async () => {
    const { rows } = await ownerPool().query<{
      code: string
      name_ar: string
      is_billing_title: boolean
    }>('SELECT code, name_ar, is_billing_title FROM job_title WHERE id = $1', [
      trainees.trainingTitleId,
    ])

    expect(rows[0]?.name_ar).toBe(TRAINING_JOB_TITLE_NAME)
    // Not a billing title either: the client is billed for a post, and «تدريب التعبئة» is
    // what the man is doing, not what the client bought (FR-BIL-1).
    expect(rows[0]?.is_billing_title).toBe(false)

    // It is one row in the same catalogue as «فني» and «ميكانيكي» — which is the claim.
    // A title that lived in its own table, or that was the only row in the catalogue,
    // would make «ordinary» a word rather than a fact.
    const { rows: siblings } = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM job_title WHERE id <> $1',
      [trainees.trainingTitleId],
    )
    expect(Number(siblings[0]?.count ?? '0')).toBeGreaterThan(0)
  })

  it('gives the two men ordinary contracts on it — شهري, no social security, cash', async () => {
    const { rows } = await ownerPool().query<{
      person_id: string
      job_title_id: string
      attendance_type: string
      pay_rate_kind: string
      ss_enrolled: boolean
      channel: string
      bank_id: string | null
      iban: string | null
      contract_type_code: string | null
    }>(
      `SELECT c.person_id, c.job_title_id, c.attendance_type, c.pay_rate_kind,
              p.ss_enrolled, d.channel, d.bank_id, d.iban, ct.code AS contract_type_code
         FROM employment_contract c
         JOIN person p ON p.id = c.person_id
         JOIN person_disbursement_profile d ON d.person_id = c.person_id
         LEFT JOIN contract_type ct ON ct.id = c.contract_type_id
        WHERE c.person_id = ANY($1::text[])
        ORDER BY c.person_id`,
      [[...trainees.personIds]],
    )

    expect(rows, 'سامر and علاء, one contract each').toHaveLength(2)
    for (const row of rows) {
      expect(row.job_title_id).toBe(trainees.trainingTitleId)
      // MANDATORY on the contract and never a tag (PD-10). «شهري» is the customer's own
      // word, stored as written: a translation layer here is where شفتات and يوميات get
      // confused with each other.
      expect(row.attendance_type).toBe('شهري')
      expect(row.pay_rate_kind).toBe('monthly')
      // س47's answer in one column: no social security, because a trainee's stipend is not
      // a wage the subscription is computed on — and nothing else in the schema knows why.
      expect(row.ss_enrolled).toBe(false)
      // Cash, with no bank behind it. `person_disbursement_profile` is the same dated table
      // every other man's channel lives in; «cash» is a value in a closed set, not a
      // trainee-shaped exception to being paid.
      expect(row.channel).toBe('cash')
      expect(row.bank_id).toBeNull()
      expect(row.iban).toBeNull()
      // The nearest thing to a marker in the whole world of A7, and it is a LOOKUP row
      // (`contract_type`) — data an administrator can add and archive, not a branch.
      expect(row.contract_type_code).toBe('TRAIN')
    }
  })

  it('reads the cash profile back through the path phase 5 will pay from', async () => {
    // `DisbursementService.get(person, asOf)` is the shape a payment instruction reads with
    // the settlement date. Asserting the row through it, and not only through SQL, is what
    // stops «cash» from being true in the table and unreachable from the code.
    const profile = await createDisbursementService().get(trainees.personIds[0], LAST_JUNE_DAY)

    expect(profile?.channel).toBe('cash')
    expect(profile?.bank_id).toBeNull()
    expect(profile?.iban).toBeNull()
  })

  it('has no table and no column anywhere whose name mentions a trainee', async () => {
    // FR-EMP-14, asserted against the catalogue rather than against a grep of the source:
    // the schema is where the entity would actually appear, and a migration is what would
    // put it there. GREEN today — 0101–0107 contain no such name — and load-bearing from
    // here on: this is the case that fails on the day somebody adds `is_trainee`.
    const { rows } = await ownerPool().query<{ kind: string; name: string }>(
      `SELECT 'table' AS kind, table_name AS name
         FROM information_schema.tables
        WHERE table_schema = 'public' AND lower(table_name) LIKE $1
       UNION ALL
       SELECT 'column' AS kind, table_name || '.' || column_name AS name
         FROM information_schema.columns
        WHERE table_schema = 'public' AND lower(column_name) LIKE $1
        ORDER BY 1, 2`,
      [FORBIDDEN],
    )

    expect(
      rows.map((row) => `${row.kind} ${row.name}`),
      'a trainee is a man on a job title — there is nothing else to record',
    ).toEqual([])
  })

  it('closes the contracts on the first day of July, not on the last day of June', async () => {
    // The half-open convention, asserted as the property it protects. `effective_to` is the
    // first day NOT covered, so it is one day AFTER the last day worked — computed here in
    // SQL from the last June day rather than compared against a literal, so the case cannot
    // agree with itself about a convention it got wrong.
    const { rows } = await ownerPool().query<{
      closes_the_day_after: boolean
      stored: string
    }>(
      `SELECT bool_and(effective_to = $2::date + 1) AS closes_the_day_after,
              to_char(min(effective_to), 'YYYY-MM-DD') AS stored
         FROM employment_contract
        WHERE person_id = ANY($1::text[])`,
      [[...trainees.personIds], LAST_JUNE_DAY],
    )

    expect(rows[0]?.closes_the_day_after).toBe(true)
    expect(rows[0]?.stored).toBe(FIRST_JULY_DAY)
    // …and the exported constant is the same day, so a fixture that drifted from the case
    // is a failure here rather than a silent disagreement between the seed and the specs.
    expect(A7_EFFECTIVE_TO).toBe(FIRST_JULY_DAY)
    expect(trainees.effectiveTo).toBe(FIRST_JULY_DAY)
  })

  it('has both men live on 30 June and neither live on 1 July, at the schema', async () => {
    // Both sides, because one side alone is satisfied by the wrong convention: a contract
    // closed at 06-30 is also «not live in July», and it is also missing a day of June.
    const { rows } = await ownerPool().query<{ live_in_june: string; live_in_july: string }>(
      `SELECT count(*) FILTER (
                WHERE daterange(effective_from, effective_to, '[)') @> $2::date
              )::text AS live_in_june,
              count(*) FILTER (
                WHERE daterange(effective_from, effective_to, '[)') @> $3::date
              )::text AS live_in_july
         FROM employment_contract
        WHERE person_id = ANY($1::text[])`,
      [[...trainees.personIds], LAST_JUNE_DAY, FIRST_JULY_DAY],
    )

    expect(Number(rows[0]?.live_in_june ?? '0'), 'the June sheet has both of them').toBe(2)
    expect(Number(rows[0]?.live_in_july ?? '0'), '«gone by July»').toBe(0)
  })

  it('has both men live on 30 June and neither live on 1 July, through the service', async () => {
    // The same property through the read path the screens and the cohort source use. The
    // database's `daterange` being right does not make `forPerson(person, as_of)` right:
    // an as-of query written as `effective_to >= as_of` passes the June side and fails the
    // July one, and nothing about the row looks wrong afterwards.
    const contracts = createContractService()

    for (const personId of trainees.personIds) {
      const inJune = await contracts.forPerson(
        personId,
        LAST_JUNE_DAY,
        await estateContext(LAST_JUNE_DAY),
      )
      expect(inJune).toHaveLength(1)
      expect(inJune[0]?.job_title_id).toBe(trainees.trainingTitleId)
      expect(inJune[0]?.attendance_type).toBe('شهري')

      const inJuly = await contracts.forPerson(
        personId,
        FIRST_JULY_DAY,
        await estateContext(FIRST_JULY_DAY),
      )
      expect(inJuly, 'the man is gone, and the row that says so is dated').toEqual([])
    }
  })
})
