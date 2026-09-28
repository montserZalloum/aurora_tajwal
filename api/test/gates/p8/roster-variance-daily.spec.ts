import { Hours } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { createFixedReportRegistry } from '../../../src/surfaces/reporting/index.js'
import { fixtureId } from '../../fixtures/p0/index.js'
import { reportingContext, seedReportingFixedTemplate, seedReportingWorld } from '../../fixtures/p8/reporting-world.js'
import { ownerPool } from '../../setup.js'

/**
 * T10b / W3-5 witnesses for the `roster_variance` calendar strip:
 *
 *  1. The per-day `dNN_rostered_hours` columns are a split of the row's monthly `roster_seconds`
 *     (both walk the same `pattern_assignment ⋈ pattern_day`), so Σ over the days is EXACTLY the
 *     month measure — not an estimate, not a rounding of one. The cover carries an irregular rest
 *     date (2026-08-05), so the columns are checked against EXACT dates: day 4 is 8 h, day 5 is 0.
 *  2. A month shorter than 31 days leaves the days past its end NULL (30-day September: `d31` null,
 *     while `d30` is a real zero) — the layout must not invent a 31st column.
 *  3. A duty string with a tenth (`"8.3*1"`) computes integer seconds. `8.3 * 3600` is
 *     `29880.000000000004`, which makes the month declared measure a non-integer and makes
 *     `Hours.fromSeconds` refuse the whole run (INV-5); the old float `dutyHours` failed this.
 *
 * Owed by P8-T10b. The reporting world is synthetic.
 */

const PERIOD = '2026-08'
const THIRTY_DAY_PERIOD = '2026-09'

describe('P8 roster variance per-day columns', () => {
  it('splits the monthly roster seconds by exact day, summing to the month measure', async () => {
    const world = await seedReportingWorld()
    try {
      await seedReportingFixedTemplate('roster_variance')
      const ctx = reportingContext(world.actorId, world.org.legalEntityId)
      const result = await createFixedReportRegistry().run('roster_variance', { period: PERIOD }, ctx)
      expect(result.rows.length).toBeGreaterThan(0)

      const orgRow = result.rows.find((row) => row.department_id === world.org.openDepartmentId)
      expect(orgRow).toBeDefined()
      // 2026-08-04 is a work day; 2026-08-05 is the fixture's rest date. Wire strings only.
      expect(orgRow?.d04_rostered_hours).toBe('8')
      expect(orgRow?.d05_rostered_hours).toBe('0')

      for (const row of result.rows) {
        let daySum = 0
        for (let day = 1; day <= 31; day += 1) {
          const value = row[`d${String(day).padStart(2, '0')}_rostered_hours`]
          if (value === null || value === undefined) continue
          daySum += Hours.fromDecimalHours(String(value)).seconds
        }
        expect(daySum, `${String(row.department_name_ar)}: Σ days === roster_seconds`).toBe(row.roster_seconds)
      }
    } finally {
      await world.cleanup()
    }
  }, 120_000)

  it('leaves days past a 30-day month NULL and keeps day 30 a real zero', async () => {
    const world = await seedReportingWorld()
    const declarationId = fixtureId('P8DAILY30', 1)
    try {
      await seedReportingFixedTemplate('roster_variance')
      // A September declaration puts the department on the report; it rosters nobody, so every day
      // is an exact zero and day 31 (past the month) must be NULL, never a fabricated cell.
      await ownerPool().query(
        `INSERT INTO client_roster_declaration
           (id, commercial_contract_id, department_id, period, declared_shift_code, duty_string,
            declared_headcount, raw_source, mapped_pattern_id, import_batch_ref, imported_by)
         VALUES ($1, $2, $3, $4, 'D8', '8*1', 1, '{"synthetic":true}', NULL, 'P8-ROSTER-30D', $5)`,
        [declarationId, world.org.commercialContractId, world.org.openDepartmentId, THIRTY_DAY_PERIOD, world.actorId],
      )
      const ctx = reportingContext(world.actorId, world.org.legalEntityId)
      const result = await createFixedReportRegistry().run('roster_variance', { period: THIRTY_DAY_PERIOD }, ctx)
      const row = result.rows.find((candidate) => candidate.department_id === world.org.openDepartmentId)
      expect(row).toBeDefined()
      expect(row?.d30_rostered_hours).toBe('0')
      expect(row?.d31_rostered_hours).toBeNull()
    } finally {
      await ownerPool().query('DELETE FROM client_roster_declaration WHERE id = $1', [declarationId])
      await world.cleanup()
    }
  }, 120_000)

  it('computes declared seconds exactly for a tenth-hour duty string', async () => {
    const world = await seedReportingWorld()
    const declarationId = fixtureId('P8DAILYDUTY', 1)
    try {
      await seedReportingFixedTemplate('roster_variance')
      // Leave the department with ONLY the tenth-hour duty, so the float error cannot be absorbed by
      // an integer row's addition: 1 × 8.3 × 3600 × 31 s = 926,280.0000000001, not an integer.
      await ownerPool().query(
        'DELETE FROM client_roster_declaration WHERE department_id = $1 AND period = $2',
        [world.org.openDepartmentId, PERIOD],
      )
      await ownerPool().query(
        `INSERT INTO client_roster_declaration
           (id, commercial_contract_id, department_id, period, declared_shift_code, duty_string,
            declared_headcount, raw_source, mapped_pattern_id, import_batch_ref, imported_by)
         VALUES ($1, $2, $3, $4, 'D8.3', '8.3*1', 1, '{"synthetic":true}', NULL, 'P8-ROSTER-DUTY', $5)`,
        [declarationId, world.org.commercialContractId, world.org.openDepartmentId, PERIOD, world.actorId],
      )
      const ctx = reportingContext(world.actorId, world.org.legalEntityId)
      const result = await createFixedReportRegistry().run('roster_variance', { period: PERIOD }, ctx)
      const row = result.rows.find((candidate) => candidate.department_id === world.org.openDepartmentId)
      expect(row).toBeDefined()
      // 1 × "8.3*1" = 29,880 s/day over 31 days.
      expect(row?.declared_seconds).toBe(926_280)
      expect(Number.isInteger(row?.declared_seconds)).toBe(true)
      expect(row?.declared_hours).toBe('257.3')
    } finally {
      await ownerPool().query('DELETE FROM client_roster_declaration WHERE id = $1', [declarationId])
      await world.cleanup()
    }
  }, 120_000)
})
