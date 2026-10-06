import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  NoRuleResolves,
  ROUNDING_STEP_SECONDS,
  gracePolicyParameters,
  isLegacyUnconfirmedSystemRoundingDefault,
  roundingParameters,
  type AdjustmentKind,
  type PayableAdjustmentStep,
  type PayableRoundingStep,
  type PayableTrace,
  type RoundingAppliedAt,
  type RoundingGranularity,
  type TargetingSubject,
} from '@tajwal/contracts'
import type { PayableService } from '../index.js'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import { isClientFinalAttendanceDay } from '../../../kernel/approval/index.js'
import { createResolver, type Resolution } from '../../../kernel/rules/index.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { recordSubject } from '../../../kernel/identity/index.js'
import { instantIsLateWithinGrace } from './shift-window.js'
import { overrideAwareShiftWindowFor } from '../segments/entry-date.js'
import { publishAttendanceSheetChange } from './sheet-change-hooks.js'
import { effectiveSegmentPredicateForDay } from '../segments/effective-segments.js'

/**
 * §2.8 — station D, the ONLY writer of `attendance_record.payable_seconds`
 * (`attendance_payable_only_by_layer()`, `0301:353-379`). Money code: reviewed line by
 * line, no JavaScript arithmetic on `Money`/`Hours`, and the one sanctioned exception to
 * "never round" is PD-193's own expression, copied verbatim from `db/seed/p3/month.ts:353-355`.
 */

/** PD-193, verbatim. `stepSeconds <= 1` (i.e. `exact_minutes`) is a no-op by construction —
 *  "not «no rule», the rule that rounds to the second the machine recorded" (`rounding.ts:52-55`). */
function roundSymmetric(seconds: number, stepSeconds: number): number {
  return stepSeconds <= 1 ? seconds : Math.round(seconds / stepSeconds) * stepSeconds
}

type RecordRow = {
  id: string
  personId: string
  employmentContractId: string
  legalEntityId: string
  siteId: string
  departmentId: string | null
  jobTitleId: string | null
  gradeId: string | null
  contractTypeId: string | null
  attendanceType: string
  entryDate: string
  deviceSeconds: number
  payableSeconds: number
  voidedByReattribution: boolean
  outOfRoster: boolean
  outOfRosterAcceptedBy: string | null
  outOfRosterAcceptedAt: string | null
  inAt: string | null
  hasLiveApprovalInstance: boolean
}

/**
 * `legal_entity_id` comes off the RECORD (`ar.legal_entity_id`), not the contract (S3) —
 * `alerts.service.ts` reads the same column for the same resolutions, and after M7
 * (`attribution.service.ts` scopes every contract read by the pair's own entity) the two are
 * PROVABLY equal; this reads the one CONVENTIONS §3 says to.
 *
 * The `LEFT JOIN LATERAL` (M1/F2) replaces a `punch_pair_id` join that was always NULL —
 * `record-upsert.ts` never sets that column — with the Σ-window's own MIN/MAX over every
 * pair sharing this record's key, the same key `record-upsert.ts`'s own `device_seconds` sum
 * already trusts. `out_of_roster_accepted_at` and `in_at` are read as the driver's own `Date`
 * (M1/F17): the pool sets `-c timezone=UTC` (`pool.ts:44`), so `::text` on a `timestamptz`
 * renders `2026-09-07 09:00:00+00` — a space and a `+00`, not `T…Z` — while every timestamptz
 * elsewhere in this trace goes out as `.toISOString()`.
 */
async function loadRecord(tx: Tx, recordId: string): Promise<RecordRow> {
  const { rows } = await tx.query<{
    id: string
    person_id: string
    employment_contract_id: string
    legal_entity_id: string
    site_id: string
    department_id: string | null
    job_title_id: string | null
    grade_id: string | null
    contract_type_id: string | null
    attendance_type: string
    entry_date: string
    device_seconds: number
    payable_seconds: number
    voided_by_reattribution: boolean
    out_of_roster: boolean
    out_of_roster_accepted_by: string | null
    out_of_roster_accepted_at: Date | null
    in_at: Date | null
    has_live_approval_instance: boolean
  }>(
    `SELECT ar.id, ar.person_id, ar.employment_contract_id, ar.legal_entity_id,
            ec.site_id, ec.department_id, ec.job_title_id, ec.grade_id, ec.contract_type_id,
            ec.attendance_type,
            ar.entry_date::text AS entry_date, ar.device_seconds, ar.payable_seconds,
            ar.voided_by_reattribution,
            ar.out_of_roster, ar.out_of_roster_accepted_by, ar.out_of_roster_accepted_at,
            EXISTS (
              SELECT 1
                FROM daily_sheet ds
                JOIN approval_instance ai
                  ON ai.daily_sheet_id = ds.id AND ai.state <> 'superseded'
               WHERE ds.legal_entity_id = ar.legal_entity_id
                 AND ds.department_id = ar.department_id
                 AND ds.sheet_date = ar.entry_date
            ) AS has_live_approval_instance,
            pp.in_at AS in_at
       FROM attendance_record ar
       JOIN employment_contract ec ON ec.id = ar.employment_contract_id
       LEFT JOIN LATERAL (
         SELECT MIN(p.in_at) AS in_at, MAX(p.out_at) AS out_at
           FROM punch_pair p
          WHERE p.person_id = ar.person_id AND p.employment_contract_id = ar.employment_contract_id
            AND p.entry_date = ar.entry_date AND ${effectiveSegmentPredicateForDay('p')}
       ) pp ON TRUE
      WHERE ar.id = $1`,
    [recordId],
  )
  const row = rows[0]
  if (!row) throw new Error(`PayableService.payable: no attendance_record ${recordId}`)
  return {
    id: row.id,
    personId: row.person_id,
    employmentContractId: row.employment_contract_id,
    legalEntityId: row.legal_entity_id,
    siteId: row.site_id,
    departmentId: row.department_id,
    jobTitleId: row.job_title_id,
    gradeId: row.grade_id,
    contractTypeId: row.contract_type_id,
    attendanceType: row.attendance_type,
    entryDate: row.entry_date,
    deviceSeconds: row.device_seconds,
    payableSeconds: row.payable_seconds,
    voidedByReattribution: row.voided_by_reattribution,
    outOfRoster: row.out_of_roster,
    outOfRosterAcceptedBy: row.out_of_roster_accepted_by,
    outOfRosterAcceptedAt: row.out_of_roster_accepted_at ? row.out_of_roster_accepted_at.toISOString() : null,
    inAt: row.in_at ? row.in_at.toISOString() : null,
    hasLiveApprovalInstance: row.has_live_approval_instance,
  }
}

/**
 * Catches `NoRuleResolves` the way `cleaning/parameters.ts` does — rethrows anything else,
 * because a rule kind that fails to resolve for a DIFFERENT reason is a bug, not a gap.
 * Also treats a rule resolved with `enabled: false` as no rule at all (M3/F9): `common.ts:
 * 22-23` — "every template can be switched off without deleting the rule that carries it" —
 * and the resolver's own candidate loader never reads `parameters->>'enabled'`, so the
 * CONSUMER must. This matters more for `grace_policy` than for `rounding`: `attendance_
 * adjustment` grants only SELECT/INSERT (`0301:397`) — no UPDATE, no DELETE — so a grace row
 * written from a switched-off rule could never be removed, and `ON CONFLICT DO NOTHING`
 * means a later `payable()` call would not clear it either.
 */
async function resolveOrNull(
  kind: 'rounding' | 'grace_policy',
  subject: TargetingSubject,
  on: string,
): Promise<Resolution | null> {
  try {
    const resolution = await createResolver().resolve(kind, subject, on)
    if (resolution.parameters.enabled === false) return null
    return resolution
  } catch (error) {
    if (error instanceof NoRuleResolves) return null
    throw error
  }
}

async function maybeWriteGrace(
  tx: Tx,
  record: RecordRow,
  subject: TargetingSubject,
): Promise<void> {
  const graceResolution = await resolveOrNull('grace_policy', subject, record.entryDate)
  if (!graceResolution) return
  if (record.inAt === null) return

  // §16 (item 5): the window is the OVERRIDE-AWARE one. `shiftWindowFor` read
  // `pattern_assignment` → `pattern_day` → `shift_type`, which cannot see the day-level
  // override layer, so on a day an approved coverage exception or a flip transition moved the
  // shift it handed back the ORIGINAL window — and grace was then measured against hours the
  // person was never rostered to work. This resolves the same window the projection walk and
  // therefore classification use (coverage exception first, transition day second, the
  // covering shift otherwise), with WS-A's boundary halves applied on a `boundary_split` day.
  // The INSERT below is unchanged: grace is still a 0-delta evidence row.
  const window = await overrideAwareShiftWindowFor(
    record.personId, record.employmentContractId, record.entryDate,
  )
  if (!window) return

  const graceParams = gracePolicyParameters.parse(graceResolution.parameters)
  const late = await instantIsLateWithinGrace(tx, window, record.inAt, graceParams.lateness_grace_minutes)
  if (!late) return

  // PD-201: a partial UNIQUE INDEX, not a constraint — ON CONFLICT ON CONSTRAINT would raise
  // "constraint ... does not exist". Index inference plus the predicate is the only working
  // form, and a rule_id = NULL row (no rule resolved) is never reached because we returned
  // above when graceResolution is null. `from_seconds`/`to_seconds` are `0`/`0` (S2), not the
  // running base at write time: the running base moves on every recompute (a later rounding
  // or discretion changes it), and a stored `28800`/`28800` next to a freshly-folded
  // `running_seconds` of `27000` would contradict itself in the very trace meant to explain
  // it. `0` is stable across every recompute and satisfies `attendance_adjustment_grace_
  // adds_nothing` (`0301:190-192`, `from = to`) identically.
  await tx.query(
    `INSERT INTO attendance_adjustment
       (id, attendance_record_id, kind, from_seconds, to_seconds, seq, rule_id, at)
     VALUES ($1, $2, 'grace', 0, 0, 0, $3, now())
     ON CONFLICT (attendance_record_id, rule_id) WHERE kind = 'grace' DO NOTHING`,
    [ulid(), record.id, graceResolution.rule.id],
  )
}

type AdjustmentRow = {
  id: string
  kind: AdjustmentKind
  from_seconds: number
  to_seconds: number
  reason_code_id: string | null
  reason_code_ar: string | null
  note: string | null
  rule_id: string | null
  override_id: string | null
  actor_id: string | null
  actor_name_ar: string | null
  approved_by: string | null
  at: Date
}

async function loadAdjustments(tx: Tx, recordId: string): Promise<AdjustmentRow[]> {
  const { rows } = await tx.query<AdjustmentRow>(
    `SELECT aa.id, aa.kind, aa.from_seconds, aa.to_seconds, aa.reason_code_id,
            rc.name_ar AS reason_code_ar, aa.note, aa.rule_id, aa.override_id,
            aa.actor_id, ua.display_name AS actor_name_ar, aa.approved_by,
            aa.at
       FROM attendance_adjustment aa
       LEFT JOIN reason_code rc ON rc.id = aa.reason_code_id
       LEFT JOIN user_account ua ON ua.id = aa.actor_id
      WHERE aa.attendance_record_id = $1
      ORDER BY aa.at, aa.seq`,
    [recordId],
  )
  return rows
}

function setPayableRecomputeSql(on: boolean): string {
  return `SELECT set_config('tajwal.payable_recompute', '${on ? 'on' : 'off'}', true)`
}

/** A machine refresh can be asked to repay an entire month after the client signed it.
 * Return the approved payable untouched and mark the trace as skipped; do not resolve
 * current rules or write grace, payable, audit, or sheet-change rows for that day. */
function clientFinalSkippedTrace(record: RecordRow): PayableTrace {
  const device = { seconds: record.deviceSeconds }
  return {
    attendance_record_id: record.id,
    person_id: record.personId,
    employment_contract_id: record.employmentContractId,
    entry_date: record.entryDate,
    device_seconds: device,
    rounding: {
      rule_id: null,
      rule_set_version_id: null,
      granularity: 'exact_minutes',
      applied_at: 'per_day',
      applied: false,
      from: device,
      to: device,
      delta: { seconds: 0 },
    },
    adjustments: [],
    out_of_roster_gate: {
      out_of_roster: record.outOfRoster,
      accepted_by: record.outOfRosterAcceptedBy,
      accepted_at: record.outOfRosterAcceptedAt,
      withheld_seconds: { seconds: 0 },
    },
    payable_seconds: { seconds: record.payableSeconds },
    rule_set_version_id: null,
    provisional: false,
    client_final_skipped: true,
    computed_at: new Date().toISOString(),
    trace_id: ulid(),
  }
}

export function createPayableService(): PayableService {
  return {
    async payable(recordId: string): Promise<PayableTrace> {
      return inTransaction(async (tx) => {
        const record = await loadRecord(tx, recordId)
        if (record.departmentId !== null && await isClientFinalAttendanceDay(tx, {
          legalEntityId: record.legalEntityId,
          departmentId: record.departmentId,
          date: record.entryDate,
        })) return clientFinalSkippedTrace(record)
        // ONE subject, passed to BOTH resolutions below — the shared runtime builder
        // (`kernel/identity`'s `recordSubject`): the record's own placement and entry date,
        // with client, commercial contract and the tags live on that day, exactly the vector
        // the completeness check certifies. It replaced a hand-built subject that carried
        // the CONTRACT's site and `tags: []`, so a site-, contract- or tag-targeted rounding
        // or grace rule could pass the check and never apply here.
        const subject = await recordSubject(tx, record.id)
        if (!subject) throw new Error(`PayableService.payable: no targeting subject for ${record.id}`)

        // Step 2: rounding. PD-195 — on NoRuleResolves, never throw: report a no-op trace,
        // rule_id null, exact_minutes/per_day, from = to = device_seconds, delta 0.
        const resolvedRounding: Resolution | null = await resolveOrNull('rounding', subject, record.entryDate)
        const roundingResolution =
          resolvedRounding &&
          !isLegacyUnconfirmedSystemRoundingDefault({
            scopeLevel: resolvedRounding.rule.scopeLevel,
            notes: resolvedRounding.rule.notes,
            parameters: roundingParameters.parse(resolvedRounding.parameters),
          })
            ? resolvedRounding
            : null
        const roundingParams = roundingResolution ? roundingParameters.parse(roundingResolution.parameters) : null
        const granularity: RoundingGranularity = roundingParams?.granularity ?? 'exact_minutes'
        const appliedAt: RoundingAppliedAt = roundingParams?.applied_at ?? 'per_day'
        // per_month_total leaves the day exact (spec.md:337-338); a rule that never resolved
        // has nothing to apply either — PD-195's own no-op trace.
        const applied = roundingResolution !== null && appliedAt === 'per_day'
        const roundedTo = applied
          ? roundSymmetric(record.deviceSeconds, ROUNDING_STEP_SECONDS[granularity])
          : record.deviceSeconds

        const roundingStep: PayableRoundingStep = {
          rule_id: roundingResolution?.rule.id ?? null,
          rule_set_version_id: roundingResolution?.rule.ruleSetId ?? null,
          granularity,
          applied_at: appliedAt,
          applied,
          from: { seconds: record.deviceSeconds },
          to: { seconds: roundedTo },
          delta: { seconds: roundedTo - record.deviceSeconds },
        }

        // Grace: automatic, written only when late-within-grace (PD-201/PD-202).
        // A PD-619/R10 shell retains an attendance_record id for R1 and history only. Its
        // prior adjustment rows stay as evidence, but they cannot create payable time after
        // the last effective segment has moved away.
        if (!record.voidedByReattribution) await maybeWriteGrace(tx, record, subject)

        // Step 3: the fold. spec.md:354 — base := base − adj.from_seconds + adj.to_seconds,
        // over the record's adjustments in (at, seq) order. Read off the row; T08 encodes no
        // belief about what from_seconds/to_seconds mean beyond that (PD-203).
        const adjustmentRows = record.voidedByReattribution ? [] : await loadAdjustments(tx, recordId)
        let runningBase = roundedTo
        // M2/F12: the FIRST adjustment whose fold takes the base negative — named in the
        // refusal below so an operator does not have to re-derive which row did it. A plain
        // `for` loop, not `.map()`'s callback: TS's control-flow narrowing does not follow a
        // mutation of an outer `let` through a closure boundary, and a `for` loop keeps the
        // whole fold in one scope.
        let crossingAdjustment: { id: string; ordinal: number } | null = null
        const adjustments: PayableAdjustmentStep[] = []
        for (const [index, row] of adjustmentRows.entries()) {
          runningBase = runningBase - row.from_seconds + row.to_seconds
          if (crossingAdjustment === null && runningBase < 0) {
            crossingAdjustment = { id: row.id, ordinal: index + 1 }
          }
          adjustments.push({
            attendance_adjustment_id: row.id,
            ordinal: index + 1,
            kind: row.kind,
            from_seconds: { seconds: row.from_seconds },
            to_seconds: { seconds: row.to_seconds },
            delta: { seconds: row.to_seconds - row.from_seconds },
            running_seconds: { seconds: runningBase },
            reason_code_id: row.reason_code_id,
            reason_code_ar: row.reason_code_ar,
            note: row.note,
            rule_id: row.rule_id,
            override_id: row.override_id,
            actor_id: row.actor_id,
            actor_name_ar: row.actor_name_ar,
            approved_by: row.approved_by,
            at: row.at.toISOString(),
            // No column persists a written-at ceiling snapshot (`attendance_adjustment`,
            // 0301:165-198, has none) — T08 never writes a `discretion` row, so this is
            // correct for every adjustment this service itself produces. Reported as a gap
            // for whichever lane first writes a ceiling-bound adjustment (T11, P3-T26).
            ceiling: null,
            above_ceiling: false,
          })
        }

        // Step 4: the out-of-roster gate withholds the WHOLE day, never a partial amount.
        const withheld = record.outOfRoster && record.outOfRosterAcceptedBy === null

        // M2/F12: a negative fold is REFUSED, never clamped. `payable_seconds = 0` is a
        // RECORDED zero-hour day (INV-7, `0301:15-16`, `spec.md:379`; PD-153 already counts
        // three distinct meanings the value carries) — clamping would fold an arithmetic
        // contradiction into that same zero, indistinguishable from a real one. `0301:46-47`'s
        // `CHECK (payable_seconds >= 0)` is the second line of defence, not the first: the raw
        // 23514 has no mapping in the envelope filter and would render as a 500. Skipped when
        // `withheld` — the gate is zeroing the day regardless, so a negative base underneath it
        // is moot, and INV-7's real zero (a fold landing on exactly 0) is legal and unrefused.
        // PD-229, no exemption for a withheld day: a negative base is a statement about the
        // ADJUSTMENT CHAIN, not about acceptance — exempting it only defers the 409 to the moment a
        // supervisor accepts the day, and would ship `withheld_seconds` below zero meanwhile.
        if (runningBase < 0) {
          const crossing: { id: string; ordinal: number } | null = crossingAdjustment
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.PayableWentNegative,
            status: 409,
            messageAr: `السلسلة الحسابية ليوم ${record.entryDate} أنتجت رقما سالبا`,
            messageEn:
              `the §2.8 fold for attendance_record ${recordId} produced a negative base ` +
              `(${runningBase} s)${crossing ? ` at adjustment ${crossing.id} (ordinal ${crossing.ordinal})` : ''}`,
            details: {
              attendance_record_id: recordId,
              entry_date: record.entryDate,
              rounded_seconds: roundedTo,
              running_seconds: runningBase,
              crossing_adjustment_id: crossing?.id ?? null,
              crossing_ordinal: crossing?.ordinal ?? null,
            },
          })
        }
        const payableSeconds = withheld ? 0 : runningBase

        // M2/F13: the reset lives on the SUCCESS path, not a `finally`. `set_config(…, true)`
        // is `SET LOCAL` and `tx.ts:44-48` ROLLBACKs on throw, so the flag dies with the
        // transaction on every error path already — PD-194's own requirement is only that the
        // layer clears it before it RETURNS. A `finally` here is an AWAITED query that, on an
        // aborted transaction (any SQL failure above), raises `25P02` and — awaited inside
        // `finally` — REPLACES the pending exception, so `attendance_payable_only_by_layer()`'s
        // message and the `PayableWentNegative` 409 above would both reach the operator as
        // "current transaction is aborted" instead of the real cause.
        await tx.query(setPayableRecomputeSql(true))
        await tx.query('UPDATE attendance_record SET payable_seconds = $1 WHERE id = $2', [
          payableSeconds,
          recordId,
        ])
        await tx.query(setPayableRecomputeSql(false))
        await publishAttendanceSheetChange({
          tx,
          legalEntityId: record.legalEntityId,
          attendanceRecordIds: [recordId],
          actorId: null,
          source: 'job',
        })

        // S4: the one writer that reaches a payslip and, until now, left no audit_event —
        // every other writer in this module does (`offline-capture.ts`, `queue.service.ts`,
        // `travel-matrix.service.ts`). No actor: this is a machine recompute, not a request.
        await createAuditWriter().write({
          actorId: null,
          legalEntityId: record.legalEntityId,
          actorRole: null,
          realm: null,
          entityType: 'attendance_record',
          entityId: recordId,
          action: 'update',
          before: { payable_seconds: record.payableSeconds },
          after: { payable_seconds: payableSeconds },
          reason: null,
          reasonCodeId: null,
          ip: null,
          station: null,
          requestId: null,
        })

        return {
          attendance_record_id: recordId,
          person_id: record.personId,
          employment_contract_id: record.employmentContractId,
          entry_date: record.entryDate,
          device_seconds: { seconds: record.deviceSeconds },
          rounding: roundingStep,
          adjustments,
          out_of_roster_gate: {
            out_of_roster: record.outOfRoster,
            accepted_by: record.outOfRosterAcceptedBy,
            accepted_at: record.outOfRosterAcceptedAt,
            withheld_seconds: { seconds: withheld ? runningBase : 0 },
          },
          payable_seconds: { seconds: payableSeconds },
          rule_set_version_id: roundingResolution?.rule.ruleSetId ?? null,
          // Preserve the former `status === 'captured'` meaning without loading and
          // fingerprinting a whole daily-sheet snapshot for every payable() call.
          // A captured row has no live approval instance; submitted/in-flight,
          // returned, and completed sheets all have one.
          provisional: !record.hasLiveApprovalInstance,
          computed_at: new Date().toISOString(),
          trace_id: ulid(),
        }
      })
    },
  }
}
