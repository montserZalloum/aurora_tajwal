import {
  SCOPE_LEVELS,
  otAuthorizationParameters,
  type CoverageSubject,
  type OvertimePolicyResolution,
} from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import { createOvertimeCoverageReader } from '../../../src/operations/attendance/index.js'
import { templateId } from '../../../db/seed/templates.js'
import { target } from '../../fixtures/p0/index.js'
import { seedContractFixture } from '../../fixtures/p1/index.js'
import {
  seedAttendanceRecordFixture,
  seedAttendanceRuleLayer,
  supersedeActiveSystemRuleSetFixture,
  withAttendanceSettings,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `gate.md`:65 — the row this file shares with `authorisation-document-required.spec.ts`
 * (landed) and `per-department-policy.spec.ts`: *"(see INV-21); department A `required`, B
 * `required_above_threshold(2 h)`, C `not_required` resolve as configured … with
 * `ot_authorization_gate_from = 2026-09-01`, a July record resolves `not_required` with
 * trace reason `pre_gate_date`, a September one `required`."* This file owns the LAST clause
 * only — the gate date itself (FR-ATT-6, third meeting §5.1, PD-13) — never the per-department
 * three-way split (`required` / `required_above_threshold` / `not_required`), which is
 * `per-department-policy.spec.ts`'s territory, and never the document requirement, which
 * `authorisation-document-required.spec.ts` already covers end-to-end.
 *
 * ## THE DATE IN `gate.md`'s ROW IS WRONG, AND THE CORRECTION IS THE POINT OF THIS FILE
 *
 * `gate.md` §2a corrects its own §2 row **in place, beside it, not over it** (`gate.md:108`,
 * no PD number attached there) and `DECISIONS.md:288` (PD-125) rules the same correction:
 * `legal_entity.ot_authorization_gate_from` is seeded **`2026-08-01`**, not §2's
 * `2026-09-01`. `CURRENT_PERIOD` is آب (August) 2026 — the seeded month, every punch, every
 * pair and every record live there, and T-1 opens on it. A gate on 1 September makes **every
 * day the demo has data pre-gate**, so FR-ATT-6 is switched off precisely where it would be
 * seen, and the eight seeded authorisations (`seed-idempotent.spec.ts:411-421`) demonstrate a
 * control that is inert for all of them — step 1 of `seedPhase3()`
 * (`api/db/seed/p3/index.ts:63-64`, `loadAttendanceSettings()` first) disabling what step 9
 * seeds. The row's own two examples both still hold under the corrected date — July is still
 * before the gate and September still after it — so this file is written against
 * `2026-08-01` for both the date it configures and the date it asserts against, never against
 * the stale `2026-09-01` `gate.md` §2 still prints.
 *
 * **So this file needs THREE dates, not two.** July (before the gate → `not_required`,
 * reason `pre_gate_date`) and September (after → `required`) are `gate.md`'s own two
 * examples and both are kept. The third — an **August** record, ON or after the gate — is
 * the case the old `2026-09-01` date silently removed: it is the exact month the seeded
 * estate lives in, and it is the boundary that proves the comparison is `entry_date <
 * ot_authorization_gate_from` (spec.md:394, strict `<`), not `<=` — an entry dated exactly on
 * the gate is NOT exempt.
 *
 * ## THE TRACE REASON IS THE ASSERTION, NOT THE OUTCOME
 *
 * `not_required` has at least two causes: a department whose `ot_authorization` rule is
 * itself configured `not_required` (`per-department-policy.spec.ts`'s subject — spec.md:392,
 * `spec.md:421`) and a record dated before the gate (this file's subject — spec.md:394). An
 * implementation that returned `not_required` for the wrong one of those two reasons would
 * pass a test that checked only `.policy`. So every case below that expects the gate to have
 * fired asserts `reason: 'pre_gate_date'` **by name**, and every case where the gate must NOT
 * have fired asserts `reason` is **not** `'pre_gate_date'` — the negative half matters exactly
 * as much, because a gate that never turns off would also make `.policy` alone look right.
 * `OtCoverageReason` (`packages/contracts/src/attendance/enums.ts:352-360`) is the closed
 * vocabulary; `'pre_gate_date'` is its first member (`:353`) precisely because it is PD-13's
 * exemption (`authorisation.ts:539-555`'s own doc block).
 *
 * ## The department is deliberately configured `required`, never `not_required`
 *
 * To keep the two causes of `not_required` distinguishable at all, the department this file
 * builds must NOT itself resolve `not_required` — otherwise the pre-gate case would be
 * `not_required` for two indistinguishable reasons and the `reason` assertion above would be
 * proving nothing. `seedAttendanceRuleLayer()` (`api/test/fixtures/p3/index.ts:332-336`)
 * authors the SYSTEM rule set only, and its `ot_authorization` rule is the template's own
 * Zod default (`otAuthorizationParameters.parse({})`,
 * `packages/contracts/src/rules/templates/ot_authorization.ts:33-35`): `mode: 'required'`,
 * `threshold_hours_per_period: '0.0000'` — `api/db/seed/rule-parameters.ts:108-123`'s
 * `flavorOverride` has no branch for `ot_authorization`, so the 'system' flavour ships that
 * default unmodified. Targeted at `{legal_entity eq TAJWAL}`, scope_level 0
 * (`api/db/seed/system-rule-set.ts:61` — corrected here from an earlier draft's stale `:36`,
 * which is `SYSTEM_RULE_SET_ID`'s own declaration and no longer this fact) — every cohort
 * under the one legal entity, including a freshly seeded org this file never names to any of
 * the four site profiles — so this SHAPE, and no other, is what "required" below traces back
 * to (the next section replaces the ROW itself with an identically-shaped one, for a reason
 * that has nothing to do with which department resolves what). Read back by id (never
 * assumed) in `beforeEach`, because a rule id this file invented would be exactly the
 * golden-number fabrication CONVENTIONS §5 forbids.
 *
 * ## THE RULE SET MUST ACTIVATE BEFORE THE ENTRY DATES, NEVER AT `today()` — REWORK
 *
 * `seedAttendanceRuleLayer()` activates its system set through the SAME path production
 * activation takes — `system-rule-set.ts:96`, `createActivationService().activate(...)` —
 * and that service stamps `effective_from = today()` (`activation.service.ts:205`,
 * `platform/time.ts:36`'s `new Date()`): the wall clock the SUITE happens to run on, never a
 * date this file controls. `resolver.ts`'s `loadCandidates` hard-filters
 * `s.effective_from <= $2::date` (`resolver.ts:95`) and `resolve()` throws `NoRuleResolves`
 * when nothing survives that filter (`resolver.ts:192`) — so a case whose `entry_date` is
 * EARLIER than the day the suite runs would find no `ot_authorization` candidate at all, not
 * a resolved `not_required`: July (2026-07-15) and August (2026-08-01) are both earlier than
 * any run date from September 2026 onward, and September (2026-09-15) itself would stop
 * resolving ten days after this rework was written. The one landed production caller
 * resolves at the SUBJECT's own date, never at `today()`
 * (`operations/rostering/flip/transition.ts:108`,
 * `resolver.resolve('transition_day', subject, subject.date)`), and a HISTORICAL policy
 * resolved at today's date rather than the record's own would be wrong on its face — so this
 * file cannot route around the hazard by asserting whatever `today()` happens to produce.
 *
 * **The fix is a fixed date, not a weaker assertion.** Immediately after
 * `seedAttendanceRuleLayer()` seeds the real system set, this file SUPERSEDES it
 * (PD-138/R-7's supersede-then-activate — the only legal path past
 * `rule_set_one_active_system`, `p3/index.ts:374-392`'s own doc block) with a replacement
 * carrying the SAME single `ot_authorization` rule — same targeting
 * (`{legal_entity eq TAJWAL}`), same `scope_level` 0, same
 * `otAuthorizationParameters.parse({})` default — activated at a FIXED, past `effectiveFrom`
 * (`RULE_SET_EFFECTIVE_FROM` below, `2026-01-01`) that precedes every entry date this file
 * uses. That literal is not invented for this file: it is the same default
 * `activateSeededRuleSet` itself already falls back to (`p0/index.ts:243`), reached through
 * `p3/index.ts:408-437`'s own `supersedeActiveSystemRuleSetFixture` — the IDENTICAL helper
 * `per-department-policy.spec.ts` already uses for the same reason (its own `RESOLUTION_DATE`
 * comment, `per-department-policy.spec.ts:186-187`, names the same default).
 * `systemOtAuthorizationRuleId` below is read back from whichever rule is `active` AFTER the
 * supersede, so resolution for July/August/September 2026 no longer depends on which day this
 * suite is run — only on the seeded state and the date each case hands `resolvePolicy`, which
 * is what a correct implementation must also depend on and no more.
 *
 * ## R-16 / PD-148 — `legal_entity` survives truncation, and this file is why the ruling exists
 *
 * `setup.ts:57` preserves `legal_entity` across the per-test truncation (PD-147) — corrected
 * here from an earlier draft's stale `:52`/`:76-89`, inherited from `p3/sync.ts`'s own doc
 * block citing the same two numbers — and `setup.ts:81-95`'s `ensureReferenceData()`
 * re-inserts it `ON CONFLICT DO NOTHING`, so it never restores a column. `api/db/seed/p3/estate.ts:505-512`'s `loadAttendanceSettings()`
 * runs inside `seedAll()`, which the landed `seed-idempotent.spec.ts` calls per case — once
 * that file has run earlier in this vitest process, every later file sees the gate ON at
 * `2026-08-01` whether it asked for that or not. So every case below sets the gate itself
 * through `withAttendanceSettings` (`api/test/fixtures/p3/sync.ts:184-215`, set-run-restore)
 * and NONE assumes NULL and NONE assumes `2026-08-01` is already in place — including the
 * NULL case itself, which sets NULL explicitly rather than relying on a fresh column having
 * never been written.
 *
 * **What NULL does, stated rather than left implicit (PD-13, `authorisation.ts:614-636`).**
 * `ot_authorization_gate_from IS NULL` means the gate is OFF EVERYWHERE — the pre-go-live
 * default, not an edge case — so EVERY record, July included, resolves through the
 * department's own configured mode with no `pre_gate_date` exemption available at all. The
 * fourth case below is that state, asserted directly rather than left as "the thing nobody
 * configured yet".
 *
 * **Citation drift found and reported, not fixed (CONVENTIONS §7).** `DECISIONS.md:361`
 * (PD-158) cites `authorisation.ts:619` for the corrected `OtAuthorizationGateConfig` doc
 * block ("there is no «corpus legal entity»… the seed UPDATEs TAJWAL'S OWN row… which
 * switches the gate ON for August"). In the current tree line 619 reads only "migration or
 * seed." — the corrected paragraph itself now runs `authorisation.ts:614-636`, with the load-
 * bearing sentence at `:621-627`. (`authorisation-document-required.spec.ts` already reported
 * this same drift independently; reported again here because this file is the OTHER one
 * `OtAuthorizationGateConfig`'s own doc names as its first reader.)
 *
 * ## The contract, never the prose (R-24, PD-159, `DECISIONS.md:367`) — and it does not bind here
 *
 * There is no HTTP request in this file to take from the wrong source. `per-department-
 * policy` and `gate-from-date` both call `resolvePolicy(record)` directly
 * (`docs/handoffs/2026-09-04-p3-t03a-shared-surface.md:754`, item 8) because **no row in
 * spec.md §4's endpoint table returns it** — `resolvePolicy` takes `CoverageSubject`
 * (`authorisation.ts:487-499`), a structural type "because phase 4 calls it with a record
 * that has already been through the midnight split and is not always a stored row yet"
 * (`:472-474`), never a Zod-validated request body. So R-24/PD-159's warning (take shapes
 * from the schema, never from prose) has nothing to correct here — noted so its absence from
 * this header is not mistaken for an oversight.
 *
 * ## Fixtures used
 *
 * `seedAttendanceRuleLayer()` (rule layer only — no `seedAll()`; this file needs no corpus and
 * PD-127 makes `seedAll()` the ~6,000-record phase-3 estate) plus
 * `supersedeActiveSystemRuleSetFixture()` (`api/test/fixtures/p3/index.ts:408-437`)
 * immediately after it, fixing the `effective_from` hazard the section above names — this is
 * not optional decoration. `seedContractFixture()` (`api/test/fixtures/p1/index.ts:831`,
 * `overtimeEligible: true` so BR-21 eligibility is never the reason for any result here, only
 * the gate) and `seedAttendanceRecordFixture()` (`api/test/fixtures/p3/attendance-records.ts:283`
 * — corrected here from an earlier draft's `:333`, which is that function's own FK-guard
 * throw and names no caller list at all; the only caller list in that file, at `:1298`, belongs
 * to the unrelated `seedOvertimeAuthorizationFixture` this file does not call, per the note
 * above) build a REAL `attendance_record_id` / `person_id` / `employment_contract_id` behind
 * each `CoverageSubject` — never fixture-adjacent literals invented in this file. No roster
 * cover is seeded: `resolvePolicy` reads the `overtime` and `entry_date` this file HANDS it,
 * never `attendance_record.payable_seconds`, so `out_of_roster` and the payable gate
 * (PD-137) do not apply to anything this file asserts, and `gate-from-date` is not on
 * PD-137's mandatory-roster-cover list.
 *
 * ## Boundary (PD-152, R-40 — the queue-and-authorisation wave's own principle)
 *
 * `seed-idempotent.spec.ts:389-409` already asserts the gate-date invariant over the SEEDED
 * estate ("the gate is on or before the first day the demo has data in") and `:411-421`
 * already row-counts INV-21's documents; this file re-proves neither — it owns the
 * RESOLUTION behaviour against a gate date it sets ITSELF, on a record it seeds ITSELF, never
 * a count over what the seed happened to write. `inv-21.spec.ts` owns the schema refusals
 * (`23502`/`23503`), the 422, and the write order — nothing here touches
 * `overtime_authorization` or `stored_object` at all. Neither `.cover()` nor any authorised /
 * ceiling-exhausted / no-authorisation outcome is exercised here — those need a real
 * `overtime_authorization` row and are `.cover()`'s territory (`authorisation.ts:565-605`),
 * phase 4's caller, not `.resolvePolicy()`'s.
 *
 * ## Where the red comes from
 *
 * `createOvertimeCoverageReader()` (`operations/attendance/index.ts:424,584-587`, re-exported
 * from `authorisation.factories.ts:11-13`) throws `owedBy('OvertimeCoverageReader',
 * 'P3-T10')` (`not-implemented.ts`) the INSTANT it is called — before `resolvePolicy` is ever
 * reached, so every case below is red on that uncaught throw today, in the shared shape
 * `not-implemented.ts` names: `"OvertimeCoverageReader is not implemented yet — P3-T10 owes
 * it"`. It is deliberately NOT wrapped in `.rejects.toThrow()` or `expect(() =>
 * …).toThrow()` — either would report "the gate resolution is unproven" as a PASS, the exact
 * inversion `inv-21.spec.ts:309-330` names as the reason its own write-order case is written
 * the identical way. Every `expect(...)` below is written against the FUTURE correct value —
 * the real `policy`/`reason`/`rule_id` the seeded state and the date comparison must produce
 * once P3-T10 lands `resolvePolicy` for real — and none of them runs today; the file goes
 * green the day that landing happens, with no edit to this file, because the rule set this
 * file builds activates at `RULE_SET_EFFECTIVE_FROM` (`2026-01-01`, see the dated section
 * above), never at whatever day the suite happens to run — so the seeded rule id and the
 * seeded dates are real, wall-clock-independent inputs a correct implementation will read,
 * not inputs that happen to work only on the day this rework was written.
 */

/** PD-125 — `gate.md` §2's own `2026-09-01` is corrected to this in §2a (`gate.md:108`). */
const GATE_FROM = '2026-08-01'

/** Before the gate under either date — CURRENT_PERIOD is August, so July is the parallel-run
 *  month `spec.md:394`'s exemption exists for. */
const JULY_ENTRY = '2026-07-15'

/** Exactly ON the gate. The case `gate.md` §2's stale `2026-09-01` silently removed: under
 *  that date EVERY seeded record (all of them in August) would have read as pre-gate. Also
 *  the boundary case for spec.md:394's strict `<`. */
const AUGUST_ON_GATE_ENTRY = '2026-08-01'

/** Comfortably after the gate — `gate.md`'s own second named example. */
const SEPTEMBER_ENTRY = '2026-09-15'

/** The corrected system rule set's `effective_from` — BEFORE every entry date above, and
 *  never `today()` (see the header's "REWORK" section: `seedAttendanceRuleLayer()`'s own
 *  production activation path stamps `today()`, which is wall-clock-dependent and, ten days
 *  from now, would stop covering `SEPTEMBER_ENTRY` at all). The same literal
 *  `activateSeededRuleSet` itself already falls back to (`p0/index.ts:243`) — reused for that
 *  reason, not invented fresh. */
const RULE_SET_EFFECTIVE_FROM = '2026-01-01'

/** Arbitrary and declared so: this file is about which policy and reason resolve, never about
 *  the overtime amount. 1.5 h, a number no assertion below reads back. */
const ARBITRARY_OVERTIME_SECONDS = 5_400

/**
 * `seedContractFixture` may default `departmentId` to `null` only when the caller asks for a
 * specific site with no department (`p1/index.ts:844-845`) — this file never does, but a
 * fixture bug that broke that default should be a loud, named error here, never a silent
 * `string | null` narrowed away with `!`.
 */
function requireDepartmentId(id: string | null): string {
  if (id === null) {
    throw new Error(
      'seedContractFixture came back with a NULL departmentId for a call that named none — ' +
        'a fixture bug, not this file\'s subject (carried-forward 39, attendance-records.ts:112-123).',
    )
  }
  return id
}

describe('gate-from-date · resolvePolicy(record) and legal_entity.ot_authorization_gate_from (FR-ATT-6, PD-13, PD-125)', () => {
  let employmentContractId: string
  let departmentId: string
  let systemOtAuthorizationRuleId: string

  beforeEach(async () => {
    await seedAttendanceRuleLayer()

    // THE FIX FOR THE WALL-CLOCK HAZARD (see header's "REWORK" section):
    // `seedAttendanceRuleLayer()` just activated the real system set through production
    // `activate()`, which stamps `effective_from = today()`. Supersede it immediately with
    // the SAME single `ot_authorization` rule this file needs — identical targeting, scope
    // and parameters — activated at a FIXED date before every entry date this file uses, so
    // resolution below depends on the seeded state and each case's own date, never on which
    // day this suite happens to run.
    const { supersededId } = await supersedeActiveSystemRuleSetFixture(
      [
        {
          kind: 'ot_authorization',
          targeting: target('legal_entity', 'eq', 'TAJWAL'),
          priority: 0,
          scopeLevel: SCOPE_LEVELS.system,
          templateId: templateId('ot_authorization'),
          parameters: otAuthorizationParameters.parse({}),
        },
      ],
      { effectiveFrom: RULE_SET_EFFECTIVE_FROM },
    )
    // PD-138/R-7: a real incumbent must have been there to supersede —
    // `seedAttendanceRuleLayer()` just shipped it, so a null here means the supersede fixture
    // silently created an orphan v2 rather than truly superseding v1 — a fixture-wiring bug,
    // not this file's subject (the identical guard `per-department-policy.spec.ts:317-320`
    // runs for the same reason).
    expect(
      supersededId,
      'no incumbent system rule set to supersede — is seedAttendanceRuleLayer() wired?',
    ).not.toBeNull()

    const contract = await seedContractFixture({ overtimeEligible: true })
    employmentContractId = contract.id
    departmentId = requireDepartmentId(contract.departmentId)

    const { rows } = await ownerPool().query<{ id: string }>(
      `SELECT r.id
         FROM rule r
         JOIN rule_set rs ON rs.id = r.rule_set_id
        WHERE r.kind = 'ot_authorization'
          AND rs.kind = 'system'
          AND rs.status = 'active'
          AND r.archived_at IS NULL
        ORDER BY r.id
        LIMIT 1`,
    )
    const ruleId = rows[0]?.id
    expect(
      ruleId,
      'no active system ot_authorization rule — is the effective-date supersede above wired correctly?',
    ).toBeDefined()
    systemOtAuthorizationRuleId = ruleId as string
  })

  /** One real `attendance_record` per case (PD-137 does not apply — see the header), read
   *  back into the structural `CoverageSubject` `resolvePolicy` actually takes. */
  async function subjectFor(entryDate: string): Promise<CoverageSubject> {
    const record = await seedAttendanceRecordFixture({
      employmentContractId,
      departmentId,
      entryDate,
    })
    return {
      attendance_record_id: record.id,
      person_id: record.personId,
      employment_contract_id: record.employmentContractId,
      department_id: record.departmentId,
      // seedContractFixture was given no work_package_id above, so the contract carries none.
      work_package_id: null,
      entry_date: record.entryDate,
      overtime_eligible: true,
      overtime: { seconds: ARBITRARY_OVERTIME_SECONDS },
    }
  }

  it('a July record — before the gate — resolves not_required with reason pre_gate_date, never a department reason', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: GATE_FROM }, async () => {
      const subject = await subjectFor(JULY_ENTRY)
      const reader = createOvertimeCoverageReader() // throws today — P3-T10
      const resolved: OvertimePolicyResolution = await reader.resolvePolicy(subject)

      expect(resolved.policy).toBe('not_required')
      // THE ASSERTION IS THE REASON: the department's own rule resolves `required` (seeded
      // above), so a `not_required` outcome here can only be PD-13's gate exemption, never
      // `per-department-policy.spec.ts`'s subject (a department configured `not_required`).
      expect(resolved.reason).toBe('pre_gate_date')
      // `authorisation.ts:559`: "null when pre-gate" — no rule resolved this outcome, the gate
      // pre-empted the lookup entirely.
      expect(resolved.rule_id).toBeNull()
      expect(resolved.threshold).toBeNull()
    })
  })

  it('an August record exactly ON the gate is NOT exempt — spec.md:394 is strict `<`, and this is the month the seeded estate actually lives in', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: GATE_FROM }, async () => {
      const subject = await subjectFor(AUGUST_ON_GATE_ENTRY)
      const reader = createOvertimeCoverageReader()
      const resolved = await reader.resolvePolicy(subject)

      expect(resolved.policy).toBe('required')
      expect(resolved.reason).not.toBe('pre_gate_date')
      expect(resolved.rule_id).toBe(systemOtAuthorizationRuleId)
      expect(resolved.threshold).toBeNull()
    })
  })

  it('a September record — after the gate — resolves required (gate.md:65\'s own second example)', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: GATE_FROM }, async () => {
      const subject = await subjectFor(SEPTEMBER_ENTRY)
      const reader = createOvertimeCoverageReader()
      const resolved = await reader.resolvePolicy(subject)

      expect(resolved.policy).toBe('required')
      expect(resolved.reason).not.toBe('pre_gate_date')
      expect(resolved.rule_id).toBe(systemOtAuthorizationRuleId)
      expect(resolved.threshold).toBeNull()
    })
  })

  it('no gate configured at all (NULL): the gate is off everywhere, even in July (authorisation.ts:621-627)', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      // The same July date as case 1, deliberately: the only thing that changes is the gate
      // column, so a green implementation of this pair is the whole of PD-13's "NULL = off"
      // sentence made checkable rather than merely stated.
      const subject = await subjectFor(JULY_ENTRY)
      const reader = createOvertimeCoverageReader()
      const resolved = await reader.resolvePolicy(subject)

      expect(resolved.policy).toBe('required')
      expect(resolved.reason).not.toBe('pre_gate_date')
      expect(resolved.rule_id).toBe(systemOtAuthorizationRuleId)
    })
  })
})
