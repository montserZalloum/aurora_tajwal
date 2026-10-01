import {
  RULE_KINDS,
  SS_EMPLOYEE_RATE,
  SS_EMPLOYER_RATE,
  type PayCycleEndMode,
  type PayCycleKind,
  type PayCycleStatus,
  type ParticipationRouting,
  type RuleKind,
  type SsCoverageBasis,
  type SsPotWarning,
  type TransferKind,
  type PaymentChannel,
  type PaymentInstructionStatus,
} from '@tajwal/contracts'
import type { RuleSpec } from '../p0/index.js'
import { fixtureId } from '../p0/index.js'
import { seedAttendanceMonthFixture, seedAttendanceRuleLayer, supersedeActiveSystemRuleSetFixture } from '../p3/index.js'
import { ownerPool } from '../../setup.js'
import {
  leaveTypeId,
  loadLeaveTypes,
  loadSsWageBounds,
  loadTaxBrackets,
} from '../../../db/seed/p5/index.js'
import { seedOrgFixture, seedLookupsFixture } from '../p1/index.js'
import { seedPayrollMonthFixture, type PayrollMonthFixture } from './month.js'

export * from './month.js'

/**
 * api/test/fixtures/p5 — the phase-5 fixture set (CONVENTIONS §5; the P3-T03a handoff
 * §A.0's rules, applied again).
 *
 * PLACEMENT RULES, binding on every helper below:
 *   1. A helper lives in the phase whose migration created its table — every table here is
 *      `0500`–`0512`, so every helper is p5's.
 *   2. Every write goes through `ownerPool()`. The app role has no INSERT on some of these
 *      and no TRUNCATE; the owner is the fixture's connection.
 *   3. **A helper that can raise a CHECK must own the CHECK.** Each helper names the
 *      constraints it satisfies so a caller never sees a bare `23514` from a fixture.
 *   4. **No helper may accept a value a trigger or a CHECK owns.** `settlement.net_payable`
 *      is written by `seedSettlementFixture` for its OWN INSERT (the GUC pattern); an
 *      `override` line is ALWAYS an outcome and none is written here.
 *   5. **A fixture may create the SUBJECT of a test, never its OUTCOME** (CONVENTIONS §5).
 *      Every helper's doc says whether it is a SUBJECT and for which spec families.
 *   6. `legal_entity` is never inserted and never left mutated — `setup.ts` preserves it and
 *      `ensureReferenceData()` never restores a column, so `seedPayrollSettingsFixture` is
 *      paired with `resetPayrollSettingsFixture()` and both say so.
 *
 * MONEY IN A FIXTURE IS COMPUTED BY SQL, NEVER BY JS. `payslip_line.amount` is
 * `trunc($exact::numeric, 4)` and `settlement.net_payable` is `trunc($net::numeric, 2)` —
 * inside the INSERT, so the CHECK is satisfied by the database. `truncate()` from
 * `@tajwal/contracts` is deliberately NOT imported here: the allow-list test counts call
 * sites in `api/src`, and the principle holds in a fixture too.
 */

// ---------------------------------------------------------------------- constants

/**
 * A process-wide sequence for every id this module mints (P5-T03 L1 review). The first
 * draft derived ids from slices of the subject's own id — `PINS<settlement tail><channel>`,
 * `ADVN<person tail>` — and two instructions for one settlement's period, or H2's two advances
 * for one person, collided on the id and the second was DROPPED by `ON CONFLICT (id) DO
 * NOTHING`: a fixture that silently seeds less than it was asked for. The sequence never
 * repeats inside one vitest process, and truncation per test (PD-147) means it never has to
 * be reset.
 */
let p5IdSeq = 0
function nextP5Id(prefix: string): string {
  p5IdSeq += 1
  return fixtureId(prefix, p5IdSeq)
}
export const HOUR = 3600
export const P5_PERIOD_MAY = '2026-05'
export const P5_PERIOD_JULY = '2026-07'

/**
 * The Eid al-Adha block as spec §6.4 uses it: «25–30 May as PH where the unit marks them».
 * The corpus files differ on whether 25 May (Independence Day) sits inside the same block,
 * so BOTH spellings are constants and a spec names the one its unit uses:
 *   · `EID_2026`         — 26–30 May, the four-day Eid block the unit profiles recognise.
 *   · `EID_2026_WITH_25TH` — 25–30 May, the six-day block `p2`'s `MAY_PH_BLOCK` and
 *     `seedHolidayFixture` default to (a five-day calendar cannot produce the 48 h Eid lump).
 * See `verification-scripts/05/README.md` §Eid for the per-unit days.
 */
export const EID_2026 = ['2026-05-26', '2026-05-27', '2026-05-28', '2026-05-29', '2026-05-30']
export const EID_2026_WITH_25TH = ['2026-05-25', ...EID_2026]

/**
 * May 2026's Sat–Thu week lengths (spec §2.5's golden example). 1 May 2026 is a FRIDAY,
 * so the Sat–Thu weeks inside May are Sat 2–Thu 7 (6), 9–14 (6), 16–21 (6), 23–28 (6), and
 * Sat 30–Sun 31 (2) — 26 available days. `weekdayMonth` reproduces exactly this.
 */
export const MAY_2026_WEEKS_SAT_THU = [6, 6, 6, 6, 2] as const

// ------------------------------------------------------- fixture actors (FK floors)

let fixtureUserSeq = 0

/** A real `user_account` id for a NOT NULL actor FK, when the caller names none. */
async function p5User(label: string): Promise<string> {
  fixtureUserSeq += 1
  const id = fixtureId(`P5U${label}`, fixtureUserSeq)
  await ownerPool().query(
    `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
     VALUES ($1, 'staff', $2, $2, 'active', 'p5-fixture')
     ON CONFLICT DO NOTHING`,
    [id, `p5-${label.toLowerCase()}-${fixtureUserSeq}`],
  )
  return id
}

// ------------------------------------------------------------ §A · the rule layer

export type SeedPayrollRuleLayerOptions = {
  /** Per-kind parameter patches over the v2 templates' defaults. */
  parameters?: Partial<Record<RuleKind, Record<string, unknown>>>
  effectiveFrom?: string
  /**
   * PD-395: the statutory tables every run reads — `income_tax_bracket` (+ the taxable
   * base) and `ss_wage_bound` — are seeded with the layer; a case whose SUBJECT is their
   * absence (`tax-brackets-empty-halts`) switches one off.
   */
  taxBrackets?: boolean
  ssBounds?: boolean
  /**
   * PD-403 ruling 3: extra rules APPENDED to the v2 system set after the per-kind
   * floors and the carried cohort rules — the corpus site profile's `pay_model` /
   * `ot_rule` attendance-type cohorts (`api/test/corpus/profiles.ts`). They are pushed
   * last so `ruleIds[kind]` keeps naming the priority-0 FLOOR rule each kind started
   * from. With `extraRules` present (even with no `parameters`) the v2 set is built.
   */
  extraRules?: readonly RuleSpec[]
}

export type PayrollRuleLayer = {
  ruleSetId: string
  ruleIds: Record<RuleKind, string>
}

/**
 * `seedPayrollRuleLayer` — the phase-5 rule layer: `seedAttendanceRuleLayer()` (templates +
 * system set + profiles) then, when `parameters` is given, a v2 system set whose rules
 * carry those parameters over the v2 templates (one rule per kind at system scope).
 *
 * Sets `rule_set.effective_from = 2026-01-01` the way `gates/p4/atwil-496h.spec.ts:59-61`
 * does, so the seeded May/July 2026 months resolve rules.
 *
 * A parameter override must be injected into the DRAFT before activation (0006's freeze),
 * which is exactly what `supersedeActiveSystemRuleSetFixture` does. Call this in
 * `beforeEach` (PD-147 truncation) and BEFORE `seedPayrollMonthFixture` when `classify` is on.
 */
export async function seedPayrollRuleLayer(
  options: SeedPayrollRuleLayerOptions = {},
): Promise<PayrollRuleLayer> {
  await seedAttendanceRuleLayer()
  if (options.taxBrackets !== false) await loadTaxBrackets()
  if (options.ssBounds !== false) await loadSsWageBounds()
  const effectiveFrom = options.effectiveFrom ?? '2026-01-01'
  await ownerPool().query(
    `UPDATE rule_set SET effective_from = $1::date WHERE kind = 'system' AND status = 'active'`,
    [effectiveFrom],
  )

  const { rows: incumbents } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM rule_set WHERE kind = 'system' AND status = 'active'`,
  )
  const ruleSetId = incumbents[0]?.id
  if (!ruleSetId) throw new Error('seedPayrollRuleLayer: no active system rule set after the rule layer')
  // Backdating the active set declares that it governed those days all along. A fixture day
  // row seeded earlier with a DRAFT fallback (no system set governed its date yet) is re-pointed
  // at it — the set the runner would have stamped — so coverage does not read fixture-only
  // rule-set drift (classification freshness, 1102). Rows stamped with a system set are left.
  await ownerPool().query(
    `UPDATE day_classification dc
        SET rule_set_id = rs.id, rule_set_version = rs.version
       FROM rule_set rs
      WHERE rs.id = $1 AND dc.entry_date >= $2::date
        AND dc.rule_set_id IN (
          SELECT d.id FROM rule_set d
           WHERE d.kind <> 'system' OR d.status NOT IN ('active', 'superseded'))`,
    [ruleSetId, effectiveFrom],
  )

  if (!options.parameters && (options.extraRules?.length ?? 0) === 0) {
    // PD-384: `ruleIds[kind]` is the GENERIC rule of each kind (lowest priority wins).
    const { rows } = await ownerPool().query<{ kind: RuleKind; id: string }>(
      `SELECT kind, id FROM rule WHERE rule_set_id = $1 ORDER BY priority DESC`,
      [ruleSetId],
    )
    const ruleIds = {} as Record<RuleKind, string>
    for (const row of rows) ruleIds[row.kind] = row.id
    return { ruleSetId, ruleIds }
  }

  // Read the incumbent's OWN rules so the replacement carries the correct targeting,
  // priority, scope level and TEMPLATE (the current v2 version for each kind), and merge
  // the caller's parameters on top of what the template already shipped.
  const { rows: base } = await ownerPool().query<{
    kind: RuleKind
    targeting: Record<string, unknown>
    priority: number
    scope_level: number
    template_id: string
    parameters: Record<string, unknown>
  }>(
    `SELECT r.kind, r.targeting, r.priority, r.scope_level, r.template_id, r.parameters
       FROM rule r
       JOIN rule_set s ON s.id = r.rule_set_id
      WHERE s.kind = 'system' AND s.status = 'active'`,
  )
  // PD-384: the system set carries FOUR pay_model rules — the generic `monthly` floor at
  // priority 0 and three priority-1 rules keyed on attendance_type. The per-kind rule the
  // caller's parameters land on is the GENERIC one (priority 0, the lowest); the others are
  // carried into v2 unchanged, appended after the per-kind rules so `ruleIds[kind]` keeps
  // its RULE_KINDS index.
  const byKind = new Map<RuleKind, (typeof base)[number]>()
  for (const row of base) {
    const held = byKind.get(row.kind)
    if (!held || row.priority < held.priority) byKind.set(row.kind, row)
  }
  const carried = base.filter((row) => byKind.get(row.kind) !== row)

  const rules: RuleSpec[] = RULE_KINDS.map((kind) => {
    const incumbent = byKind.get(kind)
    if (!incumbent) {
      throw new Error(`seedPayrollRuleLayer: the active system set has no ${kind} rule to build on`)
    }
    return {
      kind,
      targeting: incumbent.targeting as RuleSpec['targeting'],
      priority: incumbent.priority,
      scopeLevel: incumbent.scope_level as RuleSpec['scopeLevel'],
      templateId: incumbent.template_id,
      parameters: { ...incumbent.parameters, ...options.parameters?.[kind] },
    }
  })
  for (const row of carried) {
    rules.push({
      kind: row.kind,
      targeting: row.targeting as RuleSpec['targeting'],
      priority: row.priority,
      scopeLevel: row.scope_level as RuleSpec['scopeLevel'],
      templateId: row.template_id,
      parameters: row.parameters,
    })
  }
  // PD-403 ruling 3: the caller's extra cohort rules ride LAST, so the per-kind floors
  // keep their `RULE_KINDS` indices in `draft.ruleIds`.
  for (const extra of options.extraRules ?? []) rules.push(extra)

  const draft = await supersedeActiveSystemRuleSetFixture(rules, { effectiveFrom })
  const ruleIds = {} as Record<RuleKind, string>
  RULE_KINDS.forEach((kind, index) => {
    ruleIds[kind] = draft.ruleIds[index] as string
  })
  return { ruleSetId: draft.ruleSetId, ruleIds }
}

// ---------------------------------------------------------- §B · accounting period

export type SeedAccountingPeriodOptions = {
  departmentId: string
  yearMonth: string
  status?: 'open' | 'proposed' | 'closed' | 'reopened'
  proposedBy?: string
  approvedBy?: string
  targetDay?: number
}

/**
 * `seedAccountingPeriodFixture` — one `accounting_period` row. SUBJECT for the close/reopen
 * and period-matrix specs only.
 *
 * Owns 0502's CHECKs:
 *   · `accounting_period_segregation` — proposer ≠ approver (`closed`/`reopened` require
 *     both, so two distinct fixture actors are created when the caller names neither).
 *   · `accounting_period_closed_is_attributed` — `closed` ⇒ `approved_by` AND `closed_at`.
 *   · `accounting_period_department_month` — one row per department-month.
 * `status` is never `closed` without an approver; an `open` row carries no actors.
 */
export async function seedAccountingPeriodFixture(
  options: SeedAccountingPeriodOptions,
): Promise<{ id: string }> {
  const status = options.status ?? 'open'
  const id = nextP5Id(`APER${options.yearMonth.replace('-', '')}`)
  const needsActors = status === 'closed' || status === 'reopened'
  const proposedBy = needsActors
    ? options.proposedBy ?? (await p5User('PERIODPROPOSER'))
    : options.proposedBy ?? null
  const approvedBy = needsActors
    ? options.approvedBy ?? (await p5User('PERIODAPPROVER'))
    : options.approvedBy ?? null
  if (needsActors && proposedBy === approvedBy) {
    throw new Error(
      'seedAccountingPeriodFixture: proposed_by and approved_by must differ ' +
        '(accounting_period_segregation, 0502:53-54)',
    )
  }

  await ownerPool().query(
    `INSERT INTO accounting_period
       (id, department_id, year_month, status, proposed_by, approved_by, target_day_of_month,
        proposed_at, approved_at, closed_at, reopened_count)
     VALUES ($1, $2, $3, $4, $5, $6, $7,
             CASE WHEN $4 IN ('proposed','closed','reopened') THEN now() ELSE NULL END,
             CASE WHEN $4 = 'closed' THEN now() ELSE NULL END,
             CASE WHEN $4 = 'closed' THEN now() ELSE NULL END,
             0)
     ON CONFLICT (id) DO NOTHING`,
    [id, options.departmentId, options.yearMonth, status, proposedBy, approvedBy, options.targetDay ?? null],
  )
  return { id }
}

// ------------------------------------------------------------------- §C · leave

/** Runs the p5 leave-types loader and returns `code → id` (the loader owns the rows). */
export async function seedLeaveTypesFixture(): Promise<Record<string, string>> {
  await loadLeaveTypes()
  return {
    ANNUAL: leaveTypeId('ANNUAL'),
    SICK: leaveTypeId('SICK'),
    BEREAVEMENT: leaveTypeId('BEREAVEMENT'),
    UNPAID: leaveTypeId('UNPAID'),
  }
}

export type SeedLeaveRequestOptions = {
  personId: string
  contractId: string
  leaveTypeId: string
  from: string
  to: string
  days: string | number
  status: 'approved' | 'requested'
  documentKey?: string | null
  approvedBy?: string
  tierApplied?: readonly unknown[]
  countsTowardRestWeek?: boolean | null
}

/**
 * `seedLeaveRequestFixture` — the SUBJECT of leave-pay specs: the APPROVED request.
 *
 * `tier_applied` DEFAULTS TO `[]` because the tier is an OUTCOME the leave service writes
 * at approval — a spec that asserts tiers must approve THROUGH the service, not read them
 * off a fixture row. Owns 0506's `leave_request_dates` (to ≥ from),
 * `leave_request_decided_has_time` (approved ⇒ `decided_at`) and `days > 0`.
 */
export async function seedLeaveRequestFixture(
  options: SeedLeaveRequestOptions,
): Promise<{ id: string }> {
  const id = nextP5Id(`LVRQ${options.from.replaceAll('-', '')}`)
  const days = String(options.days)
  const approvedBy =
    options.status === 'approved' ? options.approvedBy ?? (await p5User('LEAVEAPPROVER')) : null

  await ownerPool().query(
    `INSERT INTO leave_request
       (id, person_id, employment_contract_id, leave_type_id, from_date, to_date, days, status,
        document_key, approved_by, tier_applied, decided_at, counts_toward_rest_week)
     VALUES ($1, $2, $3, $4, $5::date, $6::date, $7::numeric, $8, $9, $10, $11::jsonb,
             CASE WHEN $8 = 'approved' THEN now() ELSE NULL END, $12)
     ON CONFLICT (id) DO NOTHING`,
    [
      id,
      options.personId,
      options.contractId,
      options.leaveTypeId,
      options.from,
      options.to,
      days,
      options.status,
      options.documentKey ?? null,
      approvedBy,
      JSON.stringify(options.tierApplied ?? []),
      options.countsTowardRestWeek ?? null,
    ],
  )
  return { id }
}

export type SeedLeaveBalanceOptions = {
  personId: string
  leaveTypeId: string
  asOf: string
  openingDays: string | number
  anchor: string
  source?: 'opening'
}

/**
 * `seedLeaveBalanceFixture` — one `leave_balance` row. Owns
 * `leave_balance_arithmetic` (`available = opening + accrued − taken + adjusted`); this
 * helper writes only `opening_days` and computes `available` in SQL, so the CHECK is satisfied
 * by the database rather than by JS arithmetic.
 */
export async function seedLeaveBalanceFixture(
  options: SeedLeaveBalanceOptions,
): Promise<{ id: string }> {
  const id = nextP5Id(`LVBL${options.asOf.replaceAll('-', '')}`)
  await ownerPool().query(
    `INSERT INTO leave_balance
       (id, person_id, leave_type_id, as_of, opening_days, accrued, taken, adjusted, available,
        contract_year_anchor, source)
     VALUES ($1, $2, $3, $4::date, $5::numeric, 0, 0, 0,
             ($5::numeric + 0 - 0 + 0), $6::date, $7)
     ON CONFLICT (id) DO NOTHING`,
    [id, options.personId, options.leaveTypeId, options.asOf, String(options.openingDays), options.anchor, options.source ?? 'opening'],
  )
  return { id }
}

// ------------------------------------------------------------------ §D · advances

export type SeedAdvanceOptions = {
  personId: string
  requestedAmount: string | number
  approvedAmount?: string | number | null
  status:
    | 'requested'
    | 'under_review'
    | 'approved'
    | 'disbursed'
    | 'completed'
    | 'rejected'
    | 'cancelled'
  voucherNo?: string | null
  channel?: 'bank' | 'cash' | 'exchange_house' | 'wallet' | null
  disbursedAt?: string | null
  installments?: ReadonlyArray<{
    sequence: number
    duePeriod: string
    amount: string | number
    /** A POSTED instalment names the payslip_line that withheld it (BR-12: balance = total − posted). */
    postedPayslipLineId?: string | null
  }>
  recoveryStatus?: 'none' | 'in_recovery' | 'written_off' | 'recovered'
}

/**
 * `seedAdvanceFixture` — SUBJECT for the advance-balance, reconciliation and recovery specs.
 *
 * OWNS `advance_voucher_has_key` and `advance_voucher_not_blank` (0507): a caller asking for
 * `status: 'disbursed'` without a `voucherNo` gets a thrown fixture error naming the CHECK,
 * never a bare `23514`. A non-empty voucher is unique per legal entity, so two vouchers in
 * one test must differ.
 */
export async function seedAdvanceFixture(
  options: SeedAdvanceOptions,
): Promise<{ id: string; installmentIds: string[] }> {
  const disbursed = options.status === 'disbursed' || options.status === 'completed'
  if (disbursed && (options.voucherNo === undefined || options.voucherNo === null)) {
    throw new Error(
      'seedAdvanceFixture: a disbursed/completed advance needs a voucher_no — ' +
        '`advance_voucher_has_key` (0507:79-81) is the CHECK it would otherwise raise',
    )
  }
  if (options.voucherNo === '') {
    throw new Error(
      'seedAdvanceFixture: voucher_no may not be blank — `advance_voucher_not_blank` (0507:84)',
    )
  }

  const id = nextP5Id('ADVN')
  await ownerPool().query(
    `INSERT INTO advance
       (id, person_id, requested_amount, approved_amount, voucher_no, channel, disbursed_at,
        status, recovery_status)
     VALUES ($1, $2, $3::numeric, $4::numeric, $5, $6, $7::timestamptz, $8, $9)
     ON CONFLICT (id) DO NOTHING`,
    [
      id,
      options.personId,
      String(options.requestedAmount),
      options.approvedAmount == null ? null : String(options.approvedAmount),
      options.voucherNo ?? null,
      options.channel ?? null,
      options.disbursedAt ?? null,
      options.status,
      options.recoveryStatus ?? 'none',
    ],
  )

  const installmentIds: string[] = []
  for (const installment of options.installments ?? []) {
    const installmentId = fixtureId(`ADVI${id.slice(-8)}${installment.sequence}`, installment.sequence)
    await ownerPool().query(
      `INSERT INTO advance_installment (advance_id, sequence, due_period, amount, posted_payslip_line_id)
       VALUES ($1, $2, $3, $4::numeric, $5)
       ON CONFLICT (advance_id, sequence) DO NOTHING`,
      [id, installment.sequence, installment.duePeriod, String(installment.amount), installment.postedPayslipLineId ?? null],
    )
    installmentIds.push(installmentId)
  }

  return { id, installmentIds }
}

export type SeedAdvanceWindowOptions = {
  scopeRef: string
  opensAt: string
  closesAt: string
  openedBy?: string
}

/**
 * `seedAdvanceRequestWindowFixture` — one `advance_request_window`. Owns
 * `advance_request_window_open_range` (`closes_at > opens_at`).
 */
export async function seedAdvanceRequestWindowFixture(
  options: SeedAdvanceWindowOptions,
): Promise<{ id: string }> {
  const id = nextP5Id('ADVW')
  const openedBy = options.openedBy ?? (await p5User('ADVWINDOW'))
  await ownerPool().query(
    `INSERT INTO advance_request_window (id, scope_ref, opens_at, closes_at, opened_by)
     VALUES ($1, $2, $3::timestamptz, $4::timestamptz, $5)
     ON CONFLICT (id) DO NOTHING`,
    [id, options.scopeRef, options.opensAt, options.closesAt, openedBy],
  )
  return { id }
}

// ------------------------------------------------------- §E · SS bounds and tax

export type SeedSsWageBoundRow = {
  key: string
  validFrom: string
  validTo: string | null
  ceiling: string
  employeeRate?: string
  employerRate?: string
  source?: string
  confirmed?: boolean
}

/**
 * `seedSsWageBoundFixture` — runs the p5 seed loader by default; a caller that passes `rows`
 * gets exactly those instead. Owns `ss_wage_bound_no_overlap` (the EXCLUDE) by writing
 * deterministic ids, so a repeated call is a no-op rather than an overlap.
 */
export async function seedSsWageBoundFixture(
  options: { rows?: readonly SeedSsWageBoundRow[] } = {},
): Promise<void> {
  if (!options.rows) {
    await loadSsWageBounds()
    return
  }
  for (const row of options.rows) {
    await ownerPool().query(
      `INSERT INTO ss_wage_bound
         (id, legal_entity_id, valid_from, valid_to, ceiling, floor, employee_rate,
          employer_rate, source, confirmed)
       VALUES ($1, default_legal_entity_id(), $2::date, $3::date, $4::numeric, NULL,
               $5::numeric, $6::numeric, $7, $8)
       ON CONFLICT (id) DO NOTHING`,
      [
        fixtureId(`SSWB${row.key}`, 1),
        row.validFrom,
        row.validTo,
        row.ceiling,
        row.employeeRate ?? SS_EMPLOYEE_RATE,
        row.employerRate ?? SS_EMPLOYER_RATE,
        row.source ?? 'fixture',
        row.confirmed ?? false,
      ],
    )
  }
}

/**
 * `seedTaxBracketsFixture` — the seed loader. `empty: true` seeds NOTHING and asserts the
 * table is empty for the default entity: the halt path (`TaxBracketsMissing`) is proved
 * against a genuinely empty set, not one a later seed repopulates.
 */
export async function seedTaxBracketsFixture(options: { empty?: boolean } = {}): Promise<void> {
  if (options.empty) {
    const { rows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM income_tax_bracket WHERE legal_entity_id = default_legal_entity_id()`,
    )
    if (rows[0]?.n !== '0') {
      throw new Error(
        `seedTaxBracketsFixture({ empty: true }): expected no brackets for the default entity, ` +
          `found ${rows[0]?.n}`,
      )
    }
    return
  }
  await loadTaxBrackets()
}

// -------------------------------------------------------- §F · payroll settings

export type SeedPayrollSettingsOptions = {
  legalEntityId?: string
  otAuthorizationGateFrom?: string | null
  advanceRecoveryDetectAfterPeriods?: number
  closeTargetDay?: number
}

/**
 * `seedPayrollSettingsFixture` — UPDATEs the `payroll_setting` row (0500) and
 * `legal_entity.ot_authorization_gate_from` (PD-353).
 *
 * **IT MUST BE PAIRED WITH `resetPayrollSettingsFixture()`.** `setup.ts:52` preserves
 * `legal_entity` from truncation and `ensureReferenceData()` re-inserts it
 * `ON CONFLICT DO NOTHING`, so it NEVER restores a column: a gate date this helper sets
 * leaks into every later file in the vitest process. This is `p3`'s
 * `withAttendanceSettings` shape (PD-148) — read that file's header before changing this one.
 * The restore is explicit here rather than `with…` because the setting is read during setup
 * across several `it()`s, not inside one callback.
 */
export async function seedPayrollSettingsFixture(
  options: SeedPayrollSettingsOptions = {},
): Promise<void> {
  const legalEntityId = options.legalEntityId
  if (options.otAuthorizationGateFrom !== undefined) {
    const gate = options.otAuthorizationGateFrom
    if (gate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(gate)) {
      throw new Error(
        `seedPayrollSettingsFixture: otAuthorizationGateFrom must be YYYY-MM-DD or null, got ${JSON.stringify(gate)}`,
      )
    }
    await ownerPool().query(
      `UPDATE legal_entity SET ot_authorization_gate_from = $1::date
        WHERE id = COALESCE($2, default_legal_entity_id())`,
      [gate, legalEntityId ?? null],
    )
  }

  if (
    options.advanceRecoveryDetectAfterPeriods !== undefined ||
    options.closeTargetDay !== undefined
  ) {
    const { rowCount } = await ownerPool().query(
      `UPDATE payroll_setting
          SET advance_recovery_detect_after_periods =
                COALESCE($2::int, advance_recovery_detect_after_periods),
              close_target_day = COALESCE($3::int, close_target_day),
              updated_at = now()
        WHERE legal_entity_id = COALESCE($1, default_legal_entity_id())`,
      [
        legalEntityId ?? null,
        options.advanceRecoveryDetectAfterPeriods ?? null,
        options.closeTargetDay ?? null,
      ],
    )
    // `setup.ts` truncates `payroll_setting` per test (it is a business table), so the 0500
    // row is absent and the UPDATE matches nothing on a fresh test. Upsert the row here so
    // the settings actually apply; the CHECK defaults are the migration's own.
    if (rowCount === 0) {
      await ownerPool().query(
        `INSERT INTO payroll_setting
           (legal_entity_id, advance_recovery_detect_after_periods, close_target_day)
         VALUES (COALESCE($1, default_legal_entity_id()), COALESCE($2::int, 2), COALESCE($3::int, 5))
         ON CONFLICT (legal_entity_id) DO NOTHING`,
        [legalEntityId ?? null, options.advanceRecoveryDetectAfterPeriods ?? null, options.closeTargetDay ?? null],
      )
    }
  }
}

/**
 * `resetPayrollSettingsFixture` — restores the phase-5 settings to the values migration 0500
 * and `0003` created: gate NULL, recovery detection 2, close target day 5. The paired helper
 * to `seedPayrollSettingsFixture`; call it in `afterEach`/`afterAll`.
 */
export async function resetPayrollSettingsFixture(): Promise<void> {
  await ownerPool().query(
    `UPDATE legal_entity SET ot_authorization_gate_from = NULL WHERE id = default_legal_entity_id()`,
  )
  await ownerPool().query(
    `UPDATE payroll_setting
        SET advance_recovery_detect_after_periods = 2, close_target_day = 5, updated_at = now()
      WHERE legal_entity_id = default_legal_entity_id()`,
  )
}

// ------------------------------------------------------------- §G · pay cycles

export type SeedPayCycleParticipant = {
  contractId: string
  personId: string
  routing: ParticipationRouting
  personalDailyRate?: string | null
  workPackageId?: string | null
}

export type SeedPayCycleOptions = {
  kind: PayCycleKind
  periodStart: string
  periodEnd?: string | null
  endMode: PayCycleEndMode
  status: PayCycleStatus
  declaredStandardDayHours?: number | null
  participants: readonly SeedPayCycleParticipant[]
  /** `pay_cycle.opened_by`/`closed_by` are nullable; a caller may name real actors. */
  openedBy?: string
  /** J2: the cycle's work packages (with their PO refs on the package rows). Default none. */
  workPackageIds?: readonly string[]
}

/**
 * `seedPayCycleFixture` — SUBJECT for the free-date-cycle specs (J1–J6, window breach,
 * close-by-decision). Owns 0501's `pay_cycle_period_order`,
 * `pay_cycle_open_ended_is_decided` and `declared_standard_day_hours > 0`, plus the
 * participation PK `(pay_cycle_id, employment_contract_id)`.
 */
export async function seedPayCycleFixture(
  options: SeedPayCycleOptions,
): Promise<{ id: string }> {
  const id = nextP5Id(`PAYC${options.periodStart.replaceAll('-', '')}`)
  await ownerPool().query(
    `INSERT INTO pay_cycle
       (id, kind, period_start, period_end, end_mode, status, opened_by,
        declared_standard_day_hours, work_package_ids)
     VALUES ($1, $2, $3::date, $4::date, $5, $6, $7, $8, $9::text[])
     ON CONFLICT (id) DO NOTHING`,
    [
      id,
      options.kind,
      options.periodStart,
      options.periodEnd ?? null,
      options.endMode,
      options.status,
      options.openedBy ?? null,
      options.declaredStandardDayHours ?? null,
      [...(options.workPackageIds ?? [])],
    ],
  )

  for (const participant of options.participants) {
    await ownerPool().query(
      `INSERT INTO pay_cycle_participation
         (pay_cycle_id, employment_contract_id, person_id, work_package_id, routing,
          personal_daily_rate)
       VALUES ($1, $2, $3, $4, $5, $6::numeric)
       ON CONFLICT (pay_cycle_id, employment_contract_id) DO NOTHING`,
      [
        id,
        participant.contractId,
        participant.personId,
        participant.workPackageId ?? null,
        participant.routing,
        participant.personalDailyRate ?? null,
      ],
    )
  }

  return { id }
}

// -------------------------------------------------------------- §H · pay runs

export type SeedPayrollRunOptions = {
  accountingPeriodId?: string
  payCycleId?: string
  versionKind: 'audit' | 'post_audit' | 'payment'
  sequence?: number
  status?: 'queued' | 'running' | 'halted' | 'completed' | 'failed' | 'frozen'
  /** The rule set snapshot. Omitted: the active system set. */
  ruleSetId?: string
  computedBy?: string
  frozen?: boolean
}

/**
 * `seedPayrollRunFixture` — the SUBJECT for slip / settlement / instruction / override / close
 * specs ONLY (the run an override addresses, the payment run a close freezes — lane L5): a
 * run row with no slips.
 *
 * **T05's run-lifecycle specs must NOT use it** — there the run is the OUTCOME of
 * `PayrollRunService.start`, and a fixture-written run would satisfy the assertions without
 * the service.
 *
 * Owns 0503's `payroll_run_has_subject`, `payroll_run_version_slot` and
 * `payroll_run_frozen_is_status`; reads `rule_set_version` from the named set.
 */
export async function seedPayrollRunFixture(
  options: SeedPayrollRunOptions,
): Promise<{ id: string }> {
  const sequence = options.sequence ?? 1
  const status = options.status ?? 'completed'
  const frozen = options.frozen ?? status === 'frozen'
  const ruleSetId = options.ruleSetId ?? (await activeSystemRuleSetId())
  const computedBy = options.computedBy ?? (await p5User('RUNCOMPUTER'))

  const { rows: sets } = await ownerPool().query<{ version: number }>(
    `SELECT version FROM rule_set WHERE id = $1`,
    [ruleSetId],
  )
  const ruleSetVersion = sets[0]?.version
  if (ruleSetVersion === undefined) {
    throw new Error(`seedPayrollRunFixture: no rule_set ${ruleSetId}`)
  }

  const id = nextP5Id(`PRUN${options.versionKind.slice(0, 3).toUpperCase()}${sequence}`)
  await ownerPool().query(
    `INSERT INTO payroll_run
       (id, accounting_period_id, pay_cycle_id, version_kind, sequence, status, rule_snapshot_id,
        rule_set_version, frozen, computed_by, computed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
             CASE WHEN $6 IN ('completed','halted','frozen') THEN now() ELSE NULL END)
     ON CONFLICT (id) DO NOTHING`,
    [
      id,
      options.accountingPeriodId ?? null,
      options.payCycleId ?? null,
      options.versionKind,
      sequence,
      status,
      ruleSetId,
      ruleSetVersion,
      frozen,
      computedBy,
    ],
  )
  return { id }
}

async function activeSystemRuleSetId(): Promise<string> {
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM rule_set WHERE kind = 'system' AND status = 'active' LIMIT 1`,
  )
  const id = rows[0]?.id
  if (!id) {
    throw new Error(
      'seedPayrollRunFixture: no active system rule set — call seedPayrollRuleLayer() first',
    )
  }
  return id
}

// --------------------------------------------------------------- §I · payslips

export type SeedPayslipLine = {
  lineType: string
  hourClass?: string | null
  quantitySeconds?: number | null
  quantity?: string | null
  unitRate?: string | null
  exactAmount: string
  sequence?: number
  attendanceRecordId?: string | null
}

export type SeedPayslipOptions = {
  payrollRunId: string
  personId: string
  contractId: string
  periodRef: string
  gross: string
  deductions: string
  net: string
  isPrimary?: boolean
  status?: 'computed' | 'halted' | 'approved' | 'settled' | 'held'
  haltReason?: string | null
  lines?: readonly SeedPayslipLine[]
}

/**
 * `seedPayslipFixture` — **SUBJECT for settlement / instruction / transfer / INV-4 / INV-12 /
 * INV-13 / INV-14 specs, the advance-reconciliation specs (H3's withheld lines — lane L4), and
 * the override / close specs (the slip an override addresses, the slip a frozen run holds —
 * lane L5) ONLY. NEVER for pay-model, rest, leave, allowance, SS or tax specs — there the slip
 * is the OUTCOME the run produces.** Naming the files: `gates/p5/…` slip-read, settlement,
 * override and close specs and `cases/h/h3` may seed one; `cases/e/*`, `cases/f/*`,
 * `cases/g/*` and the pay-model gates must run the engine instead.
 *
 * `amount` IS COMPUTED IN SQL — `trunc($exact::numeric, 4)` inside the INSERT — so
 * `payslip_line_amount_is_truncated_exact` (0504) is satisfied by the database and no
 * `truncate()` call exists in a fixture. Owns `payslip_halt_consistent`,
 * `payslip_run_contract_unique`, `payslip_line_quantity_shape`,
 * `payslip_line_amount_is_truncated_exact`, `payslip_line_override_consistent`,
 * `payslip_line_settlement_needs_category` and `payslip_line_slip_sequence`.
 */
export async function seedPayslipFixture(
  options: SeedPayslipOptions,
): Promise<{ id: string; lineIds: string[] }> {
  const status = options.status ?? 'computed'
  const haltReason = options.haltReason ?? null
  if (status === 'halted' && haltReason === null) {
    throw new Error(
      'seedPayslipFixture: a halted slip needs a halt_reason — `payslip_halt_consistent` (0504:70-71)',
    )
  }
  if (status !== 'halted' && haltReason !== null) {
    throw new Error(
      'seedPayslipFixture: a non-halted slip may not carry a halt_reason — `payslip_halt_consistent` (0504:70-71)',
    )
  }

  const id = nextP5Id('PSLP')
  await ownerPool().query(
    `INSERT INTO payslip
       (id, payroll_run_id, person_id, employment_contract_id, is_person_primary, gross,
        deductions, net, status, halt_reason, period_ref)
     VALUES ($1, $2, $3, $4, $5, $6::numeric, $7::numeric, $8::numeric, $9, $10, $11)
     ON CONFLICT (id) DO NOTHING`,
    [
      id,
      options.payrollRunId,
      options.personId,
      options.contractId,
      options.isPrimary ?? false,
      options.gross,
      options.deductions,
      options.net,
      status,
      haltReason,
      options.periodRef,
    ],
  )

  const lineIds: string[] = []
  for (const [index, line] of (options.lines ?? []).entries()) {
    const sequence = line.sequence ?? index + 1
    const lineId = fixtureId(`PSLN${id.slice(-10)}${sequence}`, sequence)
    const hourClass = line.hourClass ?? null
    const quantitySeconds = line.quantitySeconds ?? null
    if (hourClass !== null && quantitySeconds === null) {
      throw new Error(
        'seedPayslipFixture: an hour-class line needs quantitySeconds — ' +
          '`payslip_line_quantity_shape` (0504:133-135)',
      )
    }
    if (hourClass === null && quantitySeconds !== null) {
      throw new Error(
        'seedPayslipFixture: a non-hour-class line may not carry quantitySeconds — ' +
          '`payslip_line_quantity_shape` (0504:133-135)',
      )
    }
    // `amount` is the database's truncation of `exact_amount`, never JS's.
    await ownerPool().query(
      `INSERT INTO payslip_line
         (id, payslip_id, line_type, hour_class, quantity_seconds, quantity, unit_rate,
          exact_amount, amount, attendance_record_id, sequence)
       VALUES ($1, $2, $3, $4, $5, $6::numeric, $7::numeric, $8::numeric,
               trunc($8::numeric, 4), $9, $10)
       ON CONFLICT (payslip_id, sequence) DO NOTHING`,
      [
        lineId,
        id,
        line.lineType,
        hourClass,
        quantitySeconds,
        line.quantity ?? null,
        line.unitRate ?? null,
        line.exactAmount,
        line.attendanceRecordId ?? null,
        sequence,
      ],
    )
    lineIds.push(lineId)
  }

  return { id, lineIds }
}

// -------------------------------------------------------------- §J · settlements

export type SeedSettlementOptions = {
  payCycleId?: string | null
  personId: string
  periodRef: string
  payslipIds: readonly string[]
  gross: string
  deductions: string
  net: string
  settled?: boolean
  settledBy?: string
}

/**
 * `seedSettlementFixture` — **SUBJECT for instruction / file / hold / release specs ONLY
 * (INV-13, INV-14, channel schemas, recall). NEVER for INV-6 or the settlement-assembly
 * specs — there `net_payable` is the OUTCOME of `settle()`.**
 *
 * When `settled`, this helper sets `tajwal.settle_write = 'on'` TRANSACTION-LOCALLY (one
 * client, BEGIN/set_config/INSERT/COMMIT — `p3/month.ts`'s pattern) and writes
 * `net_payable = trunc($net::numeric, 2)` in SQL. It is the ONLY fixture permitted to set
 * that GUC (PD-356); no fixture may set `tajwal.override_apply`.
 */
export async function seedSettlementFixture(
  options: SeedSettlementOptions,
): Promise<{ id: string }> {
  const id = nextP5Id(`STLM${options.periodRef.replace('-', '')}`)
  const settled = options.settled ?? false
  const settledBy = settled ? options.settledBy ?? (await p5User('SETTLER')) : null

  const client = await ownerPool().connect()
  try {
    await client.query('BEGIN')
    if (settled) await client.query(`SELECT set_config('tajwal.settle_write', 'on', true)`)
    await client.query(
      `INSERT INTO settlement
         (id, pay_cycle_id, person_id, period_ref, payslip_ids, gross, deductions, net,
          net_payable, settled_at, settled_by, status)
       VALUES ($1, $2, $3, $4, $5::text[], $6::numeric, $7::numeric, $8::numeric,
               CASE WHEN $9::boolean THEN trunc($8::numeric, 2) ELSE NULL END,
               CASE WHEN $9::boolean THEN now() ELSE NULL END,
               $10, CASE WHEN $9::boolean THEN 'settled' ELSE 'assembled' END)
       ON CONFLICT (id) DO NOTHING`,
      [
        id,
        options.payCycleId ?? null,
        options.personId,
        options.periodRef,
        [...options.payslipIds],
        options.gross,
        options.deductions,
        options.net,
        settled,
        settledBy,
      ],
    )
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }

  return { id }
}

// -------------------------------------------------- §K · payment instructions etc.

export type SeedPaymentInstructionOptions = {
  settlementId: string
  personId: string
  channel: PaymentChannel
  channelData: Record<string, unknown>
  status?: PaymentInstructionStatus
  heldBy?: string
  heldReasonCodeId?: string
  paymentFileId?: string | null
}

/**
 * `seedPaymentInstructionFixture` — SUBJECT for the hold/release and channel-schema specs.
 *
 * `amount` is READ FROM THE SETTLEMENT, never passed: the INSERT selects
 * `settlement.net_payable`. That makes the `P5003` trigger satisfied BY CONSTRUCTION — and
 * makes an unsettled settlement (NULL net_payable) raise `P5003` rather than a fixture error,
 * which is the behaviour the channel specs pin. A «موقف» status names holder, time and reason.
 */
export async function seedPaymentInstructionFixture(
  options: SeedPaymentInstructionOptions,
): Promise<{ id: string }> {
  const id = nextP5Id(`PINS${options.channel.slice(0, 4)}`)
  const status = options.status ?? 'normal'
  const heldBy =
    status === 'موقف' ? options.heldBy ?? (await p5User('HOLDER')) : options.heldBy ?? null
  if (status === 'موقف' && !options.heldReasonCodeId) {
    throw new Error(
      'seedPaymentInstructionFixture: a موقف instruction needs a held_reason_code_id — ' +
        '`payment_instruction_held_is_complete` (0510:153-155)',
    )
  }

  await ownerPool().query(
    `INSERT INTO payment_instruction
       (id, settlement_id, person_id, channel, status, amount, channel_data, held_by, held_at,
        held_reason_code_id, payment_file_id)
     SELECT $1, $2, $3, $4, $5, s.net_payable, $6::jsonb, $7,
            CASE WHEN $5 = 'موقف' THEN now() ELSE NULL END, $8, $9
       FROM settlement s WHERE s.id = $2
     ON CONFLICT (id) DO NOTHING`,
    [
      id,
      options.settlementId,
      options.personId,
      options.channel,
      status,
      JSON.stringify(options.channelData),
      heldBy,
      options.heldReasonCodeId ?? null,
      options.paymentFileId ?? null,
    ],
  )
  return { id }
}

export type SeedPaymentFileOptions = {
  channel: PaymentChannel
  scopeRef: string
  generatedBy?: string
  instructionIds?: readonly string[]
  storageKey?: string
  sha256?: string
  /** `generated` (default) or `transmitted` — a recall (runbook 4) follows a transmission (spec §2.16). */
  status?: 'generated' | 'transmitted'
  transmittedAt?: string
}

/**
 * `seedPaymentFileFixture` — SUBJECT for the recall specs ONLY. Owns `payment_file`'s NOT
 * NULL `storage_key`/`sha256`/`generated_by` and reads `instruction_count`/`total` from the
 * instructions it names. A file holds `status = 'normal'` instructions only (INV-13), so it
 * refuses to file a held one rather than tripping `payment_instruction_filed_is_normal`.
 */
export async function seedPaymentFileFixture(
  options: SeedPaymentFileOptions,
): Promise<{ id: string }> {
  const id = nextP5Id(`PFIL${options.channel.slice(0, 4)}`)
  const generatedBy = options.generatedBy ?? (await p5User('FILEGENERATOR'))
  const instructionIds = [...(options.instructionIds ?? [])]

  const { rows } = await ownerPool().query<{ count: string; total: string }>(
    `SELECT count(*)::text AS count, COALESCE(sum(amount), 0)::text AS total
       FROM payment_instruction WHERE id = ANY($1::text[])`,
    [instructionIds],
  )
  const count = Number(rows[0]?.count ?? '0')
  const total = rows[0]?.total ?? '0'

  await ownerPool().query(
    `INSERT INTO payment_file
       (id, channel, scope_ref, generated_by, storage_key, instruction_count, total, status, sha256,
        transmitted_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7::numeric, $9, $8,
             CASE WHEN $9 = 'transmitted' THEN COALESCE($10::timestamptz, now()) ELSE NULL END)
     ON CONFLICT (id) DO NOTHING`,
    [
      id,
      options.channel,
      options.scopeRef,
      generatedBy,
      options.storageKey ?? `fixtures/p5/${id}`,
      count,
      total,
      options.sha256 ?? 'fixture-sha256',
      options.status ?? 'generated',
      options.transmittedAt ?? null,
    ],
  )

  if (instructionIds.length > 0) {
    await ownerPool().query(
      `UPDATE payment_instruction SET payment_file_id = $1
        WHERE id = ANY($2::text[]) AND status = 'normal'`,
      [id, instructionIds],
    )
  }

  return { id }
}

export type SeedSuspenseBalanceOptions = {
  personId: string
  amount: string
  reason: string
  source?: 'hold' | 'recall' | 'opening_withheld_unvouchered' | 'opening_held'
  sourceRef?: string | null
}

/** `seedSuspenseBalanceFixture` — one `suspense_balance`. Owns `amount > 0`, `source ∈`, `cleared_pair`. */
export async function seedSuspenseBalanceFixture(
  options: SeedSuspenseBalanceOptions,
): Promise<{ id: string }> {
  const id = nextP5Id('SUSB')
  await ownerPool().query(
    `INSERT INTO suspense_balance (id, person_id, amount, reason, source, source_ref)
     VALUES ($1, $2, $3::numeric, $4, $5, $6)
     ON CONFLICT (id) DO NOTHING`,
    [id, options.personId, options.amount, options.reason, options.source ?? 'hold', options.sourceRef ?? null],
  )
  return { id }
}

// ------------------------------------------------------------- §L · transfers

export type SeedInternalTransferOptions = {
  personId: string
  kind: TransferKind
  fromRef: Record<string, unknown>
  toRef: Record<string, unknown>
  hoursSeconds?: number
  amount?: string
  sourceAttendanceRecordIds?: readonly string[]
  decidedBy?: string
  reason: string
  status?: 'draft'
}

/**
 * `seedInternalTransferFixture` — DRAFT ONLY: `applied` is T14's OUTCOME (it writes the
 * `transfer_out`/`transfer_in` lines and zeroes the source's payable), so a fixture that
 * wrote it would satisfy INV-4/INV-6 assertions without the service. Owns
 * `internal_transfer_moves_something` and `internal_transfer_reason_not_blank`.
 */
export async function seedInternalTransferFixture(
  options: SeedInternalTransferOptions,
): Promise<{ id: string }> {
  if (options.hoursSeconds === undefined && options.amount === undefined) {
    throw new Error(
      'seedInternalTransferFixture: a transfer moves hours or an amount — ' +
        '`internal_transfer_moves_something` (0511:47-48)',
    )
  }
  if (options.reason === '') {
    throw new Error(
      'seedInternalTransferFixture: reason may not be blank — `internal_transfer_reason_not_blank` (0511:50)',
    )
  }
  const id = nextP5Id('ITRF')
  const decidedBy = options.decidedBy ?? (await p5User('TRANSFERDECIDER'))
  await ownerPool().query(
    `INSERT INTO internal_transfer
       (id, person_id, from_ref, to_ref, kind, hours_seconds, amount,
        source_attendance_record_ids, decided_by, reason, status)
     VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, $6::int, $7::numeric, $8::text[], $9, $10, 'draft')
     ON CONFLICT (id) DO NOTHING`,
    [
      id,
      options.personId,
      JSON.stringify(options.fromRef),
      JSON.stringify(options.toRef),
      options.kind,
      options.hoursSeconds ?? null,
      options.amount ?? null,
      [...(options.sourceAttendanceRecordIds ?? [])],
      decidedBy,
      options.reason,
    ],
  )
  return { id }
}

// ------------------------------------------------------- §M · SS assessments

export type SeedSsAssessmentOptions = {
  personId: string
  yearMonth: string
  aggregatedDays: number
  covered: boolean
  coverageBasis: SsCoverageBasis
  pot: string | null
  potWarning?: SsPotWarning
  employmentTypes?: readonly string[]
  contributingContractIds?: readonly string[]
  contributingStatementIds?: readonly string[]
  employeeShare?: string | null
  employerShare?: string | null
  postingPayslipId?: string | null
  ceilingApplied?: string | null
  payrollRunId?: string | null
  warningReasonCodeId?: string | null
  warningAcknowledgedBy?: string | null
}

/**
 * `seedSsAssessmentFixture` — **SUBJECT for the P-8 read / acknowledge-warning specs ONLY.
 * NEVER for the G-case coverage specs** (`cases/g/*`), where the assessment is the OUTCOME of
 * the run. Owns `ss_assessment`'s PK `(person_id, year_month)`, `aggregated_days BETWEEN 0 AND
 * 31`, `coverage_basis ∈` and `ss_assessment_acknowledgement_is_reasoned` (the three
 * acknowledgement columns move together, and only on a real warning).
 */
export async function seedSsAssessmentFixture(options: SeedSsAssessmentOptions): Promise<void> {
  const warning = options.potWarning ?? 'none'
  const acknowledged =
    options.warningAcknowledgedBy != null && options.warningReasonCodeId != null && warning !== 'none'
  await ownerPool().query(
    `INSERT INTO ss_assessment
       (person_id, year_month, employment_types, aggregated_days, contributing_contract_ids,
        contributing_statement_ids, covered, coverage_basis, pot, employee_share, employer_share,
        posting_payslip_id, pot_warning, warning_reason_code_id, warning_acknowledged_by,
        warning_acknowledged_at, ceiling_applied, payroll_run_id)
     VALUES ($1, $2, $3::text[], $4, $5::text[], $6::text[], $7, $8, $9::numeric, $10::numeric,
             $11::numeric, $12, $13, $14, $15,
             CASE WHEN $16::boolean THEN now() ELSE NULL END, $17::numeric, $18)
     ON CONFLICT (person_id, year_month) DO NOTHING`,
    [
      options.personId,
      options.yearMonth,
      [...(options.employmentTypes ?? [])],
      options.aggregatedDays,
      [...(options.contributingContractIds ?? [])],
      [...(options.contributingStatementIds ?? [])],
      options.covered,
      options.coverageBasis,
      options.pot,
      options.employeeShare ?? null,
      options.employerShare ?? null,
      options.postingPayslipId ?? null,
      warning,
      acknowledged ? options.warningReasonCodeId : null,
      acknowledged ? options.warningAcknowledgedBy : null,
      acknowledged,
      options.ceilingApplied ?? null,
      options.payrollRunId ?? null,
    ],
  )
}

// ------------------------------------------------------------------- §N · EOS

export type SeedEosSubjectOptions = { hireDate: string; payRate: string; enrolmentDate?: string }

/**
 * `seedEosSubjectFixture` — a person + one monthly contract, through
 * `seedPayrollMonthFixture` with `classify: false`. The EOS accrual itself is T12's OUTCOME.
 * `enrolmentDate` is written to `person.ss_enrolled_from` (0513, PD-372) with `ss_enrolled`
 * set, so the service reads the split from the person — the spec passes nothing but `as_of`.
 */
export async function seedEosSubjectFixture(
  options: SeedEosSubjectOptions,
): Promise<PayrollMonthFixture & { enrolmentDate: string | null }> {
  const month = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: options.payRate,
    hireDate: options.hireDate,
    classify: false,
    // The EOS subject states its enrolment explicitly: an enrolment DATE splits the span
    // (PD-372); no date means NOT enrolled — the whole span accrues at 1. (PD-395's default
    // «enrolled, date unknown» would accrue the whole span at the shipped share of 0.)
    ssEnrolled: Boolean(options.enrolmentDate),
  })
  if (options.enrolmentDate) {
    await ownerPool().query(
      `UPDATE person SET ss_enrolled = true, ss_enrolled_from = $2::date WHERE id = $1`,
      [month.person.id, options.enrolmentDate],
    )
  }
  return { ...month, enrolmentDate: options.enrolmentDate ?? null }
}

export type SeedContractAllowanceOptions = {
  contractId: string
  /** An `allowance_type` id — `seedLookupsFixture().allowanceTypeIds[0]` or the seed's. */
  allowanceTypeId: string
  scope: 'general' | 'personal' | 'purpose' | 'bonus'
  /** A decimal STRING, as the column stores it. */
  amount: string
  validFrom?: string
  validTo?: string | null
  /** Required for scope `bonus` (0513: contract_allowance_bonus_is_reasoned). */
  reasonCodeId?: string | null
}

/**
 * `seedContractAllowanceFixture` — one `contract_allowance` row (0513, PD-371): the AMOUNT
 * the allowance calculator multiplies. SUBJECT of the allowance specs
 * (`allowance-proration`, `personal-allowance-never-prorated`) and of the E/F cases that
 * carry an allowance column; the priced `allowance_*` LINE is T09's outcome. Owns
 * `contract_allowance_valid_range`, `_bonus_is_reasoned` (a bonus without a reason throws
 * here, by name) and `_no_overlap` (two windows for one contract-type collide as 23P01).
 */
export async function seedContractAllowanceFixture(
  options: SeedContractAllowanceOptions,
): Promise<{ id: string }> {
  if (options.scope === 'bonus' && !options.reasonCodeId) {
    throw new Error(
      'seedContractAllowanceFixture: a bonus needs reasonCodeId — 0513 contract_allowance_bonus_is_reasoned',
    )
  }
  const id = nextP5Id('CALW')
  await ownerPool().query(
    `INSERT INTO contract_allowance
       (id, employment_contract_id, allowance_type_id, scope, amount, valid_from, valid_to, reason_code_id)
     VALUES ($1, $2, $3, $4, $5::numeric, $6::date, $7::date, $8)`,
    [
      id,
      options.contractId,
      options.allowanceTypeId,
      options.scope,
      options.amount,
      options.validFrom ?? '2026-01-01',
      options.validTo ?? null,
      options.reasonCodeId ?? null,
    ],
  )
  return { id }
}

// --------------------------------------------------------------- read helpers

/** A person's `person_month_deduction` rows for a month (owner pool, read only). */
export async function personMonthDeductionRows(
  personId: string,
  yearMonth: string,
): Promise<Array<Record<string, unknown>>> {
  const { rows } = await ownerPool().query(
    `SELECT * FROM person_month_deduction WHERE person_id = $1 AND year_month = $2 ORDER BY line_type`,
    [personId, yearMonth],
  )
  return rows
}

/** A slip's `payslip_line` rows in sequence (owner pool, read only). */
export async function payslipLines(payslipId: string): Promise<Array<Record<string, unknown>>> {
  const { rows } = await ownerPool().query(
    `SELECT * FROM payslip_line WHERE payslip_id = $1 ORDER BY sequence`,
    [payslipId],
  )
  return rows
}

/** A person's settlement for a period (owner pool, read only). */
export async function settlementOf(
  personId: string,
  periodRef: string,
): Promise<Record<string, unknown> | undefined> {
  const { rows } = await ownerPool().query(
    `SELECT * FROM settlement WHERE person_id = $1 AND period_ref = $2`,
    [personId, periodRef],
  )
  return rows[0]
}

// Re-exported for the month helper's callers.
export { seedAttendanceMonthFixture, seedLookupsFixture, seedOrgFixture }

/**
 * PD-624: the close and the payment run's freeze refuse while any person-day of the
 * department-month is not `payroll_eligible` (0602 — the holding stations up to payroll
 * intake approved). A fixture that closes a month seeds its days `captured` (0301's
 * default), so it approves them here, as the end of a chain would — `status = 'approved'`
 * with no station (0602's `attendance_record_station_matches_status`) — rather than the
 * rule being weakened for fixtures.
 */
export async function approveAttendanceDaysFixture(options: {
  departmentId: string
  yearMonth: string
}): Promise<number> {
  const { rowCount } = await ownerPool().query(
    `UPDATE attendance_record ar
        SET status = 'approved', current_station_id = NULL, current_station_since = NULL
       FROM employment_contract ec
      WHERE ec.id = ar.employment_contract_id
        AND ec.department_id = $1
        AND to_char(ar.entry_date, 'YYYY-MM') = $2
        AND NOT ar.payroll_eligible`,
    [options.departmentId, options.yearMonth],
  )
  return rowCount ?? 0
}
