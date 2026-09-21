import type { MergeCandidateRow } from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  MERGE_CANDIDATE_THRESHOLD,
  MERGE_SIGNAL_WEIGHTS,
  createMergeService,
  createPersonService,
} from '../../../src/kernel/identity/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { fixtureId } from '../../fixtures/p0/index.js'
import {
  A5_NAME_AR,
  defaultLegalEntityId,
  seedPersonFixture,
  witnessAmmoushPair,
  type AmmoushPairFixture,
} from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * **Case A5** — «سامي العموش duplicated **without** the "1" suffix: second row invisible
 * to totals AND الدوام reads the wrong man's hours» ⇒ *name-keyed joins break; live row
 * outside totals* (`docs/requirements.md` §10 line 470; source: Cementra 5 r88).
 *
 * `gate.md` §2, row `cases/a/a05-name-keyed-join.spec.ts`, verbatim:
 *
 *   > two persons with the identical `name_ar`, distinct job numbers and national ids;
 *   > `GET /persons?q=سامي العموش` returns both with `total_row_count = 2`; the merge
 *   > scanner produces **no** candidate for the pair (no id signal); `inv-08.spec.ts`
 *   > covers the static check
 *
 * The corpus behind it: there are two men called سامي العموش. The workbook's convention
 * for a repeated name is to append "1" to the second one — a convention, in a cell, that
 * somebody forgot on row 88. Two consequences followed, and they point in opposite
 * directions, which is why this case is worth a file of its own:
 *
 *   the totals kept ONE of the rows, because the sheet aggregated by name — a live man,
 *   outside the totals, being paid nothing that anybody could see; and
 *
 *   the الدوام lookup found the OTHER row, so one man's hours were paid to the other.
 *
 * Both come from the same mistake: a name was used as a key. `PRD-INV-8` is the standing
 * ban that follows from it, and this file is its most literal case. Two men share one
 * name string, and the system has to hold that fact without ever letting the string carry
 * an inference — not in the search (it may FILTER rows already joined on ids, never join
 * them), not in the totals (`total_row_count` spans the filtered set, never the page or
 * the group), and not in the merge scanner (a name is not evidence, and the schema
 * refuses to record it as a reason).
 *
 * The mirror-image failure is a scanner so cautious it proposes nothing at all, which
 * would pass the clause above while doing no work. Hence the passport control: the same
 * scan, on the same population, must still propose the pair that shares a real id
 * signal. Without it, `scan()` could `return { scanned: 0, created: 0, rows: [] }` and
 * this file would certify it.
 *
 * Layers:
 *
 *   **Green today** (migration `0103_identity.sql`): the two men, the asymmetry between
 *   a name and a national id at the schema, and `merge_candidate_matched_on_is_evidence`
 *   refusing `name` for THIS pair.
 *
 *   **Red until P1-T05**: `PersonService.list` and `GET /api/persons?q=`.
 *
 *   **Red until P1-T08**: `MergeService.scan` and `candidates`.
 *
 * `invariants/inv-08.spec.ts` owns the static half of INV-8 (no join text keyed on
 * `name_ar`, no name input on the scorer). This file owns the behaviour on the actual
 * pair. The «الدوام reads the wrong man's hours» half is attendance, and lands in
 * phase 3 against these same two persons.
 */

const AS_OF = '2026-05-15'
const UNIQUE_VIOLATION = '23505'
const CHECK_VIOLATION = '23514'

/** A page big enough for the whole population, so a short page cannot hide a row. */
const WHOLE_SET = { limit: 50, offset: 0 }

/** The control pair's shared travel document. A real id signal, deliberately weak. */
const SHARED_PASSPORT = 'P9911223'

async function readerContext(): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: fixtureId('ACCTA5', 1),
      realm: 'staff',
      roles: ['hr_officer'],
      permissions: ['identity.person.read', 'identity.merge.read', 'identity.merge.preview'],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf: AS_OF,
  }
}

/** A candidate over an unordered pair — the scanner may write it either way round. */
function candidateFor(
  rows: readonly MergeCandidateRow[],
  pair: readonly [string, string],
): MergeCandidateRow | undefined {
  const wanted = [...pair].toSorted().join('|')
  return rows.find((row) => [row.person_a_id, row.person_b_id].toSorted().join('|') === wanted)
}

/**
 * Two more men who share a passport number and share nothing else — not a name, not a
 * national id. The control the negative assertions need.
 */
async function seedPassportPair(): Promise<readonly [string, string]> {
  const first = await seedPersonFixture({
    n: 21,
    nameAr: 'خالد أبو ريشة',
    passportNo: SHARED_PASSPORT,
  })
  const second = await seedPersonFixture({
    n: 22,
    nameAr: 'خالد ابوريشه',
    passportNo: SHARED_PASSPORT,
  })
  return [first.id, second.id] as const
}

describe('A5 · one name string, two men', () => {
  let pair: AmmoushPairFixture
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    // Per TEST: `setup.ts` truncates in a `beforeEach`, so this cannot move to `beforeAll`.
    pair = await witnessAmmoushPair()
  })

  it('holds two live men under one name string, differing on every id', async () => {
    // GREEN TODAY. The starting position, asserted rather than assumed, because every
    // negative below is meaningless if the two rows are not actually two men: distinct
    // job numbers, distinct national ids, one identical `name_ar`, both with a live
    // contract — which is what makes «invisible to the totals» a defect and not an
    // archived row nobody was looking for.
    const { rows } = await ownerPool().query<{
      id: string
      name_ar: string
      master_job_number: string
      national_id: string
      contracts: string
    }>(
      `SELECT p.id, p.name_ar, p.master_job_number, p.national_id,
              count(ec.id)::text AS contracts
         FROM person p
         LEFT JOIN employment_contract ec
           ON ec.person_id = p.id
          AND ec.effective_from <= $2::date
          AND (ec.effective_to IS NULL OR $2::date < ec.effective_to)
        WHERE p.id = ANY($1::text[])
        GROUP BY p.id
        ORDER BY p.master_job_number`,
      [[...pair.personIds], AS_OF],
    )

    expect(rows).toHaveLength(2)
    expect(rows.map((row) => row.name_ar)).toEqual([A5_NAME_AR, A5_NAME_AR])
    expect(rows.map((row) => row.master_job_number)).toEqual([...pair.jobNumbers])
    expect(new Set(rows.map((row) => row.national_id)).size, 'two men, two ids').toBe(2)
    // Counts come back from pg as strings (the type-parser override in platform/db).
    expect(rows.map((row) => Number(row.contracts))).toEqual([1, 1])
  })

  it('treats a name as not-a-key and a national id as one', async () => {
    // GREEN TODAY, and the asymmetry is the whole design. A third سامي العموش is accepted
    // without complaint; a second holder of one of their national ids is refused by
    // `person_national_id_live`.
    //
    // Sabotage check — add `UNIQUE (name_ar)` to `person`, which is the fix somebody
    // reaches for on the day they discover a duplicated name, and the first probe starts
    // failing. That constraint would have made this case unrepresentable: one of the two
    // men could not exist, and the corpus says both of them turned up for work.
    await expect(
      seedPersonFixture({ n: 23, nameAr: A5_NAME_AR, masterJobNumber: '82422' }),
      'a third man may carry the same name',
    ).resolves.toMatchObject({ nameAr: A5_NAME_AR })

    await expect(
      seedPersonFixture({ n: 24, nationalId: pair.nationalIds[0] }),
      'a national id is live on exactly one person',
    ).rejects.toMatchObject({ code: UNIQUE_VIOLATION })
  })

  it('returns BOTH men for the name, with total_row_count 2', async () => {
    // RED until P1-T05. The gate clause, verbatim. `q` matches the name by CONTAINS as a
    // FILTER over rows already joined on ids; the two rows come back because they are two
    // persons, not because the string was resolved to something.
    const persons = createPersonService()
    const result = await persons.list({ q: A5_NAME_AR, ...WHOLE_SET }, await readerContext())

    expect(result.rows).toHaveLength(2)
    expect(result.total_row_count).toBe(2)
    expect(result.rows.map((row) => row.id).toSorted()).toEqual([...pair.personIds].toSorted())
    expect(result.rows.map((row) => row.master_job_number).toSorted()).toEqual(
      [...pair.jobNumbers].toSorted(),
    )
  })

  it('reports 2 even on a page that can only show one of them', async () => {
    // RED until P1-T05. INV-9, and the first half of the corpus damage: the sheet's total
    // was computed over what it could see. A count taken from the page is short by exactly
    // the rows nobody is looking at, and it looks like a count.
    const persons = createPersonService()
    const firstPage = await persons.list(
      { q: A5_NAME_AR, limit: 1, offset: 0 },
      await readerContext(),
    )

    expect(firstPage.rows, 'the page holds one').toHaveLength(1)
    expect(firstPage.total_row_count, 'the answer counts two').toBe(2)
  })

  it('still tells the two apart by job number', async () => {
    // RED until P1-T05. The other half of INV-8: ids discriminate, names narrow. If `q`
    // on a job number returned both men — because the name matched, or because the search
    // widened to a name lookup once the digits missed — the F3 flow would open a file at
    // random, which is the الدوام failure with a keyboard in front of it.
    const persons = createPersonService()
    const ctx = await readerContext()

    const found = await persons.list({ q: pair.jobNumbers[0], ...WHOLE_SET }, ctx)
    expect(found.total_row_count).toBe(1)
    expect(found.rows[0]?.id).toBe(pair.personIds[0])

    const other = await persons.list({ q: pair.jobNumbers[1], ...WHOLE_SET }, ctx)
    expect(other.total_row_count).toBe(1)
    expect(other.rows[0]?.id).toBe(pair.personIds[1])
  })

  it('answers GET /api/persons?q= with both rows and the count', async () => {
    // RED until P1-T05 — a 404 today, because the endpoint does not exist. It is asserted
    // over HTTP as well as at the service because this project has already shipped a
    // complete service layer with no route in front of it and 826 tests green; the only
    // test that would have caught it is one that asks the application for the URL.
    const { agent } = await app.asStaff()

    const response = await agent.get('/api/persons').query({ q: A5_NAME_AR, page: 1, limit: 50 })
    expect(response.status, response.text).toBe(200)
    const body = response.body as { rows: Array<{ id: string }>; total_row_count: number }
    expect(body.total_row_count).toBe(2)
    expect(body.rows.map((row) => row.id).toSorted()).toEqual([...pair.personIds].toSorted())

    // The same query, one row at a time. The footer the operator reads must not change
    // with the page they happen to be on (CONVENTIONS §4).
    const page = await agent.get('/api/persons').query({ q: A5_NAME_AR, page: 1, limit: 1 })
    expect(page.status, page.text).toBe(200)
    const pageBody = page.body as { rows: unknown[]; total_row_count: number }
    expect(pageBody.rows).toHaveLength(1)
    expect(pageBody.total_row_count).toBe(2)
  })

  it('proposes no merge candidate for the pair, because a name is not a signal', async () => {
    // RED until P1-T08. The scan runs over the live population and must come back with
    // nothing for these two: they share a name and no id. `scanned` is asserted so that
    // «no candidates» reads as a job that ran and found nothing, rather than a job that
    // never ran — the distinction A6's 456 rows against 452 men turns on.
    const merge = createMergeService()
    const ctx = await readerContext()

    const report = await merge.scan(ctx)
    expect(report.scanned, 'the scanner looked at the population').toBeGreaterThanOrEqual(2)
    expect(candidateFor(report.rows, pair.personIds), 'no candidate for one name').toBeUndefined()

    // And nothing was written either: a candidate created and filtered out of the report
    // would still surface in E-5, asking a human to merge two men who are not one.
    const listed = await merge.candidates({ ...WHOLE_SET }, ctx)
    expect(candidateFor(listed.rows, pair.personIds)).toBeUndefined()

    const { rows } = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM merge_candidate',
    )
    expect(Number(rows[0]?.count ?? '0'), 'no row for the only pair in the database').toBe(0)
  })

  it('does propose the pair that shares a passport, at the passport weight', async () => {
    // RED until P1-T08, and it is the control that makes the case above mean something: a
    // scanner that proposes nothing at all passes the previous test and is useless. Two
    // men who share a passport number and differ in name and national id are a real
    // candidate, and the scan must find them in the same run that refuses the العموش pair.
    const passportPair = await seedPassportPair()
    const merge = createMergeService()
    const ctx = await readerContext()

    const report = await merge.scan(ctx)
    const candidate = candidateFor(report.rows, passportPair)
    expect(candidate, 'a shared passport is evidence').toBeDefined()
    expect(candidate?.matched_on).toEqual(['passport_no'])
    // The declared weight, as a decimal STRING (INV-5) — read from the module's own
    // constant, not from what the implementation computed.
    expect(candidate?.score).toBe(MERGE_SIGNAL_WEIGHTS.passport_no)
    expect(Number(candidate?.score)).toBeLessThan(Number(MERGE_CANDIDATE_THRESHOLD))
    // Below the threshold, so it waits in the list rather than asking somebody to decide.
    expect(candidate?.status).toBe('weak')

    // The same scan, on the same population, still refuses the two men who share only a
    // name — including the fact that both of their passport columns are NULL, which a
    // scorer comparing nulls for equality would have read as a match.
    expect(candidateFor(report.rows, pair.personIds)).toBeUndefined()
  })

  it('refuses at the schema to record a name as the reason for this pair', async () => {
    // GREEN TODAY. `merge_candidate_matched_on_is_evidence` (migration 0103): a scorer
    // that used name similarity could not write down its reason even if it wanted to.
    // Asserted on THIS pair rather than in the abstract — `inv-08.spec.ts` owns the
    // general form — because these two men are the reason the constraint exists.
    await expect(
      ownerPool().query(
        `INSERT INTO merge_candidate (id, person_a_id, person_b_id, score, matched_on, status)
         VALUES ($1, $2, $3, 0.60, ARRAY['name']::text[], 'pending')`,
        [fixtureId('MCNDA5', 1), pair.personIds[0], pair.personIds[1]],
      ),
    ).rejects.toMatchObject({ code: CHECK_VIOLATION })

    // The constraint refuses the REASON, not the pair: a real signal over the same two
    // rows is recorded without complaint, which is what makes the refusal a policy about
    // evidence rather than a table that happens to reject writes.
    await expect(
      ownerPool().query(
        `INSERT INTO merge_candidate (id, person_a_id, person_b_id, score, matched_on, status)
         VALUES ($1, $2, $3, 0.40, ARRAY['identifier_value']::text[], 'weak')`,
        [fixtureId('MCNDA5', 2), pair.personIds[0], pair.personIds[1]],
      ),
    ).resolves.toBeDefined()
  })
})
