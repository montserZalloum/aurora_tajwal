import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ErrorEnvelope, SsAssessmentsResponse } from '@tajwal/contracts'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedSsAssessmentFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { expectPagedList } from '../../support/paging.js'

/**
 * `gates/p5/ss-pot-warning-requires-reason.spec.ts` — `gate.md:101` (§2.3):
 *
 *   > … · **`ss-pot-warning-requires-reason.spec.ts`** · `ss-ceiling-2026-3733.spec.ts` |
 *   > 8 real days = 8; reservation visible then posted; **warnings**; the ceiling row
 *
 * `docs/PRD.md:1784` (§5.5.6): «Divergence between the registered pot and actual pay raises a
 * **warning requiring a reason**». `spec.md:249-250`: «`pot_warning ∈ {none, pot_below_actual,
 * pot_above_actual, pot_above_ceiling}`, `warning_reason_code_id NULL` (**a warning REQUIRES a
 * reason — §5.5.6**)». The route is `POST /ss-assessments/{person}/{month}/acknowledge-warning`
 * (`spec.md:668`) and the wire contract makes the reason mandatory by TYPE:
 * `acknowledgeSsWarningSchema = strictObject({ reason_code_id: id, note })`
 * (`packages/contracts/src/payroll/ss.ts:36-39`), so an acknowledgement without a reason is a
 * Zod refusal (422), never a stored acknowledgement.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** The route is not registered yet; the control asserts
 *   `status !== 404` and today's real answer (404, unregistered) fails it — ORCHESTRATION
 *   §2.5 A's sanctioned red («a 404 on an unregistered route»).
 * - **Reaches the writer.** The person and month in the path are the SUBJECT; the
 *   acknowledgement and its reason are the ROUTE's, never a fixture's.
 * - **Golden not from the SUT.** «a warning needs a reason» is PRD.md:1784 / spec.md:249-250;
 *   the payload shape is ss.ts:36-39.
 * - **Negative control is reachable.** The SAME body WITH a `reason_code_id` is the admissible
 *   request; the case's body omits it, so the only difference is the reason.
 * - **Pins sourced.** gate.md:101; PRD.md:1784; spec.md:249-250,668; ss.ts:36-39; a Zod
 *   refusal is 422 (CONVENTIONS §4, PD-178); a foreign entity's id is 404 (CONVENTIONS §5,
 *   PD-191).
 * - **Tenancy probe.** The route addresses `{person}/{month}` by path id: one call as
 *   `asStaffOf(second.legalEntityId)` against the first entity's person asserts 404.
 */

/** A first-entity person whose May assessment carries a real `pot_below_actual` warning. */
async function warnedSubject(n: number): Promise<{ path: string }> {
  const person = await seedPersonFixture({ n, nameAr: `شخص تحذير الوعاء ${n}` })
  await seedSsAssessmentFixture({
    personId: person.id,
    yearMonth: '2026-05',
    aggregatedDays: 22,
    covered: true,
    coverageBasis: 'monthly_salaried',
    pot: '300.0000',
    potWarning: 'pot_below_actual',
    employeeShare: '22.5000',
    employerShare: '42.7500',
  })
  return { path: `/api/ss-assessments/${person.id}/2026-05/acknowledge-warning` }
}

describe('gate p5 · ss-pot-warning-requires-reason: acknowledging a pot warning without a reason is 422', () => {
  let app: TestApp
  let second: SecondLegalEntity

  beforeAll(async () => {
    app = await createTestApp()
    second = await seedSecondLegalEntity()
  })

  afterAll(async () => {
    await second?.cleanup()
    await app?.close()
  })

  function expectTenancy404(response: { status: number; body: unknown; text: string }, where: string): void {
    expect(response.status, `${where}: never 403 (PD-164) — got ${response.status} (${response.text})`).not.toBe(403)
    expect(response.status, `${where}: a foreign-entity row does not exist — got ${response.status} (${response.text})`).toBe(404)
    const envelope = response.body as ErrorEnvelope
    expect(Object.keys(envelope).toSorted()).toEqual(['code', 'details', 'message_ar', 'message_en', 'trace_id'])
    expect(envelope.code).toBe('NotFoundException')
  }

  it('a missing reason_code_id is refused 422 — an acknowledgement is never silent', async () => {
    const { path } = await warnedSubject(8701)
    const staff = await app.asStaff()
    // No reason_code_id: the one field the contract requires for an acknowledgement.
    const response = await staff.agent.post(path).send({ note: 'بدون سبب' })
    expect(response.status, `a Zod refusal is 422 — got ${response.status} (${response.text})`).toBe(422)
    const { rows } = await ownerPool().query<{ warning_acknowledged_by: string | null }>(
      `SELECT warning_acknowledged_by FROM ss_assessment WHERE year_month = '2026-05' AND pot_warning = 'pot_below_actual'`,
    )
    expect(rows.every((row) => row.warning_acknowledged_by === null), 'nothing was acknowledged').toBe(true)
  })

  it('the admissible shape carries a reason_code_id (negative control for the 422)', async () => {
    const { path } = await warnedSubject(8702)
    const reasonCodeId = await seedReasonCode({ domain: 'ss', code: 'SSPOTACK' })
    const staff = await app.asStaff()
    const response = await staff.agent.post(path).send({ reason_code_id: reasonCodeId, note: 'فارق الوعاء' })
    expect(response.status, `expected 200, never 403 — got ${response.status} (${response.text})`).toBe(200)
    const { rows } = await ownerPool().query<{ warning_acknowledged_by: string | null; warning_reason_code_id: string | null }>(
      `SELECT warning_acknowledged_by, warning_reason_code_id FROM ss_assessment
        WHERE year_month = '2026-05' AND pot_warning = 'pot_below_actual'`,
    )
    expect(rows[0]?.warning_reason_code_id, '0508: the acknowledgement triple lands with its reason').toBe(reasonCodeId)
    expect(rows[0]?.warning_acknowledged_by).not.toBeNull()
  })

  it('PD-571: a reason from another domain, or a retired ss reason, is refused and nothing is acknowledged', async () => {
    const { path } = await warnedSubject(8704)
    const foreignDomain = await seedReasonCode({ domain: 'payroll', code: 'SSPOTPAY' })
    const retired = await seedReasonCode({ domain: 'ss', code: 'SSPOTOLD' })
    await ownerPool().query(`UPDATE reason_code SET retired_at = now() WHERE id = $1`, [retired])
    const staff = await app.asStaff()

    const wrong = await staff.agent.post(path).send({ reason_code_id: foreignDomain, note: 'نطاق آخر' })
    expect(wrong.status, `a payroll-domain code is not an SS reason — got ${wrong.status} (${wrong.text})`).toBe(422)
    expect(wrong.body.code).toBe('ValidationFailed')

    const old = await staff.agent.post(path).send({ reason_code_id: retired, note: 'مؤرشف' })
    expect(old.status, `an archived SS reason takes no new reference — got ${old.status} (${old.text})`).toBe(409)
    expect(old.body.code).toBe('ArchivedReference')

    const { rows } = await ownerPool().query<{ warning_acknowledged_by: string | null }>(
      `SELECT warning_acknowledged_by FROM ss_assessment WHERE person_id = $1 AND year_month = '2026-05'`,
      [path.split('/')[3]],
    )
    expect(rows.length, 'the warned assessment exists').toBeGreaterThan(0)
    expect(rows.every((row) => row.warning_acknowledged_by === null), 'nothing was acknowledged').toBe(true)
  })

  it('TENANCY — a first-entity person in the path is 404 to a caller in the second legal entity', async () => {
    const { path } = await warnedSubject(8703)
    const reasonCodeId = await seedReasonCode({ domain: 'ss', code: 'SSPOTACK2' })
    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.post(path).send({ reason_code_id: reasonCodeId, note: 'foreign' })
    expectTenancy404(response, 'POST /api/ss-assessments/{person}/{month}/acknowledge-warning')
    // The control: the first entity's own caller succeeds on the same path.
    const control = await app.asStaff()
    const controlResponse = await control.agent.post(path).send({ reason_code_id: reasonCodeId, note: 'control' })
    expect(controlResponse.status, `the first entity's caller is 200 — got ${controlResponse.status} (${controlResponse.text})`).toBe(200)
  })

  it('names the assessed person: the list row joins person_name_ar and master_job_number (PD-423)', async () => {
    // The list joins `person`, so P-8 can render a name where it used to print an id.
    const person = await seedPersonFixture({ n: 8801, nameAr: 'شخص جدول الضمان 8801' })
    await seedSsAssessmentFixture({
      personId: person.id,
      yearMonth: '2026-06',
      aggregatedDays: 3,
      covered: false,
      coverageBasis: 'not_enrolled',
      pot: null,
      potWarning: 'none',
    })
    const staff = await app.asStaff()
    const response = await staff.agent.get('/api/ss-assessments?period=2026-06')
    expect(response.status, `expected 200, never 403 — got ${response.status} (${response.text})`).toBe(200)
    const body = response.body as SsAssessmentsResponse
    await expectPagedList(staff.agent, '/api/ss-assessments', {
      query: { period: '2026-06' },
      limit: 1,
      orderKey: 'person_id',
      totalsKeys: ['assessed_count', 'warning_count', 'covered_count', 'unenrolled_count', 'overridden_count'],
    })
    const row = body.rows.find((entry) => entry.person_id === person.id)
    expect(row, 'the served ss_assessment row is absent').toBeTruthy()
    expect(row?.person_name_ar, 'the list row must name the person it belongs to').toBe('شخص جدول الضمان 8801')
    expect(row?.master_job_number, 'the list row must carry the job number').toBe('98801')
    expect(row?.contributing_statement_count).toBe(0)
    expect(row?.posting_payslip_person_name_ar).toBeNull()
  })
})
