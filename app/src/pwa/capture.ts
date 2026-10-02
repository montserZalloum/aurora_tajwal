import { syncCommandSchema } from '@tajwal/contracts'
import type { SuggestedSegment, SyncCommandInput, SyncReferenceSliceResponse } from '@tajwal/contracts'
import {
  draftOfSuggestion,
  isDraftComplete,
  toSegmentInputs,
  type SegmentDraft,
} from '../pages/attendance/segment-rows'

/**
 * From what T-10 shows to what the outbox holds — the ONE place a capture becomes commands.
 *
 * REWRITTEN for PD-673 R1 (study §20, T-10). What changed, and why it is not cosmetic:
 *
 *   · THE OUTBOX SENDS SEGMENTS, NEVER SECONDS. The queued payload IS the online request body
 *     (`syncCommandSchema`'s `payload: manualEntrySyncSchema`), so a capture replayed from
 *     IndexedDB now carries the same `HH:mm` pairs `POST /attendance/manual` carries. The old
 *     build went through `Hours.fromDecimalHours(text)` and sent `{ seconds }` — which meant a
 *     man who clocked in at 06:00 and out at 14:00 on a tablet in a basement with no signal was
 *     recorded offline as «8.0» and only ever re-validated as a NUMBER on replay. The tablet
 *     was the one client that could not say WHEN.
 *   · `accepted_suggestion` is true ONLY when the slice was fresh AND the clocks are still
 *     exactly the roster's proposal, PAIR FOR PAIR. The old rule compared one number; the new
 *     one compares the whole set, so a supervisor who added a second period beside the
 *     accepted first half is not claiming the roster proposed the whole day (D2: the origin
 *     hangs off this flag).
 *   · A row with no complete pair produces NO command — a rest day left alone, a greyed stale
 *     proposal nobody touched. A half-typed pair is not a claim yet.
 *   · `suggested_seconds` is sent as `null` on this path. The segment pair is what the replay
 *     re-walks against; carrying a seconds figure beside it would be the second statement of
 *     one number that `sync.ts`'s own comment refuses.
 *   · one `sheet_sign` LAST, after every entry — a sign that overtook its entries would lock a
 *     sheet against its own contents (`sync.ts:538-540`).
 *   · every command gets its own fresh `idempotency_key` from `newKey()` and the same
 *     `captured_at`; every command is parsed by `syncCommandSchema` before it is enqueued.
 *   · never throws on a stale slice — degrade, never refuse.
 */

export type CaptureRowInput = {
  employment_contract_id: string
  /**
   * THE ROW'S OWN CLOCKS — what the supervisor typed or accepted on the tablet, as `HH:mm`
   * pairs. `null`/empty means nothing was recorded for this row.
   */
  segments: readonly SegmentDraft[] | null
  /** What the slice SHOWED for this (contract, date) as segments, or null when it proposed none. */
  suggested_segments: readonly SuggestedSegment[] | null
}

export type BuildCaptureInput = {
  slice: Pick<SyncReferenceSliceResponse, 'reference_slice_id'>
  department_id: string
  sheet_date: string
  rows: readonly CaptureRowInput[]
  /** The device clock at sign-off — one instant for the whole sheet. */
  captured_at: string
  /** `sliceVerdict(...).stale` at sign-off. */
  stale: boolean
  signed_by: string | null
  note: string | null
  reasonCodeId?: string | null
  reasonNote?: string | null
  reasonRequiresNote?: boolean
  /** A ULID factory (`ulid()`); injected so a test can pin the keys. */
  newKey: () => string
}

export function buildCaptureCommands(input: BuildCaptureInput): SyncCommandInput[] {
  const commands: SyncCommandInput[] = []
  for (const row of input.rows) {
    const segments = (row.segments ?? []).filter(isDraftComplete)
    // A row with no complete pair produces NO command: a rest day left alone, a stale
    // suggestion the supervisor did not accept. It is not silently dropped WITH a claim
    // attached — it was never written, so the replay has nothing to re-validate.
    if (segments.length === 0) continue
    const wire = toSegmentInputs(segments)
    const suggested = row.suggested_segments ?? null
    const untouched =
      segments.length === suggested?.length &&
      segments.every((draft, i) => {
        const proposed = suggested?.[i]
        if (!proposed) return false
        const asDraft = draftOfSuggestion(proposed)
        return draft.in_at === asDraft.in_at && draft.out_at === asDraft.out_at
      })
    // Stale ⇒ false regardless: the tablet's view of the roster is no longer the server's,
    // so the record is «يدوي» whatever the clocks look like.
    const accepted = !input.stale && untouched && suggested !== null
    const reasonCodeId = accepted ? null : input.reasonCodeId ?? null
    const reasonNote = accepted ? null : input.reasonNote?.trim() || null
    if (!accepted && reasonCodeId === null) throw new Error('اختر سبب إدخال الدوام')
    if (!accepted && input.reasonRequiresNote && reasonNote === null) {
      throw new Error('أضف ملاحظة لهذا السبب قبل الحفظ')
    }
    commands.push({
      idempotency_key: input.newKey(),
      kind: 'manual_entry',
      captured_at: input.captured_at,
      reference_slice_id: input.slice.reference_slice_id,
      payload: {
        contract_id: row.employment_contract_id,
        entry_date: input.sheet_date,
        segments: wire,
        accepted_suggestion: accepted,
        suggested_seconds: null,
        reason_code_id: reasonCodeId,
        note: reasonNote,
      },
    })
  }
  // One `sheet_sign`, LAST — a sign that overtook its entries would lock a sheet against its
  // own contents (sync.ts:538-540).
  commands.push({
    idempotency_key: input.newKey(),
    kind: 'sheet_sign',
    captured_at: input.captured_at,
    reference_slice_id: input.slice.reference_slice_id,
    department_id: input.department_id,
    sheet_date: input.sheet_date,
    payload: { signed_by: input.signed_by, route: [], note: input.note },
  })
  // Every command through the contract before it may be enqueued. Parsing applies the
  // schema's defaults too, so what is stored is byte-for-byte what the server will parse.
  return commands.map((command) => {
    const parsed = syncCommandSchema.safeParse(command)
    if (!parsed.success) {
      throw new Error('تعذّر تجهيز أمر المزامنة — أعد المحاولة')
    }
    return parsed.data
  })
}
