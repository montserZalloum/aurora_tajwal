import { SHIFT_TYPES } from '@tajwal/seed-data'
import { appPool } from '../../../src/platform/db/pool.js'
import { siteId } from '../p1/keys.js'
import { SEED_ACTOR, shiftTypeId } from './keys.js'

/**
 * The corrected `SHIFT_TYPES` — Phosphate's morning 06:00–18:00 @ 12:00 and evening
 * 18:00–06:00 @ 18:00 — loaded into `shift_type` (spec §6, migration 0200).
 *
 * `packages/seed-data/src/roster.ts` carries the fix (only `SH-D12`'s `handover` moved
 * from `06:00`, which is the window's own start and therefore an edge that never splits,
 * to `12:00`, strictly inside the window). This loader does not repeat that judgement — it
 * derives `nominal_seconds` and `crosses_midnight` from `start`/`end` rather than trusting
 * `SHIFT_TYPES`' own `nominalHours`/`crossesMidnight`, because those two columns are what
 * migration 0200's CHECKs actually enforce (`shift_type_nominal_matches_window`,
 * `shift_type_crosses_midnight_agrees`) and a seed that copied the declared fields instead
 * of deriving them could disagree with its own database without either number being
 * visibly wrong. Every row in `SHIFT_TYPES` today agrees on both counts; this loader
 * throws the moment one does not, rather than seeding a row 0200 would refuse anyway.
 */

/** `HH:MM` → seconds since midnight. */
function secondsOfDay(time: string): number {
  const [hours, minutes] = time.split(':').map(Number)
  return (hours ?? 0) * 3600 + (minutes ?? 0) * 60
}

/** `shift_offset_seconds(start, end)` (0200), computed in TypeScript from the same rule. */
function nominalSecondsOf(start: string, end: string): number {
  const startSeconds = secondsOfDay(start)
  const endSeconds = secondsOfDay(end)
  if (startSeconds === endSeconds) return 86400
  return endSeconds > startSeconds ? endSeconds - startSeconds : endSeconds - startSeconds + 86400
}

/** `shift_type_crosses_midnight_agrees` (0200): `window_end <= window_start`. */
function crossesMidnightOf(start: string, end: string): boolean {
  return secondsOfDay(end) <= secondsOfDay(start)
}

export async function loadShiftTypes(): Promise<void> {
  const pool = appPool()

  for (const shift of SHIFT_TYPES) {
    const nominalSeconds = nominalSecondsOf(shift.start, shift.end)
    const crossesMidnight = crossesMidnightOf(shift.start, shift.end)

    if (nominalSeconds !== shift.nominalHours * 3600) {
      throw new Error(
        `seed-data SHIFT_TYPES: ${shift.code} declares nominalHours=${shift.nominalHours} but ` +
          `${shift.start}–${shift.end} derives ${nominalSeconds}s — fix packages/seed-data, not this loader`,
      )
    }
    if (crossesMidnight !== shift.crossesMidnight) {
      throw new Error(
        `seed-data SHIFT_TYPES: ${shift.code} declares crossesMidnight=${shift.crossesMidnight} but ` +
          `${shift.start}–${shift.end} derives ${crossesMidnight} — fix packages/seed-data, not this loader`,
      )
    }

    await pool.query(
      `INSERT INTO shift_type
         (id, legal_entity_id, site_id, code, name_ar, window_start, window_end,
          crosses_midnight, nominal_seconds, handover_moment, created_by)
       VALUES ($1, default_legal_entity_id(), $2, $3, $4, $5::time, $6::time, $7, $8, $9::time, $10)
       ON CONFLICT (id) DO NOTHING`,
      [
        shiftTypeId(shift.code, shift.siteId),
        shift.siteId ? siteId(shift.siteId) : null,
        shift.code,
        shift.name,
        shift.start,
        shift.end,
        crossesMidnight,
        nominalSeconds,
        shift.handover,
        SEED_ACTOR,
      ],
    )
  }
}
