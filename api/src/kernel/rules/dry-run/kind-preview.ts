import { Money, RULE_KINDS, type RuleKind, type TargetingSubject } from '@tajwal/contracts'
import { withTransaction, type Tx } from '../../../platform/db/tx.js'
import { today } from '../../../platform/time.js'
import { payrollPreviewRegistry, ruleSetActivationHooks } from '../index.js'
import { createTargetingCompiler } from '../resolution.factories.js'
import { loadCandidatesByKind, mergedParameters, rankCandidates, type Candidate } from '../completeness/candidates.js'
import type { CohortSource, DryRunKindOutcome, DryRunReprocessingSummary } from '../index.js'

/**
 * RE-008 / PD-568 — the real preview (owner decision 2). Everything in this file runs
 * INSIDE ONE TRANSACTION THAT IS ALWAYS ROLLED BACK (`buildKindPreview`'s own
 * `withTransaction` call, never `inTransaction` — this must NEVER join an ambient
 * transaction, or throwing its rollback signal would roll back someone ELSE's work).
 *
 * The shape (spec, "Design the orchestrator requires"):
 *   (a) BEFORE  — read the period's current state (day_classification, attendance_record,
 *       payroll slips through the REAL `readPayrollInputs`/evaluator, `PayrollPreviewer`).
 *   (b) hypothetically ACTIVATE — flip `rule_set` exactly as `activation.service.ts` does
 *       (supersede + close the predecessor's window, the draft becomes active,
 *       `effective_from = today()`), then run `ruleSetActivationHooks` — the SAME hook
 *       `activate()` runs, so the SAME reprocessing (repay, then reclassify, open periods
 *       only, `entry_date >= effective_from`) happens, for real, on this transaction.
 *   (c) AFTER — read the now-mutated state the same way.
 *   (d) diff.
 *   (e) ROLLBACK — `buildKindPreview` never lets this transaction commit: it throws a
 *       private sentinel after computing the payload, `withTransaction` rolls back on
 *       any throw, and the sentinel is unwrapped by the caller. `dry-runner.ts` persists
 *       ONLY the returned payload, in its OWN short transaction.
 */

// ---------------------------------------------------------------- kind families (PD-568)

/** Priced through the real payroll evaluator (period- or date-attributable, PD-562). */
const MONEY_KINDS: readonly RuleKind[] = [
  'pay_model',
  'rest_proration',
  'ph_multiplier',
  'rest_day_multiplier',
  'holiday_allowance',
  'ot_rule',
  'allowance_proration',
  'ss_policy',
  'ss_allocation',
  'leave_policy',
  'income_tax',
  'eos',
  'fingerprint_exempt_policy',
]

/** Reshape `day_classification`/`attendance_record.payable_seconds`; read directly. */
const CLASSIFICATION_KINDS: readonly RuleKind[] = [
  'ot_authorization',
  'rounding',
  'grace_policy',
  'transition_day',
  'midnight_ph',
  'qualifying_day',
  'classification_source',
]

/** Measurement-only (PD-545): T-4's own facts, never money. */
const POLICY_KINDS: readonly RuleKind[] = ['lateness_policy', 'absence_policy']

const QUEUE_KINDS: readonly RuleKind[] = ['queue_sla']

/** Phase-7 billing/operational kinds with no dedicated preview path yet (RE-008 §3). */
const BILLING_KINDS: readonly RuleKind[] = ['billing_recognition', 'billing_ot', 'correction_policy']

const PAYABLE_KINDS = new Set<RuleKind>(['rounding', 'grace_policy'])

/**
 * A `payslip_line`'s OWN `rule_id` is not usable to attribute a line to a rule KIND: every
 * premium line a window prices carries `input.ruleId` — the resolved PAY_MODEL rule's id,
 * copied onto every line `buildPremiumLines` builds, never overridden per premium kind
 * (`evaluator.ts`'s `priceMultiWindowPremiums` only overrides `ruleSetId`/`ruleSetVersion`
 * per window, `evaluator.ts:295`). Attributing by `rule_id → rule.kind` would put every
 * rest/OT/holiday-premium delta under `pay_model` — silently wrong, found empirically by
 * this file's own falsifier (`rules-engine-dry-run-preview.spec.ts`, RE-008/PD-568).
 * `(line_type, hour_class)` is a STATIC, stable classification (migration 0504's own CHECK
 * lists every value) and is the correct attribution key.
 */
function kindForLineKey(key: string): RuleKind {
  const [lineType, hourClass] = key.split('|')
  switch (lineType) {
    case 'rest_day_work':
      return 'rest_day_multiplier'
    case 'holiday_work':
      return 'ph_multiplier'
    case 'holiday_allowance':
      return 'holiday_allowance'
    case 'rest_entitlement':
      return 'rest_proration'
    case 'overtime':
      return hourClass === 'unauthorised_overtime' ? 'ot_authorization' : 'ot_rule'
    case 'allowance_general':
    case 'allowance_personal':
    case 'allowance_purpose':
      return 'allowance_proration'
    case 'ss_employee':
    case 'ss_employer_display':
      return 'ss_policy'
    case 'income_tax':
      return 'income_tax'
    case 'eos_accrual':
      return 'eos'
    case 'leave_pay':
      return 'leave_policy'
    default:
      // 'basic' (pay_model itself), plus every settlement/transfer/difference/advance/
      // penalty/bonus line — none of those is one of this table's 26 kinds; folding them
      // into pay_model is the same "unattributed money is the base model's" convention
      // the OLD dry run used, stated here rather than silently dropped.
      return 'pay_model'
  }
}

export type KindPreviewLineDelta = {
  employmentContractId: string
  personNameAr: string | null
  before: string
  after: string
  delta: string
}

export type KindPreviewPayload = {
  effectiveFrom: string
  periodStart: string
  periodEnd: string
  periodBeforeEffective: boolean
  evaluatedContracts: number
  affectedContracts: number
  unaffectedContracts: number
  truncated: boolean
  netPayrollDelta: string
  reprocessing: DryRunReprocessingSummary
  kindOutcomes: DryRunKindOutcome[]
  /** Every evaluated contract's own payroll total delta — merged into `rows` by the caller. */
  employeeDeltas: KindPreviewLineDelta[]
}

const MAX_ACCOUNTING_PERIODS = 25
const MAX_SAMPLE = 20

class PreviewRollback extends Error {
  constructor(public readonly payload: KindPreviewPayload) {
    super('dry-run kind preview rollback (intentional — see kind-preview.ts)')
  }
}

function lastDayOfMonth(period: string): string {
  const [yStr, mStr] = period.split('-')
  const y = Number(yStr)
  const m = Number(mStr)
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`
  const d = new Date(`${next}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

type RuleFingerprint = string
function fingerprintOf(rule: Candidate): RuleFingerprint {
  return JSON.stringify([rule.targeting, rule.priority, rule.templateId, rule.parameters])
}

/** Which kinds have at least one rule that DIFFERS (added, removed or edited) between two sets. */
async function changedKindsOf(
  tx: Tx,
  activeSetId: string | null,
  draftSetId: string,
): Promise<{ changed: Set<RuleKind>; byKind: { active: Map<RuleKind, Candidate[]>; draft: Map<RuleKind, Candidate[]> } }> {
  const draftByKind = await loadCandidatesByKind(tx, draftSetId)
  const activeByKind = activeSetId ? await loadCandidatesByKind(tx, activeSetId) : new Map<RuleKind, Candidate[]>()
  const changed = new Set<RuleKind>()
  for (const kind of RULE_KINDS) {
    const activeSet = new Set((activeByKind.get(kind) ?? []).map(fingerprintOf))
    const draftSet = new Set((draftByKind.get(kind) ?? []).map(fingerprintOf))
    if (activeSet.size !== draftSet.size || [...activeSet].some((f) => !draftSet.has(f))) {
      changed.add(kind)
    }
  }
  return { changed, byKind: { active: activeByKind, draft: draftByKind } }
}

/** The winning rule for a subject under one set's already-loaded, ranked candidates. */
function winnerFor(
  candidatesByKind: Map<RuleKind, Candidate[]>,
  kind: RuleKind,
  subject: TargetingSubject,
  compiler: ReturnType<typeof createTargetingCompiler>,
): Candidate | undefined {
  const ranked = rankCandidates(candidatesByKind.get(kind) ?? []).filter((rule) =>
    compiler.matches(rule.targeting, subject),
  )
  return ranked[0]
}

type ClassificationSnapshotRow = {
  attendance_record_id: string
  employment_contract_id: string
  entry_date: string
  basic_seconds: number
  overtime_seconds: number
  rest_day_seconds: number
  holiday_seconds: number
  ph_allowance_seconds: number
  authorised_overtime_seconds: number
  unauthorised_overtime_seconds: number
  rule_set_id: string
}

async function snapshotClassification(
  tx: Tx,
  legalEntityId: string,
  from: string,
  to: string,
): Promise<Map<string, ClassificationSnapshotRow>> {
  const { rows } = await tx.query<ClassificationSnapshotRow>(
    `SELECT dc.attendance_record_id, dc.employment_contract_id, dc.entry_date::text AS entry_date,
            dc.basic_seconds, dc.overtime_seconds, dc.rest_day_seconds, dc.holiday_seconds,
            dc.ph_allowance_seconds, dc.authorised_overtime_seconds, dc.unauthorised_overtime_seconds,
            dc.rule_set_id
       FROM day_classification dc
      WHERE dc.legal_entity_id = $1 AND dc.entry_date BETWEEN $2::date AND $3::date`,
    [legalEntityId, from, to],
  )
  return new Map(rows.map((row) => [row.attendance_record_id, row]))
}

async function snapshotPayable(
  tx: Tx,
  legalEntityId: string,
  from: string,
  to: string,
): Promise<Map<string, number>> {
  const { rows } = await tx.query<{ id: string; payable_seconds: number }>(
    `SELECT id, payable_seconds FROM attendance_record
      WHERE legal_entity_id = $1 AND entry_date BETWEEN $2::date AND $3::date`,
    [legalEntityId, from, to],
  )
  return new Map(rows.map((row) => [row.id, row.payable_seconds]))
}

/** How many rows in `after` differ from their `before` counterpart, on the named columns. */
function countChanged<T extends Record<string, unknown>>(
  before: Map<string, T>,
  after: Map<string, T>,
  columns: readonly (keyof T)[],
): number {
  let changed = 0
  const ids = new Set([...before.keys(), ...after.keys()])
  for (const id of ids) {
    const b = before.get(id)
    const a = after.get(id)
    if (!b || !a) {
      changed += 1
      continue
    }
    if (columns.some((column) => b[column] !== a[column])) changed += 1
  }
  return changed
}

export async function buildKindPreview(
  deps: { cohorts: CohortSource },
  ruleSetId: string,
  period: string,
  by: string,
): Promise<KindPreviewPayload> {
  try {
    // NEVER `inTransaction()` here: this must open its OWN connection every time, so a
    // caller that happens to already be inside a transaction can never have ITS
    // transaction rolled back by this function's intentional throw.
    await withTransaction((tx) => simulate(tx, deps, ruleSetId, period, by))
  } catch (error) {
    if (error instanceof PreviewRollback) return error.payload
    throw error
  }
  // Unreachable: `simulate` always ends in `throw new PreviewRollback(...)`.
  throw new Error('dry-run kind preview: simulate() returned without throwing PreviewRollback')
}

async function simulate(
  tx: Tx,
  deps: { cohorts: CohortSource },
  ruleSetId: string,
  period: string,
  by: string,
): Promise<never> {
  const { rows: setRows } = await tx.query<{
    id: string
    legal_entity_id: string
    kind: 'system' | 'site_profile'
    version: number
  }>(`SELECT id, legal_entity_id, kind, version FROM rule_set WHERE id = $1`, [ruleSetId])
  const set = setRows[0]
  if (!set) throw new Error(`rule set ${ruleSetId} does not exist`)

  const { rows: activeRows } = await tx.query<{ id: string; version: number }>(
    `SELECT id, version FROM rule_set
      WHERE legal_entity_id = $1 AND kind = 'system' AND status = 'active' AND id <> $2`,
    [set.legal_entity_id, ruleSetId],
  )
  const active = activeRows[0] ?? null

  const effectiveFrom = today()
  const periodStart = `${period}-01`
  const periodEnd = lastDayOfMonth(period)
  const periodBeforeEffective = periodEnd < effectiveFrom

  const { changed: changedKinds, byKind } = await changedKindsOf(tx, active?.id ?? null, ruleSetId)
  const compiler = createTargetingCompiler()
  const subjects = await deps.cohorts.enumerate(period)

  // -------------------------------------------------------------- accounting periods in scope
  const { rows: periodRows } = await tx.query<{
    id: string
    department_id: string | null
    status: string
  }>(
    `SELECT id, department_id, status FROM accounting_period
      WHERE legal_entity_id = $1 AND year_month = $2
      ORDER BY id`,
    [set.legal_entity_id, period],
  )
  const openPeriods = periodRows.filter((row) => row.status !== 'closed')
  const closedPeriodsCount = periodRows.length - openPeriods.length
  const truncated = openPeriods.length > MAX_ACCOUNTING_PERIODS
  const boundedPeriods = truncated ? openPeriods.slice(0, MAX_ACCOUNTING_PERIODS) : openPeriods

  const previewer = payrollPreviewRegistry.current()

  // -------------------------------------------------------------- (a) BEFORE
  const beforeClassification = await snapshotClassification(tx, set.legal_entity_id, periodStart, periodEnd)
  const beforePayable = await snapshotPayable(tx, set.legal_entity_id, periodStart, periodEnd)

  const beforeSlips = new Map<string, { personNameAr: string | null; net: string; lines: Map<string, { amount: string; ruleId: string | null }> }>()
  if (previewer && active) {
    for (const ap of boundedPeriods) {
      const result = await previewer.preview({
        tx,
        accountingPeriodId: ap.id,
        ruleSnapshotId: active.id,
        ruleSetVersion: active.version,
        by,
        realm: 'staff',
      })
      for (const slip of result.slips) {
        beforeSlips.set(slip.employmentContractId, {
          personNameAr: slip.personNameAr,
          net: slip.net,
          lines: new Map(slip.lines.map((line) => [`${line.lineType}|${line.hourClass ?? ''}`, { amount: line.amount, ruleId: line.ruleId }])),
        })
      }
    }
  }

  // -------------------------------------------------------------- (b) hypothetical activation
  if (set.kind === 'system' && active) {
    await tx.query(
      `UPDATE rule_set SET status = 'superseded', superseded_by = $2, effective_to = $3::date
        WHERE id = $1`,
      [active.id, ruleSetId, effectiveFrom],
    )
  }
  // `rule_set_activation_needs_dry_run`'s CHECK requires a `dry_run_report_id` on any
  // `active`/`superseded` row — including THIS hypothetical one, which is exactly the
  // report this preview is computing right now (chicken-and-egg). A throwaway
  // placeholder row satisfies the constraint; it rolls back with everything else and
  // nothing ever reads it.
  const placeholderReportId = `${ruleSetId}-preview-${effectiveFrom}`
  await tx.query(
    `INSERT INTO dry_run_report (id, rule_set_id, version_hash, period, ran_by)
     VALUES ($1, $2, 'preview', $3, $4)`,
    [placeholderReportId, ruleSetId, period, by],
  )
  await tx.query(
    `UPDATE rule_set
        SET status = 'active', effective_from = $2::date, activated_by = $3, activated_at = now(),
            dry_run_report_id = $4
      WHERE id = $1`,
    [ruleSetId, effectiveFrom, by, placeholderReportId],
  )

  const hookResults = await ruleSetActivationHooks.run({
    tx,
    legalEntityId: set.legal_entity_id,
    ruleSetId,
    ruleSetKind: set.kind,
    effectiveFrom,
    activatedBy: by,
    realm: 'staff',
  })
  const reprocessing = hookResults.reduce<DryRunReprocessingSummary>(
    (sum, result) => ({
      recordsRepaid: sum.recordsRepaid + result.reprocessing.recordsRepaid,
      recordsReclassified: sum.recordsReclassified + result.reprocessing.recordsReclassified,
      openPeriodsAffected: sum.openPeriodsAffected + result.reprocessing.openPeriodsAffected,
      closedPeriodsSkipped: sum.closedPeriodsSkipped + result.reprocessing.closedPeriodsSkipped,
    }),
    { recordsRepaid: 0, recordsReclassified: 0, openPeriodsAffected: 0, closedPeriodsSkipped: 0 },
  )

  // -------------------------------------------------------------- (c) AFTER
  const afterClassification = await snapshotClassification(tx, set.legal_entity_id, periodStart, periodEnd)
  const afterPayable = await snapshotPayable(tx, set.legal_entity_id, periodStart, periodEnd)

  const afterSlips = new Map<string, { personNameAr: string | null; net: string; lines: Map<string, { amount: string; ruleId: string | null }> }>()
  if (previewer) {
    for (const ap of boundedPeriods) {
      const result = await previewer.preview({
        tx,
        accountingPeriodId: ap.id,
        ruleSnapshotId: ruleSetId,
        ruleSetVersion: set.version,
        by,
        realm: 'staff',
      })
      for (const slip of result.slips) {
        afterSlips.set(slip.employmentContractId, {
          personNameAr: slip.personNameAr,
          net: slip.net,
          lines: new Map(slip.lines.map((line) => [`${line.lineType}|${line.hourClass ?? ''}`, { amount: line.amount, ruleId: line.ruleId }])),
        })
      }
    }
  }

  // -------------------------------------------------------------- (d) diff — payroll
  const contractIds = new Set([...beforeSlips.keys(), ...afterSlips.keys()])
  const employeeDeltas: KindPreviewLineDelta[] = []
  const lineDeltasByKey = new Map<string, Money>()
  let affectedContracts = 0

  for (const contractId of contractIds) {
    const b = beforeSlips.get(contractId)
    const a = afterSlips.get(contractId)
    const bNet = b ? Money.of(b.net) : Money.zero()
    const aNet = a ? Money.of(a.net) : Money.zero()
    const netDelta = aNet.sub(bNet)
    if (!netDelta.isZero()) affectedContracts += 1
    employeeDeltas.push({
      employmentContractId: contractId,
      personNameAr: a?.personNameAr ?? b?.personNameAr ?? null,
      before: bNet.toString(),
      after: aNet.toString(),
      delta: netDelta.toString(),
    })

    const lineKeys = new Set([...(b?.lines.keys() ?? []), ...(a?.lines.keys() ?? [])])
    for (const key of lineKeys) {
      const bLine = b?.lines.get(key)
      const aLine = a?.lines.get(key)
      const bAmount = bLine ? Money.of(bLine.amount) : Money.zero()
      const aAmount = aLine ? Money.of(aLine.amount) : Money.zero()
      const delta = aAmount.sub(bAmount)
      if (delta.isZero()) continue
      lineDeltasByKey.set(key, (lineDeltasByKey.get(key) ?? Money.zero()).add(delta))
    }
  }
  const netPayrollDelta = Money.sum(employeeDeltas.map((d) => Money.of(d.delta))).toString()

  // -------------------------------------------------------------- (d) diff — classification/payable
  const reclassifiedCount = countChanged(beforeClassification, afterClassification, [
    'basic_seconds',
    'overtime_seconds',
    'rest_day_seconds',
    'holiday_seconds',
    'ph_allowance_seconds',
    'authorised_overtime_seconds',
    'unauthorised_overtime_seconds',
  ])
  const repaidCount = countChanged(
    new Map([...beforePayable].map(([id, seconds]) => [id, { payable_seconds: seconds }])),
    new Map([...afterPayable].map(([id, seconds]) => [id, { payable_seconds: seconds }])),
    ['payable_seconds'],
  )

  const evaluatedContracts = new Set([
    ...contractIds,
    ...[...beforeClassification.values()].map((r) => r.employment_contract_id),
    ...[...afterClassification.values()].map((r) => r.employment_contract_id),
  ]).size
  if (reclassifiedCount > 0 || repaidCount > 0) {
    // A record can change classification/payable without moving the contract's payroll
    // net (e.g. a bucket shift with no premium behind it yet) — still an effect, so it
    // still counts as "affected", not folded silently into "unaffected".
    affectedContracts = Math.max(
      affectedContracts,
      new Set([
        ...[...beforeClassification.entries()].filter(([id, row]) => {
          const other = afterClassification.get(id)
          return !other || other.basic_seconds !== row.basic_seconds || other.overtime_seconds !== row.overtime_seconds ||
            other.rest_day_seconds !== row.rest_day_seconds || other.holiday_seconds !== row.holiday_seconds ||
            other.authorised_overtime_seconds !== row.authorised_overtime_seconds ||
            other.unauthorised_overtime_seconds !== row.unauthorised_overtime_seconds
        }).map(([, row]) => row.employment_contract_id),
      ]).size,
    )
  }
  const unaffectedContracts = Math.max(0, evaluatedContracts - affectedContracts)

  // -------------------------------------------------------------- (d) diff — non-money kinds
  const compilerSubjectFor = (s: TargetingSubject): TargetingSubject => ({ ...s, date: effectiveFrom })
  function matchedSubjectCount(kind: RuleKind): number {
    const rules = [...(byKind.active.get(kind) ?? []), ...(byKind.draft.get(kind) ?? [])]
    if (rules.length === 0) return 0
    const matched = new Set<string>()
    for (const subject of subjects) {
      const s = compilerSubjectFor(subject)
      if (rules.some((rule) => compiler.matches(rule.targeting, s))) {
        matched.add(subject.person_id ?? JSON.stringify(subject))
      }
    }
    return matched.size
  }

  const { rows: queueRows } = await tx.query<{ id: string; kind: string; due_at: string | null; blocks_close: boolean }>(
    `SELECT id, kind, due_at::text AS due_at, blocks_close FROM review_queue_item
      WHERE legal_entity_id = $1 AND status IN ('open', 'deferred')
        AND queue_sla_rule_id = ANY($2::text[])`,
    [set.legal_entity_id, [...new Set([...(byKind.active.get('queue_sla') ?? []), ...(byKind.draft.get('queue_sla') ?? [])].map((r) => r.id))]],
  )

  const { rows: billableRows } = await tx.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM attendance_record
      WHERE legal_entity_id = $1 AND entry_date BETWEEN $2::date AND $3::date AND billable = true`,
    [set.legal_entity_id, periodStart, periodEnd],
  )
  const billableLineCount = billableRows[0]?.n ?? 0

  // -------------------------------------------------------------- assemble kind outcomes
  //
  // MONEY_KINDS and CLASSIFICATION_KINDS are computed UNCONDITIONALLY, never gated behind
  // "did this kind's OWN rule change" — a kind whose rule is untouched can still show a
  // real, nonzero effect (a bigger rest premium raises the TAXABLE base, so `income_tax`'s
  // OWN line moves even though no income_tax rule changed at all — found empirically by
  // this file's own falsifier, `rules-engine-dry-run-preview.spec.ts`, RE-008/PD-568).
  // Gating on the rule diff would have hidden exactly the cascading effect a real preview
  // exists to show. POLICY/QUEUE/BILLING kinds have no analogous "observed baseline effect"
  // to fall back to (their outcome IS the rule/parameter diff itself), so they stay gated
  // on `changedKinds`.
  const kindOutcomes: DryRunKindOutcome[] = RULE_KINDS.map((kind) => {
    const kindChanged = changedKinds.has(kind)

    if (MONEY_KINDS.includes(kind)) {
      if (!previewer) {
        return {
          kind,
          changed: kindChanged,
          status: 'not_previewable' as const,
          reason: 'money/payroll لم يسجّل معاينة الرواتب (payrollPreviewRegistry) في هذه العملية',
        }
      }
      const lines = [...lineDeltasByKey.entries()].filter(([key]) => kindForLineKey(key) === kind)
      const total = Money.sum(lines.map(([, v]) => v))
      const changed = !total.isZero()
      if (!changed && !kindChanged) {
        return {
          kind,
          changed: false,
          status: 'computed' as const,
          outcome: { note: 'لا فرق بين قواعد هذا النوع، ولا أثر منقول من نوع آخر — لا تغيير' },
        }
      }
      return {
        kind,
        changed,
        status: 'computed' as const,
        outcome: {
          evaluated_contracts: evaluatedContracts,
          total_delta: total.toString(),
          sample_lines: lines.slice(0, MAX_SAMPLE).map(([key, v]) => ({ line: key, delta: v.toString() })),
          rule_changed: kindChanged,
        },
      }
    }

    if (CLASSIFICATION_KINDS.includes(kind)) {
      const changedRecords = PAYABLE_KINDS.has(kind) ? repaidCount : reclassifiedCount
      const changed = changedRecords > 0
      if (!changed && !kindChanged) {
        return {
          kind,
          changed: false,
          status: 'computed' as const,
          outcome: { note: 'لا فرق بين قواعد هذا النوع، ولا سجلات أعيد حسابها — لا تغيير' },
        }
      }
      return {
        kind,
        changed,
        status: 'computed' as const,
        outcome: {
          changed_records: changedRecords,
          window: `${effectiveFrom}..${periodEnd}`,
          rule_changed: kindChanged,
          note: PAYABLE_KINDS.has(kind)
            ? 'سجلات حضور أعيد حساب ثوانيها القابلة للدفع (تقريب/سماحية) — نفس محرك التفعيل الحقيقي'
            : 'أيام تصنيف أعيد حسابها (تبديل التبويب بين أساسي/إضافي/راحة/عطلة) — نفس محرك التفعيل الحقيقي',
        },
      }
    }

    if (!kindChanged) {
      return {
        kind,
        changed: false,
        status: 'computed' as const,
        outcome: { note: 'لا فرق بين قواعد هذا النوع في المجموعة النشطة وهذه المسودة — لا أثر' },
      }
    }

    if (POLICY_KINDS.includes(kind)) {
      const matched = matchedSubjectCount(kind)
      const sample = subjects[0]
      const beforeWinner = sample && active ? winnerFor(byKind.active, kind, compilerSubjectFor(sample), compiler) : undefined
      const afterWinner = sample ? winnerFor(byKind.draft, kind, compilerSubjectFor(sample), compiler) : undefined
      return {
        kind,
        changed: true,
        status: 'computed' as const,
        outcome: {
          matched_subjects: matched,
          before_rule_parameters: beforeWinner
            ? mergedParameters(beforeWinner.parameters, beforeWinner.parameterSchema)
            : null,
          after_rule_parameters: afterWinner
            ? mergedParameters(afterWinner.parameters, afterWinner.parameterSchema)
            : null,
          note:
            'قياس فقط، لا يُسعَّر (PD-545) — عدد الموضوعات الخاضعة لقاعدة تغيّرت، ومعاملات القاعدة قبل/بعد؛ ' +
            'إعادة حساب حالة كل يوم (تأخير/غياب) بالتفصيل غير محاكاة داخل هذا التراجع (قيد PD-568)',
        },
      }
    }

    if (QUEUE_KINDS.includes(kind)) {
      return {
        kind,
        changed: true,
        status: 'computed' as const,
        outcome: {
          open_queue_items_affected: queueRows.length,
          blocks_close_items: queueRows.filter((r) => r.blocks_close).length,
          sample: queueRows.slice(0, MAX_SAMPLE).map((r) => ({ id: r.id, kind: r.kind, due_at: r.due_at })),
          note: 'العناصر المفتوحة الخاضعة حالياً لقاعدة غيّرتها هذه المسودة؛ الموعد الجديد يُحسب عند أول دورة تصعيد بعد التفعيل',
        },
      }
    }

    if (BILLING_KINDS.includes(kind)) {
      const matched = matchedSubjectCount(kind)
      return {
        kind,
        changed: true,
        status: 'computed' as const,
        outcome: {
          affected_subjects: matched,
          billable_records_in_period: billableLineCount,
          note: 'لا يوجد مسار معاينة فوترة مخصص (المرحلة 7) — العدد أعلاه هو سجلات الحضور القابلة للفوترة في الفترة لموضوعات هذه القاعدة',
        },
      }
    }

    return {
      kind,
      changed: true,
      status: 'not_previewable' as const,
      reason: `لا مسار معاينة معروف لهذا النوع (${kind})`,
    }
  })

  throw new PreviewRollback({
    effectiveFrom,
    periodStart,
    periodEnd,
    periodBeforeEffective,
    evaluatedContracts,
    affectedContracts,
    unaffectedContracts,
    truncated,
    netPayrollDelta,
    reprocessing: { ...reprocessing, closedPeriodsSkipped: reprocessing.closedPeriodsSkipped + closedPeriodsCount },
    kindOutcomes,
    employeeDeltas,
  })
}
