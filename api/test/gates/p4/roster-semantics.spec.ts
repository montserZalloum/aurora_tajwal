import { describe, expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'

/**
 * Phase 4, P4-FIX-01 — the `day_classification.roster_seconds` comment the DATABASE
 * carries says the right thing.
 *
 * 0400 shipped a comment — and an inline note — claiming «NULL = no work-day covers the
 * date (rest, PH, unassigned)». Phase 2's `pattern_day` constraint
 * (`pattern_day_rest_is_empty`, 0200; the same pair in `transition_day_override_rest_is_empty`)
 * proves the real split: `work` and `public_holiday` are covers with POSITIVE seconds, a
 * `rest` day is a cover with ZERO seconds, and only a date no pattern day covers is NULL.
 * PD-349 (resolving P4-Q1) makes the PH carry load-bearing: the reverse midnight
 * orientation classifies the post-midnight non-PH segment against the entry PH day's
 * carried `R`, so a PH day read as NULL roster would be classified wrongly.
 *
 * 0400 is immutable after merge (the runner re-verifies every applied file's checksum),
 * so the correction is 0403's metadata-only `COMMENT ON COLUMN`. This file asserts the
 * comment installed in the database — a migration file nothing reads cannot be caught by
 * review, and a comment nothing asserts can drift back.
 */

describe('P4-FIX-01 · day_classification.roster_seconds column comment', () => {
  it('is applied as 0403, not merely committed', async () => {
    const { rows } = await ownerPool().query<{ version: string; name: string }>(
      `SELECT version, name FROM schema_migration WHERE version = '0403'`,
    )
    expect(rows, '0403 must be applied to the test database').toHaveLength(1)
    expect(rows[0]?.name).toBe('0403_classification_roster_semantics')
  })

  it('states positive for work/PH, zero for rest, null only for unassigned', async () => {
    const { rows } = await ownerPool().query<{ comment: string | null }>(
      `SELECT col_description(c.oid, a.attnum) AS comment
         FROM pg_class c
         JOIN pg_attribute a ON a.attrelid = c.oid
        WHERE c.relname = 'day_classification'
          AND a.attname = 'roster_seconds'`,
    )
    const comment = rows[0]?.comment ?? ''

    expect(comment, 'the column carries a comment after 0403').not.toBe('')
    expect(comment, 'work and PH are positive covers').toContain('POSITIVE')
    expect(comment, 'rest is the zero cover').toContain('ZERO for a rest cover')
    expect(comment, 'only unassigned is null').toContain(
      'NULL only when no pattern day covers the date (unassigned)',
    )
    expect(comment, 'and the ruling is named').toContain('PRD-INV-22')
    expect(comment, 'and the PD that made the PH carry load-bearing').toContain('PD-349')
    expect(
      comment,
      'the superseded 0400 claim that grouped rest and PH with unassigned is gone',
    ).not.toContain('(rest, PH,')
  })
})
