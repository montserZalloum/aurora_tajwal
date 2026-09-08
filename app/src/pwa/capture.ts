import type { SecondsObject, SyncCommandInput, SyncReferenceSliceResponse } from '@tajwal/contracts'

/**
 * From what T-10 shows to what the outbox holds — the ONE place a capture becomes commands.
 *
 * OWED BY P3-T19 (lane A). The contract is fixed here so `app/test/pwa/degrade-not-refuse.spec.ts`
 * has a shape to be red against; the body is the lane's.
 *
 * The rules the spec asserts (all sourced):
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
  /** A ULID factory (`ulid()`); injected so a test can pin the keys. */
  newKey: () => string
}

export function buildCaptureCommands(_input: BuildCaptureInput): SyncCommandInput[] {
  throw new Error('buildCaptureCommands is owed by P3-T19 (lane A) — app/src/pwa/capture.ts')
}
