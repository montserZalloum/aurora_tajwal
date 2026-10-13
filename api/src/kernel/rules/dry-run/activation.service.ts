import { DOMAIN_ERROR_CODES, DomainError, RULE_SET_STATUS_LABEL_AR, reasonText } from '@tajwal/contracts'
import { createAuditWriter } from '../../audit/index.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { today, type BusinessDate } from '../../../platform/time.js'
import { ruleSetActivationHooks } from '../activation-hooks.js'
import { computeStaleAgainst } from '../index.js'
import type {
  ActivationPreviewRow,
  ActivationService,
  CompletenessRow,
  RuleSetRow,
  RuleSetStatus,
} from '../index.js'

/**
 * Activation (spec §2.5, PRD §4.4 guardrails 2–3, PRD §7.3): the moment a rule set
 * stops being a document and becomes money. Everything before it is reversible;
 * nothing after it is, because a payroll run snapshots the set it resolved against.
 *
 * The guardrails, in the order the gate pins them:
 *
 *   0. RuleSetStale        — RE-013 (26 Sep QA run): a `kind = 'system'` draft's
 *                            `forked_from_id` must still be the set CURRENTLY
 *                            active for its legal entity. Checked FIRST, before
 *                            any report is even loaded — an author reviving an old
 *                            fork should be told it is stale before being told
 *                            anything about its reports.
 *   1. DryRunRequired      — a COMPLETE dry-run report bound to the set's CURRENT
 *                            version hash. A report from before the last edit is
 *                            worse than none: it looks like diligence while
 *                            describing rules that no longer exist.
 *   2. CompletenessErrors  — a zero-error completeness report for the same hash
 *                            (and WarningsUnacknowledged while a warning is
 *                            unacknowledged — a warning nobody has to answer for is
 *                            a warning nobody reads).
 *   3. AuthorActivatorSame — segregation of duties, checked LAST: the author may
 *                            not activate when a second STAFF account exists. A
 *                            one-person install must still run its own payroll,
 *                            and a portal login is not a second pair of eyes — the
 *                            count is over staff accounts only.
 *
 * The hash binding is the STORED `rule_set.version_hash` column — the value the
 * dry-run report was written against — because that is the value activation can
 * compare a report to. (`RuleSetService.versionHash()` computes live over the
 * rules for fork(); activation cannot recompute it against a report that was
 * bound when the report was written.)
 *
 * The switch-over is ONE transaction: the previously active system set is marked
 * `superseded` naming its successor, and the draft becomes `active` and dated, or
 * neither happens. The partial unique index `rule_set_one_active_system` admits at
 * most one active system set per legal entity, so the supersede runs FIRST — a
 * failure part-way leaves neither set changed.
 */

// DATE comes back as text explicitly (rule-set.service.ts does the same): pg's
// default parser hands back a JS Date at UTC midnight; a business date is a string.
const SET_COLUMNS = `s.id, s.legal_entity_id, s.name, s.kind, s.status, s.version, s.version_hash,
  s.effective_from::text AS effective_from, s.forked_from_id, s.superseded_by, s.created_by,
  (SELECT display_name FROM user_account WHERE id = s.created_by) AS created_by_display_name,
  s.activated_by,
  (SELECT display_name FROM user_account WHERE id = s.activated_by) AS activated_by_display_name,
  s.dry_run_report_id, s.completeness_report_id`

const SET_FROM = 'FROM rule_set s'

type RuleSetDbRow = {
  id: string
  legal_entity_id: string
  name: string
  kind: 'system' | 'site_profile'
  status: RuleSetStatus
  version: number
  version_hash: string | null
  effective_from: string | null
  forked_from_id: string | null
  superseded_by: string | null
  created_by: string
  created_by_display_name: string | null
  activated_by: string | null
  activated_by_display_name: string | null
  dry_run_report_id: string | null
  completeness_report_id: string | null
}

function mapRuleSet(row: RuleSetDbRow): RuleSetRow {
  return {
    id: row.id,
    legalEntityId: row.legal_entity_id,
    name: row.name,
    kind: row.kind,
    status: row.status,
    version: row.version,
    versionHash: row.version_hash,
    effectiveFrom: row.effective_from,
    forkedFromId: row.forked_from_id,
    supersededBy: row.superseded_by,
    createdBy: row.created_by,
    createdByDisplayName: row.created_by_display_name,
    activatedBy: row.activated_by,
    activatedByDisplayName: row.activated_by_display_name,
    dryRunReportId: row.dry_run_report_id,
    completenessReportId: row.completeness_report_id,
  }
}

/**
 * Why a requested `effective_from` is refused (owner ruling 27 Sep 2026, E2E-R02-006;
 * revised 28 Sep 2026 by PD-582). Distinguishes the refusals so the spec, the Arabic
 * message and the preview all name the same condition; the domain code itself stays
 * `ValidationFailed` (the house pattern for a refusal with no dedicated code —
 * `onboarding.errors.ts`'s `wrongState`).
 */
type EffectiveFromCondition = 'future_date' | 'inside_proposed' | 'inside_closed'

type EffectiveFromEvaluation =
  | { ok: true; effectiveFrom: string }
  | {
      ok: false
      condition: EffectiveFromCondition
      messageAr: string
      messageEn: string
      details: Record<string, unknown>
    }

const REASON_MIN_LENGTH = reasonText.minLength ?? 3

function refuse(
  condition: EffectiveFromCondition,
  messageAr: string,
  messageEn: string,
  details: Record<string, unknown>,
): EffectiveFromEvaluation {
  return { ok: false, condition, messageAr, messageEn, details }
}

/**
 * Evaluates a requested `effective_from` against the set's scope (owner ruling
 * 27 Sep 2026, E2E-R02-006; revised 28 Sep 2026 by PD-582). `null` means "no date
 * given": today, the historical behaviour, and nothing below runs.
 *
 * The scope of a rule set is its legal entity — the header carries no finer scope, and
 * accounting periods are per department of that entity (`0502`; `kind-preview.ts` reads
 * them the same way), so the scan below is entity-wide across the entity's departments.
 *
 * PD-582's rule is the whole affected window, not the boundary month: EVERY month from
 * the backdated date THROUGH TODAY must be open (`open`/`reopened`, or no
 * `accounting_period` row at all — open by the schema's own convention, `matrix.query.ts`:
 * a read never creates the row). If ANY month in that window carries a `proposed` or
 * `closed` row, the activation is refused, naming the FIRST blocking month. Closed history
 * stays immutable. There is deliberately NO "earliest open period" bound: PD-572 refused
 * any date before the entity's earliest tracked `open`/`reopened` row, which contradicted
 * the no-row-is-open convention (a month before the entity started tracking periods is
 * open, not closed) — PD-582 drops it, so a backdate into such a month is allowed when the
 * whole-window scan finds no proposed/closed month. The predecessor bound is likewise gone
 * (the predecessor is now cut or emptied instead — see `activate()`).
 */
async function evaluateEffectiveFrom(
  tx: Tx,
  set: { id: string; legalEntityId: string },
  requested: string,
  todayDate: BusinessDate,
): Promise<EffectiveFromEvaluation> {
  if (requested > todayDate) {
    return refuse(
      'future_date',
      'لا يمكن أن يبدأ سريان مجموعة القواعد بتاريخ مستقبلي — اختر تاريخاً اليوم أو في الماضي',
      'a rule set may not take effect on a future date',
      { ruleSetId: set.id, effectiveFrom: requested, today: todayDate },
    )
  }
  const { rows: periodRows } = await tx.query<{ year_month: string; status: string }>(
    `SELECT trim(year_month) AS year_month, status FROM accounting_period
      WHERE legal_entity_id = $1`,
    [set.legalEntityId],
  )

  // PD-582 — the WHOLE window from the effective date through today, including the current
  // month when requested === todayDate. A month with no row never
  // appears here: only proposed/closed rows block. Ordered by month, and proposed before
  // closed within a month, so the FIRST blocking month (and its condition) is deterministic.
  const fromMonth = requested.slice(0, 7)
  const todayMonth = todayDate.slice(0, 7)
  const conditionRank = (status: string): number => (status === 'proposed' ? 0 : 1)
  const blocked = periodRows
    .filter(
      (row) =>
        (row.status === 'proposed' || row.status === 'closed') &&
        row.year_month >= fromMonth &&
        row.year_month <= todayMonth,
    )
    .sort((a, b) =>
      a.year_month === b.year_month
        ? conditionRank(a.status) - conditionRank(b.status)
        : a.year_month < b.year_month
          ? -1
          : 1,
    )
  const blocking = blocked[0]
  if (blocking) {
    const blockingMonth = blocking.year_month
    if (blocking.status === 'proposed') {
      return refuse(
        'inside_proposed',
        `لا يمكن أن يمر السريان بشهر محاسبي مقترح للإقفال (${blockingMonth}) — اسحب الاقتراح أولاً`,
        'the affected window contains an accounting period proposed for close',
        { ruleSetId: set.id, effectiveFrom: requested, yearMonth: blockingMonth, blockingMonth },
      )
    }
    return refuse(
      'inside_closed',
      `لا يمكن أن يمر السريان بشهر محاسبي مقفلة (${blockingMonth}) — بعد الإقفال المسار هو الفروقات`,
      'the affected window contains a closed accounting period',
      { ruleSetId: set.id, effectiveFrom: requested, yearMonth: blockingMonth, blockingMonth },
    )
  }

  return { ok: true, effectiveFrom: requested }
}

/**
 * The open months from `effectiveFrom` through the current month that carry attendance
 * records in the entity — exactly the window the activation hook reprocesses
 * (`classification.module.ts`'s `activationPeriods`, from this same date). A month is
 * "open" when it is not proposed for close and not closed.
 */
async function recomputeMonthsInScope(
  tx: Tx,
  legalEntityId: string,
  effectiveFrom: string,
  todayMonth: string,
): Promise<Pick<ActivationPreviewRow, 'recomputeMonths' | 'clientFinalPreservedByMonth'>> {
  const { rows } = await tx.query<{ year_month: string; preserved: number }>(
    `WITH day_counts AS MATERIALIZED (
       SELECT ar.legal_entity_id, ar.department_id, ar.entry_date,
              count(dc.id)::integer AS classified
         FROM attendance_record ar
         LEFT JOIN day_classification dc ON dc.attendance_record_id = ar.id
        WHERE ar.legal_entity_id = $1
          AND ar.entry_date >= $2::date
          AND to_char(ar.entry_date, 'YYYY-MM') <= $3
        GROUP BY ar.legal_entity_id, ar.department_id, ar.entry_date
     )
     SELECT to_char(entry_date, 'YYYY-MM') AS year_month,
            sum(CASE WHEN classified > 0 AND public.client_final_attendance_day(
              legal_entity_id, department_id, entry_date
            ) THEN classified ELSE 0 END)::integer AS preserved
       FROM day_counts
      GROUP BY 1 ORDER BY 1`,
    [legalEntityId, effectiveFrom, todayMonth],
  )
  const months = rows.map((row) => row.year_month)
  if (months.length === 0) return { recomputeMonths: [], clientFinalPreservedByMonth: {} }
  const { rows: blocked } = await tx.query<{ year_month: string }>(
    `SELECT DISTINCT trim(year_month) AS year_month FROM accounting_period
      WHERE legal_entity_id = $1 AND year_month = ANY($2::text[])
        AND status IN ('proposed', 'closed')`,
    [legalEntityId, months],
  )
  const blockedMonths = new Set(blocked.map((row) => row.year_month))
  const openRows = rows.filter((row) => !blockedMonths.has(row.year_month))
  return {
    recomputeMonths: openRows.map((row) => row.year_month),
    clientFinalPreservedByMonth: Object.fromEntries(openRows.map((row) => [row.year_month, row.preserved])),
  }
}

export function createPgActivationService(): ActivationService {
  return {
    async activate(
      ruleSetId: string,
      by: string,
      reason: string,
      options?: { effectiveFrom?: string | null },
    ): Promise<RuleSetRow> {
      return inTransaction(async (tx) => {
        // FOR UPDATE: two concurrent activations of the same draft serialise here,
        // and the second one reads the status the first committed.
        const { rows } = await tx.query<RuleSetDbRow>(
          `SELECT ${SET_COLUMNS} ${SET_FROM} WHERE s.id = $1 FOR UPDATE OF s`,
          [ruleSetId],
        )
        const row = rows[0]
        if (!row) throw new Error(`rule set ${ruleSetId} does not exist`)
        const set = mapRuleSet(row)

        if (set.status !== 'draft' && set.status !== 'dry_run_ready') {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.RuleSetFrozen,
            status: 409,
            messageAr: `مجموعة القواعد بحالة ${RULE_SET_STATUS_LABEL_AR[set.status]} — لا يمكن اعتماد إلا مسودة`,
            messageEn: `rule set is ${set.status}, not a draft — only a draft can be activated (INV-15)`,
            details: { ruleSetId, status: set.status },
          })
        }

        // Guardrail 0 (RE-013, 26 Sep QA run) — a draft's ancestor must still be
        // the CURRENTLY active set, or activation silently reverts every rule
        // change made since the fork.
        //
        // A "currently active" set is well-defined only for `kind = 'system'`:
        // `rule_set_one_active_system` admits at most one active row per legal
        // entity for that kind, and every path that reaches THIS function with a
        // real rule set — a plain fork() or `siteProfileApply()` (which forks the
        // active SYSTEM set and copies the profile's rules onto the result,
        // `site-profile.apply.ts:210-213`) — produces a draft whose OWN `kind` is
        // `'system'`, inherited from whatever it forked. A `site_profile`-kind row
        // (the profile TEMPLATE itself, e.g. "Site profile — Phosphate") is never
        // forked-and-activated by that name in the product today: nothing in this
        // codebase ever sets a `site_profile` row to `active`, there is no unique
        // index making one "the" active profile of anything, and `clone()`/
        // `update()` are the profile's own edit path (site-profile.controller.ts's
        // own comment: "not exercised by any gate spec yet"). So a `site_profile`
        // draft's `forked_from_id` has no analogous "current" to go stale against
        // — this check is a deliberate no-op for that kind, recorded here rather
        // than guessed at silently.
        // RE-013 follow-up (coordinator, 26 Sep 2026): `computeStaleAgainst()` is
        // the ONE function this guardrail and `RuleSetService.get()`'s
        // `staleAgainst` field both call — A-9 used to derive staleness from
        // whatever page of `GET /rule-sets` happened to be loaded, which could
        // disagree with this guardrail the moment the active row was not on
        // that page. Now both read the same live query, so they cannot.
        const staleAgainst = await computeStaleAgainst(tx, set)
        if (staleAgainst) {
          const forkedFromRows = set.forkedFromId
            ? (
              await tx.query<{ version: number; name: string }>(
                'SELECT version, name FROM rule_set WHERE id = $1',
                [set.forkedFromId],
              )
            ).rows
            : []
          const forkedFrom = forkedFromRows[0]
          const forkedFromLabel = forkedFrom
            ? `${forkedFrom.name} v${forkedFrom.version}`
            : set.forkedFromId
              ? `معرّف الإصدار ${set.forkedFromId}`
              : 'بلا مسودة أصل'
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.RuleSetStale,
            status: 409,
            messageAr:
              `هذه المسودة مبنية على إصدار قديم (${forkedFromLabel}) — الإصدار النشط حالياً هو ` +
              `${staleAgainst.activeName} v${staleAgainst.activeVersion}. أعد البناء على الإصدار الحالي، أو ` +
              'فرّع مسودة جديدة وأعد التعديل عليها، قبل التفعيل.',
            messageEn:
              `rule set ${ruleSetId} was forked from ` +
              `${forkedFrom ? `${forkedFrom.name} v${forkedFrom.version}` : String(set.forkedFromId)}, ` +
              `which is no longer the active set — ${staleAgainst.activeName} v${staleAgainst.activeVersion} is ` +
              'active now. Activating this draft would silently revert every rule change made ' +
              'since the fork. Rebase onto the current active set, or fork again and redo the edit.',
            details: {
              ruleSetId,
              forkedFromId: set.forkedFromId,
              forkedFromVersion: forkedFrom?.version ?? null,
              currentActiveId: staleAgainst.activeId,
              currentActiveVersion: staleAgainst.activeVersion,
            },
          })
        }

        // Guardrail 3a — the dry run, bound to the CURRENT stored hash.
        const dryRun = set.dryRunReportId
          ? await loadReport(tx, 'dry_run_report', set.dryRunReportId)
          : undefined
        if (
          !dryRun ||
          dryRun.rule_set_id !== ruleSetId ||
          dryRun.status !== 'complete' ||
          dryRun.version_hash !== set.versionHash
        ) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.DryRunRequired,
            status: 409,
            messageAr: 'التشغيل التجريبي مطلوب قبل الاعتماد — لا يوجد تقرير مكتمل لهذه النسخة',
            messageEn:
              'a complete dry-run report bound to the current version hash is required ' +
              'before activation — a report from before the last edit describes rules ' +
              'that no longer exist',
            details: {
              ruleSetId,
              versionHash: set.versionHash,
              dryRunReportId: set.dryRunReportId,
              reportVersionHash: dryRun?.version_hash ?? null,
            },
          })
        }

        // Guardrail 3b — the completeness report, same hash, zero errors.
        const completeness = set.completenessReportId
          ? await loadReport(tx, 'completeness_report', set.completenessReportId)
          : undefined
        if (
          !completeness ||
          completeness.rule_set_id !== ruleSetId ||
          completeness.version_hash !== set.versionHash ||
          completeness.error_count !== 0
        ) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.CompletenessErrors,
            status: 409,
            messageAr: 'تقرير الاكتمال الحالي غير موجود أو ما زال يحتوي على أخطاء',
            messageEn:
              'activation requires a zero-error completeness report bound to the ' +
              'current version hash',
            details: {
              ruleSetId,
              versionHash: set.versionHash,
              completenessReportId: set.completenessReportId,
              errorCount: completeness?.error_count ?? null,
            },
          })
        }
        // RE-009 (26 Sep QA run): `warning_count` counts ROWS — one per affected
        // cohort — while `acknowledge()` (checker.ts) stores DISTINCT warning CODES
        // (`site-profile-apply.spec.ts`'s own comment: "Acknowledgement is by CODE").
        // Comparing the two counts directly means activation can never pass the
        // moment more than one cohort shares a code (95 rows, one code, in the QA
        // run's environment) — the gate must compare like quantities: every warning
        // CODE the report carries against the codes actually acknowledged, not row
        // totals against a code total that can never catch up to it.
        const warningCodes = new Set(
          (Array.isArray(completeness.rows) ? (completeness.rows as CompletenessRow[]) : [])
            .filter((row) => row.severity === 'warning')
            .map((row) => row.code),
        )
        const acknowledgedCodes = new Set(
          Array.isArray(completeness.acknowledged_warnings) ? completeness.acknowledged_warnings : [],
        )
        const unacknowledged = [...warningCodes].filter((code) => !acknowledgedCodes.has(code))
        if (unacknowledged.length > 0) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.WarningsUnacknowledged,
            status: 409,
            messageAr: 'توجد تحذيرات في تقرير الاكتمال لم تُعتمد بعد',
            messageEn:
              'completeness warnings remain unacknowledged — a warning nobody has to ' +
              'answer for is a warning nobody reads',
            details: {
              ruleSetId,
              warningCount: completeness.warning_count,
              unacknowledgedCodes: unacknowledged,
              acknowledged: [...acknowledgedCodes],
            },
          })
        }

        // Segregation of duties (PRD §7.3), LAST: a refusal here must leave both
        // sets untouched, so nothing above this line may write.
        if (by === set.createdBy) {
          const { rows: staffRows } = await tx.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM user_account WHERE realm = 'staff' AND is_system = false`,
          )
          if ((staffRows[0]?.n ?? 0) > 1) {
            throw new DomainError({
              code: DOMAIN_ERROR_CODES.AuthorActivatorSame,
              status: 409,
              messageAr: 'لا يمكن للمؤلف اعتماد مجموعته بنفسه عند وجود حساب موظف آخر',
              messageEn:
                'the author may not activate their own rule set while another staff ' +
                'account exists (PRD §7.3 rule authoring vs rule activation)',
              details: { ruleSetId, by, createdBy: set.createdBy },
            })
          }
        }

        // The successor's start is read ONCE, before either UPDATE writes, so the
        // supersede and the activate cannot disagree about the boundary date.
        //
        // Owner ruling 27 Sep 2026 (E2E-R02-006): the caller may name a PAST date to
        // backdate the activation into an open month. Absent = today, unchanged. The
        // bounds and the mandatory reason live in `evaluateEffectiveFrom`; every check
        // runs before the first write, so a refusal leaves both sets untouched.
        const todayDate = today()
        const requested = options?.effectiveFrom ?? null
        let effectiveFrom = todayDate
        if (requested !== null) {
          const evaluation = await evaluateEffectiveFrom(tx, set, requested, todayDate)
          if (!evaluation.ok) {
            throw new DomainError({
              code: DOMAIN_ERROR_CODES.ValidationFailed,
              status: 422,
              messageAr: evaluation.messageAr,
              messageEn: evaluation.messageEn,
              details: {
                ...evaluation.details,
                condition: evaluation.condition,
                fields: [
                  {
                    path: 'effective_from',
                    code: evaluation.condition,
                    message_ar: evaluation.messageAr,
                    message_en: evaluation.messageEn,
                  },
                ],
              },
            })
          }
          effectiveFrom = evaluation.effectiveFrom
          // A backdate is the sensitive case the reason exists for: refuse it BEFORE
          // any write rather than relying on the audit writer that runs at the end.
          if (effectiveFrom < todayDate && (reason ?? '').trim().length < REASON_MIN_LENGTH) {
            throw new DomainError({
              code: DOMAIN_ERROR_CODES.ReasonRequired,
              status: 422,
              messageAr: 'السبب مطلوب عند تفعيل القواعد بتاريخ سابق (يُسجَّل مع محضر التدقيق)',
              messageEn:
                'backdating a rule-set activation requires a reason of at least ' +
                `${REASON_MIN_LENGTH} characters (spec §2.7)`,
              details: { ruleSetId, effectiveFrom, by },
            })
          }
        }

        // The supersede runs FIRST: rule_set_one_active_system admits one active
        // system set per legal entity, so the new one cannot go live before the
        // old one leaves. Both halves commit or neither does.
        //
        // PD-351: the same UPDATE CLOSES the predecessor's window at the successor's
        // `effective_from`. This is the single write path for the lifecycle (spec §2.5),
        // and it is the only place that knows both dates at once — the window closes
        // here and nowhere else. Without it a superseded set keeps `effective_to = NULL`
        // and claims every date from its start through the successor, while every as-of
        // resolver now treats `superseded` as governing; `rule_set_system_windows_disjoint`
        // (0406) makes the overlap structurally impossible from here on.
        //
        // PD-582: a BACKDATE may replace a predecessor that was activated later than the
        // backdate, so EVERY system set whose window intersects `[effectiveFrom, ∞)` is
        // cut here — not only the currently-active one. A set whose whole window lay after
        // the backdate is EMPTIED (`effective_from = effective_to = its own start`, an
        // empty `[x, x)` range that governs no date) rather than deleted; a set that spans
        // the backdate ends exactly at it. Both keep their rows, are marked `superseded`
        // naming this successor, and are reported on the activation audit event.
        let supersededRanges: Array<{
          id: string
          effective_from: string | null
          effective_to: string | null
        }> = []
        if (set.kind === 'system') {
          const { rows: intersecting } = await tx.query<{
            id: string
            effective_from: string | null
            effective_to: string | null
          }>(
            `SELECT id, effective_from::text AS effective_from, effective_to::text AS effective_to
               FROM rule_set
              WHERE legal_entity_id = $1 AND kind = 'system' AND id <> $2
                AND status IN ('active', 'superseded')
                AND effective_from IS NOT NULL
                AND (effective_to IS NULL OR effective_to > $3::date)
              ORDER BY effective_from`,
            [set.legalEntityId, ruleSetId, effectiveFrom],
          )
          supersededRanges = intersecting
          if (intersecting.length > 0) {
            await tx.query(
              `UPDATE rule_set
                  SET status = 'superseded',
                      superseded_by = $2,
                      effective_to = CASE
                        WHEN effective_from >= $3::date THEN effective_from
                        ELSE $3::date
                      END
                WHERE legal_entity_id = $1 AND kind = 'system' AND id <> $2
                  AND status IN ('active', 'superseded')
                  AND effective_from IS NOT NULL
                  AND (effective_to IS NULL OR effective_to > $3::date)`,
              [set.legalEntityId, ruleSetId, effectiveFrom],
            )
          }
        }

        await tx.query(
          `UPDATE rule_set
              SET status = 'active', effective_from = $2::date,
                  activated_by = $3, activated_at = now()
            WHERE id = $1`,
          [ruleSetId, effectiveFrom, by],
        )

        // Sensitive and audited (spec §2.5): the reason travels with the event, in
        // the same transaction as the change it justifies. The realm travels to BOTH the
        // classification hook and the audit event, so it is read once, before either.
        const { rows: accountRows } = await tx.query<{ realm: 'staff' | 'external' }>(
          'SELECT realm FROM user_account WHERE id = $1',
          [by],
        )
        const realm = accountRows[0]?.realm ?? null

        // P4-FIX-12b — the whole-population run a rule-set activation owes (spec §2.9,
        // gate §3 item 8). The kernel declares the hook point and never imports
        // `operations/*`; the classification module registers the one consumer at boot. It
        // runs ON THIS TRANSACTION, so the supersede, the activation, every run it opens and
        // this audit event commit together or not at all. The consumer returns the run ids
        // it opened; they are REPORTED on the audit event rather than left silent.
        const hookResults = await ruleSetActivationHooks.run({
          tx,
          legalEntityId: set.legalEntityId,
          ruleSetId,
          ruleSetKind: set.kind,
          effectiveFrom,
          activatedBy: by,
          realm,
          mode: 'enqueue',
        })
        const queuedHookResults = hookResults.filter((result) => result.mode === 'enqueue')
        const queuedScopes = queuedHookResults.flatMap((result) => result.queuedScopes)
        // Classification freshness (30 Sep 2026): activation commits rule windows and the
        // durable work together; run ids and reclassified counts arrive later from the drainer.
        const reprocessing = queuedHookResults.reduce(
          (total, result) => ({
            departmentMonthsQueued: total.departmentMonthsQueued + result.reprocessing.departmentMonthsQueued,
            contractMonthsQueued: total.contractMonthsQueued + result.reprocessing.contractMonthsQueued,
            proposedPeriodsSkipped: total.proposedPeriodsSkipped + result.reprocessing.proposedPeriodsSkipped,
            closedPeriodsSkipped: total.closedPeriodsSkipped + result.reprocessing.closedPeriodsSkipped,
          }),
          { departmentMonthsQueued: 0, contractMonthsQueued: 0, proposedPeriodsSkipped: 0, closedPeriodsSkipped: 0 },
        )

        // PD-582 — by construction. A dated activation is accepted only when every month
        // from its effective date through today is open, so the hook can never reach a
        // closed period: a non-zero count means the evaluator's window and the hook's window
        // have drifted apart, and the honest answer is to fail the whole activation rather
        // than report partial reprocessing. The no-date path retains its historical behavior.
        if (
          requested !== null &&
          effectiveFrom < todayDate &&
          reprocessing.closedPeriodsSkipped > 0
        ) {
          throw new Error(
            'PD-582 invariant: a backdated activation reached a closed period ' +
              `(closedPeriodsSkipped=${reprocessing.closedPeriodsSkipped}) — the affected window ` +
              'must be entirely open',
          )
        }

        await createAuditWriter().write({
          actorId: by,
          legalEntityId: set.legalEntityId,
          actorRole: null,
          realm,
          entityType: 'rule_set',
          entityId: ruleSetId,
          action: 'activate',
          before: { status: set.status },
          after: {
            status: 'active',
            effective_from: effectiveFrom,
            activated_by: by,
            // PD-582: the predecessors this activation cut or emptied, with their ORIGINAL
            // ranges (before the cut), so the audit records history it did not delete.
            superseded_ranges: supersededRanges,
            queued_classification_scopes: queuedScopes,
            reprocessing,
          },
          reason,
          reasonCodeId: null,
          ip: null,
          station: null,
          requestId: null,
        })

        const { rows: activatedRows } = await tx.query<RuleSetDbRow>(
          `SELECT ${SET_COLUMNS} ${SET_FROM} WHERE s.id = $1`,
          [ruleSetId],
        )
        const activated = activatedRows[0]
        if (!activated) throw new Error(`rule set ${ruleSetId} vanished during activation`)
        // The queued scopes are reported on the audit event; the HTTP response keeps the
        // RuleSetRow shape plus `reprocessing` (its counts).
        return { ...mapRuleSet(activated), reprocessing }
      })
    },

    async preview(ruleSetId: string, effectiveFrom: string): Promise<ActivationPreviewRow> {
      return inTransaction(async (tx) => {
        const { rows } = await tx.query<{ id: string; legal_entity_id: string }>(
          'SELECT id, legal_entity_id FROM rule_set WHERE id = $1',
          [ruleSetId],
        )
        const row = rows[0]
        if (!row) throw new Error(`rule set ${ruleSetId} does not exist`)
        const set = { id: row.id, legalEntityId: row.legal_entity_id }

        const todayDate = today()
        const evaluation = await evaluateEffectiveFrom(tx, set, effectiveFrom, todayDate)
        const isPast = effectiveFrom < todayDate
        return {
          effectiveFrom,
          isPast,
          reasonRequired: isPast,
          allowed: evaluation.ok,
          refusalCondition: evaluation.ok ? null : evaluation.condition,
          // PD-582: the first month in the affected window that blocks the date, when the
          // refusal names one (a closed/proposed month) — A-9 points the clerk at it.
          blockingMonth: evaluation.ok
            ? null
            : ((evaluation.details['blockingMonth'] as string | undefined) ?? null),
          ...await recomputeMonthsInScope(
            tx,
            set.legalEntityId,
            effectiveFrom,
            todayDate.slice(0, 7),
          ),
        }
      })
    },
  }
}

type ReportRow = {
  rule_set_id: string
  version_hash: string
  status: string
  error_count: number
  warning_count: number
  acknowledged_warnings: unknown
  /** Only populated for `completeness_report` — see guardrail 3b below. */
  rows: unknown
}

/** The dry-run and completeness reports share the columns the guardrails read. */
async function loadReport(
  tx: Tx,
  table: 'dry_run_report' | 'completeness_report',
  id: string,
): Promise<ReportRow | undefined> {
  const columns =
    table === 'dry_run_report'
      ? `rule_set_id, version_hash, status,
         0 AS error_count, 0 AS warning_count, '[]'::jsonb AS acknowledged_warnings,
         '[]'::jsonb AS rows`
      : `rule_set_id, version_hash, 'complete' AS status,
         error_count, warning_count, acknowledged_warnings, rows`
  const { rows } = await tx.query<ReportRow>(
    `SELECT ${columns} FROM ${table} WHERE id = $1`,
    [id],
  )
  return rows[0]
}
