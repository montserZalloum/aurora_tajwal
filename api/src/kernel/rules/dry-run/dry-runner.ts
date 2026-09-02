import { Money, NOT_IMPLEMENTED_TEMPLATE, type RuleKind } from '@tajwal/contracts'
import { ulid } from 'ulid'
import { inTransaction } from '../../../platform/db/tx.js'
import { createRuleSetService } from '../authoring.factories.js'
import type {
  CohortSource,
  DryRunEvaluator,
  DryRunReport,
  DryRunRow,
  DryRunner,
} from '../index.js'
import { createPgTraceStore } from '../trace.js'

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

/** The kinds in this set whose template has no evaluator — reported, never zeroed. */
const SKIPPED_REASON =
  'no evaluator in phase 0 — this kind was NOT computed, and "not computed" is not ' +
  '"no change"; the dry run reports it as skipped, never as a zero difference'

export function createPgDryRunner(deps: ReportDeps): DryRunner {
  const traces = createPgTraceStore()
  return {
    async run(ruleSetId: string, period: string, by: string): Promise<DryRunReport> {
      return inTransaction(async (tx) => {
        const { rows: setRows } = await tx.query<SetRow>(
          'SELECT id, legal_entity_id, version, version_hash FROM rule_set WHERE id = $1',
          [ruleSetId],
        )
        const set = setRows[0]
        if (!set) throw new Error(`rule set ${ruleSetId} does not exist`)
        const versionHash =
          set.version_hash ?? (await createRuleSetService().versionHash(ruleSetId))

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

        const rows: DryRunRow[] = []
        let changed = 0
        for (const subject of subjects) {
          const after = await deps.evaluator.evaluate(ruleSetId, subject, period)
          const before = active
            ? await deps.evaluator.evaluate(active.id, subject, period)
            : undefined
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
            traceBeforeId,
            traceAfterId,
          })
        }

        const { rows: skippedRows } = await tx.query<{ kind: RuleKind }>(
          `SELECT DISTINCT r.kind
             FROM rule r
             JOIN rule_template t ON t.id = r.template_id
            WHERE r.rule_set_id = $1 AND t.implementation_key = $2
            ORDER BY 1`,
          [ruleSetId, NOT_IMPLEMENTED_TEMPLATE],
        )
        const skipped = skippedRows.map((row) => ({ kind: row.kind, reason: SKIPPED_REASON }))

        const summary: Record<string, unknown> = {
          evaluated_subjects: rows.length,
          changed_subjects: changed,
          skipped_kinds: skipped.length,
        }

        const id = ulid()
        await tx.query(
          `INSERT INTO dry_run_report
             (id, rule_set_id, version_hash, period, ran_by, status, row_count, rows, summary, skipped)
           VALUES ($1, $2, $3, $4, $5, 'complete', $6, $7::jsonb, $8::jsonb, $9::jsonb)`,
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
        }
      })
    },
  }
}
