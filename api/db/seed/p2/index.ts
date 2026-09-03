import { loadAssignments } from './assignments.js'
import { loadCalendar, loadSpecialPeriods } from './calendar.js'
import { loadCycles } from './cycles.js'
import { loadDeclarations } from './declarations.js'
import { loadPatterns } from './patterns.js'
import { loadShiftTypes } from './shift-types.js'

/**
 * `pnpm db:seed`, phase-2 half — the rosters, the calendar and the flips (spec §6).
 *
 * It runs LAST, after `seedPhase1()`, because every one of the twelve tables it fills
 * points at `site`, `department`, `person`, `employment_contract` or
 * `commercial_contract`. `gates/p2/seed-idempotent.spec.ts` calls `seedAll()` and not this
 * function, on purpose: a rostering load that exists but is never reached from
 * `pnpm db:seed` leaves the demo database empty, and the spec has to be able to see that.
 *
 * THE ORDER IS A DEPENDENCY ORDER, not a preference:
 *
 *   1. shift types      — a cycle's `shift_sequence` names them by id.
 *   2. cycles           — a generated pattern names the cycle it came from.
 *   3. the CALENDAR     — before the patterns, and this is the one that is easy to get
 *                         wrong. Spec §2.1's generator APPLIES the holiday calendar as it
 *                         generates (P2-T04b), and `holiday.service.ts` converts pattern
 *                         days when a holiday is CREATED. Both mechanisms exist, so either
 *                         order produces the right database — but only one of them
 *                         produces it for a reason. The calendar comes first here so the
 *                         generated plan is right on its first pass rather than repaired
 *                         by a later event, and PD-66 means nothing in the corpus fixture
 *                         could ever tell the two apart: a holiday moves a day's `kind` and
 *                         leaves its `seconds` alone, so every monthly total is correct
 *                         either way and every public holiday would simply be missing.
 *   4. patterns         — the eight Phosphate yearly plans through the GENERATOR, their
 *                         twelve 2026 monthly slices through the SLICER, the authored
 *                         patterns for every other site's departments, the two personal
 *                         patterns (`KK/ناجح`, `F/طاعي`, case B4) and the `A3 ≡ A1`
 *                         duplicate pair the dedup finder is for.
 *   5. special periods  — the SECOND half of `calendar.ts`, and a separate step because a
 *                         window names a `roster_pattern_id` and its س7 flag is decided by
 *                         that pattern's own day length: it cannot be written before step 4
 *                         has created the patterns, and it must not be written after step 6
 *                         either, because `refreshRosteringProjection` runs inside the
 *                         flip's transaction and would compute a المطلوب the window has not
 *                         been applied to yet.
 *   6. assignments      — one open-ended segment per seed contract from its hire date, and
 *                         ~30 % gaining a second from 2026-06-16 THROUGH THE FLIP SERVICE.
 *   7. declarations     — what the client says it is buying, beside what it employs.
 *
 * Idempotent means IDENTICAL, not merely non-duplicating: `pnpm db:seed` twice leaves the
 * same rows with the same ids, and so does `pnpm db:reset && pnpm db:seed`. Nothing here
 * calls `ulid()`; every id comes from `p2/keys.ts`, and the two write paths that mint their
 * own — the generator and the flip confirm — are handed `seedRowIds` through the
 * `RowIdSource` seam (PD-100).
 *
 * TWO PARAMETER SETS SHIP `unconfirmed` and both are the customer's to settle: the whole
 * 2026 holiday calendar («أنا ما حدّدت العطل بالسنة», third meeting §9) and every
 * special-period window on a pattern length outside 12 h → 9 h and 8 h → 6 h (س7).
 */
export async function seedPhase2(): Promise<void> {
  await loadShiftTypes()
  await loadCycles()
  await loadCalendar()
  await loadPatterns()
  await loadSpecialPeriods()
  await loadAssignments()
  await loadDeclarations()
}
