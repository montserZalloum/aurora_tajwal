import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fixtureId, seedDraftRuleSet, seedReasonCode, seedTemplates, seedUser } from '../../fixtures/p0/index.js'
import {
  seedContractFixture,
  seedDisbursementFixture,
  seedDocumentFixture,
  seedExternalRepFixture,
  seedIdentifierFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
  seedTagFixture,
} from '../../fixtures/p1/index.js'
import { seedDelegationFixture } from '../../fixtures/p6/delegations.js'
import { seedDepartmentFixture } from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { expectPagedList } from '../../support/paging.js'

/**
 * Lane 2 HTTP gate — pagination-contract.md §1–§3 and §8 for the API-kernel rows in
 * pagination-inventory.md Part 1. The fixtures create the rows being listed; the route
 * under test owns the page union, deterministic order, full count, totals, and 422 edges.
 * Totals are value-pinned from this test's fixture: `seedUser`/`seedExternalRepFixture`
 * create the IAM state mix, `seedDelegationFixture` creates two open plus one revoked
 * delegation, `seedLookupsFixture` plus the archived `BANKGATE/3` row create one used,
 * one live-unused and one archived bank, `EMPGATE/1..3` and `IDGATE/1..3` create the
 * contract/identifier mixes, `SETGATE/1..3` create three pending rule sets, the seeded
 * site profiles create four originals, and `TAGG/1..3` create the contract/person mix.
 */
describe('lane 2 · API kernel paged lists', () => {
  let app!: TestApp
  let agent!: Awaited<ReturnType<TestApp['asStaff']>>['agent']
  let staffId!: string

  beforeEach(async () => {
    app = await createTestApp()
    const staff = await app.asStaff()
    agent = staff.agent
    staffId = staff.userAccountId
  })

  afterEach(async () => {
    await app?.close()
  })

  it('pages audit, IAM, identity, onboarding, and rules lists', async () => {
    const org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const person = await seedPersonFixture({ n: 1 })
    const contract = await seedContractFixture({
      id: fixtureId('EMPGATE', 1),
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      gradeId: lookups.gradeIds[0],
    })
    await seedIdentifierFixture({ personId: person.id, id: fixtureId('IDGATE', 1), n: 7 })
    await seedIdentifierFixture({
      personId: person.id,
      id: fixtureId('IDGATE', 2),
      kind: 'biotime_id',
      value: 'BT-GATE-2',
      scopeDeviceSerial: null,
    })
    await seedIdentifierFixture({
      personId: person.id,
      id: fixtureId('IDGATE', 3),
      kind: 'national_id',
      value: 'NID-GATE-3',
      scopeDeviceSerial: null,
      // Expired: ended before the org's opening day (valid_from < valid_to is a CHECK).
      validFrom: '2025-01-01',
      validTo: '2026-01-01',
    })
    await seedDisbursementFixture({ personId: person.id, id: fixtureId('DSBGATE', 1), bankId: lookups.bankIds[0] })
    await seedDocumentFixture({ personId: person.id, id: fixtureId('DOCGATE', 1) })
    const tag = await seedTagFixture({ subjectRef: contract.id, subjectKind: 'contract' })
    await seedTagFixture({ n: 2, code: 'TAG-GATE-PERSON', appliesTo: ['person'] })
    await seedTagFixture({ n: 3, code: 'TAG-GATE-BOTH', appliesTo: ['contract', 'person'] })
    const mergeStatus = await seedReasonCode({ domain: 'merge', code: 'GATE' })
    expect(mergeStatus).toBeTypeOf('string')
    await seedTemplates()
    const ruleSet = await seedDraftRuleSet({ id: fixtureId('SETGATE', 1), name: 'gate set' })
    await seedDraftRuleSet({ id: fixtureId('SETGATE', 2), name: 'gate set 2' })
    const thirdRuleSet = await seedDraftRuleSet({ id: fixtureId('SETGATE', 3), name: 'gate set 3' })
    await ownerPool().query(`UPDATE rule_set SET status = 'dry_run_ready' WHERE id = $1`, [thirdRuleSet.id])

    // Three contracts of one person at one site, each a DIFFERENT post: the same
    // (person, site, department, title) may not overlap in time
    // (`employment_contract_no_same_post_overlap`, 0103), and concurrent contracts at
    // different posts are the normal case (FR-EMP-2).
    await seedContractFixture({
      id: fixtureId('EMPGATE', 2),
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[1],
      gradeId: lookups.gradeIds[0],
      status: 'suspended',
    })
    await seedContractFixture({
      id: fixtureId('EMPGATE', 3),
      personId: person.id,
      siteId: org.siteId,
      departmentId: null,
      jobTitleId: lookups.jobTitleIds[0],
      gradeId: lookups.gradeIds[0],
      status: 'ended',
    })

    await ownerPool().query(
      `INSERT INTO bank (id, code, name_ar, name_en, swift)
       VALUES ($1, 'GATE-ARCHIVED', 'بنك مؤرشف', 'Archived bank', 'GATEJOAX')`,
      [fixtureId('BANKGATE', 3)],
    )
    await ownerPool().query(`UPDATE bank SET archived_at = now() WHERE id = $1`, [fixtureId('BANKGATE', 3)])

    const staffActive = await seedUser({
      id: fixtureId('USERGATE', 2),
      login: 'gate-active-staff',
      realm: 'staff',
      status: 'active',
    })
    const staffSuspended = await seedUser({
      id: fixtureId('USERGATE', 3),
      login: 'gate-suspended-staff',
      realm: 'staff',
      status: 'suspended',
    })
    await seedDelegationFixture({
      n: 1,
      from: staffId,
      to: staffActive.id,
      scopeRef: org.siteId,
      fromDate: '2020-01-01',
      toDate: '2030-12-31',
    })
    await seedDelegationFixture({
      n: 2,
      from: staffActive.id,
      to: staffId,
      scopeRef: org.siteId,
      fromDate: '2020-01-01',
      toDate: '2030-12-31',
    })
    await seedDelegationFixture({
      n: 3,
      from: staffId,
      to: staffSuspended.id,
      scopeRef: org.siteId,
      fromDate: '2020-01-01',
      toDate: '2030-12-31',
      revokedAt: '2026-01-01T00:00:00Z',
      revokedBy: staffId,
      revokedReason: 'gate fixture revoked delegation',
    })
    await seedExternalRepFixture({ n: 1, clientId: org.clientId, reverifyIntervalDays: 10 })
    await seedExternalRepFixture({ n: 2, clientId: org.clientId, verified: false })
    const repSuspended = await seedExternalRepFixture({ n: 3, clientId: org.clientId })
    await ownerPool().query(`UPDATE user_account SET status = 'suspended' WHERE id = $1`, [repSuspended.userAccountId])
    // Four ORIGINAL profiles pointing at the gate's own draft set. `db/seed/site-profiles`
    // authors real rules against the registered template layer, which this spec does not
    // seed (it uses p0's stand-in templates for the rule-set list above).
    for (let n = 1; n <= 4; n++) {
      await ownerPool().query(
        `INSERT INTO site_profile (id, code, name_ar, description, rule_set_id)
         VALUES ($1, $2, $3, NULL, $4)`,
        [fixtureId('PROFGATE', n), `PROF-GATE-${n}`, `بروفايل البوابة ${n}`, ruleSet.id],
      )
    }

    await expectPagedList(agent, '/api/audit', {
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(agent, '/api/overrides/audit', {
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(agent, '/api/reason-codes', {
      query: { domain: 'merge' },
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(agent, '/api/delegations', {
      orderKey: 'id',
      totalsKeys: ['open_count'],
      totalsValues: { open_count: 2 },
    })
    await expectPagedList(agent, '/api/users', {
      orderKey: 'id',
      totalsKeys: ['active_count', 'suspended_count', 'external_count'],
      totalsValues: { active_count: 3, suspended_count: 2, external_count: 3 },
    })
    await expectPagedList(agent, '/api/users/external', {
      orderKey: 'user_account_id',
      totalsKeys: ['active_count', 'suspended_count', 'invited_count', 'due_soon_count'],
      totalsValues: { active_count: 1, suspended_count: 1, invited_count: 1, due_soon_count: 1 },
    })
    await expectPagedList(agent, '/api/roles', {
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(agent, `/api/roles/${fixtureId('ROLEGATE', 1)}/field-visibility`, {
      orderKey: 'field',
      totalsKeys: [],
    })

    await expectPagedList(agent, `/api/persons/${person.id}/contracts`, {
      orderKey: 'id',
      totalsKeys: ['active_count'],
      totalsValues: { active_count: 1 },
    })
    await expectPagedList(
      agent,
      `/api/sites/${org.siteId}/departments/${org.openDepartmentId}/contracts`,
      { orderKey: 'id', totalsKeys: [] },
    )
    await expectPagedList(agent, '/api/identity/merge-candidates', {
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(agent, `/api/persons/${person.id}/disbursement/history`, {
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(agent, `/api/persons/${person.id}/documents`, {
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(agent, '/api/onboarding', {
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(agent, '/api/identity/unresolved-badges', {
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(agent, '/api/persons', {
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(agent, `/api/persons/${person.id}/identifiers`, {
      orderKey: 'id',
      totalsKeys: ['live_count'],
      totalsValues: { live_count: 3 },
    })

    await expectPagedList(agent, '/api/rule-sets', {
      orderKey: 'id',
      totalsKeys: ['pending_count'],
      totalsValues: { pending_count: 3 },
    })
    await expectPagedList(agent, '/api/rule-templates', {
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(agent, '/api/site-profiles', {
      orderKey: 'id',
      totalsKeys: ['original_count', 'cloned_count'],
      totalsValues: { original_count: 4, cloned_count: 0 },
    })
    await expectPagedList(agent, '/api/tags', {
      orderKey: 'id',
      totalsKeys: ['contract_tag_count', 'person_tag_count'],
      totalsValues: { contract_tag_count: 2, person_tag_count: 2 },
    })
    await expectPagedList(agent, `/api/tags/${tag.tagId}/members`, {
      orderKey: 'id',
      totalsKeys: [],
    })

    const reportId = fixtureId('DRYGATE', 1)
    await ownerPool().query(
      `INSERT INTO dry_run_report
         (id, rule_set_id, version_hash, period, ran_by, status, row_count, rows)
       VALUES ($1, $2, 'hash-gate', '2026-05', 'gate', 'complete', 3, $3::jsonb)`,
      [
        reportId,
        ruleSet.id,
        JSON.stringify([
          { subject: { person_id: fixtureId('SUBJ', 1) }, before: '1.0000', after: '2.0000', delta: '1.0000' },
          { subject: { person_id: fixtureId('SUBJ', 2) }, before: '2.0000', after: '4.0000', delta: '2.0000' },
          { subject: { person_id: fixtureId('SUBJ', 3) }, before: '3.0000', after: '6.0000', delta: '3.0000' },
        ]),
      ],
    )
    await expectPagedList(agent, `/api/dry-run-reports/${reportId}`, {
      orderKey: 'subject.person_id',
      totalsKeys: ['delta'],
    })
  })

  it('pages lookup and org lists with their registered totals', async () => {
    const org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const extraDepartment = await seedDepartmentFixture({ n: 3, siteId: org.siteId })
    await ownerPool().query('UPDATE department SET outside_base_contract = true WHERE id = $1', [extraDepartment.id])
    // The archived bank this case's totals pin (the first case seeds its own copy — every
    // table is truncated between cases).
    await ownerPool().query(
      `INSERT INTO bank (id, code, name_ar, name_en, swift)
       VALUES ($1, 'GATE-ARCHIVED', 'بنك مؤرشف', 'Archived bank', 'GATEJOAX')`,
      [fixtureId('BANKGATE', 3)],
    )
    await ownerPool().query(`UPDATE bank SET archived_at = now() WHERE id = $1`, [fixtureId('BANKGATE', 3)])
    // …and the one USED bank: a disbursement pointing at it takes it out of `unreferenced_count`.
    const person = await seedPersonFixture({ n: 1 })
    await seedDisbursementFixture({ personId: person.id, id: fixtureId('DSBGATE', 1), bankId: lookups.bankIds[0] })

    await expectPagedList(agent, '/api/lookups/banks', {
      query: { include_archived: 'true' },
      orderKey: 'id',
      totalsKeys: ['archived_count', 'unreferenced_count'],
      totalsValues: { archived_count: 1, unreferenced_count: 2 },
    })
    await expectPagedList(agent, '/api/job-titles', {
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(agent, `/api/job-titles/${lookups.jobTitleIds[0]}/grades`, {
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(agent, `/api/job-titles/${lookups.jobTitleIds[0]}/rates`, {
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(agent, '/api/clients', {
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(agent, `/api/clients/${org.clientId}/commercial-contracts`, {
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(agent, '/api/commercial-contracts', {
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(agent, `/api/commercial-contracts/${org.commercialContractId}/versions`, {
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(agent, '/api/departments', {
      orderKey: 'id',
      totalsKeys: ['outside_base_contract_count'],
      totalsValues: { outside_base_contract_count: 1 },
    })
    await expectPagedList(agent, `/api/sites/${org.siteId}/departments`, {
      orderKey: 'id',
      totalsKeys: ['outside_base_contract_count'],
      totalsValues: { outside_base_contract_count: 1 },
    })
    await expectPagedList(agent, '/api/price-lists', {
      query: { contract: org.commercialContractId },
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(agent, `/api/price-lists/${lookups.priceListId}/items`, {
      // PriceListItemRow keeps the business matrix shape and does not expose its
      // surrogate row id; the fixture has one row per hour class for this assertion.
      orderKey: 'hour_class',
      totalsKeys: ['inversion_count'],
      totalsValues: { inversion_count: 0 },
    })
    await expectPagedList(agent, '/api/sites', {
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(agent, '/api/billing/sheet', {
      query: { contract: org.commercialContractId, period: '2026-05' },
      orderKey: 'person_id',
      totalsKeys: ['by_hour_class', 'computed_seconds', 'signed_seconds', 'difference_seconds'],
      totalsValues: {
        by_hour_class: { regular: 0, overtime: 0, overtime_holiday: 0 },
        computed_seconds: 0,
        signed_seconds: 0,
        difference_seconds: 0,
      },
    })
  })
})
