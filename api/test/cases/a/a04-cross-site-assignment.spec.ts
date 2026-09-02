import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createContractService } from '../../../src/kernel/identity/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { fixtureId } from '../../fixtures/p0/index.js'
import {
  defaultLegalEntityId,
  seedOrgFixture,
  witnessCrossSite,
  type CrossSiteFixture,
} from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * **Case A4** — «Cementra July: 4 «M» persons in the source sheet absent from this
 * payroll (paid elsewhere), allowance computed locally» ⇒ *cross-site assignment;
 * billed-here-paid-there* (`docs/requirements.md` §10 line 469; source: Cementra Other 7
 * (7_2026)).
 *
 * `gate.md` §2, row `cases/a/a04-cross-site-assignment.spec.ts`, verbatim:
 *
 *   > four persons hold a live contract at Cementra Other **and** a live contract at
 *   > another client's site; each is listed under both sites; nothing in the schema
 *   > forces one site per person (phase 3's `billable` / `cost_charged_to` columns are
 *   > noted as the billing half)
 *
 * The corpus behind it: the July Cementra Other sheet carries four rows marked «M» whose
 * men are simply not in that payroll. They worked there and were paid from somewhere
 * else. In the spreadsheet the only trace of the arrangement is a letter in a cell, and
 * the only way to find the other half is to know which other file to open — which is why
 * the four were discovered by a reconciliation that ran months later, and why one of
 * them had an allowance computed twice.
 *
 * The modelling consequence is a negative one, and negatives are the assertions that get
 * skipped: **a person is not owned by a site.** Every payroll sheet in the corpus is
 * per-site, so the natural schema — the one that would have been written by reading the
 * files — puts a site on the person. That schema cannot hold these four men at all, and
 * cannot hold زيد (A3) either.
 *
 * The billing half is *noted*, not asserted here: which of the two sites is BILLED and
 * which cost centre is CHARGED are `billable` / `cost_charged_to` on phase 3's work
 * records, not on the contract. Phase 1's claim is narrower and prior to it — that the
 * two contracts can coexist and are both visible — and the allowance the July sheet
 * computed locally is phase 5's arithmetic. Do not add a billing assertion here; add it
 * to the phase that owns the columns.
 *
 * Layers:
 *
 *   **Green today** (migrations `0101_org.sql`, `0103_identity.sql`): the eight live
 *   contracts across two clients, and the two probes that pin the exclusion key to the
 *   POST rather than to the person.
 *
 *   **Red until P1-T06**: `ContractService.forPerson` and `ContractService.list` — the
 *   person's own file and the site's headcount, which must each show the arrangement
 *   from its own end.
 *
 *   **Red until P1-T05**: `GET /api/persons?site=` — E-1's list. It 404s today because
 *   the endpoint does not exist, which is the failure this project has already been
 *   bitten by once: 826 tests passed against an application with no auth routes in it.
 */

/** The month the sheet is from. Every contract in the fixture is live on it. */
const AS_OF = '2026-07-15'

/** An overlapping start for the probes below — inside every fixture contract's range. */
const PROBE_FROM = '2026-07-01'

/** The corpus number. Four rows marked «M», found by hand, months later. */
const M_PERSONS = 4

const EXCLUSION_VIOLATION = '23P01'

/** `noUncheckedIndexedAccess` with a named failure instead of an INSERT of `undefined`. */
function nth(ids: readonly string[], index: number): string {
  const id = ids[index]
  if (id === undefined) throw new Error(`A4 seeds ${M_PERSONS} persons; there is no #${index + 1}`)
  return id
}

async function readerContext(): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: fixtureId('ACCTA4', 1),
      realm: 'staff',
      roles: ['hr_officer'],
      permissions: ['identity.person.read', 'identity.contract.read'],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf: AS_OF,
  }
}

type PostRow = { site_id: string; department_id: string | null; job_title_id: string }

/** The post one of the four already holds, read back rather than assumed. */
async function postOf(contractId: string): Promise<PostRow> {
  const { rows } = await ownerPool().query<PostRow>(
    'SELECT site_id, department_id, job_title_id FROM employment_contract WHERE id = $1',
    [contractId],
  )
  const post = rows[0]
  if (!post) throw new Error(`no employment_contract ${contractId} — did the fixture change?`)
  return post
}

/**
 * The same INSERT for every probe, so the only thing that differs between the accepted
 * one and the refused one is the post. `attendance_type` and `pay_rate_kind` differ from
 * the fixture's on purpose: the exclusion key is about the POST, and a rejection that
 * depended on the pay type would be a different constraint wearing this one's name.
 */
async function insertContract(options: {
  id: string
  personId: string
  siteId: string
  departmentId: string | null
  jobTitleId: string
}): Promise<void> {
  await ownerPool().query(
    `INSERT INTO employment_contract
       (id, person_id, site_id, department_id, job_title_id, attendance_type, effective_from,
        pay_rate_kind, pay_rate, created_by)
     VALUES ($1, $2, $3, $4, $5, 'يوميات', $6::date, 'daily', 25.0000, 'a04-spec')`,
    [options.id, options.personId, options.siteId, options.departmentId, options.jobTitleId,
      PROBE_FROM],
  )
}

describe('A4 · billed here, paid there', () => {
  let crossSite: CrossSiteFixture
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    // Per TEST, not per file: `setup.ts` truncates in a `beforeEach`. The Nest app above
    // holds no rows, so it survives; the population does not.
    crossSite = await witnessCrossSite()
  })

  it('gives each of the four men a live contract at two different clients', async () => {
    // GREEN TODAY. The corpus count is asserted first: four is not a fixture detail, it
    // is what the July sheet contains, and a fixture that quietly seeded three would make
    // every count below agree with itself and with nothing else.
    expect(crossSite.personIds).toHaveLength(M_PERSONS)
    expect(crossSite.billedClientId, 'two clients, not two sites of one').not.toBe(
      crossSite.paidClientId,
    )

    const { rows } = await ownerPool().query<{
      person_id: string
      site_id: string
      client_id: string
    }>(
      `SELECT ec.person_id, ec.site_id, s.client_id
         FROM employment_contract ec
         JOIN site s ON s.id = ec.site_id
        WHERE ec.person_id = ANY($1::text[])
          AND ec.effective_from <= $2::date
          AND (ec.effective_to IS NULL OR $2::date < ec.effective_to)`,
      [[...crossSite.personIds], AS_OF],
    )

    // Both live ON THE SAME DAY. "He moved" is a different arrangement with a different
    // answer, and the two are indistinguishable unless the dates are checked together.
    expect(rows).toHaveLength(M_PERSONS * 2)
    for (const personId of crossSite.personIds) {
      const mine = rows.filter((row) => row.person_id === personId)
      expect(mine, `person ${personId} holds both halves`).toHaveLength(2)
      expect(mine.map((row) => row.site_id).toSorted()).toEqual(
        [crossSite.billedSiteId, crossSite.paidSiteId].toSorted(),
      )
      expect(new Set(mine.map((row) => row.client_id)).size).toBe(2)
    }
  })

  it('lets a man hold a third contract at a third client, and refuses only the same post', async () => {
    // GREEN TODAY, and this pair is the whole of "nothing in the schema forces one site
    // per person". Two INSERTs that differ only in the post: one accepted, one refused.
    //
    // Sabotage check — narrow `employment_contract_no_same_post_overlap` to
    // `(person_id, period)`, which is the shape somebody reaches for after seeing a man
    // twice in one payroll, and the first probe starts failing with 23P01. Nothing else
    // in the suite would notice, and A4 would have been deleted from the model.
    const man = nth(crossSite.personIds, 0)
    const post = await postOf(nth(crossSite.billedContractIds, 0))
    const third = await seedOrgFixture({ n: 3 })

    await expect(
      insertContract({
        id: fixtureId('EMPCA4', 1),
        personId: man,
        siteId: third.siteId,
        departmentId: third.openDepartmentId,
        jobTitleId: post.job_title_id,
      }),
      'a third client is a third contract, not a conflict',
    ).resolves.toBeUndefined()

    await expect(
      insertContract({
        id: fixtureId('EMPCA4', 2),
        personId: man,
        siteId: post.site_id,
        departmentId: post.department_id,
        jobTitleId: post.job_title_id,
      }),
      'the same post twice over one period is a data-entry error',
    ).rejects.toMatchObject({ code: EXCLUSION_VIOLATION })
  })

  it('keys that exclusion on the post — person, site, department and title', async () => {
    // GREEN TODAY. The probes above prove today's behaviour; this proves the SHAPE, so a
    // future edit has to change a constraint definition a test names rather than a
    // behaviour a test happens to exercise.
    const { rows } = await ownerPool().query<{ def: string }>(
      `SELECT pg_get_constraintdef(oid) AS def
         FROM pg_constraint
        WHERE conname = 'employment_contract_no_same_post_overlap'`,
    )
    const definition = rows[0]?.def ?? ''
    expect(definition, 'the constraint must still exist').not.toBe('')
    for (const column of ['person_id', 'site_id', 'department_id', 'job_title_id']) {
      expect(definition, `${column} is part of the post`).toContain(column)
    }
    // Half-open, like every other period in this schema: two contracts that meet at a
    // date do not overlap, so a clean succession is not a conflict.
    expect(definition).toMatch(/daterange\(effective_from, effective_to, '\[\)'/)
  })

  it("returns both contracts from the person's own file", async () => {
    // RED until P1-T06. E-2 opens on the man, not on the site: the question «من أين
    // يُدفع له؟» is asked while looking at his file, and an answer that shows only the
    // contract at the site you came from is the spreadsheet again.
    const contracts = createContractService()
    const ctx = await readerContext()

    for (const personId of crossSite.personIds) {
      const rows = await contracts.forPerson(personId, AS_OF, ctx)
      expect(rows).toHaveLength(2)
      expect(rows.map((row) => row.site_id).toSorted()).toEqual(
        [crossSite.billedSiteId, crossSite.paidSiteId].toSorted(),
      )
      expect(rows.every((row) => row.person_id === personId)).toBe(true)
    }
  })

  it('lists all four under the billed site and all four under the paid site', async () => {
    // RED until P1-T06. The same arrangement read from the org end, once per site. The
    // count is the assertion that bites: a site headcount that showed three of the four
    // men is exactly what the July sheet did, and it looked like a headcount.
    const contracts = createContractService()
    const ctx = await readerContext()

    for (const siteId of [crossSite.billedSiteId, crossSite.paidSiteId]) {
      const listed = await contracts.list({ site_id: siteId, as_of: AS_OF, limit: 50, offset: 0 }, ctx)
      expect(listed.total_row_count, `site ${siteId} carries all four`).toBe(M_PERSONS)
      expect(listed.rows.map((row) => row.person_id).toSorted()).toEqual(
        [...crossSite.personIds].toSorted(),
      )
      expect(listed.rows.every((row) => row.site_id === siteId)).toBe(true)
    }
  })

  it('lists each man under both sites over HTTP, with both sites on the row', async () => {
    // RED until P1-T05 — a 404 today, because `GET /api/persons` does not exist. That is
    // the point of asserting it here: this project shipped auth services with no auth
    // route and 826 green tests, and the only thing that would have caught it was a test
    // that asked the application for the URL.
    //
    // `PersonListRow.sites` carries site IDS, in the same currency as the `?site=` filter
    // that produced the row: a list that answers a filter in one vocabulary and reports in
    // another cannot be joined to anything by the client.
    const { agent } = await app.asStaff()

    for (const siteId of [crossSite.billedSiteId, crossSite.paidSiteId]) {
      const response = await agent.get('/api/persons').query({ site: siteId, limit: 50, offset: 0 })
      expect(response.status, response.text).toBe(200)

      const body = response.body as {
        rows: Array<{ id: string; sites: string[] }>
        total_row_count: number
      }
      // INV-9: the count spans the whole filtered set within the caller's scope, never
      // the page. Four men are at this site whichever page you are looking at.
      expect(body.total_row_count).toBe(M_PERSONS)
      expect(body.rows.map((row) => row.id).toSorted()).toEqual([...crossSite.personIds].toSorted())

      for (const row of body.rows) {
        expect(row.sites, `person ${row.id} works at two sites`).toHaveLength(2)
        expect(row.sites).toEqual(
          expect.arrayContaining([crossSite.billedSiteId, crossSite.paidSiteId]),
        )
      }
    }
  })
})
