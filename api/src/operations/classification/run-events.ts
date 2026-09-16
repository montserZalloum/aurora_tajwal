import type { ClassificationRunRow } from '@tajwal/contracts'
import { publishEvent } from '../../platform/sse.js'

/**
 * P4-FIX-12b — the ONE place a classification run's progress is published on the
 * phase-0 `/events` transport (spec §4).
 *
 * Two producers report the same lifecycle: `POST /classification/run`
 * (`classification.controller.ts`) and the rule-activation hook
 * (`classification.module.ts`). Inlining `publishEvent({ type: 'classification.run.started'
 * … })` in both would let the two payload shapes drift, and the endpoint's consumers read
 * `scope_kind`/`scope_ref`/`period` on the start and `run_id`/`summary` on the completion —
 * a drift there is a silently broken progress bar, not a compile error. So both callers go
 * through this function, and the payload shape lives once.
 *
 * It is deliberately transport-only: no transaction, no reply, no throwing path for a
 * subscriber that is absent (the bus drops an event nobody is listening for).
 */
export type ClassificationRunProgress =
  /** Published before the runner executes, so a subscriber still sees progress on a halt. */
  | { phase: 'started'; scopeKind: string; scopeRef: string; period: string }
  /** Published after the run row is persisted, carrying the row the summary is read from. */
  | { phase: 'completed'; runId: string; summary: ClassificationRunRow }

export function publishClassificationRunEvent(progress: ClassificationRunProgress): void {
  if (progress.phase === 'started') {
    publishEvent({
      type: 'classification.run.started',
      scope_kind: progress.scopeKind,
      scope_ref: progress.scopeRef,
      period: progress.period,
    })
    return
  }

  publishEvent({
    type: 'classification.run.completed',
    run_id: progress.runId,
    summary: progress.summary,
  })
}
