import {
  HOUR_CLASS_LABEL_AR,
  RULE_KINDS,
  billingRecognitionParameters,
  type TargetingSubject,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { priceListOwnerInContractChainSql } from '../../../money/billing/pricing/contract-chain.js'
import { createAuditWriter } from '../../audit/index.js'
import { contractSubjects } from '../../identity/rule-subject.js'
import { createRuleSetService } from '../authoring.factories.js'
import { createCompiler } from '../targeting/compiler.js'
import type {
  CohortSource,
  CompletenessChecker,
  CompletenessReport,
  CompletenessRow,
} from '../index.js'
import {
  loadCandidatesByKind,
  mergedParameters,
  missingDefaultParams,
  rankCandidates,
  type Candidate,
  type Resolution,
} from './candidates.js'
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

type MissingPriceCell = {
  commercial_contract_id: string
  billing_title_id: string
  grade_id: string | null
  hour_class: keyof typeof HOUR_CLASS_LABEL_AR
}

type HolidayBillingCandidate = {
  employment_contract_id: string
  legal_entity: string
  client: string | null
  commercial_contract: string
  site: string
  department: string | null
  contract_type: string | null
  attendance_type: TargetingSubject['attendance_type']
  job_title: string
  grade: string | null
  person_id: string
  holiday_date: string
  recognition_found: boolean
  recognised: boolean | null
  billing_treatment: 'as_worked' | 'as_holiday' | 'not_billed' | null
}

/**
 * The run emits holiday_unworked only for a positive dated payroll allowance that a
 * recognition result bills (`run/service.ts:1595-1651`, `payroll/payslip-line.reads.ts:144-207).
 * This read mirrors the current payroll selection and the run's direct recognition row;
 * a missing row uses the same billing_recognition rule fallback and DD-8 default.
 */
async function holidayUnworkedEmploymentContracts(
  tx: Tx,
  period: string,
  commercialContractIds: readonly string[],
  recognitionCandidates: readonly Candidate[],
  compiler: ReturnType<typeof createCompiler>,
): Promise<Set<string>> {
  if (commercialContractIds.length === 0) return new Set()

  const { rows } = await tx.query<HolidayBillingCandidate>(
    `WITH scoped_contracts AS (
       SELECT unnest($1::text[]) AS commercial_contract_id
     )
     SELECT DISTINCT ec.id AS employment_contract_id, le.code AS legal_entity,
            cc.client_id AS client, cc.id AS commercial_contract,
            ec.site_id AS site, ec.department_id AS department,
            ec.contract_type_id AS contract_type, ec.attendance_type,
            ec.job_title_id AS job_title, ec.grade_id AS grade, ec.person_id,
            h.date::text AS holiday_date,
            (chr.holiday_id IS NOT NULL) AS recognition_found,
            chr.recognised, chr.billing_treatment
       FROM scoped_contracts scoped
       JOIN commercial_contract cc ON cc.id = scoped.commercial_contract_id
       JOIN employment_contract ec ON ec.legal_entity_id = cc.legal_entity_id
       JOIN work_package wp
         ON wp.id = ec.work_package_id
        AND wp.commercial_contract_id = cc.id
       JOIN site s ON s.id = ec.site_id AND s.client_id = cc.client_id
       JOIN legal_entity le ON le.id = cc.legal_entity_id
       JOIN LATERAL (
         SELECT current_ps.id AS payslip_id
           FROM payslip current_ps
           JOIN payroll_run pr ON pr.id = current_ps.payroll_run_id
          WHERE current_ps.legal_entity_id = ec.legal_entity_id
            AND current_ps.employment_contract_id = ec.id
            AND trim(current_ps.period_ref) = $2
            AND current_ps.status <> 'halted'
            AND pr.status IN ('completed', 'frozen')
          ORDER BY CASE pr.version_kind
                     WHEN 'payment' THEN 3 WHEN 'post_audit' THEN 2 ELSE 1
                   END DESC,
                   pr.sequence DESC, pr.id DESC
          LIMIT 1
       ) current_payroll ON true
       JOIN LATERAL (
         SELECT psl.quantity_seconds
           FROM payslip_line psl
          WHERE psl.payslip_id = current_payroll.payslip_id
            AND psl.line_type = 'holiday_allowance'
          ORDER BY psl.sequence ASC, psl.id ASC
          LIMIT 1
       ) allowance ON allowance.quantity_seconds > 0
       JOIN day_classification dc
         ON dc.legal_entity_id = ec.legal_entity_id
        AND dc.employment_contract_id = ec.id
        AND dc.entry_date >= $3::date
        AND dc.entry_date < ($3::date + INTERVAL '1 month')
        AND dc.ph_allowance_seconds > 0
       JOIN holiday h ON h.date = dc.entry_date
       LEFT JOIN client_holiday_recognition chr
         ON chr.commercial_contract_id = cc.id
        AND chr.holiday_id = h.id
      WHERE ec.effective_from <= $3::date
        AND (ec.effective_to IS NULL OR $3::date < ec.effective_to)
        AND cc.valid_from <= $3::date
        AND (cc.valid_to IS NULL OR $3::date < cc.valid_to)
      ORDER BY ec.id, holiday_date`,
    [commercialContractIds, period, `${period}-01`],
  )

  // The run resolves a missing recognition on the shared runtime subject (PD-544,
  // run/service.ts#recognitionTarget): the contract's own placement, billed against the
  // work package's commercial contract, with the tags live on the holiday date.
  const unrecognised = rows.filter((row) => !row.recognition_found)
  const subjects = await contractSubjects(
    tx,
    unrecognised.map((row) => ({
      employmentContractId: row.employment_contract_id,
      date: row.holiday_date,
      commercialContractId: row.commercial_contract,
    })),
  )
  const subjectByRow = new Map(unrecognised.map((row, index) => [row, subjects[index]]))

  const billable = new Set<string>()
  for (const row of rows) {
    if (row.recognition_found) {
      if (row.recognised && row.billing_treatment === 'as_holiday') {
        billable.add(row.employment_contract_id)
      }
      continue
    }

    const subject = subjectByRow.get(row)
    if (!subject) throw new Error(`completeness: no targeting subject for contract ${row.employment_contract_id}`)

    const matches = rankCandidates(
      recognitionCandidates.filter((candidate) => compiler.matches(candidate.targeting, subject)),
    )
    const winner = matches[0]
    const runnerUp = matches[1]
    if (runnerUp && winner && runnerUp.scopeLevel === winner.scopeLevel && runnerUp.priority === winner.priority) {
      continue
    }
    if (!winner) {
      billable.add(row.employment_contract_id)
      continue
    }

    const recognition = billingRecognitionParameters.parse(
      mergedParameters(winner.parameters, winner.parameterSchema),
    )
    if (
      recognition.public_holiday !== 'not_recognised' &&
      (recognition.public_holiday !== 'special' || recognition.bill_unworked)
    ) {
      billable.add(row.employment_contract_id)
    }
  }
  return billable
}

/** R-20: keep missing contract rate cells visible as warnings, never zero-priced or activation errors. */
async function missingPriceListFindings(
  tx: Tx,
  period: string,
  cohorts: readonly TargetingSubject[],
  recognitionCandidates: readonly Candidate[],
  compiler: ReturnType<typeof createCompiler>,
): Promise<CompletenessRow[]> {
  // Cohort subjects carry a person id but no employment-contract id. Resolve their
  // price cells from the dated employment contracts under the commercial contracts
  // represented by those subjects, as the billing run does from its work packages.
  const commercialContractIds = [
    ...new Set(cohorts.flatMap((cohort) => cohort.commercial_contract ? [cohort.commercial_contract] : [])),
  ].toSorted()
  if (commercialContractIds.length === 0) return []
  const holidayEmploymentContractIds = await holidayUnworkedEmploymentContracts(
    tx,
    period,
    commercialContractIds,
    recognitionCandidates,
    compiler,
  )

  const { rows } = await tx.query<MissingPriceCell>(
    `WITH scoped_contracts AS (
       SELECT unnest($1::text[]) AS commercial_contract_id
     ), cells AS (
       SELECT DISTINCT cc.id AS commercial_contract_id,
              cc.legal_entity_id, cc.price_list_id,
              cc.billing_class_multipliers, cc.bills_rest_pay,
              ec.id AS employment_contract_id, ec.person_id, ec.department_id,
              CASE
                WHEN ec.billing_title_id IS NOT NULL THEN ec.billing_title_id
                WHEN billing_job_title.is_billing_title THEN ec.job_title_id
                ELSE NULL
              END AS billing_title_id,
              ec.grade_id
         FROM scoped_contracts scoped
         JOIN commercial_contract cc ON cc.id = scoped.commercial_contract_id
         JOIN employment_contract ec ON ec.legal_entity_id = cc.legal_entity_id
         JOIN work_package wp
           ON wp.id = ec.work_package_id
          AND wp.commercial_contract_id = cc.id
         JOIN person p ON p.id = ec.person_id
         JOIN site s ON s.id = ec.site_id AND s.client_id = cc.client_id
         JOIN job_title billing_job_title ON billing_job_title.id = ec.job_title_id
        WHERE ec.effective_from <= $2::date
          AND (ec.effective_to IS NULL OR $2::date < ec.effective_to)
          AND cc.valid_from <= $2::date
          AND (cc.valid_to IS NULL OR $2::date < cc.valid_to)
          AND p.status NOT IN ('draft', 'archived')
          -- The run applies this same fallback before pricing; a genuinely absent
          -- billing title is PD-524's separate gap and must not get a second warning.
          AND CASE
                WHEN ec.billing_title_id IS NOT NULL THEN ec.billing_title_id
                WHEN billing_job_title.is_billing_title THEN ec.job_title_id
                ELSE NULL
              END IS NOT NULL
     ), contract_lineage_series AS (
       -- A pointer may name a list owned by this contract or any predecessor in its chain.
       SELECT cc.id AS commercial_contract_id,
              pointer.commercial_contract_id AS lineage_owner_id, pointer.series_id
         FROM commercial_contract cc
         JOIN scoped_contracts scoped ON scoped.commercial_contract_id = cc.id
         JOIN price_list pointer
           ON pointer.id = cc.price_list_id
          AND pointer.legal_entity_id = cc.legal_entity_id
          AND ${priceListOwnerInContractChainSql('cc.id', 'cc.legal_entity_id', 'pointer.commercial_contract_id')}
        WHERE cc.price_list_id IS NOT NULL
       UNION
       -- rate-resolver.ts:190-232 — with no contract pointer, use the one active
       -- contract series not claimed by a department override.
       SELECT cc.id AS commercial_contract_id, cc.id AS lineage_owner_id, available.series_id
         FROM commercial_contract cc
         JOIN scoped_contracts scoped ON scoped.commercial_contract_id = cc.id
         JOIN price_list available
           ON available.legal_entity_id = cc.legal_entity_id
          AND available.commercial_contract_id = cc.id
          AND available.status <> 'draft'
          AND available.valid_from <= $2::date
          AND (available.valid_to IS NULL OR $2::date < available.valid_to)
        WHERE cc.price_list_id IS NULL
          AND NOT EXISTS (
            SELECT 1
              FROM department d
              JOIN price_list department_pointer
               ON department_pointer.id = d.price_list_override_id
               AND department_pointer.legal_entity_id = cc.legal_entity_id
               AND ${priceListOwnerInContractChainSql('cc.id', 'cc.legal_entity_id', 'department_pointer.commercial_contract_id')}
             WHERE d.legal_entity_id = cc.legal_entity_id
               AND department_pointer.series_id = available.series_id
          )
     ), current_contract_lists AS (
       -- rate-resolver.ts:123-152 — use a list only when its dated lineage has one version.
       SELECT lineage.commercial_contract_id, lineage.lineage_owner_id,
              lineage.series_id, min(pl.id) AS price_list_id
         FROM contract_lineage_series lineage
         JOIN commercial_contract cc ON cc.id = lineage.commercial_contract_id
         JOIN price_list pl
           ON pl.legal_entity_id = cc.legal_entity_id
          AND pl.commercial_contract_id = lineage.lineage_owner_id
          AND pl.series_id = lineage.series_id
          AND pl.status <> 'draft'
          AND pl.valid_from <= $2::date
          AND (pl.valid_to IS NULL OR $2::date < pl.valid_to)
        GROUP BY lineage.commercial_contract_id, lineage.lineage_owner_id, lineage.series_id
       HAVING count(*) = 1
     ), department_override_lists AS (
       -- rate-resolver.ts:154-172,293-301 — validate the department pointer's lineage,
       -- then mirror the same half-open version window used by lineageVersionInForce().
       SELECT cell.employment_contract_id,
              min(current_override.id) AS price_list_id
         FROM cells cell
         JOIN department d
           ON d.id = cell.department_id
          AND d.legal_entity_id = cell.legal_entity_id
         JOIN price_list pointer
           ON pointer.id = d.price_list_override_id
          AND pointer.legal_entity_id = cell.legal_entity_id
          AND ${priceListOwnerInContractChainSql('cell.commercial_contract_id', 'cell.legal_entity_id', 'pointer.commercial_contract_id')}
         JOIN price_list current_override
           ON current_override.legal_entity_id = cell.legal_entity_id
          AND current_override.commercial_contract_id = pointer.commercial_contract_id
          AND current_override.series_id = pointer.series_id
          AND current_override.status <> 'draft'
          AND current_override.valid_from <= $2::date
          AND (current_override.valid_to IS NULL OR $2::date < current_override.valid_to)
        GROUP BY cell.employment_contract_id, pointer.commercial_contract_id, pointer.series_id
       HAVING count(*) = 1
     ), classes AS (
       SELECT cell.*, class.hour_class
         FROM cells cell
         CROSS JOIN LATERAL (
           SELECT unnest(ARRAY[
             'regular', 'overtime', 'overtime_holiday'
           ]::text[]) AS hour_class
           UNION ALL
           SELECT 'rest_pay'::text WHERE cell.bills_rest_pay
           UNION ALL
           -- The run emits this line only for a dated, recognised holiday allowance.
           SELECT 'holiday_unworked'::text
            WHERE cell.employment_contract_id = ANY($3::text[])
         ) class
     ), rate_checks AS (
       SELECT cell.commercial_contract_id, cell.billing_title_id, cell.grade_id,
              cell.hour_class,
              (
                /* rate-resolver.ts:235-270,404-417 — person row in the contract's list. */
                EXISTS (
                  SELECT 1
                    FROM current_contract_lists own_list
                    JOIN price_list_item pli ON pli.price_list_id = own_list.price_list_id
                   WHERE own_list.commercial_contract_id = cell.commercial_contract_id
                     AND pli.billing_title_id = cell.billing_title_id
                     AND (pli.grade_id IS NOT DISTINCT FROM cell.grade_id
                          OR (cell.grade_id IS NOT NULL AND pli.grade_id IS NULL))
                     AND pli.hour_class = cell.hour_class
                     AND pli.person_id = cell.person_id
                     AND pli.archived_at IS NULL
                )
                OR
                /* rate-resolver.ts:273-290,420-452 — employment-contract rate by class. */
                EXISTS (
                  SELECT 1
                    FROM employment_contract rate_contract
                    JOIN commercial_contract cc
                      ON cc.id = cell.commercial_contract_id
                     AND cc.legal_entity_id = rate_contract.legal_entity_id
                   WHERE rate_contract.person_id = cell.person_id
                     AND rate_contract.effective_from <= $2::date
                     AND (rate_contract.effective_to IS NULL
                          OR $2::date < rate_contract.effective_to)
                     AND rate_contract.id = (
                       SELECT newest.id
                         FROM employment_contract newest
                        WHERE newest.legal_entity_id = cc.legal_entity_id
                          AND newest.person_id = cell.person_id
                          AND newest.effective_from <= $2::date
                          AND (newest.effective_to IS NULL
                               OR $2::date < newest.effective_to)
                        ORDER BY newest.effective_from DESC, newest.id
                        LIMIT 1
                     )
                     AND rate_contract.billing_rate IS NOT NULL
                     AND (
                       cell.hour_class = 'regular'
                       OR jsonb_typeof(cc.billing_class_multipliers -> cell.hour_class) = 'string'
                     )
                )
                OR
                /* rate-resolver.ts:154-172,293-339,454-470 — department override item. */
                EXISTS (
                  SELECT 1
                    FROM department_override_lists override_list
                    JOIN price_list_item pli ON pli.price_list_id = override_list.price_list_id
                   WHERE override_list.employment_contract_id = cell.employment_contract_id
                     AND pli.billing_title_id = cell.billing_title_id
                     AND (pli.grade_id IS NOT DISTINCT FROM cell.grade_id
                          OR (cell.grade_id IS NOT NULL AND pli.grade_id IS NULL))
                     AND pli.hour_class = cell.hour_class
                     AND pli.person_id IS NULL
                     AND pli.archived_at IS NULL
                )
                OR
                /* rate-resolver.ts:123-152,174-233,474-485 — contract lineage item. */
                EXISTS (
                  SELECT 1
                    FROM current_contract_lists own_list
                    JOIN price_list_item pli ON pli.price_list_id = own_list.price_list_id
                   WHERE own_list.commercial_contract_id = cell.commercial_contract_id
                     AND pli.billing_title_id = cell.billing_title_id
                     AND (pli.grade_id IS NOT DISTINCT FROM cell.grade_id
                          OR (cell.grade_id IS NOT NULL AND pli.grade_id IS NULL))
                     AND pli.hour_class = cell.hour_class
                     AND pli.person_id IS NULL
                     AND pli.archived_at IS NULL
                )
              ) AS priced
         FROM classes cell
     )
     SELECT DISTINCT commercial_contract_id, billing_title_id, grade_id, hour_class
       FROM rate_checks
      WHERE NOT priced
      ORDER BY commercial_contract_id, billing_title_id, grade_id, hour_class`,
    [commercialContractIds, `${period}-01`, [...holidayEmploymentContractIds]],
  )

  return rows.map((cell) => ({
    severity: 'warning',
    code: 'missing_price_list_item',
    kind: null,
    cohort: {
      commercial_contract: cell.commercial_contract_id,
      job_title: cell.billing_title_id,
      ...(cell.grade_id === null ? {} : { grade: cell.grade_id }),
    },
    rules: [],
    parameter: 'hour_class',
    message_ar:
      `لا يوجد سعر لصنف «${HOUR_CLASS_LABEL_AR[cell.hour_class]}» ` +
      'للمسمى الفوتري والدرجة في قائمة الأسعار السارية لهذا العقد؛ سيبقى السطر معلّقًا بدل احتسابه بصفر.',
    fix_link: '/admin/price-lists',
  }))
}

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
        rows.push(
          ...(await missingPriceListFindings(
            tx,
            period,
            cohorts,
            candidatesByKind.get('billing_recognition') ?? [],
            compiler,
          )),
        )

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

        // RE-006 (26 Sep QA run): a completeness-check run left no audit trail
        // either — see fork()'s own note in rule-set.service.ts for the same gap.
        await createAuditWriter().write({
          actorId: by,
          legalEntityId: set.legal_entity_id,
          actorRole: null,
          realm: null,
          entityType: 'rule_set',
          entityId: ruleSetId,
          action: 'run',
          before: null,
          after: { completenessReportId: id, cohortCount: cohorts.length, errorCount, warningCount },
          reason: null,
          reasonCodeId: null,
          ip: null,
          station: null,
          requestId: null,
        })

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
        const { rows: existing } = await tx.query<{ rule_set_id: string; rows: CompletenessRow[] }>(
          'SELECT rule_set_id, rows FROM completeness_report WHERE id = $1',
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

        // RE-006/RE-007: a warning acknowledgement is a decision that unblocks
        // activation (INV-16) — it needs the same audit trail as the activation
        // it unblocks, naming who accepted which codes and when.
        const subjectSet = await loadSet(tx, current.rule_set_id)
        await createAuditWriter().write({
          actorId: by,
          legalEntityId: subjectSet.legal_entity_id,
          actorRole: null,
          realm: null,
          entityType: 'rule_set',
          entityId: current.rule_set_id,
          action: 'acknowledge',
          before: null,
          after: { completenessReportId: reportId, acknowledgedWarnings: accepted },
          reason: null,
          reasonCodeId: null,
          ip: null,
          station: null,
          requestId: null,
        })

        return mapReport(row)
      })
    },
  }
}
