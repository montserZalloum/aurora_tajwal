import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { A2_JULY_RATES, A2_MAY_RATES } from '../../../db/seed/p1/witnesses.js'
import { createContractService } from '../../../src/kernel/identity/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import {
  createDefaultRateService,
  type DefaultRateService,
} from '../../../src/kernel/lookups/index.js'
import { PERMISSIONS } from '../../authz/matrix.js'
import {
  seedLookupsFixture,
  seedOrgFixture,
  witnessAtwil,
  type AtwilFixture,
  type LookupsFixture,
  type OrgFixture,
} from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * **A2 — عتويل علي سالم: two live contracts, and the rates that swap in July.**
 *
 * `docs/phases/phase-1-org-identity-access/gate.md` §2, row
 * `cases/a/a02-atwil-two-contracts.spec.ts`, verbatim:
 *
 *   "one person, two live Cementra Other contracts with different titles, `pay_rate`
 *    `"1.2500"` and `"2.2500"` hourly in May; successor rows from 2026-07-01 carry the
 *    swapped rates; `GET /persons/{id}/contracts?as_of=2026-05-15` and
 *    `?as_of=2026-07-15` return the right pair each; the rates come from the contracts,
 *    and `job_title_grade_rate` is not consulted (spy)"
 *
 * The corpus (requirements §10, case A2, source «Cementra Other 5&7»): عتويل appears
 * TWICE in the sheet — the second row distinguished only by a "1" glued onto his name —
 * at 1.25 and 2.25 an hour. Between the May file and the July file the two rates SWAP,
 * while the sheet's own header claims 2.25 for both. That is the rate-authority conflict
 * of س53, and it was unanswerable in the source system for a structural reason: a rate
 * was a CELL, one per name, and a cell has no history. Nobody could say which man-hour
 * had been paid at which rate, so nobody could say whether the July invoice was right.
 *
 * This phase's answer is two-sided and both sides are asserted here:
 *
 *   the rate lives on the CONTRACT, not on the title. «ممكن ميكانيكي يكون فيه أربعة
 *   ريتات» — one title, four rates, all legitimate. `job_title_grade_rate` exists only
 *   to PREFILL the new-contract form (`api/src/kernel/lookups/index.ts`), and the three
 *   last cases below exist because an implementation that reaches back into it for a
 *   read would reproduce س53 exactly: one number per title, and the second man's rate
 *   gone.
 *
 *   a rate CHANGE is a successor row, never an edit. The May pair is closed at
 *   2026-07-01 and the July pair opens there, half-open `[from, to)` — so «what was he
 *   paid on 15 May» has an answer that does not depend on when the question is asked.
 *
 * Red for: `createContractService()` throws «P1-T06 has not run», and there is no
 * `GET /api/persons/{id}/contracts` route in `AppModule` yet. The DB-level cases below
 * are GREEN today and say so where they are: migration 0103 has landed, and the shape
 * of the world the service must answer over is a fact this file may as well pin.
 */

// The rows the fixture writes are LIVE on this date by their daterange while carrying
// `status = 'ended'` (they were superseded on 07-01). Deliberate: liveness on a date is
// the RANGE, and an `as_of` implemented as `WHERE status = 'active'` would answer May
// with nothing at all.
const MAY_AS_OF = '2026-05-15'
const JULY_AS_OF = '2026-07-15'

/**
 * Poison for `job_title_grade_rate`. Neither value appears on either contract, in the
 * corpus, or anywhere else in this file — so if one of them ever reaches an answer, the
 * answer came off the DEFAULTS table and the case has failed in the way س53 failed.
 */
const POISONED_DEFAULT_A = '9.9900'
const POISONED_DEFAULT_B = '8.8800'

/**
 * The spy seam. `createDefaultRateService()` is the ONLY declared way into
 * `job_title_grade_rate` (kernel/lookups/index.ts: "The ONE legitimate reader is
 * `prefill()`, and its one legitimate caller is the new-employment-contract form"), so
 * a double in its place records every crossing of that boundary.
 *
 * What this spy CATCHES: any call to `create` or `prefill` made through the
 * lookups module's public factory during a contract read — including one made from
 * inside the Nest graph, since the mock is registered against the resolved module id
 * and every importer of `kernel/lookups/index.js` in this process gets the double.
 *
 * What it does NOT catch, and what covers each gap:
 *   - a contract query that simply JOINs `job_title_grade_rate` in its own SQL: no
 *     module boundary is crossed at all. Covered by the source scan at the end of this
 *     file and by the poisoned-default case above it.
 *   - an import that reaches PAST the barrel — `../lookups/default-rate.service.js`
 *     rather than `../lookups/index.js`. A different resolved id, a different module,
 *     no mock. Covered by the same two cases.
 *   - a read in another process or connection (a job, a view, a materialised table).
 *     Covered by the poison, which is a property of the VALUE and not of the call.
 *
 * The double RECORDS rather than throws on purpose: a throw can be caught and swallowed
 * by the code under test, and a swallowed throw is a spy that reports nothing.
 */
const { defaultRateCalls } = vi.hoisted(() => ({ defaultRateCalls: [] as string[] }))

vi.mock('../../../src/kernel/lookups/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/kernel/lookups/index.js')>()
  return {
    ...actual,
    createDefaultRateService: (): DefaultRateService => ({
      async listPage() {
        throw new Error('A2: nothing may read default rates while contracts are read')
      },
      async create() {
        defaultRateCalls.push('create')
        throw new Error('A2: nothing may write a default rate while contracts are read')
      },
      async prefill() {
        defaultRateCalls.push('prefill')
        return undefined
      },
    }),
  }
})

/**
 * A fully permitted staff reader scoped to the whole estate.
 *
 * Fully permitted for the reason `support/app.ts` gives about `asStaff()`: this case is
 * about RATES, not about authorisation — `authz/matrix*.spec.ts` owns that — and a 403
 * must never be able to masquerade as a rate failure. Every scope kind is granted
 * because `scoped()` fails CLOSED per dimension (kernel/iam): a context missing the
 * dimension a contract query happens to scope on returns no rows, which would look
 * exactly like the bug this file hunts.
 */
function fullyPermitted(org: OrgFixture, asOf: string): ScopeContext {
  return {
    principal: {
      userAccountId: 'A02READER00000000000000000',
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
  pay_rate_kind: string
  attendance_type: string
  effective_from: string
  effective_to: string | null
  supersedes_contract_id: string | null
  live_on_may: boolean
  live_on_july: boolean
}

/**
 * Every contract of the man, read as the wire sees it: dates cast to `text` because pg
 * parses `date` into a JS `Date` otherwise, and `pay_rate` left alone because NUMERIC
 * comes back as a decimal STRING and must stay one (INV-5, `platform/db/pool.ts`).
 */
async function contractsOf(personId: string): Promise<ContractProbe[]> {
  const { rows } = await ownerPool().query<ContractProbe>(
    `SELECT id, job_title_id, pay_rate, pay_rate_kind, attendance_type,
            effective_from::text AS effective_from, effective_to::text AS effective_to,
            supersedes_contract_id,
            daterange(effective_from, effective_to, '[)') @> $2::date AS live_on_may,
            daterange(effective_from, effective_to, '[)') @> $3::date AS live_on_july
       FROM employment_contract
      WHERE person_id = $1
      ORDER BY effective_from, pay_rate`,
    [personId, MAY_AS_OF, JULY_AS_OF],
  )
  return rows
}

/** `{rows, total_row_count}` per CONVENTIONS §4; a bare array is tolerated here so that
 *  a convention slip fails in ONE named case below rather than in every case above it. */
function rowsOf(body: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(body)) return body as Array<Record<string, unknown>>
  const rows = (body as { rows?: unknown } | null)?.rows
  if (Array.isArray(rows)) return rows as Array<Record<string, unknown>>
  throw new Error(`expected a list of contracts, got ${JSON.stringify(body).slice(0, 200)}`)
}

const IDENTITY_SRC = fileURLToPath(new URL('../../../src/kernel/identity', import.meta.url))
const LOOKUPS_SRC = fileURLToPath(new URL('../../../src/kernel/lookups', import.meta.url))

function tsFilesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) return tsFilesUnder(full)
    return entry.isFile() && full.endsWith('.ts') ? [full] : []
  })
}

/**
 * Comments out, code in. The rule is «no QUERY under `kernel/identity` names the defaults
 * table», and a scan over raw text also catches the doc comment that explains why a module
 * deliberately does NOT read it — which is the opposite of the offence, and punishing it
 * teaches the next implementer to stop writing the explanation down. Stripping first is
 * crude (a `//` inside a string literal would go with it) and is the right crudeness here:
 * it can only ever make the scan MISS something, never invent an offender, and the
 * sabotage control below is what keeps a scan that has stopped seeing anything honest.
 */
function withoutComments(source: string): string {
  return source.replaceAll(/\/\*[\s\S]*?\*\//g, ' ').replaceAll(/\/\/[^\n]*/g, ' ')
}

function filesNamingTheDefaultsTable(dir: string): string[] {
  return tsFilesUnder(dir).filter((file) =>
    withoutComments(readFileSync(file, 'utf8')).includes('job_title_grade_rate'),
  )
}

describe('A2 · عتويل: two live contracts, and the July rate swap', () => {
  let app: TestApp
  let org: OrgFixture
  let lookups: LookupsFixture
  let atwil: AtwilFixture

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  // Truncation is per TEST (`test/setup.ts` registers it in a beforeEach), so the world
  // is rebuilt here rather than once per file — anything seeded in a beforeAll would be
  // gone before the first `it` ran.
  beforeEach(async () => {
    defaultRateCalls.length = 0
    org = await seedOrgFixture()
    lookups = await seedLookupsFixture({
      commercialContractId: org.commercialContractId,
      defaultPayRateKind: 'hourly',
      defaultPayRate: POISONED_DEFAULT_A,
    })
    // The catalogue fixture writes a default rate for (title 1, grade 1) only; عتويل's
    // second contract hangs off (title 2, grade 2), so the second poison goes in here
    // rather than in the shared fixtures file, which another lane may be editing.
    await ownerPool().query(
      `INSERT INTO job_title_grade_rate
         (id, job_title_id, grade_id, valid_from, default_pay_rate_kind, default_pay_rate,
          default_billing_rate, created_by)
       VALUES ('A02POISONEDDEFAULTRATE0002', $1, $2, '2026-01-01', 'hourly', $3::numeric,
               NULL, 'a02-spec')`,
      [lookups.jobTitleIds[1], lookups.gradeIds[1], POISONED_DEFAULT_B],
    )
    atwil = await witnessAtwil({ org, lookups })
  })

  it('carries the corpus rates unchanged: 1.2500 and 2.2500, swapping to 2.2500 and 1.2500', () => {
    // The golden numbers are the sheet's, and they are pinned against the SEED constants
    // rather than restated: `db/seed/p1/witnesses.ts` is what `pnpm db:seed` writes into
    // the demo database, and a spec that quietly disagreed with it would let the gate
    // pass on a man the customer cannot find on their own screen.
    expect(A2_MAY_RATES).toEqual(['1.2500', '2.2500'])
    expect(A2_JULY_RATES).toEqual(['2.2500', '1.2500'])
    // Money is a decimal STRING at four places (INV-5). `1.25` as a JS number has
    // already lost the distinction this case is about.
    for (const rate of [...A2_MAY_RATES, ...A2_JULY_RATES]) expect(typeof rate).toBe('string')
  })

  it('holds one man, two contracts live on 2026-05-15, hourly at 1.2500 and 2.2500', async () => {
    // Green today: migration 0103 has landed and the fixture writes the rows. It is
    // asserted anyway because every case below is about this world, and a world that
    // silently changed shape would make the red cases fail for the wrong reason.
    const rows = await contractsOf(atwil.personId)
    const may = rows.filter((row) => row.live_on_may)

    expect(may).toHaveLength(2)
    expect(may.map((row) => row.pay_rate)).toEqual(['1.2500', '2.2500'])
    expect(new Set(may.map((row) => row.pay_rate_kind))).toEqual(new Set(['hourly']))
    // Different TITLES is what makes the pair legal rather than a data-entry error; the
    // next case shows what happens when they are not.
    expect(new Set(may.map((row) => row.job_title_id)).size).toBe(2)
    expect(new Set(may.map((row) => row.id))).toEqual(new Set(atwil.mayContractIds))
  })

  it('refuses a THIRD contract on the same (site, department, title)', async () => {
    // Green today, and it belongs here: "two live contracts with different titles" is
    // only a meaningful sentence if the same title twice is impossible. 0103's
    // `employment_contract_no_same_post_overlap` is a GiST exclusion, so the refusal
    // holds even for a code path that forgot to look (23P01, not a service check).
    await expect(
      ownerPool().query(
        `INSERT INTO employment_contract
           (id, person_id, site_id, department_id, job_title_id, attendance_type,
            effective_from, pay_rate_kind, pay_rate, created_by)
         VALUES ('A02SAMEPOSTOVERLAPPROBE01', $1, $2, $3, $4, 'شفتات', '2026-05-15',
                 'hourly', 3.0000, 'a02-spec')`,
        [atwil.personId, org.siteId, org.openDepartmentId, atwil.jobTitleIds[0]],
      ),
    ).rejects.toMatchObject({ code: '23P01' })
  })

  it('swaps the rates in July as SUCCESSOR rows sharing zero days with the May pair', async () => {
    const rows = await contractsOf(atwil.personId)
    const july = rows.filter((row) => row.live_on_july)

    expect(july).toHaveLength(2)
    // Same two titles, the other way round on the money. That is the whole of س53: the
    // sheet said 2.25/2.25 because it had one cell per man and no way to say "from when".
    const byTitle = new Map(july.map((row) => [row.job_title_id, row.pay_rate]))
    expect(byTitle.get(atwil.jobTitleIds[0])).toBe('2.2500')
    expect(byTitle.get(atwil.jobTitleIds[1])).toBe('1.2500')

    for (const row of july) {
      expect(row.effective_from).toBe('2026-07-01')
      // A successor NAMES its predecessor. Without it, a rate history is a pile of rows
      // and «why did this change» has no answer.
      expect(row.supersedes_contract_id).not.toBeNull()
      const predecessor = rows.find((other) => other.id === row.supersedes_contract_id)
      // Half-open `[from, to)`: the predecessor's last covered day is 06-30 and the
      // successor's first is 07-01, so the two share exactly zero days.
      expect(predecessor?.effective_to).toBe('2026-07-01')
      expect(predecessor?.live_on_july).toBe(false)
      expect(row.live_on_may).toBe(false)
    }
  })

  it('answers as_of 2026-05-15 with the May pair', async () => {
    // RED: `createContractService()` throws «P1-T06 has not run». The assertion is
    // written the way it must eventually pass, not as a `.toThrow()` — a test that
    // passes today and forever without the feature is how a gate goes green over an
    // absent behaviour.
    const contracts = await createContractService().forPerson(
      atwil.personId,
      MAY_AS_OF,
      fullyPermitted(org, MAY_AS_OF),
    )

    expect(contracts).toHaveLength(2)
    expect(contracts.map((row) => row.id).toSorted()).toEqual([...atwil.mayContractIds].toSorted())
    // A hand-built ScopeContext carries no field visibility, so every field projects as
    // visible (PD-25): a '•••' here would be a projector running with no reason to.
    expect(contracts.map((row) => row.pay_rate).toSorted()).toEqual(['1.2500', '2.2500'])
    // The May rows carry `status = 'ended'` (they were superseded in July) while being
    // live on this date. `as_of` is the RANGE and never the status column — the trap is
    // set deliberately, because an `as_of` filtered on `status = 'active'` answers May
    // with an empty list and looks tidy doing it.
    expect(contracts.every((row) => row.effective_from <= MAY_AS_OF)).toBe(true)
  })

  it('answers as_of 2026-07-15 with the July pair, the rates swapped', async () => {
    const contracts = await createContractService().forPerson(
      atwil.personId,
      JULY_AS_OF,
      fullyPermitted(org, JULY_AS_OF),
    )

    expect(contracts).toHaveLength(2)
    expect(contracts.map((row) => row.id).toSorted()).toEqual([...atwil.julyContractIds].toSorted())
    const byTitle = new Map(contracts.map((row) => [row.job_title_id, row.pay_rate]))
    expect(byTitle.get(atwil.jobTitleIds[0])).toBe('2.2500')
    expect(byTitle.get(atwil.jobTitleIds[1])).toBe('1.2500')
  })

  it('serves GET /api/persons/{id}/contracts?as_of=2026-05-15 with the May pair', async () => {
    // Over HTTP as well as through the service, and for a specific reason: phase 0
    // shipped an AuthService with 826 tests green and no `POST /api/auth/login` in the
    // application at all, because every spec called the service directly. gate.md names
    // the ENDPOINT, so the endpoint is what this asserts.
    const { agent } = await app.asStaff()
    const response = await agent.get(`/api/persons/${atwil.personId}/contracts?as_of=${MAY_AS_OF}`)

    expect(response.status).toBe(200)
    const rows = rowsOf(response.body)
    expect(rows).toHaveLength(2)
    expect(rows.map((row) => row['pay_rate']).toSorted()).toEqual(['1.2500', '2.2500'])
    expect(rows.map((row) => row['id']).toSorted()).toEqual([...atwil.mayContractIds].toSorted())
  })

  it('serves the same endpoint at as_of=2026-07-15 with the July pair', async () => {
    const { agent } = await app.asStaff()
    const response = await agent.get(`/api/persons/${atwil.personId}/contracts?as_of=${JULY_AS_OF}`)

    expect(response.status).toBe(200)
    const rows = rowsOf(response.body)
    expect(rows).toHaveLength(2)
    expect(rows.map((row) => row['pay_rate']).toSorted()).toEqual(['1.2500', '2.2500'])
    expect(rows.map((row) => row['id']).toSorted()).toEqual([...atwil.julyContractIds].toSorted())
  })

  it('answers that endpoint in the list envelope, { rows, total_row_count }', async () => {
    // CONVENTIONS §4, asserted for P0's endpoints by `gates/p0/pagination-row-count.spec.ts`
    // and stated separately here so that a bare-array response fails in ONE named place
    // rather than as two confusing failures above.
    const { agent } = await app.asStaff()
    const response = await agent.get(`/api/persons/${atwil.personId}/contracts?as_of=${MAY_AS_OF}`)

    expect(response.status).toBe(200)
    expect(Object.keys(response.body)).toEqual(expect.arrayContaining(['rows', 'total_row_count']))
    expect(response.body.total_row_count).toBe(2)
  })

  it('reads the rates off the CONTRACTS: the default-rate service is never consulted', async () => {
    // The spy's own control, run before it is trusted: call the seam directly and watch
    // the double record it. A mock that has quietly stopped applying — a moved file, an
    // import that reaches past the barrel — reports "no calls" forever otherwise, which
    // is the shape of every test that guards nothing.
    await createDefaultRateService().prefill({
      jobTitleId: atwil.jobTitleIds[0],
      gradeId: lookups.gradeIds[0],
      on: MAY_AS_OF,
    })
    expect(defaultRateCalls, 'the double is not installed; this case guards nothing').toEqual([
      'prefill',
    ])
    defaultRateCalls.length = 0

    const contracts = await createContractService().forPerson(
      atwil.personId,
      MAY_AS_OF,
      fullyPermitted(org, MAY_AS_OF),
    )

    // The zero-call assertion is worthless on its own — a read that never happened
    // consults nothing — so it is made only AFTER the same case has shown that the read
    // worked and produced the corpus rates.
    expect(contracts.map((row) => row.pay_rate).toSorted()).toEqual(['1.2500', '2.2500'])
    expect(defaultRateCalls, 'job_title_grade_rate is prefill-only (spec §2.2)').toEqual([])
  })

  it('is unmoved by a job_title_grade_rate that says something else entirely', async () => {
    // The value-level half of the same claim, and the one that survives any refactor of
    // the module boundary: the defaults table is seeded with rates that appear nowhere
    // in this man's file. If either reaches an answer, the answer came off the title.
    const { rows: defaults } = await ownerPool().query<{ default_pay_rate: string }>(
      'SELECT default_pay_rate FROM job_title_grade_rate ORDER BY default_pay_rate DESC',
    )
    expect(defaults.map((row) => row.default_pay_rate)).toEqual([
      POISONED_DEFAULT_A,
      POISONED_DEFAULT_B,
    ])

    const contracts = await createContractService().forPerson(
      atwil.personId,
      JULY_AS_OF,
      fullyPermitted(org, JULY_AS_OF),
    )
    const answered = contracts.map((row) => row.pay_rate)
    expect(answered.toSorted()).toEqual(['1.2500', '2.2500'])
    expect(answered).not.toContain(POISONED_DEFAULT_A)
    expect(answered).not.toContain(POISONED_DEFAULT_B)
  })

  it('has no query under kernel/identity that names job_title_grade_rate', () => {
    // A STATIC property, and green today because `kernel/identity` is still a skeleton.
    // What makes it fail: the first contract query that JOINs the defaults table to
    // "fill in" a rate — the exact shape of س53, and the one thing neither the spy (no
    // module boundary is crossed) nor the poison (if the join is a fallback for NULL)
    // is guaranteed to see.
    //
    // Referencing the lookups MODULE from here is allowed and expected: `prefill()` is
    // the one legitimate reader and E-3's new-contract form is its one legitimate
    // caller. It is the TABLE NAME in a query that is forbidden.
    const identityFiles = tsFilesUnder(IDENTITY_SRC)
    expect(identityFiles.length, 'the scan must actually be reading files').toBeGreaterThan(0)
    expect(filesNamingTheDefaultsTable(IDENTITY_SRC)).toEqual([])

    // The sabotage control, run every time rather than by hand once: the same scanner
    // pointed at `kernel/lookups` — which owns the table and names it — must find it. A
    // scanner that has quietly stopped seeing anything (a moved directory, a changed
    // extension) would otherwise report "no offenders" forever.
    expect(
      filesNamingTheDefaultsTable(LOOKUPS_SRC).length,
      'the scanner itself is broken if it cannot find the table where it is owned',
    ).toBeGreaterThan(0)
  })
})
