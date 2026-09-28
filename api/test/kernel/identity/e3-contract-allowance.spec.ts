import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createTestApp, type TestApp } from '../../support/app.js'
import {
  seedLookupsFixture,
  seedOrgFixture,
  witnessScaffolder,
  type LookupsFixture,
  type OrgFixture,
  type ScaffolderFixture,
} from '../../fixtures/p1/index.js'
import { seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * E2E-R02-003 — E-3 can WRITE a contract's recurring allowance.
 *
 * The customer's payroll carries a recurring allowance beside the basic salary (Run 02
 * source: a general allowance 50/50/50/0 JOD and a personal allowance 50). The AMOUNT
 * lives on `contract_allowance` (0513, PD-371) and T09's calculator already prices it,
 * but until this change nothing could WRITE a row: E-3 had no allowance control and no
 * route existed, so the allowance was either folded into the basic rate or lost.
 *
 * These tests exercise the four new verbs over HTTP, against the real app and database:
 *
 *   GET  /api/contracts/{id}/allowances
 *   POST /api/contracts/{id}/allowances
 *   POST /api/contracts/{id}/allowances/{allowanceId}/amend
 *   POST /api/contracts/{id}/allowances/{allowanceId}/end
 *
 * `effective_from` is the FIRST day the new terms apply (DD-9), so an amendment is the
 * contract amendment's own closes-plus-successor shape: the closed window's `valid_to`
 * and the successor's `valid_from` are ONE value and the two share zero days.
 *
 * ## Red before the fix
 * Every POST/GET above answered 404 — no route was mounted — so the first case failed at
 * `expect(res.status).toBe(201)` with «expected 404 to be 201». The red run before the
 * controller landed is recorded in the gap report.
 */

const ALLOWANCE_FROM = '2026-01-01'
const MAY_CLOSED = '2026-05'

async function createAllowance(
  app: TestApp,
  contractId: string,
  body: Record<string, unknown>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const { agent } = await app.asStaff()
  const res = await agent.post(`/api/contracts/${contractId}/allowances`).send(body)
  return { status: res.status, body: res.body as Record<string, unknown> }
}

function fieldPaths(body: unknown): string[] {
  const fields = (body as { details?: { fields?: unknown } } | null)?.details?.fields
  return Array.isArray(fields)
    ? fields.map((field: unknown) => String((field as { path?: unknown }).path))
    : []
}

describe('E2E-R02-003 · E-3 writes a contract’s recurring allowance', () => {
  let app: TestApp
  let org: OrgFixture
  let lookups: LookupsFixture
  let scaffolder: ScaffolderFixture

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    org = await seedOrgFixture()
    lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    scaffolder = await witnessScaffolder({ org, lookups })
  })

  it('adds a general allowance and lists it back (the customer’s 50)', async () => {
    const { agent } = await app.asStaff()
    const created = await agent.post(`/api/contracts/${scaffolder.contractId}/allowances`).send({
      scope: 'general',
      amount: '50.0000',
      valid_from: ALLOWANCE_FROM,
      note: 'بدل عام شهري ثابت',
      reason: 'إدخال بدل عام متكرر من العقد',
    })

    expect(created.status, 'the route exists and accepted the write').toBe(201)
    expect(created.body.scope).toBe('general')
    expect(created.body.amount).toBe('50.0000')
    expect(created.body.valid_from).toBe(ALLOWANCE_FROM)
    expect(created.body.valid_to).toBeNull()

    const list = await agent.get(`/api/contracts/${scaffolder.contractId}/allowances`)
    expect(list.status).toBe(200)
    expect(list.body.total_row_count).toBe(1)
    expect(list.body.rows[0].id).toBe(created.body.id)

    // The amount is the contract's, stored as the decimal string it was sent (INV-5).
    const { rows } = await ownerPool().query<{ scope: string; amount: string; type: string | null }>(
      `SELECT scope, amount::text AS amount, allowance_type_id AS type
         FROM contract_allowance WHERE id = $1`,
      [created.body.id],
    )
    expect(rows[0]?.scope).toBe('general')
    expect(rows[0]?.amount).toBe('50.0000')
    expect(rows[0]?.type, 'an E-3 row carries no A-6 catalogue link').toBeNull()

    // The whole point: it is NOT folded into the basic rate. The contract's own rate is
    // untouched, which is what lets payroll price basic and the allowance as two lines.
    const { rows: contract } = await ownerPool().query<{ pay_rate: string }>(
      'SELECT pay_rate::text AS pay_rate FROM employment_contract WHERE id = $1',
      [scaffolder.contractId],
    )
    expect(contract[0]?.pay_rate).toBe('30.0000')
  })

  it('refuses an amount of zero or below, naming the amount field', async () => {
    const zero = await createAllowance(app, scaffolder.contractId, {
      scope: 'general',
      amount: '0.0000',
      valid_from: ALLOWANCE_FROM,
      reason: 'بدل صفر',
    })
    expect(zero.status).toBe(422)
    expect(zero.body.code).toBe('ValidationFailed')
    expect(fieldPaths(zero.body)).toContain('amount')

    const negative = await createAllowance(app, scaffolder.contractId, {
      scope: 'general',
      amount: '-5.0000',
      valid_from: ALLOWANCE_FROM,
      reason: 'بدل سالب',
    })
    expect(negative.status).toBe(422)
    expect(fieldPaths(negative.body)).toContain('amount')
  })

  it('refuses a scope the model does not offer on E-3, naming the type field', async () => {
    // `bonus` is a reasoned one-off grant (0513's contract_allowance_bonus_is_reasoned),
    // not a recurring contract allowance; E-3 exposes general / personal / purpose only.
    const bonus = await createAllowance(app, scaffolder.contractId, {
      scope: 'bonus',
      amount: '50.0000',
      valid_from: ALLOWANCE_FROM,
      reason: 'مكافأة',
    })
    expect(bonus.status).toBe(422)
    expect(fieldPaths(bonus.body)).toContain('scope')

    // The control: the three the model offers all pass the schema.
    for (const scope of ['general', 'personal', 'purpose']) {
      const ok = await createAllowance(app, scaffolder.contractId, {
        scope,
        amount: '50.0000',
        valid_from: ALLOWANCE_FROM,
        reason: `بدل ${scope}`,
      })
      expect(ok.status, `${scope} must be accepted`).toBe(201)
    }
  })

  it('refuses a second window of the SAME scope over the same days (409, naming it)', async () => {
    const first = await createAllowance(app, scaffolder.contractId, {
      scope: 'general',
      amount: '50.0000',
      valid_from: '2026-01-01',
      valid_to: '2026-06-01',
      reason: 'بدل عام',
    })
    expect(first.status).toBe(201)

    const second = await createAllowance(app, scaffolder.contractId, {
      scope: 'general',
      amount: '60.0000',
      valid_from: '2026-03-01',
      reason: 'بدل عام ثانٍ',
    })
    expect(second.status).toBe(409)
    expect(second.body.code).toBe('DatedRowStarted')
    const details = second.body.details as { overlapping_allowance_from?: string } | undefined
    expect(details?.overlapping_allowance_from).toBe('2026-01-01')
  })

  it('allows two DIFFERENT scopes over the same days — general and personal at once', async () => {
    const general = await createAllowance(app, scaffolder.contractId, {
      scope: 'general',
      amount: '50.0000',
      valid_from: '2026-01-01',
      reason: 'بدل عام',
    })
    const personal = await createAllowance(app, scaffolder.contractId, {
      scope: 'personal',
      amount: '50.0000',
      valid_from: '2026-01-01',
      reason: 'بدل شخصي',
    })
    expect(general.status).toBe(201)
    expect(personal.status, 'the overlap rule is per scope, not per contract').toBe(201)

    const list = await app.asStaff().then(({ agent }) =>
      agent.get(`/api/contracts/${scaffolder.contractId}/allowances`),
    )
    expect(list.body.total_row_count).toBe(2)
  })

  it('refuses an allowance that starts before its contract, naming the date field', async () => {
    const early = await createAllowance(app, scaffolder.contractId, {
      scope: 'personal',
      amount: '50.0000',
      valid_from: '2025-12-01',
      reason: 'بدل قبل بداية العقد',
    })
    expect(early.status).toBe(422)
    expect(fieldPaths(early.body)).toContain('valid_from')
  })

  it('refuses an allowance effective inside a CLOSED month (PeriodClosed, like E-3’s amends)', async () => {
    await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: MAY_CLOSED,
      status: 'closed',
    })

    const refused = await createAllowance(app, scaffolder.contractId, {
      scope: 'general',
      amount: '50.0000',
      valid_from: '2026-05-10',
      reason: 'بدل بأثر رجعي على شهر مقفل',
    })
    expect(refused.status).toBe(409)
    expect(refused.body.code).toBe('PeriodClosed')

    // Nothing was written: the closed month is not editable, and the transaction rolled back.
    const { rows } = await ownerPool().query<{ n: string }>(
      'SELECT count(*)::text AS n FROM contract_allowance WHERE employment_contract_id = $1',
      [scaffolder.contractId],
    )
    expect(rows[0]?.n).toBe('0')
  })

  it('amends with an effective date: close plus successor, zero shared days', async () => {
    const created = await createAllowance(app, scaffolder.contractId, {
      scope: 'general',
      amount: '50.0000',
      valid_from: '2026-01-01',
      reason: 'بدل عام',
    })
    const { agent } = await app.asStaff()
    const amended = await agent
      .post(`/api/contracts/${scaffolder.contractId}/allowances/${created.body.id}/amend`)
      .send({
        effective_from: '2026-06-01',
        changes: { amount: '75.0000' },
        reason: 'رفع البدل العام من حزيران',
      })

    expect(amended.status).toBe(201)
    expect(amended.body.closed.valid_to, 'the old window ends the first day the new begins').toBe(
      '2026-06-01',
    )
    expect(amended.body.closed.amount).toBe('50.0000')
    expect(amended.body.successor.valid_from).toBe('2026-06-01')
    expect(amended.body.successor.amount).toBe('75.0000')
    expect(amended.body.successor.id).not.toBe(created.body.id)

    // Half-open `[from, to)`: the two windows share ZERO days, computed by the database.
    const { rows } = await ownerPool().query<{ days: string }>(
      `SELECT coalesce(sum(upper(r) - lower(r)), 0)::text AS days
         FROM (
           SELECT daterange(a.valid_from, a.valid_to, '[)')
                * daterange(b.valid_from, b.valid_to, '[)') AS r
             FROM contract_allowance a
             JOIN contract_allowance b
               ON a.employment_contract_id = b.employment_contract_id AND a.id < b.id
            WHERE a.employment_contract_id = $1
         ) pairs`,
      [scaffolder.contractId],
    )
    expect(rows[0]?.days).toBe('0')
  })

  it('refuses an amendment without a reason — the write is sensitive (§7/BR-16)', async () => {
    const created = await createAllowance(app, scaffolder.contractId, {
      scope: 'general',
      amount: '50.0000',
      valid_from: '2026-01-01',
      reason: 'بدل عام',
    })
    const { agent } = await app.asStaff()
    const refused = await agent
      .post(`/api/contracts/${scaffolder.contractId}/allowances/${created.body.id}/amend`)
      .send({ effective_from: '2026-06-01', changes: { amount: '75.0000' } })
    expect(refused.status).toBe(422)
    expect(fieldPaths(refused.body)).toContain('reason')
  })

  it('ends a window at the first day it is NOT live (PD-39)', async () => {
    const created = await createAllowance(app, scaffolder.contractId, {
      scope: 'personal',
      amount: '50.0000',
      valid_from: '2026-01-01',
      reason: 'بدل شخصي',
    })
    const { agent } = await app.asStaff()
    const ended = await agent
      .post(`/api/contracts/${scaffolder.contractId}/allowances/${created.body.id}/end`)
      .send({ effective_to: '2026-04-01', reason: 'إيقاف البدل الشخصي' })

    expect(ended.status).toBe(201)
    expect(ended.body.valid_to, '03-31 is the last paid day, not 04-01').toBe('2026-04-01')

    // A second end may only bring the date forward; pushing it out would re-open paid days.
    const extend = await agent
      .post(`/api/contracts/${scaffolder.contractId}/allowances/${created.body.id}/end`)
      .send({ effective_to: '2026-06-01', reason: 'تمديد خاطئ' })
    expect(extend.status).toBe(422)
    expect(fieldPaths(extend.body)).toContain('effective_to')
  })

  it('records the write in the audit trail with its reason', async () => {
    const { body } = await createAllowance(app, scaffolder.contractId, {
      scope: 'general',
      amount: '50.0000',
      valid_from: ALLOWANCE_FROM,
      reason: 'إدخال بدل عام من ملف الموظف',
    })
    const { rows } = await ownerPool().query<{ action: string; reason: string | null }>(
      `SELECT action, reason FROM audit_event
        WHERE entity_type = 'employment_contract' AND entity_id = $1 AND action = 'create'
        ORDER BY at DESC LIMIT 1`,
      [scaffolder.contractId],
    )
    expect(rows[0]?.action).toBe('create')
    expect(rows[0]?.reason).toBe('إدخال بدل عام من ملف الموظف')
    expect(body.id).toBeTruthy()
  })

  it('holds the new permission codes: a read-only account may not write', async () => {
    const { agent } = await app.asStaffWith(['identity.allowance.read'])
    const refused = await agent.post(`/api/contracts/${scaffolder.contractId}/allowances`).send({
      scope: 'general',
      amount: '50.0000',
      valid_from: ALLOWANCE_FROM,
      reason: 'بدل عام',
    })
    expect(refused.status).toBe(403)

    // …and it may read, so the 403 is the write and not the account.
    const list = await agent.get(`/api/contracts/${scaffolder.contractId}/allowances`)
    expect(list.status).toBe(200)
  })
})
