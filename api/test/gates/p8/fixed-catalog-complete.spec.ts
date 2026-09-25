import { describe, expect, it } from 'vitest'
import { eosAccrualResponseSchema, fixedReportResultSchema, reportTemplateRowSchema } from '@tajwal/contracts'
import { seedReportTemplates } from '../../../db/seed/p8/templates.js'
import { userAccountId } from '../../../db/seed/p1/keys.js'
import { createFixedReportRegistry } from '../../../src/surfaces/reporting/index.js'
import { seedUser } from '../../fixtures/p0/index.js'
import { seedReportingWorld } from '../../fixtures/p8/reporting-world.js'
import { ownerPool } from '../../setup.js'
import { createTestApp } from '../../support/app.js'

/**
 * Gate `docs/phases/phase-8-reporting-migration/gate.md:12,26`; spec §§2.4/2.6 (196–214, 242)
 * and §6; P8-RULINGS R-11/A-11/A-19. The 15 fixed keys plus `monthly_statement` are seeded
 * as fixed templates with review states; statement slots await customer layouts.
 * A-11 also requires one `fixed:<key>` semantic root per template and synchronous GETs
 * for EOS accrual, hire-date coverage, opening reconciliation, and exceptions ledger.
 * A-19 pins the single-person EOS route to hand-derived `3602.1355`; `not_computed`
 * belongs only to the multi-person stored-row report.
 * Owed by P8-T11. The seed function is the canonical row source, never a test-owned fixture copy.
 */

const EXPECTED_REVIEW: Record<string, string> = {
  profitability: 'unreviewed', roster_variance: 'unreviewed', special_period_gap: 'unreviewed',
  exceptions_ledger: 'reviewed', ss_coverage_exceptions: 'reviewed', advances_reconciliation: 'reviewed',
  opening_balance_reconciliation: 'reviewed', cleaning_report: 'reviewed', cross_statement_duplicates: 'reviewed',
  payroll_version_diff: 'reviewed', coverage_commitment: 'unreviewed', hire_date_coverage: 'reviewed',
  eos_accrual: 'reviewed', payslip_statement: 'awaiting_customer_layout', audit_timeline: 'reviewed',
  monthly_statement: 'awaiting_customer_layout',
}

describe('P8 fixed report catalog', () => {
  it('contains each spec key as a fixed template with its review_state and the two pending layout slots', async () => {
    const world = await seedReportingWorld()
    try {
      await seedUser({ id: userAccountId('U-152') })
      await seedReportTemplates()
      const { rows: stored } = await ownerPool().query(
        `SELECT id, legal_entity_id, key, name_ar, kind, root, definition, layout, version, status,
                owner_id,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
                to_char(published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS published_at,
                superseded_by, review_state
           FROM report_template WHERE legal_entity_id = $1 AND kind = 'fixed'`,
        [world.org.legalEntityId],
      )
      const fixedRows = stored.map((row) => reportTemplateRowSchema.parse(row))
      expect(new Set(fixedRows.map((row) => row.key))).toEqual(new Set(Object.keys(EXPECTED_REVIEW)))
      for (const [key, reviewState] of Object.entries(EXPECTED_REVIEW)) {
        expect(fixedRows.find((row) => row.key === key)).toMatchObject({ review_state: reviewState })
      }
      const registryKeys = createFixedReportRegistry().keys().toSorted()
      expect(registryKeys).toEqual(Object.keys(EXPECTED_REVIEW).toSorted())
      const fixedRoots = Object.keys(EXPECTED_REVIEW).map((key) => `fixed:${key}`)
      const { rows: semanticRoots } = await ownerPool().query<{ root: string; n: number }>(
        `SELECT root, count(*)::int AS n FROM semantic_field WHERE root LIKE 'fixed:%' GROUP BY root`,
      )
      expect(new Set(semanticRoots.map((row) => row.root))).toEqual(new Set(fixedRoots))
      expect(semanticRoots.every((row) => row.n > 0)).toBe(true)

      const app = await createTestApp()
      try {
        const { agent } = await app.asStaff()
        const synchronous = [
          {
            path: `/api/reports/eos-accrual/run?person=${world.eosGatePersonId}&as_of=2026-09-01`,
            parse: (body: unknown) => {
              const eos = eosAccrualResponseSchema.parse(body)
              expect(eos).toMatchObject({
                person_id: world.eosGatePersonId,
                as_of: '2026-09-01',
                last_basic_wage: '480.0000',
                accrued: '3602.1355',
                template_parameters: { unconfirmed: true },
              })
              expect(eos).not.toHaveProperty('reason')
              return eos
            },
          },
          {
            path: '/api/reports/hire-date-coverage/run',
            parse: (body: unknown) => fixedReportResultSchema.parse(body),
          },
          {
            path: '/api/reports/opening-balance-reconciliation/run',
            parse: (body: unknown) => fixedReportResultSchema.parse(body),
          },
          {
            path: '/api/reports/exceptions-ledger/run?period=2026-08',
            parse: (body: unknown) => fixedReportResultSchema.parse(body),
          },
        ]
        for (const route of synchronous) {
          const response = await agent.get(route.path)
          expect(response.status, route.path).toBe(200)
          route.parse(response.body)
        }
      } finally {
        await app.close()
      }
    } finally {
      await world.cleanup()
    }
  })
})
