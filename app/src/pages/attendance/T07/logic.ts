import type {
  ResolutionKind,
  ResolutionRef,
  ReviewQueueItemDetail,
} from '../../../api/queues'

/**
 * T-7's pure logic, lifted out of `../T07ReviewQueues.tsx` so the resolve dispatch
 * and the derived figures are testable without a DOM. NOTHING here imports React or
 * calls a hook: these functions decide, the page executes (mutations, modals, flash).
 * Every decision order and every Arabic string is byte-identical to the code that
 * lived in the page — the DOM-level specs (`app/test/pages/t07*.spec.tsx`) are the
 * proof nothing moved semantically.
 */

/** `evidence` is detector-written and deliberately open (queue.ts:241) — rendered
 *  verbatim, never summed and never filtered on. */
export function evidenceText(value: unknown): string {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value)
}

/** The defer modal's «حتى» default: tomorrow at the same clock time, in the local
 *  `datetime-local` shape. Called from the open handler, never in the render path. */
export function defaultDeferUntil(nowMs: number): string {
  const t = new Date(nowMs + 24 * 60 * 60 * 1000)
  const p = (v: number) => String(v).padStart(2, '0')
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}T${p(t.getHours())}:${p(t.getMinutes())}`
}

// ── the resolve click's dispatch ─────────────────────────────────────────────

/**
 * What one admissible-resolution click should do — decided here, executed by the
 * page: `post` resolves now (`postResolve` with the ref); `need-choice` is the
 * must-pick refusal for a priced pick; `ask-ref` opens the inline ref form for its
 * one required key.
 */
export type ResolveAction =
  | { kind: 'post'; ref: ResolutionRef | null }
  | { kind: 'need-choice'; message: string }
  | { kind: 'ask-ref'; field: string }

/** A judgement (null ref field) resolves outright; a priced pick uses the candidate
 *  the operator already chose (the must-pick guard survives); anything else opens
 *  the inline ref form. */
export function resolveAction(
  item: ReviewQueueItemDetail,
  rk: ResolutionKind,
  pickedCandidate: string | undefined,
): ResolveAction {
  const refField = item.resolution_ref_field[rk]
  if (refField === null) return { kind: 'post', ref: null }
  if (refField === 'candidate_key') {
    if (!pickedCandidate) {
      return { kind: 'need-choice', message: 'اختر أحد الاحتسابين المُسعّرين أولاً' }
    }
    return { kind: 'post', ref: { candidate_key: pickedCandidate } }
  }
  return { kind: 'ask-ref', field: refField }
}

// ── the derived figures ──────────────────────────────────────────────────────

/** The «متبقٍ N س» window: a CLOCK delta against `due_at` — not money arithmetic —
 *  whole hours (INV-5's `/3600` ban is about `age`, which stays seconds). */
export function remainingHours(dueAt: string, nowMs: number): number {
  return Math.max(0, Math.floor((new Date(dueAt).getTime() - nowMs) / 3_600_000))
}

/** A 422 `InadmissibleResolutionDetails` carries the admissible list (queue.ts:449-456) —
 *  the refusal names what the caller may pick instead. */
export function admissibleFromDetails(details: unknown): string[] {
  const raw = (details as Record<string, unknown> | null | undefined)?.admissible
  return Array.isArray(raw) ? raw.filter((k): k is string => typeof k === 'string') : []
}
