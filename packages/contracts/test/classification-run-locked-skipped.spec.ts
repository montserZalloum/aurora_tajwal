import { describe, expect, it } from 'vitest'
import {
  classificationRunRowSchema,
  runClassificationResponseSchema,
} from '../src/classification/index.js'

/**
 * Phase 4, P4-FIX-05 — `locked_skipped` on the run ROW, never on the async POST response.
 *
 * spec §2.9 (Period lock) and §4 (the run summary) require the counter; migration `0404`
 * installs the column. `classificationRunRowSchema` mirrors `classification_run` column for
 * column, so it must gain the field. `RunClassificationResponse` is correctly the strict
 * `{run_id}`: `POST /classification/run` is asynchronous and returns only the run handle —
 * progress and the summary (including `locked_skipped`) arrive on `/events`.
 */

const RUN = {
  id: 'CRUN-1',
  classification_request_id: null,
  legal_entity_id: 'LE-1',
  scope_kind: 'department',
  scope_ref: 'DEP-1',
  period: '2026-05',
  trigger_kind: 'manual',
  triggered_by: null,
  started_at: '2026-05-15T00:00:00Z',
  finished_at: null,
  status: 'running',
  rule_set_id: 'RS-1',
  error: null,
  record_count: 0,
  changed_count: 0,
  unchanged_count: 0,
  halted_count: 0,
  halts: [],
  queue_items_opened: 0,
  queue_items_closed: 0,
  locked_skipped: 0,
  client_final_skipped: 0,
}

describe('classification · classification_run row (0404)', () => {
  it('requires locked_skipped, column for column with 0404', () => {
    expect(classificationRunRowSchema.safeParse(RUN).success).toBe(true)

    const { locked_skipped: _omitted, ...without } = RUN
    const missing = classificationRunRowSchema.safeParse(without)
    expect(missing.success, 'the row contract mirrors the column — it is not optional').toBe(false)
    if (!missing.success) {
      expect(missing.error.issues.map((issue) => issue.path.join('.'))).toContain('locked_skipped')
    }
  })

  it('accepts a real count and refuses a negative one (the 0404 CHECK)', () => {
    expect(classificationRunRowSchema.safeParse({ ...RUN, locked_skipped: 12 }).success).toBe(true)
    expect(
      classificationRunRowSchema.safeParse({ ...RUN, locked_skipped: -1 }).success,
      'a negative skip count is the same defect 0404 refuses on write',
    ).toBe(false)
  })

  it('requires a non-negative client-final preserve count', () => {
    expect(classificationRunRowSchema.safeParse({ ...RUN, client_final_skipped: 2 }).success).toBe(true)
    expect(classificationRunRowSchema.safeParse({ ...RUN, client_final_skipped: -1 }).success).toBe(false)
  })
})

describe('classification · the async run response stays {run_id} (spec §4)', () => {
  it('parses the run handle and nothing else', () => {
    expect(runClassificationResponseSchema.safeParse({ run_id: 'CRUN-1' }).success).toBe(true)
    expect(Object.keys(runClassificationResponseSchema.shape)).toEqual(['run_id'])
  })

  it('rejects a locked_skipped field on the POST response', () => {
    // POST is asynchronous: the summary (with locked_skipped) is published on `/events`,
    // not returned here. A response carrying it is a contract drift, not a convenience.
    const withCounter = runClassificationResponseSchema.safeParse({
      run_id: 'CRUN-1',
      locked_skipped: 0,
    })
    expect(withCounter.success, 'the response is strict — no summary fields').toBe(false)
    if (!withCounter.success) {
      expect(withCounter.error.issues.map((issue) => issue.code)).toContain('unrecognized_keys')
    }
  })
})
