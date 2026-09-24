import type { AssignmentListTotals, AssignmentRow } from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedContractFixture, seedLookupsFixture, seedOrgFixture, seedPersonFixture } from '../fixtures/p1/index.js'
import { seedAssignmentFixture, seedPatternFixture } from '../fixtures/p2/index.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * R-5's employee search and pattern filter are the SERVER's (`q`, `pattern_code`).
 *
 * The defect this pins: both narrowed only the page already on screen, while the pager kept
 * counting every segment on file — so the matches sat on some later page behind pages that
 * showed nothing, and the operator paged through them by hand to find them.
 */

type Body = { rows: AssignmentRow[]; total_row_count: number; totals: AssignmentListTotals }

const people = (body: Body) => body.rows.map((row) => row.person_id).toSorted()

describe('GET /api/assignments · q and pattern_code narrow the whole set', () => {
  let app!: TestApp
  let agent!: Awaited<ReturnType<TestApp['asStaff']>>['agent']
  let ids!: { alpha: string; beta: string; gamma: string }

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    const org = await seedOrgFixture({ n: 7400 })
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const pattern = (n: number, code: string) => seedPatternFixture({
      n,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      code,
      periodStart: '2026-05-01',
      periodEnd: '2026-05-31',
    })
    const patternA = await pattern(7401, 'SRCH-A')
    const patternB = await pattern(7402, 'SRCH-B')

    const worker = async (n: number, nameAr: string, jobNumber: string, patternId: string) => {
      const person = await seedPersonFixture({ n, nameAr, masterJobNumber: jobNumber })
      const contract = await seedContractFixture({
        n,
        personId: person.id,
        siteId: org.siteId,
        departmentId: org.openDepartmentId,
        jobTitleId: lookups.jobTitleIds[0],
        gradeId: lookups.gradeIds[0],
      })
      await seedAssignmentFixture({ n, employmentContractId: contract.id, rosterPatternId: patternId, validFrom: '2026-05-01' })
      return person.id
    }
    ids = {
      alpha: await worker(7401, 'سالم الخطيب', '74010', patternA.id),
      beta: await worker(7402, 'سالم العمري', '74020', patternB.id),
      gamma: await worker(7403, 'خالد النسور', '74030', patternA.id),
    }
    agent = (await app.asStaff()).agent
  })

  const list = async (query: Record<string, string>): Promise<Body> => {
    const response = await agent.get('/api/assignments').query({ period: '2026-05', ...query })
    expect(response.status, response.text).toBe(200)
    return response.body as Body
  }

  it('q matches the name (contains) and the job number (prefix), and the count is the matches’', async () => {
    const byName = await list({ q: 'سالم', page: '1', limit: '1' })
    expect(byName.total_row_count, 'the count is not the number of matches').toBe(2)
    expect(byName.totals.distinct_person_count).toBe(2)
    expect(byName.rows).toHaveLength(1)
    const secondPage = await list({ q: 'سالم', page: '2', limit: '1' })
    expect([...people(byName), ...people(secondPage)].toSorted()).toEqual([ids.alpha, ids.beta].toSorted())

    const gamma = await list({ q: '7403' })
    expect(people(gamma)).toEqual([ids.gamma])
    // Each row names its employee and its contract's site — R-5 no longer resolves them from
    // one capped `GET /persons` page, which left everyone past the cap nameless.
    expect(gamma.rows[0]).toMatchObject({ person_name_ar: 'خالد النسور', master_job_number: '74030' })
    expect(gamma.rows[0]?.site_id).toBeTruthy()
    expect(gamma.rows[0]?.site_name_ar).toBeTruthy()
    // PREFIX on the job number: a digit run from its middle is not a match.
    expect((await list({ q: '4030' })).total_row_count).toBe(0)
  })

  it('pattern_code narrows the rows but not the pattern options', async () => {
    const onA = await list({ pattern_code: 'SRCH-A' })
    expect(onA.total_row_count).toBe(2)
    expect(people(onA)).toEqual([ids.alpha, ids.gamma].toSorted())
    expect(onA.rows.every((row) => row.pattern_code === 'SRCH-A')).toBe(true)

    const codes = onA.totals.pattern_options.map((o) => o.code).filter((code) => code.startsWith('SRCH-'))
    expect(codes, 'choosing SRCH-A left SRCH-A the only code to choose').toEqual(['SRCH-A', 'SRCH-B'])
  })

  it('q and pattern_code together', async () => {
    const both = await list({ q: 'سالم', pattern_code: 'SRCH-B' })
    expect(people(both)).toEqual([ids.beta])
    // The options follow `q` (the set being searched), not `pattern_code`.
    expect(both.totals.pattern_options.map((o) => o.code).filter((c) => c.startsWith('SRCH-'))).toEqual(['SRCH-A', 'SRCH-B'])
  })
})
