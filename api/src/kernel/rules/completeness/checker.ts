import { RULE_KINDS } from '@tajwal/contracts'
import { ulid } from 'ulid'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { createRuleSetService } from '../authoring.factories.js'
import { createCompiler } from '../targeting/compiler.js'
import type { CohortSource, CompletenessChecker, CompletenessReport, CompletenessRow } from '../index.js'
import { loadCandidatesByKind, missingDefaultParams, rankCandidates, type Resolution } from './candidates.js'
import { otRuleFindings } from './br3-checks.js'
import {
  classificationBillingFindings,
  leavePolicyFindings,
  leaveTypeFindings,
  vacuousFindings,
  type LeaveTierLike,
  type LeaveTypeCompletenessInput,
} from './additional-checks.js'
import { ambiguousRow, gapRow, missingDefaultRow } from './messages.js'

/**
 * The completeness check (spec §2.4): every registered kind, over every cohort the
 * source enumerates — projected on EVERY targetable attribute the source carries,
 * tags and person_id included (third meeting §5.3). A cohort a kind resolves
 * nothing for is a `gap`; two candidates tying on `(scope_level, priority)` is
 * `ambiguous` — the SAME condition resolver.ts halts on (spec §2.2), ranked the
 * SAME way (`candidates.ts`, `rankCandidates`), so the check and the resolver can
 * never certify different winners.
 *
 * Runs against ONE specific DRAFT `rule_set_id`, never the active system set:
 * proving a draft complete is exactly what stands between it and activation
 * (guardrail 3), so the check has to be able to see a set that has never been
 * active. `loadCandidatesByKind` is deliberately its own query, not resolver.ts's
 * `loadCandidates()` (which only ever looks at the currently ACTIVE set).
 */

type SetRow = { id: string; legal_entity_id: string; version_hash: string | null }

async function loadSet(tx: Tx, ruleSetId: string): Promise<SetRow> {
  const { rows } = await tx.query<SetRow>(
    'SELECT id, legal_entity_id, version_hash FROM rule_set WHERE id = $1',
    [ruleSetId],
  )
  const row = rows[0]
  if (!row) throw new Error(`rule set ${ruleSetId} does not exist`)
  return row
}

type ReportDbRow = {
  id: string
  rule_set_id: string
  version_hash: string
  cohort_count: number
  error_count: number
  warning_count: number
  rows: CompletenessRow[]
  acknowledged_warnings: string[] | null
  acknowledged_by: string | null
  acknowledged_at: Date | null
}

function mapReport(row: ReportDbRow): CompletenessReport {
  return {
    id: row.id,
    ruleSetId: row.rule_set_id,
    versionHash: row.version_hash,
    cohortCount: row.cohort_count,
    errorCount: row.error_count,
    warningCount: row.warning_count,
    rows: row.rows,
    acknowledgedWarnings: row.acknowledged_warnings ?? [],
    acknowledgedBy: row.acknowledged_by,
    acknowledgedAt: row.acknowledged_at ? row.acknowledged_at.toISOString() : null,
  }
}

export function createPgCompletenessChecker(deps: { cohorts: CohortSource }): CompletenessChecker {
  const compiler = createCompiler()

  return {
    async check(ruleSetId: string, period: string, by: string): Promise<CompletenessReport> {
      return inTransaction(async (tx) => {
        const set = await loadSet(tx, ruleSetId)
        // The STORED hash, like dry-runner.ts: activation compares a report to
        // `rule_set.version_hash`, so that is the value this report has to bind to.
        const versionHash = set.version_hash ?? (await createRuleSetService().versionHash(ruleSetId))
        const cohorts = await deps.cohorts.enumerate(period)
        const candidatesByKind = await loadCandidatesByKind(tx, ruleSetId)

        const rows: CompletenessRow[] = []
        const otRuleResolutions: Resolution[] = []
        const leavePolicyResolutions: Resolution[] = []
        const correctionPolicyResolutions: Resolution[] = []
        const classificationSourceResolutions: Resolution[] = []
        const billingOtResolutions: Resolution[] = []

        for (const kind of RULE_KINDS) {
          const candidates = candidatesByKind.get(kind) ?? []
          for (const cohort of cohorts) {
            const matching = rankCandidates(
              candidates.filter((candidate) => compiler.matches(candidate.targeting, cohort)),
            )
            const winner = matching[0]
            if (!winner) {
              rows.push(gapRow(ruleSetId, kind, cohort))
              continue
            }

            const runnerUp = matching[1]
            if (
              runnerUp &&
              runnerUp.scopeLevel === winner.scopeLevel &&
              runnerUp.priority === winner.priority
            ) {
              rows.push(ambiguousRow(ruleSetId, kind, cohort, winner, runnerUp))
              continue
            }

            for (const parameter of missingDefaultParams(winner)) {
              rows.push(missingDefaultRow(ruleSetId, kind, cohort, winner, parameter))
            }

            if (kind === 'ot_rule') otRuleResolutions.push({ cohort, winner })
            if (kind === 'leave_policy') leavePolicyResolutions.push({ cohort, winner })
            // PRD-INV-19: which commercial contracts actually resolved one, so
            // additional-checks.ts can name the ones that did not (phase 1, spec §2.6).
            if (kind === 'correction_policy') correctionPolicyResolutions.push({ cohort, winner })
            if (kind === 'classification_source') classificationSourceResolutions.push({ cohort, winner })
            if (kind === 'billing_ot') billingOtResolutions.push({ cohort, winner })
          }
        }

        // BR-3 / INV-16 and the leave-tier checks: properties of a WINNING RULE,
        // evaluated once per distinct winner rather than once per cohort it wins
        // for (candidates.ts, groupByWinningRule) — see br3-checks.ts's header.
        rows.push(...otRuleFindings(ruleSetId, otRuleResolutions))
        rows.push(...leavePolicyFindings(ruleSetId, leavePolicyResolutions))
        rows.push(
          ...classificationBillingFindings(
            ruleSetId,
            classificationSourceResolutions,
            billingOtResolutions,
          ),
        )

        // Phase-5 spec §3 (P5-T08): the TIER TABLE is the site's configuration, so the
        // phase-0 rule-parameter check above is not enough. Every `leave_type` of every
        // entity must have contiguous tiers within each `condition_kind` covering
        // `[1, max_days]`, and a `leave_accrual_window` row.
        const { rows: leaveTypeRows } = await tx.query<{
          code: string
          name_ar: string
          legal_entity_id: string
          tiers: LeaveTierLike[]
          has_window: boolean
        }>(
          `SELECT lt.code, lt.name_ar, lt.legal_entity_id,
                  COALESCE(
                    jsonb_agg(jsonb_build_object(
                      'from_day', t.from_day, 'to_day', t.to_day,
                      'condition_kind', t.condition_kind))
                    FILTER (WHERE t.leave_type_id IS NOT NULL),
                    '[]'::jsonb) AS tiers,
                  (w.leave_type_id IS NOT NULL) AS has_window
             FROM leave_type lt
             LEFT JOIN leave_tier t ON t.leave_type_id = lt.id AND t.archived_at IS NULL
             LEFT JOIN leave_accrual_window w ON w.leave_type_id = lt.id
            WHERE lt.archived_at IS NULL
            GROUP BY lt.code, lt.name_ar, lt.legal_entity_id, w.leave_type_id
            ORDER BY lt.legal_entity_id, lt.code`,
        )
        rows.push(...leaveTypeFindings(ruleSetId, leaveTypeRows as LeaveTypeCompletenessInput[]))
        // The bullets whose data arrives later than P0: still executed against the
        // live population on every run (additional-checks.ts's header). The
        // correction-policy half stops being vacuous the moment a cohort source
        // projects `commercial_contract` — phase 1's does (spec §2.6).
        rows.push(...vacuousFindings(ruleSetId, cohorts, correctionPolicyResolutions))

        const personIds = [
          ...new Set(
            rows.flatMap((row) => (row.cohort.person_id ? [row.cohort.person_id] : [])),
          ),
        ]
        if (personIds.length > 0) {
          const personNames = new Map<string, string>()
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
          for (const row of rows) {
            if (!row.cohort.person_id) continue
            row.cohort_names = {
              person_name_ar: personNames.get(row.cohort.person_id) ?? null,
            }
          }
        }

        const errorCount = rows.filter((row) => row.severity === 'error').length
        const warningCount = rows.filter((row) => row.severity === 'warning').length
        const id = ulid()

        await tx.query(
          `INSERT INTO completeness_report
             (id, rule_set_id, version_hash, ran_by, cohort_count, error_count, warning_count, rows)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
          [id, ruleSetId, versionHash, by, cohorts.length, errorCount, warningCount, JSON.stringify(rows)],
        )
        // The pointer activate() reads (activation.service.ts): the LATEST check is
        // what a fresh activation attempt sees, exactly like dry-runner.ts's
        // dry_run_report_id pointer.
        await tx.query('UPDATE rule_set SET completeness_report_id = $2 WHERE id = $1', [
          ruleSetId,
          id,
        ])

        return {
          id,
          ruleSetId,
          versionHash,
          cohortCount: cohorts.length,
          errorCount,
          warningCount,
          rows,
          acknowledgedWarnings: [],
          acknowledgedBy: null,
          acknowledgedAt: null,
        }
      })
    },

    async acknowledge(reportId: string, warningKeys: string[], by: string): Promise<CompletenessReport> {
      return inTransaction(async (tx) => {
        const { rows: existing } = await tx.query<{ rows: CompletenessRow[] }>(
          'SELECT rows FROM completeness_report WHERE id = $1',
          [reportId],
        )
        const current = existing[0]
        if (!current) throw new Error(`completeness_report ${reportId} does not exist`)

        // Errors can never be acknowledged away (spec §2.4): only codes that are
        // actually a WARNING on this report are accepted, whatever the caller sent —
        // and acknowledging never touches error_count regardless.
        const acknowledgeableCodes = new Set<string>(
          current.rows.filter((row) => row.severity === 'warning').map((row) => row.code),
        )
        const accepted = [...new Set(warningKeys.filter((code) => acknowledgeableCodes.has(code)))]

        await tx.query(
          `UPDATE completeness_report
              SET acknowledged_warnings = $2::jsonb, acknowledged_by = $3, acknowledged_at = now()
            WHERE id = $1`,
          [reportId, JSON.stringify(accepted), by],
        )

        const { rows } = await tx.query<ReportDbRow>(
          `SELECT id, rule_set_id, version_hash, cohort_count, error_count, warning_count,
                  rows, acknowledged_warnings, acknowledged_by, acknowledged_at
             FROM completeness_report WHERE id = $1`,
          [reportId],
        )
        const row = rows[0]
        if (!row) throw new Error(`completeness_report ${reportId} vanished during acknowledge`)
        return mapReport(row)
      })
    },
  }
}
