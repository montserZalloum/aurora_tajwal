import { DOMAIN_ERROR_CODES } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { allowedPermissions } from '../../authz/matrix.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture, type OrgFixture } from '../../fixtures/p1/index.js'
import { seedPatternFixture } from '../../fixtures/p2/index.js'
import { seedAdvanceFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * PD-776 — an ex-employee stays visible to the site that employed him.
 *
 * Found by the end-user manual walk (step 4.4 ends رائد الوادي's contract on 2026-10-01,
 * step 5.1 has the site's project manager roster his September): a client/site-scoped
 * account only saw people holding a contract live TODAY, so once September was past the
 * manager could no longer find, open or roster the man whose month he was closing.
 *
 * Four separate questions, each pinned here on its own:
 *   - VISIBLE: any in-scope contract that has started, ended or not (search, file, by number);
 *   - VALID ON A DATE: `?as_of=` / a contract window answers for that date only;
 *   - IN SCOPE: a contract at a site the account was never granted shows nothing, ever;
 *   - ELIGIBLE: a new roster segment needs a contract valid on its own start date.
 */

const SEPT = { from: '2026-09-01', to: '2026-09-30' }
const CONTRACT_END = '2026-10-01'

describe('PD-776 historical person visibility for a site-scoped manager', () => {
  let app: TestApp
  let org: OrgFixture
  let otherOrg: OrgFixture
  let pm: Agent
  let hrSiteScoped: Agent
  const ids = {
    ended: 'PD776-PERSON-ENDED',
    endedContract: 'PD776-CONTRACT-ENDED',
    current: 'PD776-PERSON-CURRENT',
    outside: 'PD776-PERSON-OUTSIDE',
    future: 'PD776-PERSON-FUTURE',
  }

  // A site manager's real grant shape: his legal entity plus his site (seeds and the
  // tajwal_fresh staff accounts alike). The site row is what narrows persons.
  async function grantSite(userAccountId: string, tag: string): Promise<void> {
    await ownerPool().query('DELETE FROM data_scope WHERE user_account_id = $1', [userAccountId])
    await ownerPool().query(
      `INSERT INTO data_scope (id, user_account_id, scope_kind, scope_ref, granted_by, valid_from)
       VALUES ($1, $2, 'legal_entity', $3, 'seed', DATE '2020-01-01'),
              ($4, $2, 'site', $5, 'seed', DATE '2020-01-01')`,
      [`DS-PD776-${tag}-LE`, userAccountId, org.legalEntityId, `DS-PD776-${tag}-SITE`, org.siteId],
    )
  }

  async function searchIds(agent: Agent, query: Record<string, string | number>): Promise<string[]> {
    const response = await agent.get('/api/persons').query({ limit: 100, ...query })
    expect(response.status, response.text).toBe(200)
    return response.body.rows.map((row: { id: string }) => row.id)
  }

  beforeAll(async () => { app = await createTestApp() })

  // `setup.ts` truncates every table before each test, so the world is seeded per test.
  beforeEach(async () => {
    org = await seedOrgFixture()
    otherOrg = await seedOrgFixture({ n: 2 })

    const ended = await seedPersonFixture({ n: 17761, id: ids.ended, nameAr: 'رائد الوادي PD776' })
    const current = await seedPersonFixture({ n: 17762, id: ids.current, nameAr: 'عامل حالي PD776' })
    const outside = await seedPersonFixture({ n: 17763, id: ids.outside, nameAr: 'عامل خارج النطاق PD776' })
    const future = await seedPersonFixture({ n: 17764, id: ids.future, nameAr: 'عامل مستقبلي PD776' })

    // The manual's own contract: 01/09/2026 → 01/10/2026 (last covered day 30/09).
    await seedContractFixture({
      id: ids.endedContract, personId: ended.id, siteId: org.siteId, departmentId: org.openDepartmentId,
      effectiveFrom: SEPT.from, effectiveTo: CONTRACT_END, isPrimary: true,
    })
    await seedContractFixture({
      id: 'PD776-CONTRACT-CURRENT', personId: current.id, siteId: org.siteId,
      departmentId: org.openDepartmentId, effectiveFrom: '2026-01-01',
    })
    // Same months, same history — at a site the manager was never granted.
    await seedContractFixture({
      id: 'PD776-CONTRACT-OUTSIDE', personId: outside.id, siteId: otherOrg.siteId,
      departmentId: otherOrg.openDepartmentId, effectiveFrom: SEPT.from, effectiveTo: CONTRACT_END,
    })
    await seedContractFixture({
      id: 'PD776-CONTRACT-FUTURE', personId: future.id, siteId: org.siteId,
      departmentId: org.openDepartmentId, effectiveFrom: '2099-01-01',
    })

    const manager = await app.asStaffWith(allowedPermissions('project_manager'))
    await grantSite(manager.userAccountId, 'PM')
    pm = manager.agent

    const hr = await app.asStaffWith(allowedPermissions('hr'))
    await grantSite(hr.userAccountId, 'HR')
    hrSiteScoped = hr.agent
  })

  afterAll(async () => { await app?.close() })

  it('finds the ex-employee by name and by job number after his contract ended', async () => {
    expect(await searchIds(pm, { q: 'PD776' })).toEqual(expect.arrayContaining([ids.ended, ids.current]))
    expect(await searchIds(pm, { q: '107761' })).toContain(ids.ended)

    const byNumber = await pm.get('/api/persons/by-job-number/107761')
    expect(byNumber.status, byNumber.text).toBe(200)
    expect(byNumber.body.id).toBe(ids.ended)
  })

  it('opens his file, and his September contract answers for September only', async () => {
    const file = await pm.get(`/api/persons/${ids.ended}`)
    expect(file.status, file.text).toBe(200)

    const september = await pm.get(`/api/persons/${ids.ended}/contracts`).query({ as_of: '2026-09-15' })
    expect(september.status, september.text).toBe(200)
    expect(september.body.rows.map((row: { id: string }) => row.id)).toEqual([ids.endedContract])

    const afterEnd = await pm.get(`/api/persons/${ids.ended}/contracts`).query({ as_of: CONTRACT_END })
    expect(afterEnd.status, afterEnd.text).toBe(200)
    expect(afterEnd.body.rows).toEqual([])
  })

  it('a September window includes him, an October window and today\'s site filter do not', async () => {
    const september = await searchIds(pm, { q: 'PD776', contract_window_from: SEPT.from, contract_window_to: SEPT.to })
    expect(september).toContain(ids.ended)

    const october = await searchIds(pm, { q: 'PD776', contract_window_from: CONTRACT_END, contract_window_to: '2026-10-31' })
    expect(october).not.toContain(ids.ended)
    expect(october).toContain(ids.current)

    // `?site=` stays "posted at this site today" — a current-date question, not visibility.
    const atSiteToday = await searchIds(pm, { q: 'PD776', site: org.siteId })
    expect(atSiteToday).not.toContain(ids.ended)
    expect(atSiteToday).toContain(ids.current)
  })

  it('never shows a person whose only contracts are outside the granted site', async () => {
    expect(await searchIds(pm, { q: 'PD776' })).not.toContain(ids.outside)
    expect(await searchIds(pm, { q: 'PD776', contract_window_from: SEPT.from, contract_window_to: SEPT.to }))
      .not.toContain(ids.outside)

    const file = await pm.get(`/api/persons/${ids.outside}`)
    expect(file.status, file.text).toBe(404)
    const byNumber = await pm.get('/api/persons/by-job-number/107763')
    expect(byNumber.status, byNumber.text).toBe(404)
  })

  it('does not widen to a contract that has not started yet', async () => {
    expect(await searchIds(pm, { q: 'PD776' })).not.toContain(ids.future)
  })

  it('refuses a new roster segment that starts after the contract ended, and allows one inside it', async () => {
    const pattern = await seedPatternFixture({
      n: 17761, code: 'PD776', siteId: org.siteId, departmentId: org.openDepartmentId,
      periodStart: SEPT.from, periodEnd: SEPT.to,
    })
    const body = {
      employment_contract_id: ids.endedContract,
      department_id: org.openDepartmentId,
      roster_pattern_id: pattern.id,
      valid_to: null,
      reason: null,
    }

    const afterEnd = await pm.put('/api/assignments').send({ ...body, valid_from: '2026-10-05' })
    expect(afterEnd.status, afterEnd.text).toBe(422)
    expect(afterEnd.body.code).toBe(DOMAIN_ERROR_CODES.ContractNotEffective)

    const onEndDate = await pm.put('/api/assignments').send({ ...body, valid_from: CONTRACT_END })
    expect(onEndDate.status, onEndDate.text).toBe(422)

    const inSeptember = await pm.put('/api/assignments').send({ ...body, valid_from: SEPT.from })
    expect(inSeptember.status, inSeptember.text).toBe(200)
    expect(inSeptember.body.outcome).toBe('opened')
  })

  it('keeps his September roster and his advances readable, and an outsider\'s advances hidden', async () => {
    const pattern = await seedPatternFixture({
      n: 17762, code: 'PD776-R', siteId: org.siteId, departmentId: org.openDepartmentId,
      periodStart: SEPT.from, periodEnd: SEPT.to,
    })
    const opened = await pm.put('/api/assignments').send({
      employment_contract_id: ids.endedContract, department_id: org.openDepartmentId,
      roster_pattern_id: pattern.id, valid_from: SEPT.from, valid_to: null, reason: null,
    })
    expect(opened.status, opened.text).toBe(200)

    const roster = await pm.get('/api/assignments').query({ person: ids.ended, period: '2026-09' })
    expect(roster.status, roster.text).toBe(200)
    expect(roster.body.rows.map((row: { employment_contract_id: string }) => row.employment_contract_id))
      .toContain(ids.endedContract)

    await seedAdvanceFixture({ personId: ids.ended, requestedAmount: '120.0000', status: 'requested' })
    await seedAdvanceFixture({ personId: ids.outside, requestedAmount: '80.0000', status: 'requested' })

    const mine = await pm.get('/api/advances').query({ person: ids.ended })
    expect(mine.status, mine.text).toBe(200)
    expect(mine.body.rows).toHaveLength(1)

    const outsider = await pm.get('/api/advances').query({ person: ids.outside })
    expect(outsider.status, outsider.text).toBe(200)
    expect(outsider.body.rows).toHaveLength(0)
  })

  it('keeps writes on the live predicate: a site-scoped editor cannot edit or archive the ex-employee', async () => {
    const read = await hrSiteScoped.get(`/api/persons/${ids.ended}`)
    expect(read.status, read.text).toBe(200)

    const archive = await hrSiteScoped.post(`/api/persons/${ids.ended}/archive`).send({ reason: 'PD-776 probe' })
    expect(archive.status, archive.text).toBe(404)
  })
})
