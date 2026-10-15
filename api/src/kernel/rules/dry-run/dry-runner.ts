import { Money, NOT_IMPLEMENTED_TEMPLATE, type RuleKind, type TargetingSubject } from '@tajwal/contracts'
import { ulid } from 'ulid'
import { inTransaction } from '../../../platform/db/tx.js'
import { createRuleSetService } from '../authoring.factories.js'
import type {
  CohortSource,
  DryRunEvaluator,
  DryRunReport,
  DryRunRow,
} from '../index.js'
import { createPgTraceStore } from '../trace.js'
import { buildKindPreview } from './kind-preview.js'

/**
 * The dry run (spec §2.5, PRD §4.4 guardrail 3): the only thing standing between an
 * edited rule set and a payroll month. It applies the draft version AND the
 * currently active version to the same population through the same evaluator and
 * reports the per-subject money difference — complete over the whole population,
 * because an unchanged person MISSING from the report is indistinguishable from an
 * unchanged person listed at zero, and only one of those has been checked.
 *
 * Two honesty rules, both structural:
 *
 *   - "No change" and "not computed" are different answers. A kind whose template
 *     has no evaluator yet is reported in `skipped` with a reason, NEVER as a zero
 *     delta (migration 0006's dry_run_report.skipped comment; in P0 that is every
 *     kind except pay_model.monthly — most of the set is uncomputed and the report
 *     says so out loud).
 *   - The report is bound to the set's version hash — the stored
 *     `rule_set.version_hash` column, which is the same value activation later
 *     compares the report against. (The service computes `versionHash()` live over
 *     the rules for fork(); the stored column is the binding of record here
 *     because that is what activation can check. Only a set whose stored hash is
 *     missing falls back to the live computation.)
 *
 * The run — traces, the report row and the set's `dry_run_report_id` pointer —
 * lands in ONE transaction, so a failed run leaves nothing half-written.
 */

type SetRow = { id: string; legal_entity_id: string; version: number; version_hash: string | null }

type ReportDeps = { evaluator: DryRunEvaluator; cohorts: CohortSource }

/**
 * Thrown by a `DryRunEvaluator` for a subject the COHORT form cannot price (PD-385): the
 * winning pay model reads a contract rate the cohort does not carry. The runner records the
 * subject as skipped with this message; it never becomes a zero delta.
 */
export class DryRunNotPriceable extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DryRunNotPriceable'
  }
}

/** The kinds in this set whose template has no evaluator — reported, never zeroed. */
const SKIPPED_REASON =
  'no evaluator in phase 0 — this kind was NOT computed, and "not computed" is not ' +
  '"no change"; the dry run reports it as skipped, never as a zero difference'

export function createPgDryRunner(deps: ReportDeps) {
  const traces = createPgTraceStore()
  return {
    async run(
      ruleSetId: string,
      period: string,
      by: string,
      options: { effectiveFrom?: string; reportId?: string; expectedHash?: string } = {},
    ): Promise<DryRunReport> {
      // RE-008 / PD-568 — the REAL preview: a hypothetical activation, reprocessed with
      // the SAME hooks a real one runs, inside its OWN transaction that is ALWAYS rolled
      // back (kind-preview.ts). This runs BEFORE and OUTSIDE the legacy cohort loop
      // below (which is left byte-identical, on its own transaction, for every P0-P5
      // gate spec that already pins its `rows`/`summary.changed_subjects` shape) — the
      // two payloads are merged into ONE report row at the single INSERT below.
      const kindPreview = await buildKindPreview({ cohorts: deps.cohorts }, ruleSetId, period, by, options.effectiveFrom)

      return inTransaction(async (tx) => {
        const { rows: setRows } = await tx.query<SetRow>(
          'SELECT id, legal_entity_id, version, version_hash FROM rule_set WHERE id = $1 FOR UPDATE',
          [ruleSetId],
        )
        const set = setRows[0]
        if (!set) throw new Error(`rule set ${ruleSetId} does not exist`)
        const versionHash =
          set.version_hash ?? (await createRuleSetService().versionHash(ruleSetId))
        // An edit while a queued preview was running must never turn its old result
        // into the set's latest report. Activation's hash guard remains authoritative.
        if (options.expectedHash && versionHash !== options.expectedHash) {
          throw new Error('rule set changed after its dry run was queued')
        }

        // The "before" side: the system set active right now for the same legal
        // entity. There may be none — a first activation — in which case "before"
        // is honestly zero, not an error and not a missing row.
        const { rows: activeRows } = await tx.query<{ id: string; version: number }>(
          `SELECT id, version FROM rule_set
            WHERE legal_entity_id = $1 AND kind = 'system' AND status = 'active' AND id <> $2`,
          [set.legal_entity_id, ruleSetId],
        )
        const active = activeRows[0]

        const subjects = await deps.cohorts.enumerate(period)
        const personIds = [
          ...new Set(
            subjects.flatMap((subject) => (subject.person_id ? [subject.person_id] : [])),
          ),
        ]
        const personNames = new Map<string, string>()
        if (personIds.length > 0) {
          for (const personId of personIds) {
            const sourceName = deps.cohorts.personNameOf?.(personId)
            if (sourceName) personNames.set(personId, sourceName)
          }
          const { rows: people } = await tx.query<{
            id: string
            master_job_number: string | null
            name_ar: string
          }>(
            `SELECT id, master_job_number, name_ar
               FROM person
              WHERE legal_entity_id = $1
                AND (id = ANY($2::text[]) OR master_job_number = ANY($2::text[]))`,
            [set.legal_entity_id, personIds],
          )
          for (const person of people) {
            personNames.set(person.id, person.name_ar)
            if (person.master_job_number) personNames.set(person.master_job_number, person.name_ar)
          }
        }

        const rows: DryRunRow[] = []
        // PD-385 (phase 5): a subject the cohort form CANNOT price — its winning pay model
        // reads the contract's rate (shifts, daily_wage, lump_sum, all_or_prorate,
        // flat_cycle), and a cohort has no contract — is recorded as SKIPPED with its reason,
        // never as a zero delta ("not computed" is not "no change", the rule this file opens
        // with). The payroll diff (`GET /payroll/runs/{a}/diff/{b}`) is the money answer for
        // those cohorts.
        const skippedSubjects: Array<{ subject: Partial<TargetingSubject>; reason: string }> = []
        let changed = 0
        for (const subject of subjects) {
          let after: Awaited<ReturnType<DryRunEvaluator['evaluate']>>
          let before: Awaited<ReturnType<DryRunEvaluator['evaluate']>> | undefined
          try {
            after = await deps.evaluator.evaluate(ruleSetId, subject, period)
            before = active ? await deps.evaluator.evaluate(active.id, subject, period) : undefined
          } catch (error) {
            if (error instanceof DryRunNotPriceable) {
              skippedSubjects.push({ subject, reason: error.message })
              continue
            }
            throw error
          }
          const beforeAmount = before?.amount ?? Money.zero()
          const delta = after.amount.sub(beforeAmount)
          if (!delta.isZero()) changed += 1

          // spec §2.5's row shape: both trace ids, so "why this number?" works on
          // BOTH sides of the difference a month later (PRD §4.5).
          const traceAfterId = await traces.record({
            subject,
            producedValue: after.amount.toString(),
            steps: after.steps,
            ruleSetId,
            ruleSetVersion: set.version,
          })
          const traceBeforeId =
            before && active
              ? await traces.record({
                  subject,
                  producedValue: before.amount.toString(),
                  steps: before.steps,
                  ruleSetId: active.id,
                  ruleSetVersion: active.version,
                })
              : undefined

          rows.push({
            subject,
            before: beforeAmount.toString(),
            after: after.amount.toString(),
            delta: delta.toString(),
            person_name_ar: subject.person_id ? personNames.get(subject.person_id) ?? null : null,
            traceBeforeId,
            traceAfterId,
          })
        }

        // G-63 / PD-385: reuse the real P-2 contract totals for daily-wage subjects.
        // The cohort adapter has no contract rate, so this joins its named refusal to the
        // same person's P-2 preview delta instead of duplicating the daily-wage formula.
        const dailyContractsByPerson = new Map<string, typeof kindPreview.employeeDeltas>()
        for (const delta of kindPreview.employeeDeltas) {
          if (delta.payRateKind !== 'daily') continue
          const matches = dailyContractsByPerson.get(delta.personId) ?? []
          matches.push(delta)
          dailyContractsByPerson.set(delta.personId, matches)
        }
        const remainingSkipped: typeof skippedSubjects = []
        const includedDailyContracts = new Set<string>()
        let changedDaily = 0
        for (const skipped of skippedSubjects) {
          if (!skipped.reason.startsWith('pay_model.daily_wage')) {
            remainingSkipped.push(skipped)
            continue
          }
          const personId = skipped.subject.person_id
          const deltas = typeof personId === 'string' ? dailyContractsByPerson.get(personId) ?? [] : []
          if (deltas.length === 0) {
            remainingSkipped.push(skipped)
            continue
          }
          for (const delta of deltas) {
            if (includedDailyContracts.has(delta.employmentContractId)) continue
            includedDailyContracts.add(delta.employmentContractId)
            if (!Money.of(delta.delta).isZero()) changedDaily += 1
            rows.push({
              subject: skipped.subject,
              employment_contract_id: delta.employmentContractId,
              person_name_ar: delta.personNameAr,
              before: delta.before,
              after: delta.after,
              delta: delta.delta,
            })
          }
        }
        skippedSubjects.splice(0, skippedSubjects.length, ...remainingSkipped)

        const { rows: skippedRows } = await tx.query<{ kind: RuleKind }>(
          `SELECT DISTINCT r.kind
             FROM rule r
             JOIN rule_template t ON t.id = r.template_id
            WHERE r.rule_set_id = $1 AND t.implementation_key = $2
            ORDER BY 1`,
          [ruleSetId, NOT_IMPLEMENTED_TEMPLATE],
        )
        const skipped = skippedRows.map((row) => ({ kind: row.kind, reason: SKIPPED_REASON }))

        // RE-008 / PD-568 — the honest headline. `changed_subjects` above is the LEGACY
        // cohort-monthly count (kept for every P0-P5 spec that pins it); a change whose
        // only effect is on a non-monthly pay model, a classification-only kind, or the
        // period being entirely before `effective_from` shows as 0 there WITHOUT being
        // «0 changed» — `kindPreview` is the real answer, computed for EVERY kind, and
        // the UI (A-9) reads the headline from THESE fields, never the legacy count alone.
        const summary: Record<string, unknown> = {
          evaluated_subjects: rows.length,
          changed_subjects: changed + changedDaily,
          skipped_kinds: skipped.length,
          // PD-385: subjects the cohort form could not price, with the reason, by name.
          skipped_subjects: skippedSubjects,
          effective_from: kindPreview.effectiveFrom,
          period_before_effective: kindPreview.periodBeforeEffective,
          period_before_effective_message: kindPreview.periodBeforeEffective
            ? `لا أثر لهذا التغيير على هذه الفترة لأنه يسري اعتباراً من ${kindPreview.effectiveFrom}`
            : null,
          evaluated_contracts: kindPreview.evaluatedContracts,
          affected_contracts: kindPreview.affectedContracts,
          unaffected_contracts: kindPreview.unaffectedContracts,
          net_payroll_delta: kindPreview.netPayrollDelta,
          reprocessing: kindPreview.reprocessing,
          not_previewable: kindPreview.kindOutcomes
            .filter((outcome) => outcome.status === 'not_previewable')
            .map((outcome) => ({ kind: outcome.kind, reason: outcome.reason })),
          employee_deltas: kindPreview.employeeDeltas.map(({ employmentContractId, personNameAr, before, after, delta }) => ({
            employmentContractId, personNameAr, before, after, delta,
          })),
        }

        const id = options.reportId ?? ulid()
        await tx.query(
          `INSERT INTO dry_run_report
             (id, rule_set_id, version_hash, period, ran_by, status, row_count, rows, summary,
              skipped, kind_outcomes, truncated)
           VALUES ($1, $2, $3, $4, $5, 'complete', $6, $7::jsonb, $8::jsonb, $9::jsonb, $10::jsonb, $11)`,
          [
            id,
            ruleSetId,
            versionHash,
            period,
            by,
            rows.length,
            JSON.stringify(rows),
            JSON.stringify(summary),
            JSON.stringify(skipped),
            JSON.stringify(kindPreview.kindOutcomes),
            kindPreview.truncated,
          ],
        )
        // The pointer activation later follows: this set was last dry-run in THIS report.
        await tx.query('UPDATE rule_set SET dry_run_report_id = $2 WHERE id = $1', [ruleSetId, id])

        return {
          id,
          ruleSetId,
          versionHash,
          period,
          rowCount: rows.length,
          rows,
          skipped,
          summary,
          kindOutcomes: kindPreview.kindOutcomes,
          truncated: kindPreview.truncated,
        }
      })
    },
  }
}
