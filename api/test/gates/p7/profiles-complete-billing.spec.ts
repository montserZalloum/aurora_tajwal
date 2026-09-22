import { beforeEach, describe, expect, it } from 'vitest'
import { seedPhase7 } from '../../../db/seed/p7/index.js'
import { seedThrough } from '../../../db/seed/index.js'
import { createContractCohortSource } from '../../../src/kernel/identity/index.js'
import { createCompletenessChecker, type CompletenessRow } from '../../../src/kernel/rules/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase-7 exit gate, `docs/phases/phase-7-billing/gate.md:37` —
 * `api/test/gates/p7/profiles-complete-billing.spec.ts`:
 *
 *   > seeds twice → identical counts; **every seeded contract passes the billing
 *   > completeness assertions**; **the AMCO-shaped profile resolves `checkout_threshold`
 *   > with non-empty bands**
 *
 * This file owns the second and third clauses; `seed-idempotent.spec.ts` owns the first.
 *
 * Spec §3's last paragraph is the contract:
 *   · every commercial contract resolves a `correction_policy` and a `classification_source`;
 *   · every contract resolving `checkout_threshold` has non-empty `checkout_bands` and
 *     `time_parsing = hh:mm`;
 *   · every billing title in use on a live contract has a `price_list_item` …;
 *   · every holiday in the calendar has a `billing_recognition` resolution for every contract.
 * The first two are asserted through the phase-0 completeness service (`api/src/kernel/rules`,
 * `createCompletenessChecker` over `createContractCohortSource`), exactly as
 * `gates/p1/profiles-complete-on-real-population.spec.ts` checks the payroll kinds; the
 * `checkout_threshold` clause and the AMCO-shaped profile are read directly, because the
 * checker's `CompletenessCode` union has no code for a band list.
 *
 * RED via the seed: `seedPhase7` (`api/db/seed/p7/index.ts`) THROWS until P7-T17 lands, so
 * every case fails on that message — never on an empty-table assertion. The whole estate is
 * loaded first (`seedThrough('p6', { walk: false })`), the same call the p6 gate makes.
 *
 * RULING R-20 (BINDING): an unpriced `(contract, title, grade, class)` cell is a completeness
 * WARNING, never an error — p1's seed leaves six of seven price lists empty on purpose
 * (`api/db/seed/p1/price-lists.ts:34-38`); at run time the line is held `no_rate` with a
 * `billing_no_rate` queue item. This SUPERSEDES spec §3's third bullet («every billing title in
 * use on a live contract has a `price_list_item` for every hour class»), which contradicted the
 * seed. The last case below asserts the warning names the unpriced cells.
 *
 * RULING R-21 (BINDING): `delivered_seconds` = Σ `actual_seconds` of the LIVE
 * `billing_classification` rows for (contract, department, period) — see
 * `coverage-commitment-maint.spec.ts`.
 *
 * RED via the seed: `seedPhase7` (`api/db/seed/p7/index.ts`) THROWS until P7-T17 lands, so
 * every case fails on that message — never on an empty-table assertion. The whole estate is
 * loaded first (`seedThrough('p6', { walk: false })`), the same call the p6 gate makes.
 */

/** Spec §2.6's period; the same one phase 0's gate and the golden case use. */
const PERIOD = '2026-05'

/** The four billing rule kinds phase 7 adds; a contract must resolve each. */
const BILLING_KINDS = ['correction_policy', 'classification_source', 'billing_recognition', 'billing_ot'] as const

async function activeSystemRuleSetId(): Promise<string> {
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM rule_set WHERE kind = 'system' AND status = 'active'`,
  )
  const id = rows[0]?.id
  expect(id, 'the seed activates system rule set v1 (spec §6 item 9, INV-15)').toBeDefined()
  return id ?? ''
}

function describeRow(row: CompletenessRow): string {
  const parameter = row.parameter ? ` parameter=${row.parameter}` : ''
  const kind = row.kind ? ` ${row.kind}` : ''
  return `${row.code}${kind}${parameter} cohort=${JSON.stringify(row.cohort)} rules=[${row.rules.join(', ')}]`
}

/** The whole seed through phase 7. `seedPhase7()` is what T17 owes today. */
async function runSeed(): Promise<void> {
  await seedThrough('p6', { walk: false })
  await seedPhase7()
}

describe('phase-7 gate · the seeded contracts pass the billing completeness assertions', () => {
  beforeEach(async () => {
    await runSeed()
  }, 300_000)

  it('the active system rule set reports zero errors over the real contract population', async () => {
    const checker = createCompletenessChecker({ cohorts: createContractCohortSource() })
    const report = await checker.check(await activeSystemRuleSetId(), PERIOD, 'gate')

    expect(report.cohortCount, 'a check over zero cohorts proves nothing').toBeGreaterThan(0)
    expect(
      report.rows.filter((row) => row.severity === 'error').map(describeRow),
      'the seeded system rule set must ship clean (PRD §4.6)',
    ).toEqual([])
    expect(report.errorCount).toBe(0)
  })

  it('every contract resolves a correction_policy and a classification_source (no gap, no ambiguity)', async () => {
    const checker = createCompletenessChecker({ cohorts: createContractCohortSource() })
    const report = await checker.check(await activeSystemRuleSetId(), PERIOD, 'gate')

    const billingGaps = report.rows.filter(
      (row) =>
        row.kind !== null &&
        (BILLING_KINDS as readonly string[]).includes(row.kind) &&
        (row.code === 'gap' || row.code === 'ambiguous' || row.code === 'missing_default'),
    )
    expect(
      billingGaps.map(describeRow),
      'a billing kind a seeded contract does not resolve is the gap this phase exists to close',
    ).toEqual([])

    // The one billing code the checker implements by name today (PRD-INV-19).
    expect(
      report.rows.filter((row) => row.code === 'missing_correction_policy').map(describeRow),
      'every commercial contract in use must resolve a correction_policy (PRD-INV-19)',
    ).toEqual([])
  })

  it('the AMCO-shaped profile resolves checkout_threshold with non-empty bands and time_parsing = hh:mm (spec §2.4)', async () => {
    // Spec §6 / R-14: the AMCO-shaped clause lands where its kind's siblings do. Read it by
    // its resolved parameter, not by a client name — no code path names the client (PD-15).
    const { rows } = await ownerPool().query<{
      rule_id: string
      checkout_bands: unknown[]
      time_parsing: string | null
      source: string
    }>(
      `SELECT r.id AS rule_id,
              r.parameters -> 'checkout_bands' AS checkout_bands,
              r.parameters ->> 'time_parsing' AS time_parsing,
              r.parameters ->> 'source' AS source
         FROM rule r
        WHERE r.kind = 'classification_source'
          AND r.archived_at IS NULL
          AND r.parameters ->> 'source' = 'checkout_threshold'`,
    )

    expect(
      rows.length,
      'no rule resolves classification_source = checkout_threshold — the AMCO-shaped profile (spec §6, §2.4)',
    ).toBeGreaterThan(0)
    for (const row of rows) {
      expect(Array.isArray(row.checkout_bands), `rule ${row.rule_id} carries no checkout_bands array`).toBe(true)
      expect(
        (row.checkout_bands as unknown[]).length,
        `rule ${row.rule_id} resolves checkout_threshold with empty bands (spec §2.4)`,
      ).toBeGreaterThan(0)
      expect(row.time_parsing, `rule ${row.rule_id} must pin time_parsing = hh:mm`).toBe('hh:mm')
    }
  })

  it('an unpriced (contract, title, grade, class) is a WARNING naming the cells, never an error (R-20)', async () => {
    // R-20 supersedes spec §3's third bullet: p1 seeds six of seven price lists empty on
    // purpose, and an unpriced cell is a `missing_price_list_item` WARNING whose finding names
    // the cell it is about. It is never an `error` — a red report would make the seed
    // unactivatable and would price the empty lists at zero, which is the silent-zero defect.
    const checker = createCompletenessChecker({ cohorts: createContractCohortSource() })
    const report = await checker.check(await activeSystemRuleSetId(), PERIOD, 'gate')

    const unpriced = report.rows.filter((row) => row.code === 'missing_price_list_item')
    // Not vacuous: p1 seeds six of seven price lists EMPTY on purpose (api/db/seed/p1/price-lists.ts:34-38),
    // so a check that reports nothing is a check that is not there (orchestrator review of T04γ).
    expect(unpriced.length, 'the seeded empty price lists must surface as unpriced cells').toBeGreaterThan(0)
    expect(
      unpriced.filter((row) => row.severity !== 'warning').map(describeRow),
      'every unpriced cell is a WARNING (R-20)',
    ).toEqual([])
    expect(
      unpriced.filter((row) => row.severity === 'error').map(describeRow),
      'an unpriced cell must be a warning, never an error (R-20)',
    ).toEqual([])
    for (const row of unpriced) {
      // A warning a person can act on: the cell it is about, and a link to fix it.
      expect(row.fix_link, `${describeRow(row)} must be navigable`).toBeTruthy()
      expect(row.message_ar, `${describeRow(row)} must carry a message`).toBeTruthy()
    }
  })
})
