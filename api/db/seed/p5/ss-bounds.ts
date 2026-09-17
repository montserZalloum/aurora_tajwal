import { SS_EMPLOYEE_RATE, SS_EMPLOYER_RATE } from '@tajwal/contracts'
import { appPool } from '../../../src/platform/db/pool.js'
import { ssWageBoundId } from './keys.js'

/**
 * `ss_wage_bound` — the effective-dated statutory bounds (phase-5 spec §1.6, §6.1; BR-9d;
 * requirements §17).
 *
 *   2025-01-01 → 2026-01-01 : ceiling 3,668.0000
 *   2026-01-01 → NULL       : ceiling 3,733.0000
 *   employee_rate 7.5 %, employer_rate 14.25 % (the contracts' own `SS_*_RATE` constants,
 *   never a literal — P1-FIX-25's rule that the rate is defined once).
 *
 * `confirmed = false` on purpose: requirements §17 is a SECONDARY source and the owner has
 * not confirmed the figures yet (spec §6.1), so a run reads it and SAYS the bound is
 * unconfirmed. The `ss_wage_bound_no_overlap` EXCLUDE (0508) is the rail that makes «the
 * bound as of the month» have exactly one answer.
 *
 * Idempotent: deterministic ids + `ON CONFLICT (id) DO NOTHING`.
 */

export async function loadSsWageBounds(): Promise<void> {
  const pool = appPool()
  const rows: ReadonlyArray<{
    key: string
    validFrom: string
    validTo: string | null
    ceiling: string
  }> = [
    { key: '2025', validFrom: '2025-01-01', validTo: '2026-01-01', ceiling: '3668.0000' },
    { key: '2026', validFrom: '2026-01-01', validTo: null, ceiling: '3733.0000' },
  ]

  for (const row of rows) {
    await pool.query(
      `INSERT INTO ss_wage_bound
         (id, legal_entity_id, valid_from, valid_to, ceiling, floor, employee_rate,
          employer_rate, source, confirmed)
       VALUES ($1, default_legal_entity_id(), $2::date, $3::date, $4::numeric, NULL,
               $5::numeric, $6::numeric, $7, false)
       ON CONFLICT (id) DO NOTHING`,
      [
        ssWageBoundId(row.key),
        row.validFrom,
        row.validTo,
        row.ceiling,
        SS_EMPLOYEE_RATE,
        SS_EMPLOYER_RATE,
        'requirements.md §17 (secondary sources)',
      ],
    )
  }
}
