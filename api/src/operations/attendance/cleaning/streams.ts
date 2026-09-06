import type { CleaningState, PunchState } from '@tajwal/contracts'
import type pg from 'pg'
import { appPool } from '../../../platform/db/pool.js'
import { currentTx } from '../../../platform/db/tx.js'

type Queryable = Pick<pg.Pool, 'query'>

/** The request's transaction when one is open, the app pool otherwise (`resolver.ts`'s
 *  pattern) — so a read here joins whatever `inTransaction` the caller (`clean()`/`pair()`)
 *  already opened, rather than a second connection that cannot see an uncommitted batch. */
function queryable(): Queryable {
  return currentTx() ?? appPool()
}

/** One punch, as every rule in §2.5/§2.6 needs it — never the full `PunchEventRow`, which
 *  would tempt a rule into reading a column it does not own. */
export type StreamPunch = {
  id: string
  /** A full ISO instant (the driver's own `Date.toISOString()` — always UTC-suffixed, which
   *  is fine: every date derivation goes through `toBusinessDate`, never a bare slice). */
  punchedAt: string
  punchState: PunchState
  personId: string | null
  rawBadge: string
  deviceSerial: string
  sourceRowNo: number | null
  cleaningState: CleaningState
}

type StreamRow = {
  id: string
  punched_at: Date
  punch_state: PunchState
  person_id: string | null
  raw_badge: string
  device_serial: string
  source_row_no: number | null
  cleaning_state: CleaningState
}

/**
 * One batch's punches, split into the per-badge streams every §2.5/§2.6 rule runs over.
 *
 * GROUPING KEY: `raw_badge` alone — never `(device_serial, raw_badge)` and never
 * `person_id`. PD-133: 17 of the 37 July ids punch on BOTH Phosphate readers, and a
 * per-device grouping would split one man's stream in two and change every count —
 * `raw_badge` alone already merges those. Keying on `person_id` instead (preferring it when
 * non-null) was tried and reverted: PD-167 puts resolution BEFORE cleaning/pairing, so a
 * badge whose validity covers only PART of a batch resolves some of its punches and leaves
 * others `person_id IS NULL` — two different keys for one physical badge, splitting its
 * stream in two and orphaning both halves of a shift that crosses the split. PD-167 itself
 * says these rules must key on the raw stream, never on person_id — a raw device stream is
 * exactly what §2.5/§2.6 are defined over; identity is a later station's concern, not
 * station B's.
 *
 * ORDER: `punched_at ASC, source_row_no ASC NULLS LAST, id ASC` — the tie-break is
 * load-bearing. The corpus's one same-instant pair (id 32, 2026-07-21 17:15, row 650 Check
 * In / row 651 Check Out) must sort In before Out, or a shift silently becomes an orphan_out.
 */
export async function loadBatchStreams(
  batchId: string,
  opts: { keptOnly?: boolean } = {},
): Promise<Map<string, StreamPunch[]>> {
  const keptOnly = opts.keptOnly ?? false
  const { rows } = await queryable().query<StreamRow>(
    `SELECT id, punched_at, punch_state, person_id, raw_badge, device_serial,
            source_row_no, cleaning_state
       FROM punch_event
      WHERE import_batch_id = $1
        AND ($2::boolean IS NOT TRUE OR cleaning_state = 'kept')
      ORDER BY punched_at ASC, source_row_no ASC NULLS LAST, id ASC`,
    [batchId, keptOnly],
  )

  const streams = new Map<string, StreamPunch[]>()
  for (const row of rows) {
    const key = row.raw_badge
    const punch: StreamPunch = {
      id: row.id,
      punchedAt: row.punched_at.toISOString(),
      punchState: row.punch_state,
      personId: row.person_id,
      rawBadge: row.raw_badge,
      deviceSerial: row.device_serial,
      sourceRowNo: row.source_row_no,
      cleaningState: row.cleaning_state,
    }
    const list = streams.get(key)
    if (list) list.push(punch)
    else streams.set(key, [punch])
  }
  return streams
}
