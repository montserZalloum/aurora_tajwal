import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { PERMISSIONS } from './matrix.js'

/**
 * Every screen's sidebar gate names a permission that actually exists.
 *
 * WHAT THIS IS FOR. `app/src/nav/screens.ts` gives each of the 81 screens a `permission`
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
 * `lazy()` and 81 `.tsx` components. The pairs are extracted with a regex over the source
 * instead — the same technique `app/test/r07-has-no-mutations.spec.ts` uses on the other
 * side of the boundary, and for the same reason. The extraction has its own floor below
 * (81 screens, every declared phase present), so a regex that stopped matching would fail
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
const LANDED_PHASES = new Set(['P0', 'P1', 'P2'])

/**
 * Codes on screens of phases that have not been built. Asserted EXACTLY, so landing a
 * phase's permissions without correcting its screens fails here — see the header.
 *
 * Grouped by the phase that owes the correction. Do not add to this list to make a test
 * pass: a code on a LANDED phase's screen belongs in `matrix.ts` or is simply wrong.
 */
const KNOWN_UNBACKED: readonly string[] = [
  // phase 3 — attendance
  'attendance.adjustment.create',
  'attendance.attendance_record.manage',
  'attendance.attendance_record.read',
  'attendance.device.manage',
  'attendance.device_health.read',
  'attendance.import.run',
  'attendance.ot_authorisation.manage',
  'attendance.punch.manage',
  'attendance.queue.manage',
  'attendance.roster_mismatch.read',
  'attendance.signed_sheet.read',
  'attendance.sync_status.read',
  'attendance.travel_matrix.manage',
  // phase 5 — payroll (A-7 «أنواع الإجازات» is P5’s too)
  'disbursement.payment_instruction.manage',
  'org.leave_type.manage',
  'payroll.advance.manage',
  'payroll.cycle.read',
  'payroll.end_of_service.manage',
  'payroll.free_date_cycle.manage',
  'payroll.leave.manage',
  'payroll.payroll_run.read',
  'payroll.payroll_run.run',
  'payroll.payslip.read',
  'payroll.period_close.manage',
  'payroll.settlement.manage',
  'payroll.settlement_assembly.manage',
  'payroll.social_security.read',
  'payroll.transfer.manage',
  // phase 6 — workflow and portals
  'portals.client_daily_sheet.approve',
  'portals.client_monthly_sheet.approve',
  'portals.employee_portal.read',
  'portals.notification.read',
  'workflow.approval_chain.manage',
  'workflow.queue_sla.manage',
  // phase 7 — billing
  'billing.amco_sheet.read',
  'billing.billing_line.read',
  'billing.credit_note.manage',
  'billing.invoice.manage',
  'billing.non_labor_item.manage',
  'billing.profitability.read',
  // phase 8 — reporting and migration
  'payroll.opening_balance.manage',
  'reporting.exception.read',
  'reporting.report.run',
  'reporting.report_definition.manage',
]

type Screen = { id: string; permission: string; phase: string }

/**
 * `{ id: 'R-1', permission: '…', … phase: 'P2', … }` out of the source.
 *
 * Deliberately not a parser: the file is a single literal array written in one shape, and
 * the floors below fail loudly the day that stops being true.
 */
function screensFromSource(): Screen[] {
  const source = readFileSync(SCREENS_TS, 'utf8')
  const entries = source.matchAll(
    /\{\s*id:\s*'([^']+)',\s*permission:\s*'([^']+)',[\s\S]*?phase:\s*'([^']+)'/g,
  )
  return [...entries].map(([, id, permission, phase]) => ({
    id: id as string,
    permission: permission as string,
    phase: phase as string,
  }))
}

const KNOWN = new Set(PERMISSIONS as readonly string[])

describe('every screen is gated on a permission that exists', () => {
  const screens = screensFromSource()

  it('read all 81 screens out of screens.ts — the floor under every claim below', () => {
    // Without this, a regex that matched nothing would prove every screen correct.
    expect(screens.length, 'app/src/nav/screens.ts declares 81 screens (auth-boundary.spec.tsx)').toBe(81)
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

  it('every P0, P1 and P2 screen names a permission the matrix actually grants', () => {
    const landed = screens.filter((screen) => LANDED_PHASES.has(screen.phase))
    expect(landed.length, 'the three landed phases own 32 of the 81 screens').toBe(32)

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

  it('the twelve phase-2 screens are gated on their own module’s read codes', () => {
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
      'R-7 → rostering.projection.read',
      'R-8 → rostering.special_period.read',
      'R-9 → rostering.declaration.read',
      'R-10 → rostering.variance.read',
      'R-11 → rostering.transition_day.read',
    ])
  })
})
