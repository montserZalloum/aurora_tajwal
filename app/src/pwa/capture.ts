import { Hours, syncCommandSchema } from '@tajwal/contracts'
import type { SecondsObject, SyncCommandInput, SyncReferenceSliceResponse } from '@tajwal/contracts'

/**
 * From what T-10 shows to what the outbox holds — the ONE place a capture becomes commands.
 *
 * IMPLEMENTED in P3-T19 (lane A). The rules the spec asserts (all sourced):
 *   · one `manual_entry` per row whose hours field HOLDS A NUMBER, as the TOTALS path —
 *     `payload.seconds = Hours.fromDecimalHours(text).toJSON()`, never `in_at`/`out_at`
 *     (PD-140: an accepted suggestion has no clock times; PD-12: the screen never invents a
 *     pair). A row with an empty field produces NO command — a rest day left alone, a stale
 *     slice's greyed suggestion the supervisor did not retype.
 *   · `accepted_suggestion` is true ONLY when the slice was fresh, the row carries a
 *     suggestion, and the field still holds exactly that number (`record.ts:293-299`,
 *     `sync.ts:317-319`). Stale ⇒ false regardless — the record is `يدوي`.
 *   · `suggested_seconds` is what the slice SHOWED for that (contract, date), fresh or stale,
 *     or null when the slice had none — the server re-walks the roster against it
 *     (`sync.ts:324-329`, `record.ts:301-306`).
 *   · `contract_id` is the CONTRACT (`SliceContract.employment_contract_id`), `entry_date` is
 *     the sheet's date, `reference_slice_id` is the slice's own id on EVERY command.
 *   · one `sheet_sign` LAST, after every entry — `department_id` + `sheet_date` (`sync.ts:511-531`),
 *     payload `{signed_by, note}`; a sign that overtook its entries would lock a sheet against
 *     its own contents (`sync.ts:538-540`).
 *   · every command gets its own fresh `idempotency_key` from `newKey()` and the same
 *     `captured_at`; a typed «0» is a recorded zero (INV-7), not a skipped row.
 *   · never throws on a stale slice — degrade, never refuse.
 */

export type CaptureRowInput = {
  employment_contract_id: string
  /** The hours field's text; `null`/empty = nothing recorded for this row. */
  hours_text: string | null
  /** What the slice showed for this (contract, date), or null when it had no suggestion. */
  suggested_seconds: SecondsObject | null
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
    const text = row.hours_text?.trim() ?? ''
    // An empty field produces NO command: a rest day left alone, a greyed stale
    // suggestion the supervisor did not retype. A typed «0» is NOT empty — INV-7
    // makes it a recorded zero, and it lands below like any other number.
    if (text === '') continue
    // The ONE permitted converter. `Hours.fromDecimalHours` refuses only non-whole seconds;
    // the day bound (0..86,400 s) is `manualEntrySchema`'s and is checked below by parsing
    // the finished command — a command the contract refuses must never reach the outbox,
    // where it would poison every future replay of the whole batch (found in review). The
    // screen guards first and shows the row; this is the last line, and it THROWS.
    const hours = Hours.fromDecimalHours(text)
    const suggested = row.suggested_seconds ?? null
    // `accepted_suggestion` is true ONLY when the slice was fresh, the row carried a
    // suggestion, and the field still holds exactly that number (whole-second equality
    // through Hours, so «9.5» and «9.50» are the same acceptance). Stale ⇒ false
    // regardless — the record is يدوي (sync.ts:317-319).
    const accepted =
      !input.stale && suggested !== null && hours.seconds === suggested.seconds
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
        // The TOTALS path: `seconds`, never `in_at`/`out_at` (PD-140, PD-12).
        seconds: hours.toJSON(),
        accepted_suggestion: accepted,
        // What the slice SHOWED, fresh or stale — the server re-walks against it
        // (sync.ts:324-329, record.ts:301-306).
        suggested_seconds: suggested,
        reason_code_id: reasonCodeId,
        note: reasonNote,
      },
    })
  }
  // One `sheet_sign`, LAST — a sign that overtook its entries would lock a sheet
  // against its own contents (sync.ts:538-540).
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
