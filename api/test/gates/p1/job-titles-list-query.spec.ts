import type { GradeRow, JobTitleRow } from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedLookupsFixture, type LookupsFixture } from '../../fixtures/p1/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `GET /job-titles?q=`, `?billing_only=`, `GET /job-titles/{id}/grades?q=`, and
 * `GET /lookups/{kind}?q=` — the QUERY PARAMS reach the service.
 *
 * A-5's search box («بحث بالاسم…») sends `?q=` and relies on the server to filter
 * (`app/src/api/lookups.ts` says so in writing: INV-9, a client can only search the page it
 * holds). The service filters by Arabic or English name (`job-title.service.ts` `whereFor`:
 * `name_ar ILIKE $n OR name_en ILIKE $n`) — the controller in between forwarded ONLY
 * `include_archived` and dropped everything else on the floor, so typing in the box did
 * nothing. This file pins the wire, not the service: the same rows the service already
 * knew how to filter, asked for over HTTP.
 */
describe('P1 gate · GET /job-titles and /lookups/{kind} forward their query params', () => {
  let app: TestApp
  let lookups: LookupsFixture

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    lookups = await seedLookupsFixture()
  })

  it('a. ?q= on /job-titles filters by Arabic name', async () => {
    const { agent } = await app.asStaff()
    const all = await agent.get('/api/job-titles')
    expect(all.status, all.text).toBe(200)
    expect((all.body.rows as JobTitleRow[]).length, 'the fixture seeds four titles').toBeGreaterThanOrEqual(4)
    const allNames = (all.body.rows as JobTitleRow[]).map((row) => row.name_ar)
    expect(allNames).toEqual([...allNames].sort((left, right) => left.localeCompare(right, 'ar')))

    const response = await agent.get(`/api/job-titles?q=${encodeURIComponent('ميكانيك')}`)
    expect(response.status, response.text).toBe(200)
    const rows = response.body.rows as JobTitleRow[]
    expect(rows.map((r) => r.name_ar)).toEqual(['ميكانيكي'])
    expect(response.body.total_row_count, 'the count is of the FILTERED rows (INV-9)').toBe(1)
  })

  it('b. ?q= on /job-titles filters by Arabic name', async () => {
    const { agent } = await app.asStaff()
    const response = await agent.get(`/api/job-titles?q=${encodeURIComponent('ميكانيك')}`)
    expect(response.status, response.text).toBe(200)
    const rows = response.body.rows as JobTitleRow[]
    expect(rows.map((r) => r.name_ar)).toEqual(['ميكانيكي'])
  })

  it('also searches a job title by its English name', async () => {
    const { agent } = await app.asStaff()
    const created = await agent.post('/api/job-titles').send({
      name_ar: 'مسمى إنجليزي للاختبار',
      name_en: 'L4 Searchable Welder',
      is_billing_title: false,
    })
    expect(created.status, created.text).toBe(201)

    const response = await agent.get(`/api/job-titles?q=${encodeURIComponent('Searchable Welder')}`)
    expect(response.status, response.text).toBe(200)
    const rows = response.body.rows as JobTitleRow[]
    expect(rows.map((row) => row.id)).toEqual([created.body.id])
  })

  it('c. a blank ?q= is no filter at all', async () => {
    const { agent } = await app.asStaff()
    const all = await agent.get('/api/job-titles')
    const blank = await agent.get('/api/job-titles?q=%20%20')
    expect(blank.status, blank.text).toBe(200)
    expect(blank.body.total_row_count).toBe(all.body.total_row_count)
  })

  it('d. ?billing_only=true keeps only billing titles', async () => {
    const { agent } = await app.asStaff()
    const response = await agent.get('/api/job-titles?billing_only=true')
    expect(response.status, response.text).toBe(200)
    const rows = response.body.rows as JobTitleRow[]
    expect(rows.length).toBeGreaterThanOrEqual(1)
    expect(rows.every((r) => r.is_billing_title), 'no non-billing title slips through').toBe(true)
    expect(rows.map((r) => r.id)).toContain(lookups.billingTitleId)
  })

  it('e. ?q= on /job-titles/{id}/grades filters that title\'s grades', async () => {
    const { agent } = await app.asStaff()
    const hit = await agent.get(`/api/job-titles/${lookups.jobTitleIds[0]}/grades?q=a`)
    expect(hit.status, hit.text).toBe(200)
    expect((hit.body.rows as GradeRow[]).map((r) => r.code)).toEqual(['A'])

    const miss = await agent.get(`/api/job-titles/${lookups.jobTitleIds[0]}/grades?q=zzz`)
    expect(miss.status, miss.text).toBe(200)
    expect(miss.body.rows).toEqual([])
    expect(miss.body.total_row_count).toBe(0)
  })

  it('f. ?q= on /lookups/banks filters the generic catalogue too', async () => {
    const { agent } = await app.asStaff()
    const byName = await agent.get(`/api/lookups/banks?q=${encodeURIComponent('العربي')}`)
    expect(byName.status, byName.text).toBe(200)
    expect((byName.body.rows as { name_ar: string }[]).map((r) => r.name_ar)).toEqual(['البنك العربي'])
  })
})
