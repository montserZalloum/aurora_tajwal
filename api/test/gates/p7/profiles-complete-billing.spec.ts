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

  it('checks the billing title and department override through the resolver precedence', async () => {
    const { rows: options } = await ownerPool().query<{
      commercial_contract_id: string
      employment_contract_id: string
      legal_entity_id: string
      person_id: string
      work_title_id: string
      work_title_is_billing_title: boolean
      billing_title_id: string
      grade_id: string
      department_id: string | null
      own_price_list_id: string
    }>(
      `SELECT cc.id AS commercial_contract_id, ec.id AS employment_contract_id,
              cc.legal_entity_id, ec.person_id, ec.job_title_id AS work_title_id,
              work_title.is_billing_title AS work_title_is_billing_title,
              billing_title.id AS billing_title_id, ec.grade_id, ec.department_id,
              own_list.id AS own_price_list_id
         FROM employment_contract ec
         JOIN work_package wp ON wp.id = ec.work_package_id
         JOIN commercial_contract cc ON cc.id = wp.commercial_contract_id
         JOIN person p ON p.id = ec.person_id
         JOIN job_title work_title ON work_title.id = ec.job_title_id
         LEFT JOIN department d ON d.id = ec.department_id
         JOIN price_list pointer
           ON pointer.id = cc.price_list_id
          AND pointer.legal_entity_id = cc.legal_entity_id
          AND pointer.commercial_contract_id = cc.id
         JOIN LATERAL (
           SELECT pl.id
             FROM price_list pl
            WHERE pl.legal_entity_id = cc.legal_entity_id
              AND pl.commercial_contract_id = cc.id
              AND pl.series_id = pointer.series_id
              AND pl.status <> 'draft'
              AND pl.valid_from <= $1::date
              AND (pl.valid_to IS NULL OR $1::date < pl.valid_to)
            ORDER BY pl.id
            LIMIT 1
         ) own_list ON true
         JOIN LATERAL (
           SELECT jt.id
             FROM job_title jt
            WHERE jt.is_billing_title
              AND jt.id <> ec.job_title_id
              AND NOT EXISTS (
                SELECT 1
                  FROM price_list_item existing
                 WHERE existing.price_list_id = own_list.id
                   AND existing.billing_title_id = jt.id
                   AND existing.grade_id = ec.grade_id
                   AND existing.archived_at IS NULL
              )
            ORDER BY jt.id
            LIMIT 1
         ) billing_title ON true
        WHERE ec.effective_from <= $1::date
          AND (ec.effective_to IS NULL OR $1::date < ec.effective_to)
          AND cc.valid_from <= $1::date
          AND (cc.valid_to IS NULL OR $1::date < cc.valid_to)
          AND ec.grade_id IS NOT NULL
          AND ec.billing_rate IS NULL
          AND (d.price_list_override_id IS NULL OR ec.department_id IS NULL)
          AND p.status NOT IN ('draft', 'archived')
          AND NOT EXISTS (
            SELECT 1
              FROM price_list_item existing_work_title
             WHERE existing_work_title.price_list_id = own_list.id
               AND existing_work_title.billing_title_id = ec.job_title_id
               AND existing_work_title.grade_id = ec.grade_id
               AND existing_work_title.archived_at IS NULL
          )
          AND NOT EXISTS (
            SELECT 1
              FROM employment_contract rate_contract
             WHERE rate_contract.legal_entity_id = cc.legal_entity_id
               AND rate_contract.person_id = ec.person_id
               AND rate_contract.billing_rate IS NOT NULL
               AND rate_contract.effective_from <= $1::date
               AND (rate_contract.effective_to IS NULL OR $1::date < rate_contract.effective_to)
          )
          AND NOT EXISTS (
            SELECT 1
              FROM employment_contract other
              JOIN work_package other_wp ON other_wp.id = other.work_package_id
             WHERE other_wp.commercial_contract_id = cc.id
               AND other.id <> ec.id
               AND other.grade_id IS NOT DISTINCT FROM ec.grade_id
               AND other.effective_from <= $1::date
               AND (other.effective_to IS NULL OR $1::date < other.effective_to)
               AND (other.billing_title_id = ec.job_title_id OR other.job_title_id = ec.job_title_id)
          )
        ORDER BY cc.id, ec.id
        LIMIT 200`,
      [`${PERIOD}-01`],
    )

    const titleOnly = options[0]
    expect(titleOnly, 'seeded data must include a worker with an unused billing-title cell').toBeDefined()
    const overrideOnly = options.find(
      (candidate) =>
        candidate.department_id !== null &&
        candidate.commercial_contract_id !== titleOnly?.commercial_contract_id,
    )
    expect(overrideOnly, 'seeded data must include a second contract with a department').toBeDefined()
    if (!titleOnly || !overrideOnly) return

    expect(titleOnly.work_title_id).not.toBe(titleOnly.billing_title_id)
    for (const candidate of [titleOnly, overrideOnly]) {
      await ownerPool().query(
        `UPDATE employment_contract
            SET billing_title_id = $2, billing_rate = NULL
          WHERE id = $1`,
        [candidate.employment_contract_id, candidate.billing_title_id],
      )
    }

    const classes = ['regular', 'overtime', 'overtime_holiday', 'rest_pay', 'holiday_unworked']
    for (const hourClass of classes) {
      await ownerPool().query(
        `INSERT INTO price_list_item
           (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, person_id)
         VALUES (
           md5('p7-t17-own:' || $1 || ':' || $2 || ':' || $3 || ':' || $4),
           $1, $2, $3, $4, 1, NULL
         )`,
        [titleOnly.own_price_list_id, titleOnly.billing_title_id, titleOnly.grade_id, hourClass],
      )
    }

    const { rows: overrideListRows } = await ownerPool().query<{ id: string }>(
      `INSERT INTO price_list
         (id, series_id, legal_entity_id, commercial_contract_id, name_ar, valid_from, status)
       VALUES (
         md5('p7-t17-department:' || $1 || ':' || $2),
         md5('p7-t17-department:' || $1 || ':' || $2), $3, $1,
         'قائمة القسم ' || $2, DATE '2026-01-01', 'active'
       )
       RETURNING id`,
      [overrideOnly.commercial_contract_id, overrideOnly.department_id, overrideOnly.legal_entity_id],
    )
    const overrideListId = overrideListRows[0]?.id
    expect(overrideListId, 'the override lineage must be created').toBeDefined()
    if (!overrideListId) return

    await ownerPool().query(
      'UPDATE department SET price_list_override_id = $2 WHERE id = $1',
      [overrideOnly.department_id, overrideListId],
    )
    for (const hourClass of classes) {
      await ownerPool().query(
        `INSERT INTO price_list_item
           (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, person_id)
         VALUES (
           md5('p7-t17-override:' || $1 || ':' || $2 || ':' || $3 || ':' || $4),
           $1, $2, $3, $4, 1, NULL
         )`,
        [overrideListId, overrideOnly.billing_title_id, overrideOnly.grade_id, hourClass],
      )
    }

    if (!titleOnly.work_title_is_billing_title) {
      await ownerPool().query(
        'UPDATE job_title SET is_billing_title = true WHERE id = $1',
        [titleOnly.work_title_id],
      )
    }
    const report = await createCompletenessChecker({ cohorts: createContractCohortSource() }).check(
      await activeSystemRuleSetId(),
      PERIOD,
      'gate',
    )
    for (const [candidate, titleId] of [
      [titleOnly, titleOnly.billing_title_id],
      [titleOnly, titleOnly.work_title_id],
      [overrideOnly, overrideOnly.billing_title_id],
    ] as const) {
      expect(
        report.rows
          .filter(
            (row) =>
              row.code === 'missing_price_list_item' &&
              row.cohort.commercial_contract === candidate.commercial_contract_id &&
              row.cohort.job_title === titleId &&
              row.cohort.grade === candidate.grade_id,
          )
          .map(describeRow),
        'a rate at the employment contract billing title or department override prices the cell',
      ).toEqual([])
    }
    if (!titleOnly.work_title_is_billing_title) {
      await ownerPool().query(
        'UPDATE job_title SET is_billing_title = false WHERE id = $1',
        [titleOnly.work_title_id],
      )
    }

    const { rows: overrideCounts } = await ownerPool().query<{ own_items: number; department_items: number }>(
      `SELECT
         (SELECT count(*)::int FROM price_list_item pli
           WHERE pli.price_list_id = $1
             AND pli.billing_title_id = $2 AND pli.grade_id = $3
             AND pli.archived_at IS NULL) AS own_items,
         (SELECT count(*)::int FROM price_list_item pli
           WHERE pli.price_list_id = $4
             AND pli.billing_title_id = $2 AND pli.grade_id = $3
             AND pli.archived_at IS NULL) AS department_items`,
      [
        overrideOnly.own_price_list_id,
        overrideOnly.billing_title_id,
        overrideOnly.grade_id,
        overrideListId,
      ],
    )
    expect(overrideCounts[0]?.own_items).toBe(0)
    expect(overrideCounts[0]?.department_items).toBe(classes.length)
  })
})
