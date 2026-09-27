import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { attachCompletenessReport, fixtureId, seedDraftRuleSet } from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * RE-009 (26 Sep QA run), defect A — `POST /completeness-reports/{id}/acknowledge`
 * exercised over real HTTP with the exact body shape a client sends, not the
 * service called directly with a pre-shaped array (which is how every existing
 * `checker.acknowledge()` test in this suite calls it, and why none of them caught
 * this).
 *
 * The frontend (`app/src/api/rules.ts`'s `useAcknowledgeCompletenessWarnings`) posts
 * `{ warningKeys }`; `CompletenessReportController.acknowledge` used to read
 * `body.warnings` — always `undefined` — so every acknowledgement silently stored an
 * empty set: a 201, `acknowledged_by` set, `acknowledged_warnings: []`, with nothing
 * in the response to say the click did nothing.
 */

const SET_DRAFT = fixtureId('SETACKHTTP', 1)
const WARNING_CODE = 'missing_price_list_item'

function warningRow(n: number) {
  return {
    severity: 'warning' as const,
    code: WARNING_CODE,
    kind: null,
    cohort: { job_title: fixtureId('JTACKHTTP', n) },
    rules: [],
    message_ar: 'تحذير اختبار',
    fix_link: '/admin/rule-editor',
  }
}

describe('POST /completeness-reports/{id}/acknowledge over HTTP — RE-009 defect A', () => {
  let app!: TestApp
  let reportId!: string

  beforeEach(async () => {
    await seedDraftRuleSet({ id: SET_DRAFT, name: 'RE-009 acknowledge draft' })
    // Two rows sharing the warning code — defect A (this file) and defect B
    // (`activation-guardrails.spec.ts`'s RE-009 describe block) are independent;
    // this file is only about what the wire actually stores.
    reportId = await attachCompletenessReport(SET_DRAFT, {
      errorCount: 0,
      rows: [warningRow(1), warningRow(2)],
    })
    app = await createTestApp()
  })

  afterEach(async () => {
    await app?.close()
  })

  it('stores the warningKeys the client actually sends, not an empty set', async () => {
    const { agent } = await app.asStaff()
    const response = await agent
      .post(`/api/completeness-reports/${reportId}/acknowledge`)
      .send({ warningKeys: [WARNING_CODE] })

    expect(response.status, response.text).toBeLessThan(300)
    const body = response.body as { acknowledgedWarnings: string[]; acknowledgedBy: string | null }
    // Before the fix this was `[]` here — a 2xx with `acknowledgedBy` set anyway,
    // which is exactly what made the no-op silent.
    expect(body.acknowledgedWarnings).toEqual([WARNING_CODE])
    expect(body.acknowledgedBy).toBeTruthy()

    const { rows } = await ownerPool().query<{ acknowledged_warnings: string[] }>(
      'SELECT acknowledged_warnings FROM completeness_report WHERE id = $1',
      [reportId],
    )
    expect(rows[0]?.acknowledged_warnings).toEqual([WARNING_CODE])
  })

  it('drops a code that is not actually a warning on this report, rather than storing it', async () => {
    const { agent } = await app.asStaff()
    const response = await agent
      .post(`/api/completeness-reports/${reportId}/acknowledge`)
      .send({ warningKeys: [WARNING_CODE, 'not_on_this_report'] })

    expect(response.status, response.text).toBeLessThan(300)
    const body = response.body as { acknowledgedWarnings: string[] }
    expect(body.acknowledgedWarnings).toEqual([WARNING_CODE])
  })
})
