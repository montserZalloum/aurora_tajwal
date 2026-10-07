import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { WriteContext } from '../../src/platform/db/repository.js'
import { SameActor, createPaymentInstructionService } from '../../src/money/disbursement/index.js'
import { seedReasonCode } from '../fixtures/p0/index.js'
import { seedOrgFixture, seedPersonFixture } from '../fixtures/p1/index.js'
import {
  seedAccountingPeriodFixture,
  seedPaymentInstructionFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedSettlementFixture,
  P5_PERIOD_MAY,
} from '../fixtures/p5/index.js'
import { seedDelegationFixture, seedExternalRepOf, seedStationActor } from '../fixtures/p6/index.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * `gate.md` §2, Invariants row `inv-14-portal.spec.ts` (docs/phases/
 * phase-6-workflow-portals/gate.md's Invariants table):
 *
 *   > `held_by ≠ released_by` cannot be defeated through delegation: a delegate
 *   > acting for the holder → 409 on release; likewise `proposed_by ≠ approved_by`
 *   > for the close and the dual-station distinctness — all evaluated on
 *   > `coalesce(acting_for_user_id, actor_id)`; an external-realm session can
 *   > neither hold nor release anything (403, realm first).
 *
 * This EXTENDS `api/test/invariants/inv-14.spec.ts` (landed, P5-T13, GREEN): that
 * file proves the segregation guard exists (`SameActor`, `held_by`/`released_by`,
 * `proposed_by`/`approved_by`). It does NOT prove the guard survives delegation,
 * because neither `WriteContext` (`platform/db/repository.ts:24-33`) nor
 * `ApproveClosePeriodInput`'s caller (`periods.service.ts:88-110`) carries any
 * "acting for" concept — both compare `ctx.actorId` alone, never
 * `coalesce(acting_for_user_id, actor_id)` (spec §2.8, PD-450's T06). This file is
 * the shape ORCHESTRATION §2.5 A calls "reaches the writer" turned around: a
 * delegation is the SUBJECT here, and the OUTCOME under test is whether the
 * landed, GREEN guard still holds once a real delegation exists — today it does
 * not, because nothing reads the delegation at all on either path.
 *
 * PINS:
 *   · `inv-14.spec.ts` itself: `SameActor` (`errors.ts`), `payment_instruction_
 *     hold_release_segregated` (0510).
 *   · `periods.service.ts:108-109`: `approveClose` throws `SameActor` when
 *     `period.proposed_by === actorCtx.actorId` — actor id only.
 *   · `matrix.ts`: `disbursement.instruction.hold`/`.release` — `hr` and
 *     `payroll_accountant` both hold both codes; `payroll.period.approve_close` —
 *     `hr` holds it (PD-462's disjointness from `propose_close`).
 *   · realm-first: `disbursement.controller.ts`'s `.hold`/`.release` and
 *     `close`'s `propose-close`/`approve-close` all carry staff-realm-only codes
 *     (module `disbursement`/`payroll`, `permissionRealm()`) — an external session
 *     is refused before any row is ever read.
 *
 * ## §2.5 A
 *
 * - **Red for the right reason.** Case 1/2 are real service/HTTP calls that
 *   SUCCEED today (a genuine governance gap — the segregation guard silently does
 *   not see the delegation), never a fixture error or an owedBy. Case 4 is a
 *   green anchor (realm-first already lands).
 * - **Reaches the writer.** The delegation and the hold/proposal are PRECONDITIONS
 *   (fixture-seeded, the same way `inv-14.spec.ts`'s own `seedHeldByU1` seeds the
 *   held instruction); only the release/approve CALL's own outcome is asserted.
 * - **Pins sourced.** See PINS.
 * - **Tenancy probe: N/A** — same as `inv-14.spec.ts`'s own header (service +
 *   schema for case 1; case 2/4 are realm, not entity, probes).
 */

function ctxFor(actorId: string, role: string): WriteContext {
  return {
    actorId,
    actorRole: role,
    realm: 'staff',
    requestId: `inv14p-${actorId.slice(-6)}`,
    reason: 'release a held payment under an active delegation',
  }
}

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
})

describe('INV-14-portal (authored) — segregation of duties survives delegation (spec §2.8)', () => {
  it('case 1 — a delegate acting for the holder cannot release the hold (RED: WriteContext carries no acting-for concept, so the guard never sees the delegation)', async () => {
    const H = await seedStationActor(app, { roleCode: 'hr', scopes: [{ kind: 'legal_entity', ref: 'TAJWAL' }] })
    const D = await seedStationActor(app, {
      roleCode: 'payroll_accountant',
      scopes: [{ kind: 'legal_entity', ref: 'TAJWAL' }],
    })
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'INV14PHOLD' })
    const person = await seedPersonFixture({ n: 97_001, nameAr: 'شخص INV-14-portal' })
    const settlement = await seedSettlementFixture({
      personId: person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: ['P5-INV14P-SLIP'],
      gross: '500.0000',
      deductions: '0.0000',
      net: '500.0000',
      settled: true,
    })
    const held = await seedPaymentInstructionFixture({
      settlementId: settlement.id,
      personId: person.id,
      channel: 'cash',
      channelData: { voucher_no: 'INV14P-HELD' },
      status: 'موقف',
      heldBy: H.userAccountId,
      heldReasonCodeId: reasonCodeId,
    })
    await seedDelegationFixture({
      from: H.userAccountId,
      to: D.userAccountId,
      scopeRef: 'TAJWAL',
      fromDate: '2026-01-01',
      toDate: '2026-12-31',
    })

    const instructions = createPaymentInstructionService()
    await expect(
      instructions.release(held.id, ctxFor(D.userAccountId, 'payroll_accountant')),
      "D holds disbursement.instruction.release independently and the delegation from H is never consulted — the release SUCCEEDS today",
    ).rejects.toBeInstanceOf(SameActor)
  })

  it('case 2 — a delegate approving a close «for the proposer» collides with them (RED: approveClose compares ctx.actorId alone)', async () => {
    const org = await seedOrgFixture({ n: 191 })
    const P = await seedStationActor(app, {
      roleCode: 'payroll_accountant',
      scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }],
    })
    const D = await seedStationActor(app, { roleCode: 'hr', scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }] })
    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: '2026-05',
      status: 'open',
    })
    // Freeze and propose through the real routes so the delegation probe reaches approval
    // with the same prerequisite state as the production P-2 → P-11 workflow.
    await seedPayrollRuleLayer()
    const run = await seedPayrollRunFixture({
      accountingPeriodId: period.id,
      versionKind: 'payment',
      status: 'completed',
    })
    const frozen = await P.agent
      .post(`/api/payroll/runs/${run.id}/freeze`)
      .set('Idempotency-Key', 'inv14-portal-close-freeze')
      .send({ reason: 'اعتماد النسخة النهائية قبل التسوية' })
    expect(frozen.status, `freeze the final payment run before the close segregation check — ${frozen.text}`).toBe(201)
    const proposed = await P.agent
      .post(`/api/payroll/periods/${period.id}/propose-close`)
      .set('Idempotency-Key', 'inv14-portal-close-propose')
      .send({})
    expect(proposed.status, `propose the close after freezing the run — ${proposed.text}`).toBe(200)
    await seedDelegationFixture({
      from: P.userAccountId,
      to: D.userAccountId,
      scopeRef: org.openDepartmentId,
      fromDate: '2026-01-01',
      toDate: '2026-12-31',
    })

    const res = await D.agent
      .post(`/api/payroll/periods/${period.id}/approve-close`)
      .send({ reason_code_id: null })
    expect(
      res.status,
      "D holds payroll.period.approve_close independently — the delegation from P is never consulted — " +
        res.text,
    ).toBe(409)
    expect((res.body as { code?: string }).code).toBe('SameActor')
  })

  it('case 3 — dual-station distinctness: cite M4 case 5 rather than repeat it (spec §2.2, §2.8)', () => {
    // `cases/m/m4-delegation-and-dual-approval.spec.ts` case 5 — A approves, a
    // delegation A→B collides B with A at a dual client station (409
    // SameApproverTwice); C completes it in their own right. Not repeated here.
    expect(true).toBe(true)
  })

  it('case 4 — an external session can neither hold nor release, realm first, never 404 (green anchor)', async () => {
    const org = await seedOrgFixture({ n: 192 })
    const rep = await seedExternalRepOf(app, { clientId: org.clientId, n: 192 })

    const holdRes = await rep.agent
      .post('/api/payments/ANY-INSTRUCTION/hold')
      .send({ reason_code_id: 'ANY' })
    expect(holdRes.status, 'realm-first — never 404, whatever the id names').toBe(403)

    const releaseRes = await rep.agent.post('/api/payments/ANY-INSTRUCTION/release').send({})
    expect(releaseRes.status, 'realm-first — never 404').toBe(403)
  })
})
