import {
  Hours,
  OT_COVERAGE_OUTCOME,
  SCOPE_LEVELS,
  otAuthorizationParameters,
  type CoverageSubject,
  type OtPolicyMode,
  type OtPolicyReportResponse,
} from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createResolver, createRuleSetService } from '../../../src/kernel/rules/index.js'
import { createOvertimeCoverageReader } from '../../../src/operations/attendance/index.js'
import { templateId } from '../../../db/seed/templates.js'
import { fixtureId, target, type RuleSpec } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedOrgFixture } from '../../fixtures/p1/index.js'
import { seedDepartmentFixture } from '../../fixtures/p2/index.js'
import {
  seedAttendanceRecordFixture,
  seedAttendanceRuleLayer,
  supersedeActiveSystemRuleSetFixture,
  withAttendanceSettings,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gate.md:65` — the row this file shares with `authorisation-document-required.spec.ts`
 * (landed) and `gate-from-date.spec.ts` (this same wave): *"(see INV-21); department A
 * `required`, B `required_above_threshold(2 h)`, C `not_required` resolve as configured and
 * `not_required` appears on the completeness report; with `ot_authorization_gate_from =
 * 2026-09-01`, a July record resolves `not_required` with trace reason `pre_gate_date`, a
 * September one `required`."* This file owns the FIRST clause only — the per-department
 * THREE-WAY SPLIT and its appearance on the completeness report (spec.md:392, spec.md §3's
 * `ot_authorization` row at `:421`, FR-ATT-6). It never touches the gate DATE
 * (`gate-from-date.spec.ts`'s territory — that file's own header states the same boundary
 * from its side, and its own §2a correction of `2026-09-01` to `2026-08-01`, `gate.md:108`,
 * is that file's fact to walk, not this one's) and never the document requirement
 * (`authorisation-document-required.spec.ts` already covers `POST /overtime-authorizations`
 * end-to-end). Every case below sets `otAuthorizationGateFrom: null` through
 * `withAttendanceSettings` so the gate is deliberately OFF and cannot be the reason anything
 * here resolves `not_required` — the same isolation `gate-from-date.spec.ts` uses in its own
 * "no gate configured" case, read from the other side.
 *
 * ## THE THREE POLICIES RESOLVE THROUGH THE REAL RULES ENGINE — targeting on department
 *
 * `ot_authorization` (`packages/contracts/src/rules/templates/ot_authorization.ts:33-47`,
 * widened and seeded by P3-T04) is a rule kind like any other: `seedAttendanceRuleLayer()`
 * (`api/test/fixtures/p3/index.ts:332-336`) ships ONE system-scope rule at the schema
 * default (`mode: 'required'`, `api/db/seed/rule-parameters.ts:92-98`'s own "unconfirmed"
 * comment — the customer called a blanket requirement unworkable and the seed ships the
 * spec's default rather than inventing a threshold nobody has agreed). This file supersedes
 * that incumbent with a v2 system set carrying every one of its rules UNCHANGED (PD-138/R-7's
 * pattern, identical to `grace-vs-discretion.spec.ts`'s `supersedeGraceCeiling`) PLUS three
 * new DEPARTMENT-scope `ot_authorization` rules — one per department below. `resolver.ts`
 * orders candidates `(scope_level DESC, priority DESC)` with no tiebreak
 * (`resolver.ts:19-33`), so a department rule always beats the system default regardless of
 * priority; the three resolutions below go through `createResolver().resolve(...)`, the SAME
 * shipped path `resolution-three-scopes.spec.ts` and `grace-vs-discretion.spec.ts` already
 * exercise, and each assertion SHOWS the resolved policy — the winning rule's own id
 * (self-minted by this file, never re-derived, the same precedent
 * `resolution-three-scopes.spec.ts:168,180,191,206` sets) and `resolution.step.from`, which
 * names the scope that won (`scope=department(<id>)`) rather than merely "some rule
 * resolved". **This part is GREEN today** — the rules engine, the supersede-then-activate
 * path, and the `ot_authorization` template are all shipped.
 *
 * ## THE MIDDLE POLICY NEEDS THREE SUB-CASES, NOT ONE — and the boundary is a real decision
 *
 * Department B's `mode: 'required_above_threshold'` carries `threshold_hours_per_period`
 * (`ot_authorization.ts:36-46`): below it, the overtime is `covered` with no authorisation
 * needed (`OT_COVERAGE_OUTCOME.below_threshold`, `authorisation.ts:517-525`); above it, the
 * hours are `unauthorised` pending one. AT the threshold is the case nobody looks at, and a
 * `>` and a `>=` genuinely disagree there. This file reads it LITERALLY, from two independent
 * sources that agree: the mode's own name is `required_above_threshold` — "above" excludes
 * equality — and the customer's own sentence names the trigger as `زيادة` (excess, something
 * ADDED beyond the mark), never merely reaching it: `ot_authorization.ts:12-14`'s full quote
 * («أي واحد بطلع نص ساعة زيادة بصير بده إضافة، بصير معقّدة») and `spec.md:392`'s shorter one
 * both use it, and `rule-parameters.ts:92-98` repeats it verbatim as the reason this mode
 * exists at all. So a record EXACTLY at the threshold is read as NOT above it — `covered`,
 * `below_threshold`, no authorisation needed — and only strictly more than the threshold
 * flips it. Nothing in `spec.md`, `gate.md`, the handoff or `DECISIONS.md` states the operator
 * outright — but a THIRD source does, and it forecloses the alternative rather than merely
 * agreeing with this reading (found in sub-wave B's preparation pass, PD-183):
 * `docs/phases/phase-4-classification/spec.md:194-196` carries the only formula in the tree
 * for this mode — `free := remaining_of(threshold_hours_per_period, subject, period)` and
 * `authorised := MIN(ot, free) + covered_part(ot − MIN(ot, free))`. At exactly the threshold
 * `ot == free`, so `MIN(ot, free) = ot` and `unauthorised` is 0: `>=` is not expressible in
 * it. Phase 4 is the consumer of this resolution, so its arithmetic settles the boundary and
 * this file's pin agrees with the phase that will price it.
 *
 * The three sub-cases resolve through `OvertimeCoverageReader.resolvePolicy(subject)`
 * (`authorisation.ts:607-610`, re-exported `index.ts:424`) — the SAME symbol
 * `gate-from-date.spec.ts` uses for its own gate-only cases, called on a `CoverageSubject`
 * (`authorisation.ts:487-499`) this file builds around a real `attendance_record`, never a
 * bare literal. For the "above" case, the exact positive `reason` `resolvePolicy` will return
 * is NOT pinned: nothing names it (the only sourced fact is that the OUTCOME must be
 * `unauthorised`, read off the shipped `OT_COVERAGE_OUTCOME` table rather than guessed), and
 * `gate-from-date.spec.ts`'s own "required, no gate" cases make the identical choice
 * (`expect(resolved.reason).not.toBe('pre_gate_date')`, never a positive pin) for the
 * identical reason — CONVENTIONS §5 forbids a test asserting a number (or a string) the
 * implementer, not a named source, would have to invent.
 *
 * ## "NOT_REQUIRED APPEARS ON THE COMPLETENESS REPORT" HAD NO ENDPOINT AND NOW HAS ONE (R-25, PD-145)
 *
 * `OtPolicyReportResponse` / `OtPolicyNotRequiredFinding` were fully typed
 * (`authorisation.ts:666-686`, `:693-702` — see the CITATION DRIFT note below) and no row in
 * `spec.md` §4's table returned them, so this clause was unwritable as HTTP. T03a added
 * `GET /api/overtime-authorizations/policy-report?period=` (`spec.md:445`) and declared
 * `otPolicyReport(ctx, period)` on the attendance barrel (`index.ts:512-527`). Its own doc
 * comment is explicit and this file takes it at face value: **it is a WARNING and NEVER an
 * error** (`authorisation.ts:651-657`) — `not_required` is a legal configuration the client
 * asked for in as many words, and refusing to activate a rule set containing one would be the
 * system arguing with its owner. So the assertions below are BOTH halves the doc comment
 * names: department C APPEARS on the report, and it appears WITH THE HOURS IT LET THROUGH
 * (`overtime_without_cover`, `authorisation.ts:678-683` — "a finding with no number attached
 * tells nobody how much unauthorised overtime the configuration permitted"). That number is
 * NOT pinned to an exact seconds value: computing "overtime priced without cover" for a real
 * department is phase 4's classification, which has not landed, and no corpus or spec source
 * states the formula independently of an implementation — pinning one here would be exactly
 * the golden number CONVENTIONS §5 forbids, computed by this file rather than read from a
 * source. What IS asserted is the shape the doc comment promises: present, numeric,
 * non-negative — never absent, never a department name with nothing beside it.
 *
 * **R-24/PD-159 — there is no query schema for this endpoint to take precedence over.**
 * Unlike `mismatchQuerySchema` or the travel-matrix body, grepping `packages/contracts` for
 * this route's query finds nothing — only the RESPONSE types are declared. So `period` is
 * taken from the one place that names it at all, `spec.md:445`'s own row
 * (`?period=`), the same way `gate-from-date.spec.ts`'s header notes R-24 has nothing to
 * correct where `resolvePolicy` takes a structural type rather than a request body. Every
 * path below still starts `/api` (CONVENTIONS §4, `bootstrap.ts:26`'s `setGlobalPrefix('api')`,
 * `support/app.ts:124`).
 *
 * ## CITATION DRIFT FOUND, REPORTED, NOT FIXED (CONVENTIONS §7 / this task's brief)
 *
 * `spec.md:445` and `DECISIONS.md:338` (PD-145) both cite `authorisation.ts:649-685` for
 * `OtPolicyReportResponse` / `OtPolicyNotRequiredFinding`. In the current tree that range is
 * `CoverageSubject`'s own tail and `OT_COVERAGE_OUTCOME`'s comment block — the two types this
 * file actually needs now sit at `authorisation.ts:666-686` (`OtPolicyNotRequiredFinding`) and
 * `:693-702` (`OtPolicyReportResponse`), eighteen lines further down (PD-158's
 * `OtAuthorizationGateConfig` amendment, immediately above them, is the likely cause — both
 * `authorisation-document-required.spec.ts` and `gate-from-date.spec.ts` independently report
 * an adjacent drift on that same doc block). Every citation to those two types in THIS file
 * uses the verified line numbers, not the stale ones.
 *
 * ## R-16 / PD-148 — `withAttendanceSettings`, mandatory here by name
 *
 * `DECISIONS.md:346` names this file among PD-148's mandatory callers. `legal_entity`
 * survives truncation (`PRESERVED`, `setup.ts:57` — PD-148 and `gate-from-date.spec.ts:81`
 * both cite this as `setup.ts:52`; the current tree has it at `:57`, a citation drift found
 * while verifying and reported, not fixed, per CONVENTIONS §7) and `ensureReferenceData()`
 * (`setup.ts:81-95`, its `legal_entity` INSERT specifically at `:90-94` — PD-148 and
 * `gate-from-date.spec.ts:82` cite `:76-89`, which in the current tree is
 * `ensureReferenceData`'s doc comment plus its UNRELATED `rostering_refresh_consumer` insert;
 * the `legal_entity` insert this ruling is actually about sits eighteen lines further down)
 * only ever inserts it `ON CONFLICT DO NOTHING`, so a `seed-idempotent.spec.ts` run earlier in
 * this vitest process leaves the gate ON at `2026-08-01` for every later file. Every `it()` below
 * therefore sets `otAuthorizationGateFrom: null` itself, never assuming NULL and never
 * assuming `2026-08-01` — the same discipline `authorisation-document-required.spec.ts` and
 * `gate-from-date.spec.ts` both state for the identical reason, even though (like those two
 * files' non-gate cases) nothing here reads the column: the point is that this file's own
 * `not_required` never gets to masquerade as `gate-from-date.spec.ts`'s `pre_gate_date`.
 *
 * ## Fixtures used
 *
 * `seedOrgFixture()` (one site) + three `seedDepartmentFixture()` calls (`p2/index.ts:1238`)
 * for three REAL `department` rows — a bare targeting string would do for the resolver alone
 * (`resolution-three-scopes.spec.ts`'s `DEPT-MAINT-CENTRAL` is never a real row), but
 * `attendance_record.department_id REFERENCES department(id)` (`0301:39`) and
 * `employment_contract.department_id REFERENCES department(id)` (`0103:148`) both need a real
 * one once `seedAttendanceRecordFixture`/`seedContractFixture` are in play, so this file uses
 * one real trio throughout rather than two different kinds of department. `seedContractFixture`
 * (`p1/index.ts:831`, `overtimeEligible: true`) and `seedAttendanceRecordFixture`
 * (`p3/attendance-records.ts:283`) build the `CoverageSubject` behind the threshold
 * sub-cases — this file is named among its callers at `shared-surface.md:369`, not in the
 * shipped fixture file itself, which carries no such list (verified: `attendance-records.ts`
 * has no "Callers." line after this function's own doc comment). No roster cover is seeded,
 * because `resolvePolicy` reads only the `overtime` and `entry_date` this file hands it, never
 * `payable_seconds`, and `per-department-policy` is not on PD-137's mandatory-roster-cover
 * list of eight files (`DECISIONS.md:325`, `c5, c7, c8, inv-07, inv-09-grid-totals,
 * grace-vs-discretion, person-day-alerts, out-of-roster`).
 *
 * ## Where the red comes from
 *
 * The three-department resolution is GREEN (the rules engine and the supersede fixture both
 * ship). The threshold sub-cases call `createOvertimeCoverageReader()`
 * (`authorisation.factories.ts:11-13`, re-exported `index.ts:584-587`), which throws
 * `owedBy('OvertimeCoverageReader', 'P3-T10')` (`not-implemented.ts`) the INSTANT it is
 * called — before `resolvePolicy` is ever reached — so every one of those cases is red on
 * that uncaught throw today, deliberately NOT wrapped in `.rejects.toThrow()` or
 * `expect(() => …).toThrow()`: either would report "the threshold behaviour is unproven" as a
 * PASS, the exact inversion `inv-21.spec.ts:309-330` and `gate-from-date.spec.ts`'s own header
 * both name as the reason their write-order / gate cases are written the identical way. The
 * completeness-report case 404s in the real error envelope, because `AttendanceAuthorisationModule`
 * (`attendance-authorisation.module.ts`) is registered `controllers: []` on purpose; its
 * assertion is written against the future 200 and pinned FIRST, guarded by an early `return`,
 * the same shape `authorisation-document-required.spec.ts` uses throughout. `asStaff()`
 * already grants `attendance.ot_authorisation.manage` (`matrix.ts:288`, `support/app.ts:153`),
 * so a 403 cannot masquerade as either outcome (PD-164).
 */

/** `TargetingSubject`/`resolvePolicy` date — within the seeded month, after the rule set's
 *  default `effective_from` (`activateSeededRuleSet`'s own default, `2026-01-01`). */
const RESOLUTION_DATE = '2026-08-15'
/** The completeness report's own period parameter (`spec.md:445`'s `?period=`). */
const PERIOD = '2026-08'
/** One August day for every seeded `attendance_record` below — this file is about which
 *  policy resolves, never about the gate date (`gate-from-date.spec.ts`'s subject). */
const RECORD_ENTRY_DATE = '2026-08-10'

/** `gate.md:65`'s own middle number. */
const THRESHOLD_HOURS = '2.0000'
const THRESHOLD_SECONDS = Hours.fromDecimalHours(THRESHOLD_HOURS).seconds
/** 1.5 h — comfortably under the 2 h threshold. */
const BELOW_THRESHOLD_SECONDS = THRESHOLD_SECONDS - 30 * 60
/** Exactly ON the threshold — the boundary a `>` and a `>=` disagree on (see header). */
const AT_THRESHOLD_SECONDS = THRESHOLD_SECONDS
/** 2.5 h — comfortably over the 2 h threshold. */
const ABOVE_THRESHOLD_SECONDS = THRESHOLD_SECONDS + 30 * 60

/** Self-minted, never re-derived — the same precedent `resolution-three-scopes.spec.ts`
 *  sets for asserting a resolved rule's id against the id THIS file gave it. */
const RULE_ID_A = fixtureId('RULEOTAUTHA', 1)
const RULE_ID_B = fixtureId('RULEOTAUTHB', 2)
const RULE_ID_C = fixtureId('RULEOTAUTHC', 3)

const DEPARTMENT_A_NAME_AR = 'قسم أ — اعتماد مطلوب'
const DEPARTMENT_B_NAME_AR = 'قسم ب — اعتماد فوق حد الساعتين'
const DEPARTMENT_C_NAME_AR = 'قسم ج — لا يلزم اعتماد'

/**
 * The sanity check every HTTP case below runs before its one pinned, future-correct
 * assertion — `inv-21.spec.ts:259-272`'s pattern, copied per-file by house convention
 * (the shared-surface doc's own `A.4`: a helper this shape is written fresh in every spec).
 */
function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(
    response.status,
    "a controller that exists but throws is not this file's subject (handoff B.4)",
  ).not.toBe(500)
}

/**
 * PD-138/R-7's named exception, applied here rather than to `grace_policy`: the shipped rule
 * layer, real and complete (`seedAttendanceRuleLayer`), superseded with every rule UNCHANGED
 * plus three NEW department-scope `ot_authorization` rules — never a hand-built replacement,
 * which would silently drift from what `seedSystemRuleSet()` actually ships. `0006:119-121`'s
 * own COMMENT confirms two rules of one kind in one set is legal (no
 * `UNIQUE (rule_set_id, kind, targeting, priority)`); a tie is impossible here because each
 * new rule targets a DIFFERENT department and department-scope always outranks the kept
 * system-scope default regardless of priority (`resolver.ts:19-23`).
 */
async function supersedeWithDepartmentPolicies(
  policies: ReadonlyArray<{ ruleId: string; departmentId: string; parameters: Record<string, unknown> }>,
): Promise<{ supersededId: string | null }> {
  const { rows: incumbents } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM rule_set WHERE kind = 'system' AND status = 'active'`,
  )
  const incumbentId = incumbents[0]?.id
  if (!incumbentId) {
    throw new Error(
      'supersedeWithDepartmentPolicies: no active system rule set to supersede — call ' +
        'seedAttendanceRuleLayer() first (a fixture error, not a red test).',
    )
  }
  const incumbent = await createRuleSetService().get(incumbentId)
  const rules: RuleSpec[] = incumbent.rules.map((rule) => ({
    kind: rule.kind,
    targeting: rule.targeting,
    priority: rule.priority,
    scopeLevel: rule.scopeLevel,
    templateId: rule.templateId,
    parameters: rule.parameters,
  }))
  for (const policy of policies) {
    rules.push({
      id: policy.ruleId,
      kind: 'ot_authorization',
      targeting: target('department', 'eq', policy.departmentId),
      priority: 0,
      scopeLevel: SCOPE_LEVELS.department,
      templateId: templateId('ot_authorization'),
      parameters: policy.parameters,
    })
  }
  const superseded = await supersedeActiveSystemRuleSetFixture(rules)
  return { supersededId: superseded.supersededId }
}

describe('per-department-policy · A required, B required_above_threshold(2 h), C not_required (gate.md:65)', () => {
  let app: TestApp
  let siteId: string
  let departmentA: string
  let departmentB: string
  let departmentC: string

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    const org = await seedOrgFixture()
    siteId = org.siteId
    departmentA = (
      await seedDepartmentFixture({ n: 1, siteId, code: 'DEPT-OT-A', nameAr: DEPARTMENT_A_NAME_AR })
    ).id
    departmentB = (
      await seedDepartmentFixture({ n: 2, siteId, code: 'DEPT-OT-B', nameAr: DEPARTMENT_B_NAME_AR })
    ).id
    departmentC = (
      await seedDepartmentFixture({ n: 3, siteId, code: 'DEPT-OT-C', nameAr: DEPARTMENT_C_NAME_AR })
    ).id

    await seedAttendanceRuleLayer()
    const { supersededId } = await supersedeWithDepartmentPolicies([
      { ruleId: RULE_ID_A, departmentId: departmentA, parameters: otAuthorizationParameters.parse({ mode: 'required' }) },
      {
        ruleId: RULE_ID_B,
        departmentId: departmentB,
        parameters: otAuthorizationParameters.parse({
          mode: 'required_above_threshold',
          threshold_hours_per_period: THRESHOLD_HOURS,
        }),
      },
      { ruleId: RULE_ID_C, departmentId: departmentC, parameters: otAuthorizationParameters.parse({ mode: 'not_required' }) },
    ])
    // PD-138/R-7: a real incumbent must have been there to supersede — `seedAttendanceRuleLayer()`
    // just shipped it, so a null here means the supersede fixture silently created an orphan
    // v2 rather than truly superseding v1, which would be a fixture bug, not this file's subject.
    expect(supersededId, 'no incumbent system rule set to supersede — is seedAttendanceRuleLayer() wired?').not.toBeNull()
  })

  it(
    'resolves through the REAL rules engine — one rule per department, department scope beating the system default ' +
      "(green: the resolver and PD-138/R-7's supersede-then-activate are both shipped)",
    async () => {
      await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
        const cases: ReadonlyArray<{
          label: string
          departmentId: string
          ruleId: string
          mode: OtPolicyMode
          thresholdHours: string
        }> = [
          { label: 'A', departmentId: departmentA, ruleId: RULE_ID_A, mode: 'required', thresholdHours: '0.0000' },
          {
            label: 'B',
            departmentId: departmentB,
            ruleId: RULE_ID_B,
            mode: 'required_above_threshold',
            thresholdHours: THRESHOLD_HOURS,
          },
          { label: 'C', departmentId: departmentC, ruleId: RULE_ID_C, mode: 'not_required', thresholdHours: '0.0000' },
        ]

        for (const testCase of cases) {
          const resolution = await createResolver().resolve(
            'ot_authorization',
            { legal_entity: 'TAJWAL', department: testCase.departmentId, tags: [], date: RESOLUTION_DATE },
            RESOLUTION_DATE,
          )
          const params = otAuthorizationParameters.parse(resolution.parameters)

          // SHOW THE RESOLVED POLICY — which rule won and why, not merely that some rule did:
          // the winning rule's own id, and the scope comparison `resolver.ts:206-208` builds.
          // The kept system-scope default (targeting `legal_entity eq TAJWAL`) matches every
          // subject regardless of department, so it is ALWAYS the runner-up here — `from`
          // therefore names BOTH scopes ("scope=department(<id>) > scope=system"), which is
          // itself the evidence: department beat a REAL competitor, not an absent one.
          expect(resolution.rule.id, `department ${testCase.label} resolved the wrong rule`).toBe(
            testCase.ruleId,
          )
          expect(
            resolution.rule.scopeLevel,
            `department ${testCase.label} did not resolve at department scope`,
          ).toBe(SCOPE_LEVELS.department)
          expect(
            resolution.step.from,
            `department ${testCase.label}'s trace must name the department that won, over the kept system default`,
          ).toBe(`scope=department(${testCase.departmentId}) > scope=system`)

          expect(params.mode, `department ${testCase.label}`).toBe(testCase.mode)
          expect(
            params.threshold_hours_per_period,
            `department ${testCase.label}'s threshold_hours_per_period`,
          ).toBe(testCase.thresholdHours)
        }
      })
    },
  )

  describe('department B — the 2 h threshold: below, AT (the boundary), and above — RED until P3-T10 lands OvertimeCoverageReader', () => {
    let employmentContractId: string

    beforeEach(async () => {
      const contract = await seedContractFixture({
        n: 1,
        siteId,
        departmentId: departmentB,
        overtimeEligible: true,
      })
      employmentContractId = contract.id
    })

    /** One real `attendance_record` per case, read back into the structural `CoverageSubject`
     *  `resolvePolicy` actually takes (`gate-from-date.spec.ts`'s identical pattern). */
    async function coverageSubjectFor(overtimeSeconds: number): Promise<CoverageSubject> {
      const record = await seedAttendanceRecordFixture({
        employmentContractId,
        departmentId: departmentB,
        entryDate: RECORD_ENTRY_DATE,
      })
      return {
        attendance_record_id: record.id,
        person_id: record.personId,
        employment_contract_id: record.employmentContractId,
        department_id: record.departmentId,
        work_package_id: null,
        entry_date: record.entryDate,
        overtime_eligible: true,
        overtime: { seconds: overtimeSeconds },
      }
    }

    it('below the threshold (1.5 h) needs no authorisation — covered, reason below_threshold', async () => {
      await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
        const subject = await coverageSubjectFor(BELOW_THRESHOLD_SECONDS)
        const reader = createOvertimeCoverageReader() // throws today — P3-T10
        const resolved = await reader.resolvePolicy(subject)

        expect(resolved.policy).toBe('required_above_threshold')
        expect(resolved.rule_id, 'says which rule resolved this — record.ts-style "says who"').toBe(RULE_ID_B)
        expect(resolved.threshold).toEqual({ seconds: THRESHOLD_SECONDS })
        expect(resolved.reason).toBe('below_threshold')
        expect(OT_COVERAGE_OUTCOME[resolved.reason]).toBe('covered')
      })
    })

    it(
      'AT the threshold, exactly 2 h — this file reads "above" literally: NOT required, same as below it ' +
        '(the boundary a `>` and a `>=` disagree on — see the header)',
      async () => {
        await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
          const subject = await coverageSubjectFor(AT_THRESHOLD_SECONDS)
          const reader = createOvertimeCoverageReader() // throws today — P3-T10
          const resolved = await reader.resolvePolicy(subject)

          expect(resolved.policy).toBe('required_above_threshold')
          expect(resolved.rule_id).toBe(RULE_ID_B)
          expect(resolved.threshold).toEqual({ seconds: THRESHOLD_SECONDS })
          // "above" (ot_authorization.ts:35's own mode name) excludes equality — an exact
          // 2 h is not YET the "زيادة" (excess) the customer's own sentence names.
          expect(resolved.reason).toBe('below_threshold')
          expect(OT_COVERAGE_OUTCOME[resolved.reason]).toBe('covered')
        })
      },
    )

    it('above the threshold (2.5 h) needs authorisation — unauthorised until one covers it', async () => {
      await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
        const subject = await coverageSubjectFor(ABOVE_THRESHOLD_SECONDS)
        const reader = createOvertimeCoverageReader() // throws today — P3-T10
        const resolved = await reader.resolvePolicy(subject)

        expect(resolved.policy).toBe('required_above_threshold')
        expect(resolved.rule_id).toBe(RULE_ID_B)
        expect(resolved.threshold).toEqual({ seconds: THRESHOLD_SECONDS })
        // The exact POSITIVE reason is deliberately not pinned — nothing names it, and
        // `gate-from-date.spec.ts`'s own "required" cases make the identical choice for the
        // identical reason (see header). What IS sourced is the OUTCOME table itself.
        expect(resolved.reason).not.toBe('below_threshold')
        expect(OT_COVERAGE_OUTCOME[resolved.reason]).toBe('unauthorised')
      })
    })
  })

  describe('"not_required" is reported, never hidden — the completeness report (R-25, PD-145)', () => {
    it(
      'GET /api/overtime-authorizations/policy-report?period= lists department C as a WARNING, ' +
        'with the hours it let through beside it — RED until P3-T10 registers the controller',
      async () => {
        await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
          // A real, overtime-eligible contract in department C, so the finding's
          // `contract_count` and `overtime_without_cover` describe something real rather than
          // an empty department.
          await seedContractFixture({ n: 4, siteId, departmentId: departmentC, overtimeEligible: true })

          const agent: Agent = (await app.asStaff()).agent
          const response = await agent
            .get('/api/overtime-authorizations/policy-report')
            .query({ period: PERIOD })

          // Today: the router's own 404 (empty module, `attendance-authorisation.module.ts`).
          // Once P3-T10 lands: the real 200.
          assertSanity(response, [404, 200])

          // THE PRINCIPAL ASSERTION, checked FIRST — the field checks below depend on a body
          // shape a 404 never carries, so this line, not one of them, must be the one that
          // flips red → green (the same guard `authorisation-document-required.spec.ts` uses
          // throughout).
          if (response.status !== 200) {
            expect(
              response.status,
              `gate.md:65 / spec.md §2.14: GET /api/overtime-authorizations/policy-report?period= — ` +
                `got ${response.status} (${response.text}), red until P3-T10 registers ` +
                "AttendanceAuthorisationModule's controller",
            ).toBe(200)
            return
          }

          const body = response.body as OtPolicyReportResponse
          // INV-9 — the row count is stated over the FULL set (CONVENTIONS §4); this report
          // has no pagination parameter in its own query, so `rows` IS the full set.
          expect(body.total_row_count).toBe(body.rows.length)

          const findingC = body.rows.find((row) => row.department_id === departmentC)
          expect(
            findingC,
            `department C (${departmentC}, not_required) is missing from the completeness report`,
          ).toBeDefined()
          if (!findingC) return

          expect(findingC.severity, 'a warning, never an error (authorisation.ts:651-657)').toBe('warning')
          expect(findingC.mode).toBe('not_required')
          expect(findingC.rule_id, 'says which rule produced this choice').toBe(RULE_ID_C)
          expect(findingC.period).toBe(PERIOD)
          expect(findingC.department_name_ar).toBe(DEPARTMENT_C_NAME_AR)
          expect(findingC.contract_count, 'the seeded contract must be counted').toBeGreaterThanOrEqual(1)
          // "WITH THE HOURS IT LET THROUGH" (authorisation.ts:678-683) — present, numeric,
          // non-negative. The EXACT seconds value is deliberately not pinned: it depends on
          // phase 4's classification of overtime, which has not landed, and no corpus or spec
          // source computes it independently of an implementation (see header, CONVENTIONS §5).
          expect(typeof findingC.overtime_without_cover.seconds).toBe('number')
          expect(Number.isFinite(findingC.overtime_without_cover.seconds)).toBe(true)
          expect(findingC.overtime_without_cover.seconds).toBeGreaterThanOrEqual(0)
          expect(
            findingC.fix_link,
            'a finding with nowhere to click is noise (authorisation.ts:685)',
          ).toBeTruthy()

          // Departments A and B resolve `required` / `required_above_threshold` — NEITHER
          // belongs in the `not_required` section, however much overtime either carries.
          expect(body.rows.some((row) => row.department_id === departmentA)).toBe(false)
          expect(body.rows.some((row) => row.department_id === departmentB)).toBe(false)
        })
      },
    )
  })
})
