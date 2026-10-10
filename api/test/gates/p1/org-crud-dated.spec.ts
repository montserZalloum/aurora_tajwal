import {
  DOMAIN_ERROR_CODES,
  DomainError,
  commercialContractSuccessorSchema,
  createClientSchema,
  createDepartmentSchema,
  createCommercialContractSchema,
  createPriceListSchema,
  createSiteSchema,
  createWorkPackageSchema,
  updateCommercialContractSchema,
} from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  createClientService,
  createCommercialContractService,
  createDepartmentService,
  createPriceListService,
  createSiteService,
  createWorkPackageService,
} from '../../../src/kernel/org/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { fixtureId, seedUser } from '../../fixtures/p0/index.js'
import {
  DEPARTMENT_CLOSED_ON,
  ORG_VALID_FROM,
  type OrgFixture,
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
} from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity } from '../../support/app.js'
import { commercialContractLabelSql } from '../../../src/kernel/org/contract-label.js'

/**
 * Phase-1 exit gate — gate.md §2, row `gates/p1/org-crud-dated.spec.ts` (PRD §3.2.1):
 * "department close sets `closed_on` and keeps the row; a reopened department is a new
 * row with the same code; contract successors in one explicit series do not overlap; in-place edit of a
 * started contract → 409".
 *
 * Both halves of this row come from one sentence in the corpus (requirements.md §67):
 * «Departments are dated entities that open and close (Cementra's التشدير/الشافطة/الغسيل
 * are outside the base contract with special rates; one activity lived 1.5 years, closed,
 * may return)». A flat `department` lookup answers "which departments exist" and cannot
 * answer "which departments existed during the shutdown" — and phase 2 rosters patterns
 * at department level, so it needs the department that was live ON THE DAY, not the one
 * that is live now. The same argument, applied to money rather than to rosters, is why a
 * `commercial_contract` is versioned by SUCCESSOR ROWS: the July invoice must still be
 * explicable by the contract version that was live in July (0101's own header).
 *
 * Two failure modes are being guarded against, and they are opposites:
 *
 *   A CLOSE THAT DELETES. Every reference that ever pointed at the department — a
 *   contract, a roster pattern, an invoice line — dangles or silently retargets. The
 *   assertion is therefore not "close() returned closed_on" but "the row is still there
 *   afterwards and the contract that named it still resolves".
 *
 *   AN EDIT THAT REWRITES HISTORY. A `PUT` on a contract whose `valid_from` has passed
 *   changes the terms the last invoice was raised under, in place, with nothing left to
 *   show that it ever said something else. That is a 409, and the answer is a successor.
 *   Its mirror image matters just as much: a service that refused EVERY `PUT` would pass
 *   a one-sided test while making A-1 unusable, so the last case here edits a contract
 *   whose `valid_from` is still in the future and requires it to succeed.
 *
 * Red until P1-T03, which replaces the throwing factories in `api/src/kernel/org/index.ts`
 * with the five entity services. The three DATABASE cases below are GREEN TODAY on
 * purpose — the department-series and `commercial_contract_no_overlap` constraints landed with
 * migration 0101 — and they are what makes the service assertions meaningful: the gate
 * claims the exclusion constraint PERMITS a non-overlapping reopen and REFUSES an
 * overlapping one, and neither claim may rest on a service that has not been written.
 */

/** The department the corpus closes and reopens, closed on the day A-2's drawer posts. */
const CLOSED_ON = '2026-06-01'

/** §5.8 makes a department close sensitive: the reason is mandatory and lands in the audit. */
const CLOSE_REASON = 'انتهاء نشاط الغسيل في سيمنترا — إغلاق القسم'

/**
 * `audit_event.actor_id` is a plain TEXT column with no foreign key (0004), so the actor
 * does not have to be a seeded account for the write to land. It is a fixed id rather
 * than a random one so that a failing audit assertion in a later spec names something a
 * human can grep for.
 */
const CTX: WriteContext = {
  actorId: fixtureId('USERORGADMIN', 1),
  actorRole: 'super_admin',
  realm: 'staff',
  requestId: fixtureId('REQORGDATED', 1),
}

/**
 * A date computed from the clock rather than written as a literal. `update()` is legal
 * only while `valid_from` is still in the FUTURE, so a hard-coded `2027-01-01` would make
 * the control case green today and silently red on the day it arrives — a test whose
 * verdict depends on when it is run is not a test.
 */
function daysFromToday(days: number): string {
  const at = new Date(Date.now() + days * 24 * 60 * 60 * 1000)
  return at.toISOString().slice(0, 10)
}

/** `noUncheckedIndexedAccess` makes `rows[0]` optional; a missing row is a failure, not undefined. */
function only<T>(rows: T[], what: string): T {
  const row = rows[0]
  if (row === undefined) throw new Error(`expected one ${what} row and found none`)
  return row
}

/**
 * Runs a write that must be refused. Returning a value is the failure this file exists to
 * prevent, so it is reported as one — with what came back, because "expected a rejection"
 * alone would not tell the implementer whether they edited the row or forked it.
 */
async function refused(attempt: () => Promise<unknown>): Promise<DomainError> {
  let allowed: unknown
  try {
    allowed = await attempt()
  } catch (error) {
    if (error instanceof DomainError) return error
    throw error
  }
  throw new Error(
    `the write was allowed (it returned ${JSON.stringify(allowed)}); it must be refused`,
  )
}

/** The department's own row, read as text — pg parses DATE into a JS `Date` otherwise. */
async function departmentRow(id: string): Promise<{
  id: string
  site_id: string
  series_id: string
  opened_on: string
  closed_on: string | null
}> {
  const { rows } = await ownerPool().query<{
    id: string
    site_id: string
    series_id: string
    opened_on: string
    closed_on: string | null
  }>(
    `SELECT id, site_id, series_id, opened_on::text AS opened_on, closed_on::text AS closed_on
       FROM department WHERE id = $1`,
    [id],
  )
  return only(rows, 'department')
}

/** Every row in one department series, oldest first — closed ones included. */
async function departmentsInSeries(
  seriesId: string,
): Promise<Array<{ id: string; opened_on: string; closed_on: string | null }>> {
  const { rows } = await ownerPool().query<{
    id: string
    opened_on: string
    closed_on: string | null
  }>(
    `SELECT id, opened_on::text AS opened_on, closed_on::text AS closed_on
       FROM department WHERE series_id = $1 ORDER BY opened_on`,
    [seriesId],
  )
  return rows
}

async function countOf(sql: string, params: unknown[]): Promise<number> {
  // Counts come back from pg as STRINGS (the INT8 type-parser override in platform/db).
  const { rows } = await ownerPool().query<{ count: string }>(sql, params)
  return Number(rows[0]?.count ?? '0')
}

/** The versions of one contract series live on a date — at most one, by the exclusion constraint. */
async function contractsLiveOn(clientId: string, seriesId: string, on: string): Promise<string[]> {
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM commercial_contract
      WHERE client_id = $1 AND series_id = $2
        AND daterange(valid_from, valid_to, '[)') @> $3::date
      ORDER BY valid_from`,
    [clientId, seriesId, on],
  )
  return rows.map((row) => row.id)
}

it('BD-B16: entity-B org creates keep B and its lists and by-id reads exclude A', async () => {
  const first = await seedOrgFixture({ n: 1 })
  const firstLookups = await seedLookupsFixture({ commercialContractId: first.commercialContractId })
  const second = await seedSecondLegalEntity()
  const app = await createTestApp()
  try {
    const { agent, userAccountId } = await app.asStaffOf(second.id)
    const ctx: WriteContext = { ...CTX, actorId: userAccountId, legalEntityId: second.id }
    const client = await createClientService().create(createClientSchema.parse({
      code: 'BD-B16-B-ORG', name_ar: 'عميل الشركة الثانية',
    }), ctx)
    const site = await createSiteService().create(createSiteSchema.parse({
      client_id: client.id, code: 'BD-B16-B-SITE', name_ar: 'موقع الشركة الثانية',
    }), ctx)
    const department = await createDepartmentService().create(createDepartmentSchema.parse({
      site_id: site.id, code: 'BD-B16-B-DEPT', name_ar: 'قسم الشركة الثانية', opened_on: '2026-05-01',
    }), ctx)
    const commercial = await createCommercialContractService().create(createCommercialContractSchema.parse({
      client_id: client.id, contract_number: 'BD-B16-B-CONTRACT', valid_from: '2026-05-01',
    }), ctx)
    const workPackage = await createWorkPackageService().create(createWorkPackageSchema.parse({
      client_id: client.id, code: 'BD-B16-B-WP', name: 'حزمة الشركة الثانية', valid_from: '2026-05-01',
    }), ctx)
    const priceList = await createPriceListService().create(createPriceListSchema.parse({
      commercial_contract_id: commercial.id, valid_from: '2026-05-01',
    }), ctx)
    for (const row of [client, site, department, commercial, workPackage, priceList]) {
      expect.soft(row.legal_entity_id, row.id).toBe(second.id)
    }
    expect((await agent.get(`/api/sites/${first.siteId}`)).status).toBe(404)
    expect((await agent.get(`/api/departments/${first.openDepartmentId}`)).status).toBe(404)
    expect((await agent.get(`/api/work-packages/${first.workPackageId}`)).status).toBe(404)
    expect((await agent.get(`/api/commercial-contracts/${first.commercialContractId}`)).status).toBe(404)
    expect((await agent.get(`/api/price-lists/${firstLookups.priceListId}`)).status).toBe(404)
    expect((await agent.get(`/api/price-lists/${firstLookups.priceListId}/items`)).status).toBe(404)
    const foreignPriceList = await agent.get(`/api/price-lists?contract=${first.commercialContractId}`)
    expect(foreignPriceList.status, foreignPriceList.text).toBe(200)
    expect(foreignPriceList.body.rows).toEqual([])
    for (const [path, ownId, foreignId] of [
      ['/api/sites', site.id, first.siteId],
      ['/api/departments', department.id, first.openDepartmentId],
      ['/api/work-packages', workPackage.id, first.workPackageId],
      ['/api/commercial-contracts', commercial.id, first.commercialContractId],
      [`/api/price-lists?contract=${commercial.id}`, priceList.id, firstLookups.priceListId],
    ] as Array<[string, string, string | undefined]>) {
      const response = await agent.get(path)
      expect(response.status, response.text).toBe(200)
      const ids = (response.body.rows as Array<{ id: string }>).map((row) => row.id)
      expect(ids).toContain(ownId)
      expect(ids).not.toContain(foreignId)
    }
    for (const [path, body] of [
      ['/api/sites', { client_id: first.clientId, code: 'BD-B16-FOREIGN-SITE', name_ar: 'موقع خارجي' }],
      ['/api/departments', { site_id: first.siteId, code: 'BD-B16-FOREIGN-DEPT', name_ar: 'قسم خارجي', opened_on: '2026-05-01' }],
      ['/api/commercial-contracts', { client_id: first.clientId, code: 'BD-B16-FOREIGN-CC', valid_from: '2026-05-01' }],
      ['/api/work-packages', { client_id: first.clientId, name: 'حزمة خارجية', valid_from: '2026-05-01' }],
      ['/api/price-lists', { commercial_contract_id: first.commercialContractId, code: 'BD-B16-FOREIGN-PL', valid_from: '2026-05-01' }],
    ] as const) {
      const refused = await agent.post(path).send(body)
      expect.soft(refused.status, `${path}: ${refused.text}`).toBe(404)
    }
  } finally {
    await app.close()
  }
})

describe('A-2 · closing a department sets closed_on and KEEPS the row (§3.2.1)', () => {
  let org: OrgFixture

  beforeEach(async () => {
    // Seeded per TEST, not per file: setup.ts truncates in a `beforeEach`, so anything
    // built in a `beforeAll` is gone before the first `it` runs.
    org = await seedOrgFixture()
  })

  it('returns the closed row and deletes nothing', async () => {
    const service = createDepartmentService()
    const closed = await service.close(
      org.openDepartmentId,
      { closed_on: CLOSED_ON, reason: CLOSE_REASON },
      { ...CTX, reason: CLOSE_REASON },
    )

    expect(closed.id, 'close returns the SAME row, not a replacement').toBe(org.openDepartmentId)
    expect(closed.closed_on).toBe(CLOSED_ON)
    expect(closed.opened_on, 'the opening date is history and does not move').toBe(ORG_VALID_FROM)

    // The clause the gate row leads with. A service that archived by deleting would
    // satisfy every assertion above — `close()` could return the row it just removed —
    // so the row is read back from the database rather than from the return value.
    const persisted = await departmentRow(org.openDepartmentId)
    expect(persisted.closed_on).toBe(CLOSED_ON)
    expect(
      await countOf('SELECT count(*)::text AS count FROM department WHERE id = $1', [
        org.openDepartmentId,
      ]),
      'closing is a date, never a delete (INV-10)',
    ).toBe(1)
  })

  it('leaves the contract that named the department still resolving', async () => {
    // Why the row is kept, stated as the thing that would break: phase 2 assigns roster
    // patterns at department level and phase 7 charges cost centres by it, so a contract
    // written against «التعبئة» in January must still be able to say so in September.
    // PD-626: a department does not close under a LIVE contract, so the contract here is
    // one that ended on the close day — history that must still resolve, not a dependent.
    const contract = await seedContractFixture({
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      effectiveTo: CLOSED_ON,
    })

    const service = createDepartmentService()
    await service.close(
      org.openDepartmentId,
      { closed_on: CLOSED_ON, reason: CLOSE_REASON },
      { ...CTX, reason: CLOSE_REASON },
    )

    const { rows } = await ownerPool().query<{ name_ar: string; closed_on: string }>(
      `SELECT d.name_ar, d.closed_on::text AS closed_on
         FROM employment_contract c JOIN department d ON d.id = c.department_id
        WHERE c.id = $1`,
      [contract.id],
    )
    const joined = only(rows, 'contract → department')
    expect(joined.name_ar, 'the join still lands on a real department').toBe('التعبئة')
    expect(joined.closed_on, 'and it is visibly closed, not missing').toBe(CLOSED_ON)
  })
})

describe('A-2 · a reopened department is a new row in the same series', () => {
  let org: OrgFixture

  beforeEach(async () => {
    org = await seedOrgFixture()
  })

  it('opens a second row on the day the first closed, and both rows exist', async () => {
    // «one activity lived 1.5 years, closed, may return» (requirements.md §67). There is
    // reopening is an explicit create linked to the previous dated row.
    const service = createDepartmentService()
    const original = await departmentRow(org.openDepartmentId)

    await service.close(
      org.openDepartmentId,
      { closed_on: CLOSED_ON, reason: CLOSE_REASON },
      { ...CTX, reason: CLOSE_REASON },
    )

    const reopened = await service.create(
      createDepartmentSchema.parse({
        site_id: org.siteId,
        name_ar: 'التعبئة',
        // The very day it closed. `[from, to)` is half-open, so the two periods share
        // zero days at the tightest boundary the constraint can be given.
        opened_on: CLOSED_ON,
        reopens_department_id: org.openDepartmentId,
      }),
      CTX,
    )

    expect(reopened.id, 'a reopen is a NEW row, never the old one edited back to life').not.toBe(
      org.openDepartmentId,
    )
    expect(reopened.site_id).toBe(original.site_id)
    expect(reopened.series_id, 'the return belongs to the original series').toBe(original.series_id)
    expect(reopened.opened_on).toBe(CLOSED_ON)
    expect(reopened.closed_on).toBeNull()

    const both = await departmentsInSeries(original.series_id)
    expect(both.map((row) => row.id), 'both rows exist, oldest first').toEqual([
      org.openDepartmentId,
      reopened.id,
    ])
    expect(both.map((row) => [row.opened_on, row.closed_on])).toEqual([
      [ORG_VALID_FROM, CLOSED_ON],
      [CLOSED_ON, null],
    ])
  })

  it('lists the closed row and the reopened one, and picks the right one as of a date', async () => {
    // A-2 shows a closed department with the «مغلق» badge rather than hiding it, and the
    // as-of list is what phase 2 will ask "which department was live that day".
    const service = createDepartmentService()
    const original = await departmentRow(org.openDepartmentId)

    await service.close(
      org.openDepartmentId,
      { closed_on: CLOSED_ON, reason: CLOSE_REASON },
      { ...CTX, reason: CLOSE_REASON },
    )
    const reopened = await service.create(
      createDepartmentSchema.parse({
        site_id: org.siteId,
        name_ar: 'التعبئة',
        opened_on: CLOSED_ON,
        reopens_department_id: org.openDepartmentId,
      }),
      CTX,
    )

    const everything = (await service.listPage(
      { siteId: org.siteId, includeClosed: true },
      { page: 1, limit: 500, offset: 0 },
    )).rows
    expect(
      everything.filter((row) => row.series_id === original.series_id).map((row) => row.id).sort(),
      'the closed row stays listed — it is a badge, not a disappearance',
    ).toEqual([org.openDepartmentId, reopened.id].sort())

    const beforeTheClose = (await service.listPage(
      { siteId: org.siteId, asOf: '2026-05-31' },
      { page: 1, limit: 500, offset: 0 },
    )).rows
    expect(beforeTheClose.map((row) => row.id)).toContain(org.openDepartmentId)
    expect(beforeTheClose.map((row) => row.id)).not.toContain(reopened.id)

    const onTheCloseDate = (await service.listPage(
      { siteId: org.siteId, asOf: CLOSED_ON },
      { page: 1, limit: 500, offset: 0 },
    )).rows
    expect(
      onTheCloseDate.map((row) => row.id),
      'half-open: the close date belongs to the successor, not to both',
    ).toContain(reopened.id)
    expect(onTheCloseDate.map((row) => row.id)).not.toContain(org.openDepartmentId)
  })

  it('the exclusion constraint PERMITS the pair, because the periods do not overlap', async () => {
    // The series exclusion permits non-overlapping dated incarnations.
    // The fixture's second department is already CLOSED at DEPARTMENT_CLOSED_ON.
    const closed = await departmentRow(org.closedDepartmentId)
    expect(closed.closed_on, 'the fixture ships a closed department for exactly this').toBe(
      DEPARTMENT_CLOSED_ON,
    )

    await ownerPool().query(
      `INSERT INTO department
         (id, legal_entity_id, site_id, series_id, name_ar, opened_on, created_by)
       VALUES ($1, $2, $3, $4, 'الغسيل', $5::date, 'gate')`,
      [
        fixtureId('DEPTREOPEN', 1),
        org.legalEntityId,
        org.siteId,
        closed.series_id,
        DEPARTMENT_CLOSED_ON,
      ],
    )

    const both = await departmentsInSeries(closed.series_id)
    expect(both, 'one series, two dated rows, no complaint from the database').toHaveLength(2)
  })

  it('refuses an OVERLAPPING row in the same series with SQLSTATE 23P01', async () => {
    // The other half, and the reason the constraint exists: two rows claiming «الغسيل»
    // on one day at one site make "the department live on D" a question with two answers,
    // which surfaces months later as a roster assigned to the wrong cost centre.
    const closed = await departmentRow(org.closedDepartmentId)

    await expect(
      ownerPool().query(
        `INSERT INTO department
           (id, legal_entity_id, site_id, series_id, name_ar, opened_on, created_by)
         VALUES ($1, $2, $3, $4, 'الغسيل', $5::date, 'gate')`,
        [
          fixtureId('DEPTCLASH', 1),
          org.legalEntityId,
          org.siteId,
          closed.series_id,
          // One month INSIDE [2026-01-01, 2026-03-01).
          '2026-02-01',
        ],
      ),
    ).rejects.toMatchObject({ code: '23P01' })
  })
})

describe('A-2 · explicit department reopen and immutable site', () => {
  let org: OrgFixture

  beforeEach(async () => {
    org = await seedOrgFixture()
  })

  it('reopens a closed row into its series and copies its site', async () => {
    const service = createDepartmentService()
    await service.close(org.openDepartmentId, { closed_on: CLOSED_ON, reason: CLOSE_REASON }, {
      ...CTX, reason: CLOSE_REASON,
    })
    const original = await departmentRow(org.openDepartmentId)
    const reopened = await service.create(createDepartmentSchema.parse({
      site_id: org.siteId,
      name_ar: 'التعبئة',
      opened_on: CLOSED_ON,
      reopens_department_id: org.openDepartmentId,
    } as never), CTX)

    expect(reopened.id).not.toBe(original.id)
    expect(reopened.site_id).toBe(original.site_id)
    expect(reopened.series_id).toBe(original.series_id)
    expect(reopened.opened_on).toBe(CLOSED_ON)
    expect(reopened.closed_on).toBeNull()
  })

  it('refuses a reopen body that names a different site', async () => {
    const other = await seedOrgFixture({ n: 2 })
    const service = createDepartmentService()
    await service.close(org.openDepartmentId, { closed_on: CLOSED_ON, reason: CLOSE_REASON }, {
      ...CTX, reason: CLOSE_REASON,
    })
    const error = await refused(() => service.create(createDepartmentSchema.parse({
      site_id: other.siteId,
      name_ar: 'التعبئة',
      opened_on: CLOSED_ON,
      reopens_department_id: org.openDepartmentId,
    }), CTX))
    expect(error.status).toBe(409)
    expect(error.messageAr).toBe('لا يمكن إعادة فتح القسم في موقع مختلف عن موقعه السابق')
    expect((await departmentRow(org.openDepartmentId)).site_id).toBe(org.siteId)
  })

  it('refuses changing site_id on update and leaves the row unchanged', async () => {
    const other = await seedOrgFixture({ n: 2 })
    const service = createDepartmentService()
    await expect(service.update(org.openDepartmentId, createDepartmentSchema.parse({
      site_id: other.siteId,
      name_ar: 'التعبئة',
      opened_on: ORG_VALID_FROM,
    } as never), CTX)).rejects.toMatchObject({ status: 409 })

    const persisted = await departmentRow(org.openDepartmentId)
    expect(persisted.site_id).toBe(org.siteId)
  })

  it('refuses reopening a row that is still open with an Arabic 409', async () => {
    const service = createDepartmentService()
    const error = await refused(() => service.create(createDepartmentSchema.parse({
      site_id: org.siteId,
      name_ar: 'التعبئة',
      opened_on: CLOSED_ON,
      reopens_department_id: org.openDepartmentId,
    }), CTX))
    expect(error.status).toBe(409)
    expect(error.messageAr).toBe('لا يمكن إعادة فتح القسم قبل إغلاقه')
    expect(await countOf('SELECT count(*)::text AS count FROM department WHERE site_id = $1', [org.siteId])).toBe(2)
  })

  it('refuses an explicit reopen date that overlaps the previous row with an Arabic 409', async () => {
    const service = createDepartmentService()
    await service.close(org.openDepartmentId, { closed_on: CLOSED_ON, reason: CLOSE_REASON }, {
      ...CTX, reason: CLOSE_REASON,
    })
    const error = await refused(() => service.create(createDepartmentSchema.parse({
      site_id: org.siteId,
      name_ar: 'التعبئة',
      opened_on: '2026-05-31',
      reopens_department_id: org.openDepartmentId,
    }), CTX))
    expect(error.status).toBe(409)
    expect(error.messageAr).toBe('لا يمكن إعادة فتح القسم قبل إغلاقه')
    expect(await countOf('SELECT count(*)::text AS count FROM department WHERE site_id = $1', [org.siteId])).toBe(2)
  })

  it('allows the same name in a new series after closure, then refuses overlapping live names', async () => {
    const service = createDepartmentService()
    await service.close(org.openDepartmentId, { closed_on: CLOSED_ON, reason: CLOSE_REASON }, {
      ...CTX, reason: CLOSE_REASON,
    })
    const first = await service.create(createDepartmentSchema.parse({
      site_id: org.siteId,
      name_ar: 'التعبئة',
      opened_on: CLOSED_ON,
    }), CTX)
    expect(first.series_id).not.toBe((await departmentRow(org.openDepartmentId)).series_id)
    const error = await refused(() => service.create(createDepartmentSchema.parse({
      site_id: org.siteId,
      name_ar: ' التعبئة ',
      opened_on: CLOSED_ON,
    }), CTX))
    expect(error.status).toBe(409)
    expect(error.messageAr).toBe('اسم القسم مستخدم في هذا الموقع خلال الفترة نفسها')
    expect(error.details).toMatchObject({ overlapping_id: first.id })
  })

  it('starts a reopened row without id-keyed references from its predecessor', async () => {
    const service = createDepartmentService()
    const contract = await seedContractFixture({
      n: 97,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      effectiveFrom: ORG_VALID_FROM,
      effectiveTo: CLOSED_ON,
    })
    const lookups = await seedLookupsFixture({ n: 97, commercialContractId: org.commercialContractId })
    const patternId = fixtureId('REOPENREFPATTERN', 1)
    await ownerPool().query(
      `INSERT INTO roster_pattern
         (id, scope_site_id, scope_department_id, code, name_ar, period_kind, period_start, period_end, created_by)
       VALUES ($1, $2, $3, 'REOPEN-REF', 'نمط مرجعي', 'monthly_slice', $4::date, $5::date, 'gate')`,
      [patternId, org.siteId, org.openDepartmentId, ORG_VALID_FROM, CLOSED_ON],
    )
    await ownerPool().query(
      `INSERT INTO pattern_assignment
         (id, person_id, employment_contract_id, department_id, roster_pattern_id, valid_from, valid_to, created_by)
       VALUES ($1, $2, $3, $4, $5, $6::date, $7::date, 'gate')`,
      [fixtureId('REOPENREFASSIGN', 1), contract.personId, contract.id, org.openDepartmentId, patternId, ORG_VALID_FROM, CLOSED_ON],
    )
    const user = await seedUser({ id: fixtureId('USERREOPENREF', 1) })
    await ownerPool().query(
      `INSERT INTO data_scope (id, user_account_id, scope_kind, scope_ref, granted_by, valid_from)
       VALUES ($1, $2, 'department', $3, $4, $5::date)`,
      [fixtureId('REOPENREFSCOPE', 1), user.id, org.openDepartmentId, CTX.actorId, ORG_VALID_FROM],
    )
    await ownerPool().query(
      `INSERT INTO accounting_period (id, department_id, year_month, status)
       VALUES ($1, $2, '2026-05', 'open')`,
      [fixtureId('REOPENREFPERIOD', 1), org.openDepartmentId],
    )
    const priceListOverrideId = lookups.priceListId
    await ownerPool().query('UPDATE department SET price_list_override_id = $2 WHERE id = $1', [
      org.openDepartmentId,
      priceListOverrideId,
    ])
    const before = await ownerPool().query<{
      scoped_patterns: string
      assignments: string
      data_scopes: string
      accounting_periods: string
    }>(
      `SELECT
         (SELECT count(*)::text FROM roster_pattern WHERE scope_department_id = $1) AS scoped_patterns,
         (SELECT count(*)::text FROM pattern_assignment WHERE department_id = $1) AS assignments,
         (SELECT count(*)::text FROM data_scope WHERE scope_kind = 'department' AND scope_ref = $1) AS data_scopes,
         (SELECT count(*)::text FROM accounting_period WHERE department_id = $1) AS accounting_periods`,
      [org.openDepartmentId],
    )
    expect(before.rows).toHaveLength(1)
    expect(Number(before.rows[0]!.scoped_patterns), 'the predecessor has a scoped pattern').toBeGreaterThan(0)
    expect(Number(before.rows[0]!.assignments), 'the predecessor has a pattern assignment').toBeGreaterThan(0)
    expect(Number(before.rows[0]!.data_scopes), 'the predecessor has a data scope').toBeGreaterThan(0)
    expect(Number(before.rows[0]!.accounting_periods), 'the predecessor has an accounting period').toBeGreaterThan(0)

    await service.close(org.openDepartmentId, { closed_on: CLOSED_ON, reason: CLOSE_REASON }, {
      ...CTX, reason: CLOSE_REASON,
    })
    const reopened = await service.create(createDepartmentSchema.parse({
      site_id: org.siteId,
      name_ar: 'التعبئة',
      opened_on: CLOSED_ON,
      reopens_department_id: org.openDepartmentId,
    }), CTX)
    const { rows } = await ownerPool().query<{
      scoped_patterns: string
      assignments: string
      data_scopes: string
      accounting_periods: string
    }>(
      `SELECT
         (SELECT count(*)::text FROM roster_pattern WHERE scope_department_id = $1) AS scoped_patterns,
         (SELECT count(*)::text FROM pattern_assignment WHERE department_id = $1) AS assignments,
         (SELECT count(*)::text FROM data_scope WHERE scope_kind = 'department' AND scope_ref = $1) AS data_scopes,
         (SELECT count(*)::text FROM accounting_period WHERE department_id = $1) AS accounting_periods`,
      [reopened.id],
    )
    expect(rows[0]).toEqual({ scoped_patterns: '0', assignments: '0', data_scopes: '0', accounting_periods: '0' })
    const predecessor = await ownerPool().query<{ price_list_override_id: string | null }>(
      'SELECT price_list_override_id FROM department WHERE id = $1',
      [org.openDepartmentId],
    )
    expect(predecessor.rows[0]?.price_list_override_id).toBe(priceListOverrideId)
    expect(reopened.price_list_override_id).toBeNull()
  })
})

describe('A-1 · commercial contract successor rows do not overlap', () => {
  let org: OrgFixture
  /** A renewal effective next year, so nothing here depends on today's date. */
  const renewalOn = daysFromToday(365)
  const dayBeforeRenewal = daysFromToday(364)

  beforeEach(async () => {
    org = await seedOrgFixture()
  })

  it('closes the predecessor exactly where the successor opens', async () => {
    const service = createCommercialContractService()
    const succession = await service.createSuccessor(
      org.commercialContractId,
      commercialContractSuccessorSchema.parse({
        effective_from: renewalOn,
        billable_default: false,
      }),
      CTX,
    )

    const { predecessor, successor } = succession
    expect(predecessor.id, 'the pair is returned so the JOIN between them is assertable').toBe(
      org.commercialContractId,
    )
    expect(predecessor.valid_to).toBe(renewalOn)
    expect(successor.valid_from).toBe(renewalOn)
    expect(successor.id).not.toBe(predecessor.id)
    expect(successor.series_id, 'a successor stays in the same contract series').toBe(predecessor.series_id)
    expect(successor.contract_number).toBe(predecessor.contract_number)
    expect(successor.client_id).toBe(predecessor.client_id)
    expect(successor.supersedes_commercial_contract_id).toBe(predecessor.id)
    expect(successor.billable_default, 'the changed field is on the NEW row').toBe(false)
    expect(
      predecessor.billable_default,
      'and the version already invoiced under is untouched',
    ).toBe(true)

    // Half-open `[from, to)`: the two rows must share zero days, and the only honest way
    // to say that is to ask the database that enforces it.
    const { rows } = await ownerPool().query<{ overlaps: boolean }>(
      `SELECT daterange(a.valid_from, a.valid_to, '[)')
           && daterange(b.valid_from, b.valid_to, '[)') AS overlaps
         FROM commercial_contract a, commercial_contract b
        WHERE a.id = $1 AND b.id = $2`,
      [predecessor.id, successor.id],
    )
    expect(only(rows, 'overlap probe').overlaps, 'zero overlapping days').toBe(false)
  })

  it('allows a successor to clear the optional contract number explicitly', async () => {
    const service = createCommercialContractService()
    const input = commercialContractSuccessorSchema.parse({
      effective_from: renewalOn,
      contract_number: '   ',
    })
    expect(input.contract_number).toBeNull()
    const { successor } = await service.createSuccessor(org.commercialContractId, input, CTX)
    expect(successor.contract_number).toBeNull()
  })

  it('leaves the optional contract number unchanged when an update body omits it', async () => {
    const service = createCommercialContractService()
    const before = await service.get(org.commercialContractId)
    const updated = await service.update(
      before.id,
      updateCommercialContractSchema.parse({
        client_id: before.client_id,
        valid_from: before.valid_from,
        valid_to: before.valid_to,
        price_list_id: before.price_list_id,
        invoice_template_id: before.invoice_template_id,
        special_month_billing_face: before.special_month_billing_face,
        billable_default: before.billable_default,
        external_reverify_days: before.external_reverify_days,
        correction_policy: before.correction_policy,
        status: before.status,
      }),
      CTX,
    )
    expect(updated.contract_number).toBe(before.contract_number)
  })

  it('keeps parallel contracts for one client in separate series', async () => {
    await ownerPool().query('UPDATE commercial_contract SET contract_number = $2 WHERE id = $1', [
      org.commercialContractId,
      'Parallel contract label',
    ])
    const parallel = await createCommercialContractService().create(
      createCommercialContractSchema.parse({
        client_id: org.clientId,
        contract_number: 'Parallel contract label',
        valid_from: '2026-01-01',
      }),
      CTX,
    )
    const original = await createCommercialContractService().get(org.commercialContractId)
    expect(parallel.series_id).not.toBe(original.series_id)
    expect(parallel.client_id).toBe(original.client_id)
    expect(parallel.contract_number).toBe('Parallel contract label')
    const { rows: labels } = await ownerPool().query<{ id: string; label: string }>(
      `SELECT cc.id, ${commercialContractLabelSql('cc', 'cl')} AS label
         FROM commercial_contract cc JOIN client cl ON cl.id = cc.client_id
        WHERE cc.id = ANY($1::text[]) ORDER BY cc.id`,
      [[org.commercialContractId, parallel.id]],
    )
    expect(labels, 'both live series are returned').toHaveLength(2)
    expect(labels.every(({ label }) => label.startsWith('Parallel contract label ('))).toBe(true)
  })

  it('labels SQL compare rendered bases and append periods only for equal bases that overlap', async () => {
    const service = createCommercialContractService()
    const scenarios = [
      { key: 'same-number-overlap', numbers: ['CNT-MATRIX-1', 'CNT-MATRIX-1'], starts: ['2026-01-01', '2026-01-01'], ends: [null, null], expected: ['CNT-MATRIX-1 (', 'CNT-MATRIX-1 ('] },
      { key: 'numberless-different-starts', numbers: [null, null], starts: ['2026-01-01', '2026-02-01'], ends: [null, null], expected: ['— من 2026-01-01', '— من 2026-02-01'] },
      { key: 'same-number-non-overlap', numbers: ['CNT-MATRIX-2', 'CNT-MATRIX-2'], starts: ['2026-01-01', '2026-02-01'], ends: ['2026-02-01', null], expected: ['CNT-MATRIX-2', 'CNT-MATRIX-2'] },
    ] as const

    for (const [index, scenario] of scenarios.entries()) {
      const client = await createClientService().create(
        createClientSchema.parse({
          code: `LABEL-MATRIX-${index}`,
          name_ar: `عميل اختبار ${index}`,
          name_en: null,
          tags: [],
          status: 'active',
        }),
        CTX,
      )
      const ids = await Promise.all([0, 1].map(async (part) => {
        const contract = await service.create(createCommercialContractSchema.parse({
          client_id: client.id,
          contract_number: scenario.numbers[part],
          valid_from: scenario.starts[part],
          valid_to: scenario.ends[part],
        }), CTX)
        return contract.id
      }))
      const { rows } = await ownerPool().query<{ id: string; label: string }>(
        `SELECT cc.id, ${commercialContractLabelSql('cc', 'cl')} AS label
           FROM commercial_contract cc JOIN client cl ON cl.id = cc.client_id
          WHERE cc.id = ANY($1::text[]) ORDER BY cc.id`,
        [ids],
      )
      expect(rows, scenario.key).toHaveLength(2)
      const labels = ids.map((id) => rows.find((row) => row.id === id)?.label ?? '')
      if (scenario.key === 'same-number-overlap') {
        expect(labels.every((label) => label.startsWith(scenario.expected[0]))).toBe(true)
      } else if (scenario.key === 'numberless-different-starts') {
        expect(labels[0]).toContain(scenario.expected[0])
        expect(labels[1]).toContain(scenario.expected[1])
        expect(labels.every((label) => !label.includes(' ('))).toBe(true)
      } else {
        expect(labels).toEqual([...scenario.expected])
      }
    }
  })

  it('rejects moving a contract into another client’s series at the database', async () => {
    const otherClient = await createClientService().create(
      { code: 'BD-B16-OTHER-SERIES', name_ar: 'عميل سلسلة أخرى', name_en: null, tags: [], status: 'active' },
      CTX,
    )
    const otherContract = await createCommercialContractService().create(
      createCommercialContractSchema.parse({ client_id: otherClient.id, valid_from: '2026-01-01' }),
      CTX,
    )
    await expect(
      ownerPool().query('UPDATE commercial_contract SET series_id = $2 WHERE id = $1', [
        org.commercialContractId,
        otherContract.series_id,
      ]),
    ).rejects.toThrow(/must share client_id and legal_entity_id/)
  })

  it('E16: carries the seven phase-7 commercial parameters onto the successor', async () => {
    // The A-1 AMEND (createSuccessor) inserts a fresh row; before E16 it named none of the
    // seven columns migration 0701 adds, so every amendment silently reset tax, currency
    // and the invoice basis to their shipped defaults.
    await ownerPool().query(
      `UPDATE commercial_contract
          SET bills_rest_pay = true,
              billing_class_multipliers = '{"overtime":"1.2500"}'::jsonb,
              cost_basis = 'gross',
              tax_rate = 0.1500,
              currency = 'USD',
              billing_invoice_basis = 'signed_sheet',
              billing_terms_unconfirmed = false
        WHERE id = $1`,
      [org.commercialContractId],
    )

    const service = createCommercialContractService()
    const { successor } = await service.createSuccessor(
      org.commercialContractId,
      commercialContractSuccessorSchema.parse({
        effective_from: renewalOn,
        correction_policy: 'credit_note',
      }),
      CTX,
    )

    const { rows } = await ownerPool().query<{
      bills_rest_pay: boolean
      billing_class_multipliers: Record<string, string>
      cost_basis: string
      tax_rate: string
      currency: string
      billing_invoice_basis: string
      billing_terms_unconfirmed: boolean
    }>(
      `SELECT bills_rest_pay, billing_class_multipliers, cost_basis, tax_rate::text AS tax_rate,
              currency, billing_invoice_basis, billing_terms_unconfirmed
         FROM commercial_contract WHERE id = $1`,
      [successor.id],
    )
    expect(rows[0], 'the amendment carried every 0701 parameter from the predecessor').toMatchObject({
      bills_rest_pay: true,
      billing_class_multipliers: { overtime: '1.2500' },
      cost_basis: 'gross',
      tax_rate: '0.1500',
      currency: 'USD',
      billing_invoice_basis: 'signed_sheet',
      billing_terms_unconfirmed: false,
    })
  })

  it('leaves exactly one version live on any day, including the boundary', async () => {
    const service = createCommercialContractService()
    const { predecessor, successor } = await service.createSuccessor(
      org.commercialContractId,
      commercialContractSuccessorSchema.parse({ effective_from: renewalOn, status: 'renewing' }),
      CTX,
    )

    expect(await contractsLiveOn(org.clientId, predecessor.series_id, ORG_VALID_FROM)).toEqual([
      predecessor.id,
    ])
    expect(await contractsLiveOn(org.clientId, predecessor.series_id, dayBeforeRenewal)).toEqual([
      predecessor.id,
    ])
    expect(
      await contractsLiveOn(org.clientId, predecessor.series_id, renewalOn),
      'the effective day belongs to the successor alone',
    ).toEqual([successor.id])

    // A-1's timeline is a walk down `supersedes_commercial_contract_id`, oldest first.
    const timeline = await service.versions(successor.id)
    expect(timeline.map((row) => row.id)).toEqual([predecessor.id, successor.id])

    const asOfRenewal = (await service.listPage(
      { clientId: org.clientId, asOf: renewalOn },
      { page: 1, limit: 500, offset: 0 },
    )).rows
    expect(
      asOfRenewal.filter((row) => row.series_id === predecessor.series_id).map((row) => row.id),
      'an as-of list of one series is one row, by construction',
    ).toEqual([successor.id])
  })

  it('refuses an overlapping version at the database with SQLSTATE 23P01', async () => {
    // GREEN TODAY: `commercial_contract_no_overlap` shipped with 0101. It is the backstop
    // under `createSuccessor` — a service bug that opened the successor a month early
    // would be a second live contract in one series, i.e. two prices for one hour of work.
    await expect(
      ownerPool().query(
        `INSERT INTO commercial_contract
           (id, legal_entity_id, client_id, series_id, contract_number, valid_from, valid_to, created_by)
         SELECT $1, legal_entity_id, client_id, series_id, contract_number,
                $3::date, NULL, 'gate'
           FROM commercial_contract WHERE id = $2`,
        [
          fixtureId('CMCCLASH', 1),
          org.commercialContractId,
          renewalOn,
        ],
      ),
    ).rejects.toMatchObject({ code: '23P01' })
  })
})

describe('A-1 · a STARTED contract keeps dated terms fixed, while its label remains editable', () => {
  let org: OrgFixture

  beforeEach(async () => {
    // `valid_from` is ORG_VALID_FROM (2026-01-01) — in the past, so this contract has
    // begun and may have been invoiced under.
    org = await seedOrgFixture()
  })

  it('refuses an in-place PUT with 409 DatedRowStarted and changes nothing', async () => {
    const service = createCommercialContractService()
    const error = await refused(() =>
      service.update(
        org.commercialContractId,
        updateCommercialContractSchema.parse({
          client_id: org.clientId,
          contract_number: 'CMC-01',
          valid_from: ORG_VALID_FROM,
          special_month_billing_face: 'ratio',
          billable_default: false,
        }),
        CTX,
      ),
    )

    expect(error.code).toBe(DOMAIN_ERROR_CODES.DatedRowStarted)
    expect(error.status).toBe(409)

    // The refusal has to be a refusal. An implementation that threw AFTER writing, or one
    // that quietly forked a successor instead of failing, is the same class of defect as
    // the edit itself: the operator is told "no" and the terms changed anyway.
    const { rows } = await ownerPool().query<{
      face: string
      billable_default: boolean
    }>(
      `SELECT special_month_billing_face AS face, billable_default
         FROM commercial_contract WHERE id = $1`,
      [org.commercialContractId],
    )
    const unchanged = only(rows, 'commercial contract')
    expect(unchanged.face).toBe('value')
    expect(unchanged.billable_default).toBe(true)
    expect(
      await countOf(
        'SELECT count(*)::text AS count FROM commercial_contract WHERE client_id = $1',
        [org.clientId],
      ),
      'and no successor appeared behind the 409',
    ).toBe(1)
  })

  it('updates the optional contract number on a started row without changing its terms', async () => {
    const service = createCommercialContractService()
    const before = await service.get(org.commercialContractId)
    const updated = await service.update(org.commercialContractId, updateCommercialContractSchema.parse({
      client_id: before.client_id,
      contract_number: 'رقم مُحدّث',
      valid_from: before.valid_from,
      valid_to: before.valid_to,
      price_list_id: before.price_list_id,
      invoice_template_id: before.invoice_template_id,
      special_month_billing_face: before.special_month_billing_face,
      billable_default: before.billable_default,
      external_reverify_days: before.external_reverify_days,
      correction_policy: before.correction_policy,
      status: before.status,
    }), CTX)

    expect(updated.contract_number).toBe('رقم مُحدّث')
    expect(updated.series_id).toBe(before.series_id)
    expect(updated.valid_from).toBe(before.valid_from)
    expect(updated.valid_to).toBe(before.valid_to)
    expect(updated.billable_default).toBe(before.billable_default)
    expect(updated.special_month_billing_face).toBe(before.special_month_billing_face)
  })

  it('ALLOWS an in-place PUT while valid_from is still in the future', async () => {
    // The mirror image, and the reason it is here: a service that refused every `PUT`
    // would pass the case above while making A-1 unusable — a contract signed for next
    // quarter is corrected by editing it, not by versioning a row nobody has billed
    // under. The clock is the whole rule, so the control has to move with it.
    const futureFrom = daysFromToday(180)
    const future = await seedOrgFixture({
      n: 2,
      validFrom: futureFrom,
      departmentClosedOn: daysFromToday(210),
    })

    const service = createCommercialContractService()
    const edited = await service.update(
      future.commercialContractId,
      updateCommercialContractSchema.parse({
        client_id: future.clientId,
        contract_number: 'CMC-02',
        valid_from: futureFrom,
        special_month_billing_face: 'ratio',
        billable_default: false,
      }),
      CTX,
    )

    expect(edited.id, 'the same row, edited').toBe(future.commercialContractId)
    expect(edited.special_month_billing_face).toBe('ratio')
    expect(edited.billable_default).toBe(false)
    expect(
      edited.supersedes_commercial_contract_id,
      'an edit is an edit — no successor was forked',
    ).toBeNull()
    expect(
      await countOf(
        'SELECT count(*)::text AS count FROM commercial_contract WHERE client_id = $1',
        [future.clientId],
      ),
    ).toBe(1)
  })
})
