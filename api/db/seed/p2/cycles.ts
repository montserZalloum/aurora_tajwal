import { appPool } from '../../../src/platform/db/pool.js'
import { siteId } from '../p1/keys.js'
import { PHOSPHATE_ANCHOR, PHOSPHATE_BOUNDARY_DAY, SEED_ACTOR, cycleId, shiftTypeId } from './keys.js'

/**
 * The three Phosphate cycles (fixed morning, fixed evening, flipping) and every other
 * site's, into `cycle_definition` (spec §6, migration 0200).
 *
 * THE THREE PHOSPHATE CYCLES are gated by `seed-phosphate-plan-matches-fixture.spec.ts`
 * and `seed-idempotent.spec.ts`: one site (`JPMC`), scope_department_id NULL (the crews
 * span departments — the eight yearly plans must share one scope), anchored 2026-01-04
 * (PD-58), boundary Sunday (PD-59), on the corrected shift types `loadShiftTypes()` just
 * wrote. PD-60: there is no `flipping` flag — the flipping cycle is the sequence that
 * names two work shifts, and `patterns.ts`'s three `generateFromCycle()` calls read these
 * ids back through `cycleId()`, never by re-deriving them.
 *
 * EVERY OTHER CYCLE below is best-effort against spec §6 and case group B, and is NOT
 * gated by either test file this task answers to. Two of the six named there could not be
 * built at all: GAS1/GAS2 (mirrored 13×12/12×12) and Golden S1/S2 (16-hour guards) need a
 * 12-hour shift type scoped to GAS and a 16-hour shift type respectively, and
 * `packages/seed-data/src/roster.ts` SHIFT_TYPES carries neither — this task's brief
 * permits changing exactly `SH-D12`'s and `SH-N12`'s `handover`, nothing else in that
 * array, so inventing one here would be exactly the "cycle that satisfies the constraint
 * but not the corpus" the brief says to report instead of seeding. REPORTED, not built:
 * a GAS-scoped 12h shift type and a 16h shift type (any site) are P2-T11-2's or a later
 * task's to add to the catalogue before these two can be seeded for real.
 *
 * What COULD be built from the existing seven `SHIFT_TYPES`:
 *   - Cementra 6×1 on the catalogue `SH-D8` (8h, site_id NULL — "usable by every site").
 *   - Shutdown 7×0 on `SH-D10` (10h). Spec §6 calls this "a declared 12-hour day" (BR-20);
 *     `cycle_definition` has no column for a DECLARED length distinct from the shift it
 *     actually runs, and no 12h shift type is scoped to `SHD` in the seed-data catalogue,
 *     so this cycle runs the real 10h shift and the "declared 12h" half of BR-20 is
 *     REPORTED as unmet — it most likely belongs on `client_roster_declaration`
 *     (P2-T11-2's table) rather than here.
 *   - JPMC's six rest-day-diversity cycles (`B8`) on the catalogue `SH-D8`: `K` (no rest),
 *     `M1` (Friday+Saturday off) and `M2`…`M5` (one non-Friday rest day each, Monday
 *     through Thursday). None of these declares `boundary_day`: 0200's
 *     `cycle_boundaries_aligned` CHECK requires every segment to start on a multiple of 7
 *     when `boundary_day` is set, which a 5-and-2 or 1-and-1-and-5 split cannot satisfy —
 *     these are single-week cycles with no handover to protect, so the boundary claim
 *     buys nothing and NULL is correct, not a shortcut. The anchor is still the same
 *     Sunday as Phosphate's so the rest days land on the calendar weekdays their names
 *     claim (M1's block starts a Sunday five days before Friday); nothing in 0200 checks
 *     that when `boundary_day` is NULL, so it is a courtesy to the data, not an
 *     enforced fact.
 */

type Segment = { shift: [code: string, site: string | null] | null; days: number }

type CycleSpec = {
  site: string
  code: string
  nameAr: string
  cycleLengthDays: number
  boundaryDay: number | null
  anchorDate: string
  sequence: readonly Segment[]
}

const D8: [string, string | null] = ['SH-D8', null]
const D10_SHD: [string, string | null] = ['SH-D10', 'SHD']
const D12_JPMC: [string, string | null] = ['SH-D12', 'JPMC']
const N12_JPMC: [string, string | null] = ['SH-N12', 'JPMC']

function rest(days: number): Segment {
  return { shift: null, days }
}
function work(shift: [string, string | null], days: number): Segment {
  return { shift, days }
}

/** PD-58/PD-59, restated: every boundary-aligned cycle in this file shares one Sunday. */
const SUNDAY_ANCHOR = PHOSPHATE_ANCHOR

const CYCLES: readonly CycleSpec[] = [
  // ---------------------------------------------------------------- Phosphate (JPMC)
  {
    site: 'JPMC',
    code: 'fixed_morning',
    nameAr: 'دورة الفوسفات — صباحي ثابت',
    cycleLengthDays: 14,
    boundaryDay: PHOSPHATE_BOUNDARY_DAY,
    anchorDate: PHOSPHATE_ANCHOR,
    sequence: [work(D12_JPMC, 7), rest(7)],
  },
  {
    site: 'JPMC',
    code: 'fixed_evening',
    nameAr: 'دورة الفوسفات — ليلي ثابت',
    cycleLengthDays: 14,
    boundaryDay: PHOSPHATE_BOUNDARY_DAY,
    anchorDate: PHOSPHATE_ANCHOR,
    sequence: [work(N12_JPMC, 7), rest(7)],
  },
  {
    site: 'JPMC',
    code: 'flipping',
    nameAr: 'دورة الفوسفات — قلب صباحي/ليلي',
    cycleLengthDays: 28,
    boundaryDay: PHOSPHATE_BOUNDARY_DAY,
    anchorDate: PHOSPHATE_ANCHOR,
    sequence: [work(D12_JPMC, 7), rest(7), work(N12_JPMC, 7), rest(7)],
  },

  // ------------------------------------------------------------- everybody else
  {
    site: 'CEM',
    code: 'CEM-6X1',
    nameAr: 'سمنترا — ستة وواحد',
    cycleLengthDays: 7,
    boundaryDay: null, // 6+1 does not start its rest segment on a multiple of 7
    anchorDate: '2026-01-01',
    sequence: [work(D8, 6), rest(1)],
  },
  {
    site: 'SHD',
    code: 'SHD-7X0',
    nameAr: 'الشت داون — مستمر سبعة أيام',
    cycleLengthDays: 7,
    boundaryDay: PHOSPHATE_BOUNDARY_DAY, // one segment covering the whole cycle: trivially aligned
    anchorDate: SUNDAY_ANCHOR,
    sequence: [work(D10_SHD, 7)],
  },
  {
    site: 'JPMC',
    code: 'JPMC-K',
    nameAr: 'الفوسفات — K بلا راحة',
    cycleLengthDays: 7,
    boundaryDay: null,
    anchorDate: SUNDAY_ANCHOR,
    sequence: [work(D8, 7)],
  },
  {
    site: 'JPMC',
    code: 'JPMC-M1',
    nameAr: 'الفوسفات — M1 (جمعة وسبت)',
    cycleLengthDays: 7,
    boundaryDay: null,
    anchorDate: SUNDAY_ANCHOR, // index 0 = Sunday, so index 5-6 land on Friday+Saturday
    sequence: [work(D8, 5), rest(2)],
  },
  {
    site: 'JPMC',
    code: 'JPMC-M2',
    nameAr: 'الفوسفات — M2 (الاثنين راحة)',
    cycleLengthDays: 7,
    boundaryDay: null,
    anchorDate: SUNDAY_ANCHOR,
    sequence: [work(D8, 1), rest(1), work(D8, 5)],
  },
  {
    site: 'JPMC',
    code: 'JPMC-M3',
    nameAr: 'الفوسفات — M3 (الثلاثاء راحة)',
    cycleLengthDays: 7,
    boundaryDay: null,
    anchorDate: SUNDAY_ANCHOR,
    sequence: [work(D8, 2), rest(1), work(D8, 4)],
  },
  {
    site: 'JPMC',
    code: 'JPMC-M4',
    nameAr: 'الفوسفات — M4 (الأربعاء راحة)',
    cycleLengthDays: 7,
    boundaryDay: null,
    anchorDate: SUNDAY_ANCHOR,
    sequence: [work(D8, 3), rest(1), work(D8, 3)],
  },
  {
    site: 'JPMC',
    code: 'JPMC-M5',
    nameAr: 'الفوسفات — M5 (الخميس راحة)',
    cycleLengthDays: 7,
    boundaryDay: null,
    anchorDate: SUNDAY_ANCHOR,
    sequence: [work(D8, 4), rest(1), work(D8, 2)],
  },
]

function sequenceJson(sequence: readonly Segment[]): string {
  return JSON.stringify(
    sequence.map((segment) => ({
      shift_type_id: segment.shift ? shiftTypeId(segment.shift[0], segment.shift[1]) : null,
      days: segment.days,
    })),
  )
}

export async function loadCycles(): Promise<void> {
  const pool = appPool()

  for (const cycle of CYCLES) {
    await pool.query(
      `INSERT INTO cycle_definition
         (id, legal_entity_id, scope_site_id, scope_department_id, code, name_ar,
          cycle_length_days, boundary_day, anchor_date, shift_sequence, transition_day_rule,
          created_by)
       VALUES ($1, default_legal_entity_id(), $2, NULL, $3, $4, $5, $6, $7::date, $8::jsonb,
               'split_at_handover', $9)
       ON CONFLICT (id) DO NOTHING`,
      [
        cycleId(cycle.site, cycle.code),
        siteId(cycle.site),
        cycle.code,
        cycle.nameAr,
        cycle.cycleLengthDays,
        cycle.boundaryDay,
        cycle.anchorDate,
        sequenceJson(cycle.sequence),
        SEED_ACTOR,
      ],
    )
  }
}
