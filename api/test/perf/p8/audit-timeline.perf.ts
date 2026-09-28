import { beforeAll, describe, expect, it } from 'vitest'
import { createFixedReportRegistry } from '../../../src/surfaces/reporting/index.js'
import { reportingContext } from '../../fixtures/p8/reporting-world.js'
import { ownerPool } from '../../setup.js'
import { ensurePerfActor, ensurePerfCatalog, seedAuditCohort, type AuditCohort } from './seed-p8.js'

/**
 * P8 gate §4 / spec §7 — `Audit timeline, one person | three years, cold partitions | < 1 s`.
 *
 * A synthetic three-year audit timeline for ONE person (3,000 events; anything before the
 * 2025-09 partition falls in `audit_event_default`), read through the fixed runner the
 * RP-4 endpoint calls. The full set is paginated at the runner's 500-row page.
 */

const EVENTS = 3_000
const BUDGET_MS = 1_000

describe(`phase-8 gate §4 · audit timeline, one person over three years (< ${BUDGET_MS / 1000} s)`, () => {
  let cohort: AuditCohort
  let actorId: string

  beforeAll(async () => {
    await ensurePerfCatalog()
    actorId = await ensurePerfActor('P8AT')
    cohort = await seedAuditCohort('P8AT', EVENTS)
  }, 900_000)

  it(`reads one person's three-year timeline in under ${BUDGET_MS} ms`, async () => {
    const ctx = reportingContext(actorId, cohort.org.legalEntityId)
    const registry = createFixedReportRegistry()
    // The gate dataset is a three-year timeline with the cold partitions included. The
    // fixture seeds 2023-09 → 2026-09; everything before the migration window (2025-09)
    // lands in `audit_event_default`, so the read genuinely crosses a cold partition.
    const { rows: span } = await ownerPool().query<{ total: string; cold: string }>(
      `SELECT (SELECT count(*) FROM audit_event WHERE entity_type = 'person' AND entity_id = $1)::text AS total,
              (SELECT count(*) FROM audit_event_default WHERE entity_type = 'person' AND entity_id = $1)::text AS cold`,
      [cohort.personId],
    )
    const started = performance.now()
    const result = await registry.run('audit_timeline', { entity_id: cohort.personId }, ctx)
    const elapsed = performance.now() - started

    console.log(`audit timeline: ${elapsed.toFixed(0)} ms for ${result.total_row_count} events of one person (${span[0]?.cold} in the cold default partition)`)

    expect(cohort.events).toBe(EVENTS)
    expect(span[0]?.total, 'three-year audit span for the person').toBe(String(EVENTS))
    expect(Number(span[0]?.cold), 'the timeline crosses a cold partition').toBeGreaterThan(0)
    expect(result.total_row_count).toBe(EVENTS)
    expect(result.rows).toHaveLength(EVENTS)
    expect(elapsed).toBeLessThan(BUDGET_MS)
  }, 600_000)
})
