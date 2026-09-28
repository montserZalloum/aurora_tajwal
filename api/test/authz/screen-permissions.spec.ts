import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { PERMISSIONS } from './matrix.js'

/**
 * Every screen's sidebar gate names a permission that actually exists.
 *
 * WHAT THIS IS FOR. `app/src/nav/screens.ts` gives each of the 82 screens a `permission`
 * — the code the sidebar checks before showing it. `app/test/auth-boundary.spec.tsx`
 * already asserts that every screen HAS one, and that is the whole of what was checked:
 * a screen gated on a code no role holds and no controller guards passes it exactly as
 * well as a correct one. P0-T11 wrote 74 of these before the modules they name existed,
 * and `STATUS.md`'s carried-forward list has said since phase 0 that «each phase should
 * correct its own screens' codes as the matrix grows». Nothing made that happen, because
 * nothing failed.
 *
 * Phase 2 is where it stopped being hypothetical. TEN of the twelve phase-2 screens named
 * a permission that appears nowhere in this repository — `org.holiday.manage`,
 * `rostering.shift_type.manage`, `rostering.cycle.manage`, `rostering.pattern.manage`,
 * `rostering.yearly_plan.read`, `rostering.assignment.manage`, `rostering.flip.run`,
 * `rostering.matloub.read`, `rostering.special_month.manage`,
 * `rostering.client_declaration.manage` — while the landed controllers guard
 * `rostering.holiday.read`, `.pattern.read`, `.projection.read`, `.flip.preview`,
 * `.special_period.read` and `.declaration.read`. Every one was found by a different spec
 * author writing a different screen's tests, and every one was reported and worked around
 * rather than fixed, because a page spec cannot fix `screens.ts`.
 *
 * A wrong code is not cosmetic. `can()` fails closed, so the screen is hidden from
 * EVERYBODY — including the roles the matrix grants it to — and the failure looks exactly
 * like a permissions decision somebody made on purpose.
 *
 * WHY IT READS `screens.ts` AS TEXT. The api suite cannot import from `app/src`: they are
 * separate TypeScript projects with separate tsconfigs, and `screens.ts` pulls in React,
 * `lazy()` and 82 `.tsx` components. The pairs are extracted with a regex over the source
 * instead — the same technique `app/test/r07-has-no-mutations.spec.ts` uses on the other
 * side of the boundary, and for the same reason. The extraction has its own floor below
 * (82 screens, every declared phase present), so a regex that stopped matching would fail
 * here rather than silently prove nothing.
 *
 * WHY THE UNBACKED SET IS ASSERTED EXACTLY. Screens for phases 3 and later legitimately
 * name codes that do not exist yet — their modules are not built. Listing them as «known»
 * and asserting the list EXACTLY makes this a tripwire in both directions: it fails when a
 * landed phase's code goes wrong, AND it fails when a later phase lands its permissions
 * and forgets to correct its screens. The phase-N orchestrator deletes its own block from
 * `KNOWN_UNBACKED` as part of landing phase N, and the test tells them so by name.
 */

const SCREENS_TS = fileURLToPath(new URL('../../../app/src/nav/screens.ts', import.meta.url))

/** Phases whose permission surface exists in `matrix.ts` today. */
const LANDED_PHASES = new Set(['P0', 'P1', 'P2', 'P3', 'P5'])

/**
 * Codes on screens of phases that have not been built. Asserted EXACTLY, so landing a
 * phase's permissions without correcting its screens fails here — see the header.
 *
 * Grouped by the phase that owes the correction. Do not add to this list to make a test
 * pass: a code on a LANDED phase's screen belongs in `matrix.ts` or is simply wrong.
 */
const KNOWN_UNBACKED: readonly string[] = [
  // phase 7 — billing LANDED its permission surface in P7-T04: the six B-screen codes
  // (`billing.billing_line.read`, `billing.invoice.manage`, `billing.non_labor_item.manage`,
  // `billing.profitability.read`, `billing.credit_note.manage`, and
  // `billing.amco_sheet.read` → `billing.billing_sheet.read`) are now in `matrix.ts`, and
  // B-7's `billing.quotation.view` was added there with it. The phase-7 block is deleted
  // from this list on purpose — that is the tripwire's other direction.
  // phase 8 — reporting and migration
  'payroll.opening_balance.manage',
  'reporting.exception.read',
  'reporting.report.run',
  'reporting.report_definition.manage',
]

type Screen = { id: string; permission: string; alsoPermission?: string; phase: string }

/**
 * `{ id: 'R-1', permission: '…', … phase: 'P2', … }` out of the source.
 *
 * Deliberately not a parser: the file is a single literal array written in one shape, and
 * the floors below fail loudly the day that stops being true.
 */
function screensFromSource(): Screen[] {
  const source = readFileSync(SCREENS_TS, 'utf8')
  const entries = source.matchAll(
    /\{\s*id:\s*'([^']+)',\s*permission:\s*'([^']+)',(?:\s*alsoPermission:\s*'([^']+)',)?[\s\S]*?phase:\s*'([^']+)'/g,
  )
  return [...entries].map(([, id, permission, alsoPermission, phase]) => ({
    id: id as string,
    permission: permission as string,
    alsoPermission: alsoPermission as string | undefined,
    phase: phase as string,
  }))
}

const KNOWN = new Set(PERMISSIONS as readonly string[])

describe('every screen is gated on a permission that exists', () => {
  const screens = screensFromSource()

  it('every `alsoPermission` (the OR a screen offers a second realm — N-1, PD-454) is a matrix code', () => {
    const also = screens.filter((screen) => screen.alsoPermission !== undefined)
    expect(also.map((s) => s.id), 'N-1 is the one screen with a second code today').toEqual(['N-1'])
    for (const screen of also) {
      expect(KNOWN.has(screen.alsoPermission as string), `${screen.id}'s alsoPermission ${screen.alsoPermission}`).toBe(true)
    }
  })

  it('read all 86 screens out of screens.ts — the floor under every claim below', () => {
    // Without this, a regex that matched nothing would prove every screen correct.
    // 83 → 84 in the import-template lane: the registry gains T-15 (template management).
    // 84 → 85 in R2-008 (PD-570): the registry gains A-21 «رموز الأسباب».
    // 85 → 86 in PD-581: the registry gains R-12 «استثناء تغطية مؤقت».
    expect(screens.length, 'app/src/nav/screens.ts declares 86 screens after R-12').toBe(86)
    expect(
      [...new Set(screens.map((screen) => screen.phase))].toSorted(),
      'every phase that has screens is represented. Phase 4 has none of its own, and one ' +
        'screen (A-14 approval chains) is filed «P1 / P6» — its shell lands in phase 1 and its ' +
        'behaviour in phase 6, which is why it is not in LANDED_PHASES',
    ).toEqual(['P0', 'P1', 'P1 / P6', 'P2', 'P3', 'P5', 'P6', 'P7', 'P8'])
    expect(
      screens.filter((screen) => screen.permission.length === 0),
      'a screen with an empty permission is ungated, which auth-boundary.spec.tsx also refuses',
    ).toEqual([])
  })

  it('every P0, P1, P2, P3 and P5 screen names a permission the matrix actually grants', () => {
    const landed = screens.filter((screen) => LANDED_PHASES.has(screen.phase))
    expect(landed.length, 'the five landed phases own 67 of the 86 screens — P3 added its ' +
      'eighteen (A-15, A-17, A-20, T-1…T-14 and T-15); P5 added its fifteen (A-7, E-10 and ' +
      'P-1…P-13), each corrected to a landed payroll/disbursement code in P5-T03a; R2-008 ' +
      '(PD-570) added P0’s A-21; PD-581 added P2’s R-12').toBe(67)

    // `can()` fails closed, so a code no role holds hides the screen from EVERYBODY —
    // including the roles the matrix grants it to — and the failure is indistinguishable
    // from a deliberate permissions decision.
    expect(
      landed
        .filter((screen) => !KNOWN.has(screen.permission))
        .map((screen) => `${screen.id} (${screen.phase}) → ${screen.permission}`),
      'a screen gated on a code that is in no controller and no role is a screen nobody can open',
    ).toEqual([])
  })

  it('the unbacked codes are EXACTLY the later phases’, so landing a phase forces its correction', () => {
    const unbacked = [
      ...new Set(screens.filter((screen) => !KNOWN.has(screen.permission)).map((s) => s.permission)),
    ].toSorted()

    expect(
      unbacked,
      'if this fails with FEWER codes than listed, a phase has landed its permissions: delete ' +
        'its block from KNOWN_UNBACKED and correct that phase’s screens. If it fails with MORE, ' +
        'a screen was given a code nobody implements',
    ).toEqual([...KNOWN_UNBACKED].toSorted())

    // The other direction: nothing in the landed set may be sitting in the exemption list.
    expect(
      KNOWN_UNBACKED.filter((code) => KNOWN.has(code)),
      'a code that the matrix now grants is not "unbacked" — remove it from the list',
    ).toEqual([])
  })

  it('the thirteen phase-2 screens are gated on their own module’s read codes', () => {
    const p2 = screens.filter((screen) => screen.phase === 'P2')
    expect(
      p2.map((screen) => `${screen.id} → ${screen.permission}`),
      'a READ screen is gated on the READ code even when it also writes: the sidebar answers ' +
        '«may this person open it», the API answers «may this person do that», and gating the ' +
        'menu on a write code hides the screen from everybody who may only look',
    ).toEqual([
      'A-8 → rostering.holiday.read',
      'R-1 → rostering.shift_type.read',
      'R-2 → rostering.cycle.read',
      'R-3 → rostering.pattern.read',
      'R-4 → rostering.pattern.read',
      'R-5 → rostering.assignment.read',
      'R-6 → rostering.flip.preview',
      'R-12 → rostering.coverage_exception.read',
      'R-7 → rostering.projection.read',
      'R-8 → rostering.special_period.read',
      'R-9 → rostering.declaration.read',
      'R-10 → rostering.variance.read',
      'R-11 → rostering.transition_day.read',
    ])
  })
})
