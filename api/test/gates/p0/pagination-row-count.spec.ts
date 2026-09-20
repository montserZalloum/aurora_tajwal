import type { Agent, Response } from 'supertest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fixtureId, seedDraftRuleSet } from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Phase-0 exit gate, `gate.md` §2 row `api/test/gates/p0/pagination-row-count.spec.ts`:
 * "every list endpoint returns `total_row_count` computed over the FULL set
 * regardless of page". Red until P0-T10 builds `api/src/platform/http/*`.
 *
 * `PRD-INV-9` — aggregates are filter-proof and range-proof — exists because of case
 * L2. A `SUBTOTAL` over a filtered range in `Shutdown Salray 4_5 2026.xlsx` hid
 * **42,368.42 JOD** of live rows (PRD §1 findings table and §9 invariant table;
 * `requirements.md` §6 case bank, case L2). Two more instances of the same mistake
 * were found in the same corpus at 8,490.59 and 5,821.50. Nobody noticed, because a
 * total that is short by rows you cannot see looks exactly like a total.
 *
 * So the law has two halves and this file asserts both. Every list response is
 * `{ rows, total_row_count, totals }` — the count is part of the answer, not a
 * footer the UI computes from what it happens to have rendered. And every total is
 * computed by the server over the whole filtered result set, never over the page.
 *
 * The money case below is built so that the fifteen rows the first page cannot show
 * carry 42,368.42 between them: a server that totals the page returns a number short
 * by exactly the amount case L2 hid.
 */

const PERIOD = '2026-05'

/** Twenty-five system sets and seven profile sets — enough for three pages and a filter. */
const SYSTEM_SETS = 25
const PROFILE_SETS = 7

const REPORT_ID = fixtureId('DRYRUNPAGES', 1)

/**
 * The money rows. Sums are stated here, in the fixture, because a golden number that
 * comes from the implementation is not a golden number (CONVENTIONS §5).
 *
 *   rows  1–10  ·  10 × 100.0000    =  1,000.0000   (the first page)
 *   rows 11–24  ·  14 × 2824.5600   = 39,543.8400   (page two and three)
 *   row  25     ·   1 × 2824.5800   =  2,824.5800
 *   hidden by a page-only total                      42,368.4200   ← case L2
 *   full total                                       43,368.4200
 */
const ROW_GROUPS = [
  { count: 10, before: '600.0000', after: '700.0000', delta: '100.0000' },
  { count: 14, before: '600.0000', after: '3424.5600', delta: '2824.5600' },
  { count: 1, before: '600.0000', after: '3424.5800', delta: '2824.5800' },
]
const REPORT_ROWS = ROW_GROUPS.reduce<number>((total, group) => total + group.count, 0)
const FULL_DELTA_TOTAL = '43368.4200'

/** Page, expected rows on it. The last entry is a page past the end — see below. */
const PAGES = [
  { page: 1, rows: 10 },
  { page: 2, rows: 10 },
  { page: 3, rows: 5 },
  { page: 4, rows: 0 },
]

/** Every P0 list endpoint (spec §4). "Every" is the word the gate row uses. */
// lane 2: these endpoints still need their strict canonical list-query schemas; the
// page/limit conversion here keeps this shared gate compiling against pageOf.
const LIST_ENDPOINTS = [
  '/api/rule-sets',
  '/api/rule-templates',
  '/api/tags',
  '/api/reason-codes',
  '/api/site-profiles',
  '/api/overrides',
  '/api/users',
  '/api/audit',
]

type ListResponse = {
  rows: unknown[]
  total_row_count: number
  totals: Record<string, unknown>
}

/** Asserts the response shape of CONVENTIONS §4 and hands back the typed body. */
function listOf(response: Response): ListResponse {
  expect(response.status, response.text).toBe(200)
  const body = response.body as Record<string, unknown>
  expect(Object.keys(body), 'a list response states its row count and its totals').toEqual(
    expect.arrayContaining(['rows', 'total_row_count', 'totals']),
  )
  return body as unknown as ListResponse
}

async function seedRuleSets(): Promise<void> {
  for (let n = 1; n <= SYSTEM_SETS; n++) {
    await seedDraftRuleSet({ id: fixtureId('SETPAGE', n), name: `system v${n}`, version: n })
  }
  for (let n = 1; n <= PROFILE_SETS; n++) {
    await seedDraftRuleSet({
      id: fixtureId('SETPROF', n),
      name: `profile ${n}`,
      version: n,
      kind: 'site_profile',
    })
  }
}

/**
 * A completed dry-run report with twenty-five money rows attached to a seeded set.
 * Raw SQL: no fixture builder covers a report WITH rows, and this spec must fail
 * because the platform is missing, not because P0-T13 has not run.
 */
async function seedMoneyReport(): Promise<void> {
  const ruleSetId = fixtureId('SETREPORT', 1)
  await seedDraftRuleSet({ id: ruleSetId, name: 'report host', version: 1 })
  const rows = ROW_GROUPS.flatMap((group, groupIndex) =>
    Array.from({ length: group.count }, (_unused, index) => ({
      subject: { person_id: `PERSON-${String(groupIndex)}${String(index).padStart(3, '0')}` },
      before: group.before,
      after: group.after,
      delta: group.delta,
    })),
  )
  await ownerPool().query(
    `INSERT INTO dry_run_report
       (id, rule_set_id, version_hash, period, ran_by, status, row_count, rows)
     VALUES ($1, $2, 'hash-pagination', $3, 'gate', 'complete', $4, $5::jsonb)`,
    [REPORT_ID, ruleSetId, PERIOD, rows.length, JSON.stringify(rows)],
  )
}

describe('phase-0 gate · every list states the row count of the full set', () => {
  let app!: TestApp
  let agent!: Agent

  beforeEach(async () => {
    await seedRuleSets()
    app = await createTestApp()
    agent = (await app.asStaff()).agent
  })

  afterEach(async () => {
    await app?.close()
  })

  it.each(PAGES)('page $page still reports all 25', async ({ page, rows }) => {
    const response = await agent
      .get('/api/rule-sets')
      .query({ kind: 'system', limit: 10, page })
    const body = listOf(response)

    expect(body.rows).toHaveLength(rows)
    // Including the page past the end: an empty page that reports zero is how a
    // reviewer concludes there is nothing left to review.
    expect(body.total_row_count, 'the count is of the set, not of the page').toBe(SYSTEM_SETS)
  })

  it('counts the filtered set — not the page, and not the whole table', async () => {
    // Filter-proof means the count follows the filter and covers all of it. Reporting
    // the table's size would be as wrong as reporting the page's.
    const profiles = listOf(
      await agent.get('/api/rule-sets').query({ kind: 'site_profile', limit: 2 }),
    )
    expect(profiles.rows).toHaveLength(2)
    expect(profiles.total_row_count).toBe(PROFILE_SETS)

    const systems = listOf(await agent.get('/api/rule-sets').query({ kind: 'system', limit: 2 }))
    expect(systems.rows).toHaveLength(2)
    expect(systems.total_row_count).toBe(SYSTEM_SETS)
  })

  it.each(LIST_ENDPOINTS)('%s answers { rows, total_row_count, totals }', async (path) => {
    const body = listOf(await agent.get(path))

    expect(Array.isArray(body.rows)).toBe(true)
    // A number, not a string: the footer that renders it must not have to parse it,
    // and a string count is a count somebody computed in the client.
    expect(typeof body.total_row_count).toBe('number')
    expect(body.totals).toBeTypeOf('object')
    expect(body.total_row_count).toBeGreaterThanOrEqual(body.rows.length)
  })
})

describe('phase-0 gate · totals are computed over the full set (INV-9, case L2)', () => {
  let app!: TestApp
  let agent!: Agent

  beforeEach(async () => {
    await seedMoneyReport()
    app = await createTestApp()
    agent = (await app.asStaff()).agent
  })

  afterEach(async () => {
    await app?.close()
  })

  it.each([1, 2, 3])(
    'totals every row from page %i — the 42,368.42 a filtered SUBTOTAL hid',
    async (page) => {
      const body = listOf(
        await agent.get(`/api/dry-run-reports/${REPORT_ID}`).query({ limit: 10, page }),
      )

      expect(body.total_row_count).toBe(REPORT_ROWS)
      // 43,368.4200 on every page. A page-only total returns 1,000.0000 on the first
      // page and is short by exactly the amount case L2 hid in the shutdown file.
      expect(body.totals['delta']).toBe(FULL_DELTA_TOTAL)
    },
  )

  it('returns money as strings, never as JS numbers', async () => {
    // CONVENTIONS §6: the API returns money as strings ("576.9230"). A float has
    // already lost the fourth decimal by the time anyone reads it, and INV-5 exists
    // to keep that arithmetic out of the language that cannot do it.
    const body = listOf(
      await agent.get(`/api/dry-run-reports/${REPORT_ID}`).query({ limit: 10, page: 1 }),
    )

    const row = body.rows[0] as { delta?: unknown; before?: unknown; after?: unknown } | undefined
    expect(typeof row?.delta).toBe('string')
    expect(typeof row?.before).toBe('string')
    expect(typeof row?.after).toBe('string')
    expect(typeof body.totals['delta']).toBe('string')
  })
})
