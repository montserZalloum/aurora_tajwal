import {
  BillingRunCreateRequest,
  BillingRunCreateResponse,
  BillingRunResponse,
  BillingRunScope,
  AmbiguousRuleResolution,
  NoRuleResolves,
  type BillingClassificationRow,
  type ClassificationIncompleteDetails,
  type ResolutionTraceStep,
  type TargetingSubject,
  billingRecognitionParameters,
  billingRunCountsSchema,
  billingRunResponseSchema,
  type ApprovalNoChainDepartment,
  type BillingRunCounts,
  type BillingRunStatus,
  type AttendanceApprovalReasonCounts,
} from "@tajwal/contracts";
import {
  createQueueService,
  raiseQueueItems,
  resolveQueueSlaForEntity,
  type QueueItemSla,
  type QueueItemWrite,
} from "../../../operations/attendance/index.js";
import {
  readAttendanceApprovals,
  createBillingClassificationWriter,
  createCorrectionDetector,
  createLinePricer,
  createRateResolver,
  lineAmount,
  type BillingLineDraft,
  type LinePricerContext,
  type BillingRunService,
} from "../index.js";
import {
  createCurrentPayrollPeriodRead,
  createRestEntitlementCalculator,
  type CurrentPayrollPeriodRead,
} from "../../payroll/index.js";
import type { ContractDayInput } from "../../payroll/index.js";
import { NotFoundException } from "@nestjs/common";
import { appPool } from "../../../platform/db/pool.js";
import { currentTx, onCommit, withTransaction, type Tx } from "../../../platform/db/tx.js";
import { publishEvent } from "../../../platform/sse.js";
import { scoped } from "../../../kernel/iam/index.js";
import { contractSubject } from "../../../kernel/identity/index.js";
import { createResolver } from "../../../kernel/rules/index.js";
import type { ScopeContext } from "../../../kernel/iam/index.js";
import type { WriteContext } from "../../../platform/db/repository.js";
import {
  canonical,
  entityFromWrite,
  insertTrace,
  newId,
  newTraceId,
  snapshotHash,
  type BillingWriteContext,
} from "./shared.js";
import { lockBillingContractPeriod } from "./lock.js";
import {
  priceListOwnerInContractChainSql,
  priceListOwnersInContractChainCteSql,
} from "../pricing/contract-chain.js";
import { loadLatestUnauthorisedOvertimeReviews } from "../pricing/unauthorised-overtime-review.js";
// PD-673 R7 — the exempt carve-out for the `segment_conflict` hold.
import { refreshRosteringProjection } from "../../../operations/rostering/index.js";
import {
  fixedPayExemptVerdicts,
  isFixedPayExempt,
} from "../../../operations/attendance/facts/fixed-pay-exempt.js";
import {
  billingClassificationIncomplete,
  readBillingClassificationGaps,
  writeBillingClassificationRefusalAudit,
} from "./classification-gate.js";

type DbClient = Tx;

export type AttendanceCandidate = {
  id: string;
  legal_entity_id: string;
  entry_date: string;
  version: number;
  source: string | null;
  manual_reason: string | null;
  payable_seconds: number | null;
  billable: boolean;
  cost_charged_to_department_id: string | null;
  employment_contract_id: string;
  employment_billing_rate: string | null;
  work_package_id: string | null;
  commercial_contract_id: string;
  commercial_contract_price_list_id: string | null;
  commercial_contract_billing_class_multipliers: Record<string, unknown>;
  billing_title_id: string | null;
  grade_id: string | null;
  person_id: string;
  site_id: string;
  department_id: string | null;
  client_id: string | null;
  bills_rest_pay: boolean;
  contract_currency: string;
};

type ExistingOverride = {
  attendanceRecordId: string;
  titleId: string | null;
  billableByHourClass: Record<string, {
    billable: boolean;
    costChargedToDepartmentId: string | null | undefined;
  }>;
  evidenceKey: string;
  note: string;
};

type BillingNoRateQueueItem = QueueItemWrite<'billing_no_rate'>;

type Classification = BillingClassificationRow;

type RunInput = {
  request: BillingRunCreateRequest;
  context: BillingWriteContext;
  actorId: string;
  runId: string;
  /** The worker owns an already-created running row; start() never uses this path. */
  computeExisting: boolean;
};

type RunRow = {
  id: string;
  legal_entity_id: string;
  scope_kind: ScopeKind;
  scope_ref: string;
  period: string;
  input_snapshot: string;
  status: "running" | "complete" | "failed" | "void";
  counts: unknown;
  job_id: string | null;
  trace_id: string | null;
  started_at: Date;
  finished_at: Date | null;
  created_by: string;
};

type BillingRunExecution = {
  response: BillingRunCreateResponse;
  legalEntityId: string;
  detectorRecordIds: string[];
  trace: {
    id: string;
    subject: Record<string, unknown>;
    producedValue: Record<string, unknown>;
    steps: ResolutionTraceStep[];
    ruleSetId: string;
    ruleSetVersion: number;
  } | null;
  totalRecords: number;
};

const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

function assertPeriod(period: string): void {
  if (!PERIOD_PATTERN.test(period)) {
    throw new Error(`Invalid billing period: ${period}`);
  }
}

function periodStart(period: string): string {
  return `${period}-01`;
}

/** The last day of a `YYYY-MM` period, inclusive — the far end of the run's window. */
function periodEnd(period: string): string {
  const [year, month] = period.split("-").map(Number);
  if (year === undefined || month === undefined || Number.isNaN(year) || Number.isNaN(month)) {
    throw new Error(`Invalid billing period: ${period}`);
  }
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

type ScopeKind = "commercial_contract" | "work_package" | "site" | "department";

function scopeKind(scope: BillingRunScope): ScopeKind {
  if (scope.commercial_contract_id) return "commercial_contract";
  if (scope.work_package_id) return "work_package";
  if (scope.site_id) return "site";
  return "department";
}

function scopeRef(scope: BillingRunScope): string {
  const kind = scopeKind(scope);
  return scope[`${kind}_id` as keyof BillingRunScope] as string;
}

function responseScope(kind: ScopeKind, ref: string): BillingRunScope {
  return { [`${kind}_id`]: ref } as BillingRunScope;
}

function apiStatus(status: RunRow["status"]): BillingRunStatus {
  return status === "complete" ? "completed" : status;
}

function asString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function scopePredicate(scope: BillingRunScope): string {
  switch (scopeKind(scope)) {
    case "commercial_contract":
      return "cc.id = $4";
    case "work_package":
      return "COALESCE(ar.work_package_id, ec.work_package_id) = $4";
    case "site":
      return "ar.site_id = $4";
    case "department":
      return "COALESCE(ar.department_id, ec.department_id) = $4";
  }
}

function contractInputScopePredicate(scope: BillingRunScope): string {
  switch (scopeKind(scope)) {
    case 'commercial_contract':
      return 'TRUE'
    case 'work_package':
      return 'ec.work_package_id = $3'
    case 'site':
      return 'ec.site_id = $3'
    case 'department':
      return 'ec.department_id = $3'
  }
}

/** Only special-period rows that can reach this run's subjects belong in its snapshot. */
function specialPeriodScopePredicate(scope: BillingRunScope): string {
  const employmentScope = scopeKind(scope) === 'commercial_contract'
    ? 'wp.commercial_contract_id = ANY($3::text[])'
    : scopeKind(scope) === 'work_package'
      ? 'ec.work_package_id = $4'
      : scopeKind(scope) === 'site'
        ? 'ec.site_id = $4'
        : 'ec.department_id = $4'
  return `(
    (spa.scope_kind = 'legal_entity' AND spa.scope_ref = $1)
    OR (spa.scope_kind = 'client' AND spa.scope_ref IN (
      SELECT cc.client_id
        FROM commercial_contract cc
       WHERE cc.legal_entity_id = $1 AND cc.id = ANY($3::text[])
    ))
    OR (spa.scope_kind = 'site' AND spa.scope_ref IN (
      SELECT DISTINCT ec.site_id
        FROM employment_contract ec
        JOIN work_package wp ON wp.id = ec.work_package_id
       WHERE ec.legal_entity_id = $1 AND ${employmentScope}
    ))
    OR (spa.scope_kind = 'department' AND spa.scope_ref IN (
      SELECT DISTINCT ec.department_id
        FROM employment_contract ec
        JOIN work_package wp ON wp.id = ec.work_package_id
       WHERE ec.legal_entity_id = $1 AND ${employmentScope}
    ))
  )`
}

function nonLaborSnapshotScopePredicate(scope: BillingRunScope): string {
  switch (scopeKind(scope)) {
    case 'commercial_contract':
      return 'nlu.commercial_contract_id = $3'
    case 'work_package':
      return 'nlu.work_package_id = $3'
    case 'site':
      return `EXISTS (
        SELECT 1 FROM employment_contract usage_ec
         WHERE usage_ec.legal_entity_id = $1
           AND usage_ec.work_package_id = nlu.work_package_id
           AND usage_ec.site_id = $3
      )`
    case 'department':
      return `EXISTS (
        SELECT 1 FROM employment_contract usage_ec
         WHERE usage_ec.legal_entity_id = $1
           AND usage_ec.work_package_id = nlu.work_package_id
           AND usage_ec.department_id = $3
      )`
  }
}

async function assertScopeBelongsToEntity(
  tx: DbClient,
  entityId: string,
  scope: BillingRunScope,
): Promise<void> {
  const kind = scopeKind(scope)
  const reference = scopeRef(scope)
  const table = kind === 'commercial_contract'
    ? 'commercial_contract'
    : kind === 'work_package'
      ? 'work_package'
      : kind
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM ${table} WHERE id = $1 AND legal_entity_id = $2 LIMIT 1`,
    [reference, entityId],
  )
  if (!rows[0]) throw new NotFoundException('billing run scope not found')
}

async function loadAttendance(
  tx: DbClient,
  entityId: string,
  request: BillingRunCreateRequest,
): Promise<AttendanceCandidate[]> {
  const start = periodStart(request.period);
  const { rows } = await tx.query<AttendanceCandidate>(
    `
      SELECT ar.id,
             ar.legal_entity_id,
             ar.entry_date::text AS entry_date,
             ar.version,
             ar.source_flag AS source,
             NULL::text AS manual_reason,
             ar.payable_seconds,
             ar.billable,
             ar.cost_charged_to_department_id,
             ec.id AS employment_contract_id,
             ec.billing_rate::text AS employment_billing_rate,
             COALESCE(ar.work_package_id, ec.work_package_id) AS work_package_id,
             wp.commercial_contract_id,
             cc.price_list_id AS commercial_contract_price_list_id,
             CASE
               WHEN ec.billing_title_id IS NOT NULL THEN ec.billing_title_id
               -- Phase-1 FR-BIL-1 makes a job title a billing title only when its
               -- is_billing_title flag is true; otherwise the resolver receives no
               -- billing title and the sale-rate path stays a no-rate hold.
               WHEN billing_job_title.is_billing_title THEN ec.job_title_id
               ELSE NULL
             END AS billing_title_id,
             ec.grade_id,
             ar.person_id,
             ar.site_id,
             ar.department_id,
             cc.client_id,
             cc.bills_rest_pay,
             cc.billing_class_multipliers AS commercial_contract_billing_class_multipliers,
             cc.currency AS contract_currency
      FROM attendance_record ar
      JOIN employment_contract ec ON ec.id = ar.employment_contract_id
      JOIN job_title billing_job_title ON billing_job_title.id = ec.job_title_id
      LEFT JOIN work_package wp ON wp.id = COALESCE(ar.work_package_id, ec.work_package_id)
      JOIN commercial_contract cc ON cc.id = wp.commercial_contract_id
      WHERE ar.legal_entity_id = $1
        AND ar.entry_date >= $2::date
        AND ar.entry_date < ($3::date + INTERVAL '1 month')
        AND NOT ar.voided_by_reattribution
        AND ${scopePredicate(request.scope)}
        AND cc.valid_from <= ar.entry_date
        AND (cc.valid_to IS NULL OR ar.entry_date < cc.valid_to)
      ORDER BY ar.id ASC
    `,
    [entityId, start, start, scopeRef(request.scope)],
  );
  // PD-673 §12.4 «Exclusion placement» / R13: a fixed-pay exempt contract is excluded HERE,
  // before the approval, overlap and classification gates, so stray records of an exempt
  // person can never produce an hourly line and can never refuse a run. The verdict is the
  // one dated per-contract predicate every exempt-aware caller uses, asked in ONE batched
  // call rather than per row — a contract can be billable on one day and exempt on the next
  // (WS-X1), so the exclusion is per contract-DAY, not per contract.
  const contractIds = [...new Set(rows.map((row) => row.employment_contract_id))];
  const verdicts = await fixedPayExemptVerdicts(contractIds, start, periodEnd(request.period));
  const exemptOn = (employmentContractId: string, entryDate: string): boolean =>
    verdicts.get(`${employmentContractId}|${entryDate}`)?.exempt === true;

  return rows.filter((candidate) => !exemptOn(candidate.employment_contract_id, candidate.entry_date));
}

async function loadClassifications(tx: DbClient, entityId: string, ids: string[]): Promise<Classification[]> {
  if (ids.length === 0) return [];
  const { rows } = await tx.query<Classification>(
    `
      SELECT id, legal_entity_id, attendance_record_id, employment_contract_id, person_id,
             entry_date::text AS entry_date, source_code, face, actual_seconds,
             regular_seconds, overtime_seconds, overtime_holiday_seconds,
             held_overtime_seconds, rule_set_id, rule_set_version, trace_id,
             superseded_at, computed_at
      FROM billing_classification
      WHERE legal_entity_id = $1
        AND attendance_record_id = ANY($2::text[])
        AND superseded_at IS NULL
    `,
    [entityId, ids],
  );
  return rows;
}

async function loadOverrides(tx: DbClient, entityId: string, ids: string[]): Promise<ExistingOverride[]> {
  if (ids.length === 0) return [];
  const { rows } = await tx.query<{ subject_ref: unknown; applied_value: unknown }>(
    `
      SELECT subject_ref, applied_value
      FROM "override"
      WHERE legal_entity_id = $1
        AND status = 'applied'
        AND subject_ref->>'attendance_record_id' = ANY($2::text[])
        -- Correction detector overrides record the frozen Δ in the audit spine;
        -- they are not billing title/billable decisions and must not perturb a
        -- later identical run's input snapshot.
        AND subject_ref->>'billing_correction_id' IS NULL
      ORDER BY applied_at DESC, id DESC
    `,
    [entityId, ids],
  );
  const byAttendance = new Map<string, ExistingOverride>();
  const seenTitles = new Set<string>();
  const seenBillable = new Set<string>();
  for (const row of rows) {
    const subject = (row.subject_ref ?? {}) as Record<string, unknown>;
    const attendanceRecordId = asString(subject.attendance_record_id);
    if (!attendanceRecordId) continue;
    const applied = (row.applied_value ?? {}) as Record<string, unknown>;
    const current = byAttendance.get(attendanceRecordId) ?? {
      attendanceRecordId,
      titleId: null,
      billableByHourClass: {},
      evidenceKey: 'billing-title-override',
      note: 'billing title override',
    };
    const titleId = asString(applied.billing_title_id);
    if (titleId !== null && !seenTitles.has(attendanceRecordId)) {
      current.titleId = titleId;
      current.evidenceKey = asString(applied.evidence_key) ?? current.evidenceKey;
      current.note = asString(applied.note) ?? current.note;
      seenTitles.add(attendanceRecordId);
    }
    if (typeof applied.billable === 'boolean') {
      // Delta C4: billable is a decision for one priced class, not for the whole
      // attendance record.  The '*' fallback reads pre-delta rows only.
      const hourClass = asString(subject.hour_class) ?? asString(applied.hour_class) ?? '*';
      const key = `${attendanceRecordId}:${hourClass}`;
      if (!seenBillable.has(key)) {
        current.billableByHourClass[hourClass] = {
          billable: applied.billable,
          costChargedToDepartmentId: Object.prototype.hasOwnProperty.call(applied, 'cost_charged_to_department_id')
            ? applied.cost_charged_to_department_id === null
              ? null
              : asString(applied.cost_charged_to_department_id)
            : undefined,
        };
        seenBillable.add(key);
      }
    }
    byAttendance.set(attendanceRecordId, current);
  }
  return [...byAttendance.values()].toSorted((left, right) => left.attendanceRecordId.localeCompare(right.attendanceRecordId));
}

async function loadSnapshotInputs(
  tx: DbClient,
  entityId: string,
  request: BillingRunCreateRequest,
  candidates: AttendanceCandidate[],
  overrides: ExistingOverride[],
  approvals: readonly import('../../../kernel/approval/index.js').AttendanceDayApproval[],
  payrollRead: CurrentPayrollPeriodRead,
): Promise<Record<string, unknown>> {
  const scopedContractIds = await loadContractIdsForScope(tx, entityId, request.scope, request.period);
  const contractIds = [...new Set([
    ...scopedContractIds,
    ...candidates.map((candidate) => candidate.commercial_contract_id),
  ])].toSorted();
  const attendanceIds = candidates.map((candidate) => candidate.id).toSorted();
  const unauthorisedOvertimeReviews = [...(
    await loadLatestUnauthorisedOvertimeReviews(entityId, attendanceIds, tx)
  ).values()].map((review) => ({
    attendance_record_id: review.attendanceRecordId,
    item_id: review.itemId,
    status: review.status,
    resolution_kind: review.resolutionKind,
  }));
  const dayClassificationRows =
    attendanceIds.length === 0
      ? []
      : (
          await tx.query(
            `SELECT id, attendance_record_id, entry_date::text AS entry_date, classification_source,
                    actual_seconds, basic_seconds, authorised_overtime_seconds,
                    unauthorised_overtime_seconds, holiday_seconds, rest_day_seconds,
                    ph_allowance_seconds, roster_day_kind, rule_set_id, rule_set_version,
                    computed_by_run_id
             FROM day_classification
             WHERE legal_entity_id = $1 AND attendance_record_id = ANY($2::text[])
             ORDER BY attendance_record_id, id`,
            [entityId, attendanceIds],
          )
        ).rows;
  const ruleIds = [...new Set(dayClassificationRows.map((row) => row.rule_set_id).filter(Boolean))];
  const [ruleSets, rules, prices, specialPeriods, recognition, usages, nonLaborItems] = await Promise.all([
    ruleIds.length === 0
      ? Promise.resolve([])
      : tx
          .query(
            `SELECT id, kind, version, status, effective_from, effective_to, version_hash
             FROM rule_set
             WHERE legal_entity_id = $1 AND id = ANY($2::text[])
             ORDER BY id`,
            [entityId, ruleIds],
          )
          .then((result: { rows: unknown[] }) => result.rows),
    ruleIds.length === 0
      ? Promise.resolve([])
      : tx
          .query(
            `SELECT r.id, r.rule_set_id, r.kind, r.targeting, r.priority, r.scope_level,
                    r.template_id, r.parameters,
                    to_char(r.archived_at AT TIME ZONE 'UTC',
                      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS archived_at
             FROM rule r
             JOIN rule_set rs ON rs.id = r.rule_set_id AND rs.legal_entity_id = $1
             WHERE r.rule_set_id = ANY($2::text[])
               AND r.archived_at IS NULL
             ORDER BY r.id`,
            [entityId, ruleIds],
          )
          .then((result: { rows: unknown[] }) => result.rows),
    contractIds.length === 0
      ? Promise.resolve([])
      : tx
          .query(
            `WITH RECURSIVE ${priceListOwnersInContractChainCteSql('$2', '$1')}
             SELECT pl.id, pl.commercial_contract_id, pl.code, pl.status,
                    pl.valid_from::text AS valid_from, pl.valid_to::text AS valid_to,
                    pli.id AS item_id, pli.billing_title_id, pli.grade_id, pli.person_id,
                    pli.hour_class, pli.uom, pli.unit_rate::text AS unit_rate,
                    to_char(pli.archived_at AT TIME ZONE 'UTC',
                      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS archived_at,
                    pli.unconfirmed
             FROM price_list pl
             LEFT JOIN price_list_item pli ON pli.price_list_id = pl.id
             WHERE pl.legal_entity_id = $1
               AND pl.commercial_contract_id IN (SELECT id FROM scoped_contract_chain)
               AND pl.status <> 'draft'
               AND pl.valid_from < ($3::date + INTERVAL '1 month')
               AND (pl.valid_to IS NULL OR $3::date < pl.valid_to)
             ORDER BY pl.id, pli.id`,
            [entityId, contractIds, periodStart(request.period)],
          )
          .then((result: { rows: unknown[] }) => result.rows),
    tx
      .query(
        `SELECT spa.id, spa.scope_kind, spa.scope_ref, spa.valid_from::text AS valid_from,
                spa.valid_to::text AS valid_to, spa.adjust_kind, spa.adjust_value,
                spa.billing_adjust_kind, spa.billing_adjust_value, spa.roster_pattern_id
         FROM special_period_adjustment spa
         WHERE spa.legal_entity_id = $1
           AND spa.valid_from < ($2::date + INTERVAL '1 month')
           AND $2::date < spa.valid_to
           AND spa.archived_at IS NULL
           AND ${specialPeriodScopePredicate(request.scope)}
         ORDER BY id`,
        scopeKind(request.scope) === 'commercial_contract'
          ? [entityId, periodStart(request.period), contractIds]
          : [entityId, periodStart(request.period), contractIds, scopeRef(request.scope)],
      )
      .then((result: { rows: unknown[] }) => result.rows),
    tx
      .query(
        `SELECT chr.holiday_id, chr.commercial_contract_id, chr.recognised, chr.billing_treatment,
                h.date::text AS holiday_date
         FROM client_holiday_recognition chr
         JOIN holiday h ON h.id = chr.holiday_id
         JOIN holiday_calendar hc ON hc.id = h.calendar_id
         JOIN commercial_contract cc ON cc.id = chr.commercial_contract_id
         WHERE cc.legal_entity_id = $1
           AND chr.commercial_contract_id = ANY($2::text[])
           AND h.date >= $3::date
           AND h.date < ($3::date + INTERVAL '1 month')
         ORDER BY chr.commercial_contract_id, h.date, chr.holiday_id`,
        [entityId, contractIds, periodStart(request.period)],
      )
      .then((result: { rows: unknown[] }) => result.rows),
    tx
      .query(
        `SELECT nlu.id, nlu.non_labor_item_id, nlu.commercial_contract_id, nlu.work_package_id,
                nlu.used_on::text AS used_on, nlu.quantity::text AS quantity,
                to_char(nlu.voided_at AT TIME ZONE 'UTC',
                  'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS voided_at,
                CASE
                  WHEN nlu.billing_line_id IS NULL THEN 'unlinked'
                  WHEN usage_line.run_id IS NULL THEN 't07b'
                  ELSE 'run'
                END AS billing_owner,
                nli.unit_rate::text AS item_unit_rate,
                nli.valid_from::text AS item_valid_from, nli.valid_to::text AS item_valid_to
         FROM non_labor_usage nlu
         JOIN non_labor_item nli ON nli.id = nlu.non_labor_item_id
         LEFT JOIN billing_line usage_line
           ON usage_line.id = nlu.billing_line_id
          AND usage_line.legal_entity_id = nlu.legal_entity_id
         WHERE nlu.legal_entity_id = $1
           AND nlu.used_on >= $2::date
           AND nlu.used_on < ($2::date + INTERVAL '1 month')
                AND ${nonLaborSnapshotScopePredicate(request.scope)}
                AND nlu.voided_at IS NULL
                AND (nlu.billing_line_id IS NULL OR usage_line.run_id IS NOT NULL)
         ORDER BY nlu.id`,
        [entityId, periodStart(request.period), scopeRef(request.scope)],
      )
      .then((result: { rows: unknown[] }) => result.rows),
    contractIds.length === 0
      ? Promise.resolve([])
      : tx
          .query(
            `SELECT nli.id, nli.commercial_contract_id, nli.code, nli.kind_id, nli.uom,
                    nli.unit_rate::text AS unit_rate, nli.cost_rate::text AS cost_rate,
                    nli.valid_from::text AS valid_from, nli.valid_to::text AS valid_to,
                    to_char(nli.retired_at AT TIME ZONE 'UTC',
                      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS retired_at
               FROM non_labor_item nli
              WHERE nli.legal_entity_id = $1
                AND nli.commercial_contract_id = ANY($2::text[])
                AND nli.valid_from < ($3::date + INTERVAL '1 month')
                AND (nli.valid_to IS NULL OR $3::date < nli.valid_to)
              ORDER BY nli.commercial_contract_id, nli.id`,
            [entityId, contractIds, periodStart(request.period)],
          )
          .then((result: { rows: unknown[] }) => result.rows),
  ]);

  const [contractInputs, openMidnightChoices, openSegmentConflictsRaw] = await Promise.all([
    contractIds.length === 0
      ? Promise.resolve([])
      : tx.query(
          `SELECT ec.id AS employment_contract_id, ec.billing_rate::text AS billing_rate,
                  ec.billing_title_id, ec.job_title_id, billing_job_title.is_billing_title,
                  ec.grade_id, ec.work_package_id, ec.department_id,
                  ec.effective_from::text AS effective_from, ec.effective_to::text AS effective_to,
                  cc.id AS commercial_contract_id, cc.price_list_id, cc.bills_rest_pay,
                  cc.billing_class_multipliers,
                  d.price_list_override_id
             FROM employment_contract ec
             JOIN job_title billing_job_title ON billing_job_title.id = ec.job_title_id
             JOIN work_package wp ON wp.id = ec.work_package_id
             JOIN commercial_contract cc ON cc.id = wp.commercial_contract_id
             LEFT JOIN department d ON d.id = ec.department_id
            WHERE ec.legal_entity_id = $1 AND cc.id = ANY($2::text[])
              AND ec.effective_from < ($${scopeKind(request.scope) === 'commercial_contract' ? 3 : 4}::date + INTERVAL '1 month')
              AND (ec.effective_to IS NULL OR $${scopeKind(request.scope) === 'commercial_contract' ? 3 : 4}::date < ec.effective_to)
              AND ${contractInputScopePredicate(request.scope)}
            ORDER BY ec.id`,
          scopeKind(request.scope) === 'commercial_contract'
            ? [entityId, contractIds, periodStart(request.period)]
            : [entityId, contractIds, scopeRef(request.scope), periodStart(request.period)],
        ).then((result: { rows: unknown[] }) => result.rows),
    attendanceIds.length === 0
      ? Promise.resolve([])
      : tx.query(
          `SELECT subject_ref->>'attendance_record_id' AS attendance_record_id,
                  kind, status, evidence
             FROM review_queue_item
            WHERE legal_entity_id = $1
              AND kind = 'midnight_ph_choice'
              AND status NOT IN ('resolved', 'void')
              AND subject_ref->>'attendance_record_id' = ANY($2::text[])
            ORDER BY attendance_record_id, id`,
          [entityId, attendanceIds],
        ).then((result: { rows: unknown[] }) => result.rows),
    // PD-673 §15.4 — the open `segment_conflict` set, snapshotted beside the midnight choices
    // for the same reason: a billing run must be REPRODUCIBLE, so «was this record contested
    // when we priced it» has to be a fact of the run rather than a live re-read that would let
    // a ticket opened mid-run change an invoice that has already been computed.
    //
    // The join is on (person, day) rather than on an id, because a `segment_conflict`'s
    // `subject_ref` is `{punch_pair_id, person_id, entry_date}` — it names a PAIR, not a record.
    // The held pair is attributed, so its person+day is the record this run prices, and that is
    // the record whose lines must stop accruing. Scoped by `ar.id = ANY(attendanceIds)` so the
    // snapshot only ever names records this run is actually pricing.
    attendanceIds.length === 0
      ? Promise.resolve([])
      : tx.query(
          `SELECT ar.id AS attendance_record_id,
                  ar.employment_contract_id,
                  ar.entry_date::text AS entry_date,
                  rqi.id AS review_queue_item_id
             FROM review_queue_item rqi
             JOIN attendance_record ar
               ON ar.person_id = rqi.person_id
              AND ar.entry_date = (rqi.subject_ref->>'entry_date')::date
            WHERE rqi.legal_entity_id = $1
              AND rqi.kind = 'segment_conflict'
              AND rqi.status NOT IN ('resolved', 'void')
              AND ar.id = ANY($2::text[])
            ORDER BY ar.id, rqi.id`,
          [entityId, attendanceIds],
        ).then((result: { rows: unknown[] }) => result.rows),
  ]);

  const snapshotContracts = contractInputs as Array<{
    employment_contract_id: string
    commercial_contract_id: string
  }>;

  // PD-673 R7 — the exempt carve-out, applied while the snapshot is being built so the snapshot
  // records the DECISION rather than re-deriving it every time a line is priced. A fixed-pay
  // exempt contract is never held by a conflict, because R9 says its punches are evidence that
  // never decide what the client is billed. Per record, not per run: the predicate is dated
  // (WS-X1), so one contract can hold a billable day and be exempt on the next.
  const openSegmentConflicts: Array<{
    attendance_record_id: string
    employment_contract_id: string
    entry_date: string
    review_queue_item_id: string
  }> = []
  for (const row of openSegmentConflictsRaw as Array<{
    attendance_record_id: string
    employment_contract_id: string
    entry_date: string
    review_queue_item_id: string
  }>) {
    if (await isFixedPayExempt(row.employment_contract_id, row.entry_date)) continue
    openSegmentConflicts.push(row)
  }
  await payrollRead.currentRunIdsFor({
    legalEntityId: entityId,
    employmentContractIds: [...new Set(snapshotContracts.map((contract) => contract.employment_contract_id))],
    period: request.period,
  });
  const payrollInputs = await Promise.all(
    contractIds.toSorted().map(async (commercialContractId) => {
      const employmentIds = snapshotContracts
        .filter((contract) => contract.commercial_contract_id === commercialContractId)
        .map((contract) => contract.employment_contract_id)
        .toSorted();
      return Promise.all(
        [...new Set(employmentIds)].map(async (employmentContractId) => ({
          employment_contract_id: employmentContractId,
          rest_entitlement_seconds: await payrollRead.restEntitlementSeconds({
            legalEntityId: entityId,
            employmentContractId,
            period: request.period,
          }),
          holiday_allowance: await payrollRead.holidayAllowance({
            legalEntityId: entityId,
            employmentContractId,
            period: request.period,
          }),
        })),
      );
    }),
  ).then((groups) => groups.flat());
  const billingRecognitionRules = contractIds.length === 0
    ? []
    : (
        await tx.query(
          `SELECT rs.id AS rule_set_id, rs.version AS rule_set_version, rs.status,
                  rs.effective_from::text AS effective_from, rs.effective_to::text AS effective_to,
                  rs.version_hash, r.id, r.kind, r.targeting, r.priority, r.scope_level,
                  r.template_id, r.parameters,
                  to_char(r.archived_at AT TIME ZONE 'UTC',
                    'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS archived_at
             FROM rule_set rs
             JOIN rule r ON r.rule_set_id = rs.id
            WHERE rs.legal_entity_id = $1
              AND rs.kind = 'system'
              AND rs.status IN ('active', 'superseded')
              AND rs.effective_from < ($2::date + INTERVAL '1 month')
              AND (rs.effective_to IS NULL OR $2::date < rs.effective_to)
              AND r.kind = 'billing_recognition'
              AND r.archived_at IS NULL
            ORDER BY rs.id, r.id`,
          [entityId, periodStart(request.period)],
        )
      ).rows;
  const resolvedRuleSets = contractIds.length === 0
    ? []
    : (
        await tx.query(
          `SELECT rs.id AS rule_set_id, rs.kind AS rule_set_kind, rs.version AS rule_set_version,
                  rs.status, rs.effective_from::text AS effective_from,
                  rs.effective_to::text AS effective_to, rs.version_hash,
                  r.id AS rule_id, r.kind, r.targeting, r.priority, r.scope_level,
                  r.template_id, r.parameters
             FROM rule_set rs
             JOIN rule r ON r.rule_set_id = rs.id
            WHERE rs.legal_entity_id = $1
              AND rs.status IN ('active', 'superseded')
              AND rs.effective_from < ($2::date + INTERVAL '1 month')
              AND (rs.effective_to IS NULL OR $2::date < rs.effective_to)
              AND r.kind IN ('classification_source', 'correction_policy')
              AND r.archived_at IS NULL
            ORDER BY rs.id, r.id`,
          [entityId, periodStart(request.period)],
        )
      ).rows;

  return canonical({
    version: 4,
    scope: request.scope,
    period: request.period,
    attendance: candidates.toSorted((left, right) => left.id.localeCompare(right.id)).map((candidate) => ({
      id: candidate.id,
      entry_date: candidate.entry_date,
      source: candidate.source,
      manual_reason: candidate.manual_reason,
      payable_seconds: candidate.payable_seconds,
      billable: candidate.billable,
      cost_charged_to_department_id: candidate.cost_charged_to_department_id,
      employment_contract_id: candidate.employment_contract_id,
      work_package_id: candidate.work_package_id,
      commercial_contract_id: candidate.commercial_contract_id,
      employment_billing_rate: candidate.employment_billing_rate,
      billing_title_id: candidate.billing_title_id,
      grade_id: candidate.grade_id,
      department_id: candidate.department_id,
      site_id: candidate.site_id,
      bills_rest_pay: candidate.bills_rest_pay,
      billing_class_multipliers: candidate.commercial_contract_billing_class_multipliers,
    })),
    day_classification: dayClassificationRows,
    rules: { rule_sets: ruleSets, rules },
    price_lists: prices,
    special_periods: specialPeriods,
    recognition,
    non_labor_usages: usages,
    non_labor_items: nonLaborItems,
    contracts: contractInputs,
    payroll: payrollInputs,
    billing_recognition_rules: billingRecognitionRules,
    resolved_rule_sets: resolvedRuleSets,
    title_and_billable_overrides: overrides,
    open_midnight_ph_choices: openMidnightChoices,
    // PD-673 §15.4 — see the query above. `status NOT IN ('resolved','void')` is what makes the
    // release a RERUN and nothing more: resolving the ticket removes the record from the next
    // run's snapshot, and there is no release service that touches an already-issued invoice.
    open_segment_conflicts: openSegmentConflicts,
    ...(unauthorisedOvertimeReviews.length > 0
      ? { unauthorised_overtime_reviews: unauthorisedOvertimeReviews }
      : {}),
    attendance_approval: approvals
      .map((row) => ({
        attendance_record_id: row.attendance_record_id,
        approved: row.approved,
        reason: row.reason,
        approval_instance_id: row.approval_instance_id,
        approved_fingerprint: row.approved_fingerprint,
        current_fingerprint: row.current_fingerprint,
      }))
      .toSorted((left, right) => left.attendance_record_id.localeCompare(right.attendance_record_id)),
    // These are intentionally excluded: employee names, client labels, and other
    // presentation fields cannot change a billing line.
    excluded: ["display_names", "audit_rows", "workflow_history"],
    attendance_ids: attendanceIds,
  }) as Record<string, unknown>;
}

async function loadExistingInvoiced(tx: DbClient, entityId: string, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const { rows } = await tx.query<{ attendance_record_id: string }>(
    `SELECT DISTINCT attendance_record_id
     FROM billing_line
     WHERE legal_entity_id = $1
       AND attendance_record_id = ANY($2::text[])
       AND adjusts_billing_line_id IS NULL
       AND status = 'invoiced'`,
    [entityId, ids],
  );
  return new Set(rows.map((row) => row.attendance_record_id));
}

async function loadInvoicedRecordIdsForScope(
  tx: DbClient,
  entityId: string,
  scope: BillingRunScope,
  period: string,
): Promise<Set<string>> {
  const predicate = (() => {
    switch (scopeKind(scope)) {
      case 'commercial_contract': return 'bl.commercial_contract_id = $3';
      case 'work_package': return 'bl.work_package_id = $3';
      case 'site': return 'ar.site_id = $3';
      case 'department': return 'bl.department_id = $3';
    }
  })();
  const { rows } = await tx.query<{ attendance_record_id: string }>(
    `SELECT DISTINCT bl.attendance_record_id
       FROM billing_line bl
       LEFT JOIN attendance_record ar ON ar.id = bl.attendance_record_id
      WHERE bl.legal_entity_id = $1
        AND bl.period_of_work = $2
        AND bl.source_kind = 'attendance'
        AND bl.attendance_record_id IS NOT NULL
        AND bl.adjusts_billing_line_id IS NULL
        AND bl.status = 'invoiced'
        AND ${predicate}
      ORDER BY bl.attendance_record_id`,
    [entityId, period, scopeRef(scope)],
  );
  return new Set(rows.map((row) => row.attendance_record_id));
}

async function loadClassifiedAttendanceIds(tx: DbClient, entityId: string, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const { rows } = await tx.query<{ attendance_record_id: string }>(
    `SELECT attendance_record_id
       FROM day_classification
      WHERE legal_entity_id = $1
        AND attendance_record_id = ANY($2::text[])
      ORDER BY attendance_record_id`,
    [entityId, ids],
  );
  return new Set(rows.map((row) => row.attendance_record_id));
}

async function voidDraftLines(
  tx: DbClient,
  entityId: string,
  attendanceIdsToReprice: string[],
  candidateIds: string[],
  scope: BillingRunScope,
  period: string,
  queueContext: BillingWriteContext,
): Promise<Set<string>> {
  const oldRunIds = new Set<string>();
  const scopeKindValue = scopeKind(scope);
  const scopeRefValue = scopeRef(scope);
  const attendanceScope = (() => {
    switch (scopeKindValue) {
      case 'commercial_contract': return 'bl.commercial_contract_id = $3';
      case 'work_package': return 'bl.work_package_id = $3';
      case 'site': return 'ar.site_id = $3';
      case 'department': return 'bl.department_id = $3';
    }
  })();
  // Read the line's stored scope, not the current attendance status/package.  That
  // is what lets a site/contract re-run retire a draft made by an earlier scope even
  // after the record was reopened or moved out of the current candidate set.
  const historicalAttendance = (
    await tx.query<{ attendance_record_id: string }>(
      `SELECT DISTINCT bl.attendance_record_id
         FROM billing_line bl
         LEFT JOIN attendance_record ar ON ar.id = bl.attendance_record_id
        WHERE bl.legal_entity_id = $1
          AND bl.period_of_work = $2
          AND bl.source_kind = 'attendance'
          AND bl.attendance_record_id IS NOT NULL
          AND bl.adjusts_billing_line_id IS NULL
          AND bl.status IN ('draft', 'held')
          AND ${attendanceScope}`,
      [entityId, period, scopeRefValue],
    )
  ).rows.map((row) => row.attendance_record_id);
  const candidateSet = new Set(candidateIds);
  const attendanceIds = [...new Set([
    ...attendanceIdsToReprice,
    ...historicalAttendance.filter((id) => !candidateSet.has(id)),
  ])];
  if (attendanceIds.length > 0) {
    const { rows } = await tx.query<{ id: string; run_id: string | null }>(
      `UPDATE billing_line bl
          SET status = 'void'
        WHERE bl.legal_entity_id = $1
          AND bl.attendance_record_id = ANY($2::text[])
          AND bl.adjusts_billing_line_id IS NULL
          AND bl.status IN ('draft','held')
          AND NOT EXISTS (
            SELECT 1 FROM billing_line invoiced
             WHERE invoiced.legal_entity_id = bl.legal_entity_id
               AND invoiced.attendance_record_id = bl.attendance_record_id
               AND invoiced.adjusts_billing_line_id IS NULL
               AND invoiced.status = 'invoiced'
          )
        RETURNING bl.id, bl.run_id, bl.non_labor_usage_id`,
      [entityId, attendanceIds],
    );
    for (const row of rows) if (row.run_id) oldRunIds.add(row.run_id);
    await resolveBillingNoRateItems(tx, entityId, rows.map((row) => row.id), queueContext);
  }

  const manualPredicates: string[] = [
    `bl.legal_entity_id = $1`,
    `bl.period_of_work = $2`,
    `bl.run_id IS NOT NULL`,
    `bl.adjusts_billing_line_id IS NULL`,
    `bl.status IN ('draft','held')`,
  ];
  const manualValues: unknown[] = [entityId, period];
  const addManualScope = (predicate: string, value: string) => {
    manualValues.push(value);
    manualPredicates.push(predicate.replaceAll('$SCOPE', `$${manualValues.length}`));
  };
  if (scopeKindValue === 'commercial_contract') addManualScope(`bl.commercial_contract_id = $SCOPE`, scopeRefValue);
  else if (scopeKindValue === 'work_package') addManualScope(`bl.work_package_id = $SCOPE`, scopeRefValue);
  else if (scopeKindValue === 'department') addManualScope(
    `(
       EXISTS (
         SELECT 1 FROM employment_contract scoped_ec
          WHERE scoped_ec.id = bl.employment_contract_id AND scoped_ec.department_id = $SCOPE
       )
       OR (
         bl.source_kind = 'non_labor' AND EXISTS (
           SELECT 1 FROM employment_contract usage_ec
            WHERE usage_ec.work_package_id = bl.work_package_id AND usage_ec.department_id = $SCOPE
         )
       )
     )`,
    scopeRefValue,
  );
  else addManualScope(
    `(
       EXISTS (
         SELECT 1 FROM employment_contract scoped_ec
          WHERE scoped_ec.id = bl.employment_contract_id AND scoped_ec.site_id = $SCOPE
       )
       OR (
         bl.source_kind = 'non_labor' AND EXISTS (
           SELECT 1 FROM employment_contract usage_ec
            WHERE usage_ec.work_package_id = bl.work_package_id AND usage_ec.site_id = $SCOPE
         )
       )
     )`,
    scopeRefValue,
  );
  // R-30 makes the monthly lump subject commercial-contract scoped.  A
  // work-package run may read the contract's people, but must not retire or
  // create that contract-level line either.
  if (scopeKindValue !== 'commercial_contract') {
    manualPredicates.push(`bl.source_kind <> 'lump_sum'`);
  }
  const manual = await tx.query<{ id: string; run_id: string | null; non_labor_usage_id: string | null }>(
    `UPDATE billing_line bl
        SET status = 'void'
      WHERE ${manualPredicates.join(' AND ')}
        AND bl.source_kind IN ('rest_pay','holiday_unworked','lump_sum','non_labor')
        AND NOT EXISTS (
          SELECT 1 FROM billing_line invoiced
           WHERE invoiced.legal_entity_id = bl.legal_entity_id
             AND invoiced.source_kind = bl.source_kind
             AND invoiced.employment_contract_id IS NOT DISTINCT FROM bl.employment_contract_id
             AND invoiced.commercial_contract_id = bl.commercial_contract_id
             AND invoiced.period_of_work = bl.period_of_work
             AND (
               bl.source_kind <> 'non_labor'
               OR invoiced.non_labor_usage_id IS NOT DISTINCT FROM bl.non_labor_usage_id
             )
             AND invoiced.adjusts_billing_line_id IS NULL
             AND invoiced.status = 'invoiced'
        )
      RETURNING bl.id, bl.run_id, bl.non_labor_usage_id`,
    manualValues,
  );
  await resolveBillingNoRateItems(tx, entityId, manual.rows.map((row) => row.id), queueContext);
  const runCreatedUsageIds = manual.rows
    .filter((row) => row.non_labor_usage_id !== null)
    .map((row) => row.non_labor_usage_id as string);
  if (runCreatedUsageIds.length > 0) {
    await tx.query(
      `UPDATE non_labor_usage
          SET billing_line_id = NULL
        WHERE legal_entity_id = $1 AND id = ANY($2::text[])
          AND billing_line_id = ANY($3::text[])`,
      [entityId, runCreatedUsageIds, manual.rows.map((row) => row.id)],
    );
  }
  for (const row of manual.rows) if (row.run_id) oldRunIds.add(row.run_id);
  return oldRunIds;
}

function asPricingContext(
  candidate: AttendanceCandidate,
  classification: Classification,
  override: ExistingOverride | undefined,
  acceptedUnauthorisedOvertimeItemId: string | null,
): LinePricerContext {
  const billingTitleId = override?.titleId ?? candidate.billing_title_id;
  if (billingTitleId === null) {
    throw new Error(`billing record ${candidate.id} has no billing title`);
  }
  return {
    commercialContractId: candidate.commercial_contract_id,
    personId: candidate.person_id,
    employmentContractId: candidate.employment_contract_id,
    billingTitleId,
    gradeId: candidate.grade_id,
    workPackageId: candidate.work_package_id,
    departmentId: candidate.department_id,
    periodOfWork: classification.entry_date.slice(0, 7),
    priceListId: candidate.commercial_contract_price_list_id,
    billingTitleOverrideId: override?.titleId ?? null,
    billingTitleOverrideReason: override?.titleId ? `${override.evidenceKey}: ${override.note}` : null,
    acceptedUnauthorisedOvertimeItemId,
  };
}

async function payrollTraceStep(
  payrollRead: CurrentPayrollPeriodRead,
  candidate: AttendanceCandidate,
  hourClass: string,
): Promise<ResolutionTraceStep> {
  const row = await payrollRead.priceFor({
    legalEntityId: candidate.legal_entity_id,
    employmentContractId: candidate.employment_contract_id,
    period: candidate.entry_date.slice(0, 7),
    hourClass,
  });
  return {
    kind: "formula",
    label: "payroll price",
    from: row ? `payslip_line:${row.id}` : "payroll:not-recorded",
    value: row?.unitRate ?? row?.amount ?? "not-recorded",
    unit: "money",
  };
}

type BillingLineInsert = {
  id: string;
  entityId: string;
  runId: string;
  traceId: string;
  candidate: AttendanceCandidate | null;
  draft: BillingLineDraft;
  titleOverrideReason: string | null;
  nonLaborUsageId: string | null;
  costChargedToDepartmentId: string | null | undefined;
  approvalInstanceId?: string | null;
  approvedFingerprint?: string | null;
};

const BILLING_LINE_INSERT_COLUMNS = [
  "id", "legal_entity_id", "source_kind", "attendance_record_id", "billing_classification_id",
  "person_id", "employment_contract_id", "entry_date", "period_of_work", "work_package_id",
  "commercial_contract_id", "department_id", "billing_title_id", "grade_id", "hour_class",
  "classification_source", "quantity_basis", "quantity_seconds", "quantity", "uom", "unit_rate", "rate_source",
  "price_list_item_id", "non_labor_usage_id", "exact_amount", "amount", "billable",
  "cost_charged_to_department_id", "billing_title_override_reason", "hold_reason",
  "invoice_id", "adjusts_billing_line_id", "credit_note_id", "status", "trace_id", "run_id",
  "approval_instance_id", "approved_fingerprint",
].join(", ");

const BILLING_LINE_INSERT_BATCH_SIZE = 1000;
const BILLING_LINE_INSERT_PARAMETER_COUNT = 35;

function billingLineInsertValues(input: BillingLineInsert): unknown[] {
  const { candidate, draft } = input;
  return [
    input.id,
    input.entityId,
    draft.source_kind,
    draft.attendance_record_id ?? candidate?.id ?? null,
    draft.billing_classification_id,
    draft.person_id ?? candidate?.person_id ?? null,
    draft.employment_contract_id ?? candidate?.employment_contract_id ?? null,
    draft.entry_date ?? candidate?.entry_date ?? null,
    draft.period_of_work,
    draft.work_package_id ?? candidate?.work_package_id ?? null,
    draft.commercial_contract_id ?? candidate?.commercial_contract_id ?? "",
    draft.department_id ?? candidate?.department_id ?? null,
    draft.billing_title_id,
    draft.grade_id ?? candidate?.grade_id ?? null,
    draft.hour_class,
    draft.classification_source,
    draft.quantity_basis,
    draft.quantity_seconds,
    draft.quantity,
    draft.uom,
    draft.unit_rate,
    draft.rate_source,
    draft.price_list_item_id,
    input.nonLaborUsageId,
    draft.exact_amount,
    draft.amount,
    draft.billable,
    input.costChargedToDepartmentId === undefined
      ? candidate?.cost_charged_to_department_id ?? null
      : input.costChargedToDepartmentId,
    input.titleOverrideReason,
    draft.hold_reason,
    draft.status,
    input.traceId,
    input.runId,
    input.approvalInstanceId ?? null,
    input.approvedFingerprint ?? null,
  ];
}

function billingLineValuesSql(rowIndex: number): string {
  const firstParameter = rowIndex * BILLING_LINE_INSERT_PARAMETER_COUNT;
  const firstValues = Array.from(
    { length: 30 },
    (_, index) => `$${firstParameter + index + 1}`,
  );
  return `(${firstValues.join(",")},NULL,NULL,NULL,$${firstParameter + 31},$${firstParameter + 32},$${firstParameter + 33},$${firstParameter + 34},$${firstParameter + 35})`;
}

async function insertBillingLines(
  tx: DbClient,
  inserts: BillingLineInsert[],
): Promise<Record<string, unknown>[]> {
  const insertedById = new Map<string, Record<string, unknown>>();
  for (let offset = 0; offset < inserts.length; offset += BILLING_LINE_INSERT_BATCH_SIZE) {
    const chunk = inserts.slice(offset, offset + BILLING_LINE_INSERT_BATCH_SIZE);
    const result = await tx.query<Record<string, unknown>>(
      `INSERT INTO billing_line (${BILLING_LINE_INSERT_COLUMNS})
       VALUES ${chunk.map((_, index) => billingLineValuesSql(index)).join(",")}
       RETURNING *`,
      chunk.flatMap(billingLineInsertValues),
    );
    for (const row of result.rows) insertedById.set(String(row.id), row);
  }

  return inserts.map((input) => {
    const inserted = insertedById.get(input.id);
    if (!inserted) throw new Error(`billing_line ${input.id} was not inserted`);
    return inserted;
  });
}

async function insertBillingLine(
  tx: DbClient,
  entityId: string,
  runId: string,
  traceId: string,
  candidate: AttendanceCandidate | null,
  draft: BillingLineDraft,
  titleOverrideReason: string | null = null,
  nonLaborUsageId: string | null = null,
  costChargedToDepartmentId: string | null | undefined = undefined,
): Promise<Record<string, unknown>> {
  const id = newId();
  const [inserted] = await insertBillingLines(tx, [{
    id,
    entityId,
    runId,
    traceId,
    candidate,
    draft,
    titleOverrideReason,
    nonLaborUsageId,
    costChargedToDepartmentId,
  }]);
  if (!inserted) throw new Error(`billing_line ${id} was not inserted`);
  return inserted;
}

function noRateQueueItemForLine(
  entityId: string,
  line: Record<string, unknown>,
  draft: BillingLineDraft,
  period: string,
): BillingNoRateQueueItem {
  return {
    kind: 'billing_no_rate',
    legalEntityId: entityId,
    subjectRef: {
      billing_line_id: String(line.id),
      commercial_contract_id: String(draft.commercial_contract_id),
      // A non-labor line has no billing title by design; the queue key still has
      // the closed subject shape required by 0302/SUBJECT_REF_KEYS.
      billing_title_id: draft.billing_title_id ?? 'non_labor',
      grade_id: draft.grade_id,
      hour_class: draft.hour_class,
      entry_date: String(draft.entry_date ?? `${period}-01`),
    },
    evidence: {
      attendance_record_id: draft.attendance_record_id,
      employment_contract_id: draft.employment_contract_id,
      hold_reason: draft.hold_reason,
      line_status: draft.status,
    },
    period,
  };
}

async function billingNoRateSla(tx: DbClient, entityId: string): Promise<QueueItemSla> {
  const entity = await tx.query<{ code: string }>('SELECT code FROM legal_entity WHERE id = $1', [entityId]);
  const code = entity.rows[0]?.code;
  const resolved = code === undefined ? null : await resolveQueueSlaForEntity(code, 'billing_no_rate');
  if (resolved === null) {
    return { dueAfterHours: null, escalatesToRoleId: null, blocksClose: false, queueSlaRuleId: null };
  }
  const role = await tx.query<{ id: string }>('SELECT id FROM role WHERE code = $1', [resolved.sla.escalates_to_role]);
  return {
    dueAfterHours: resolved.sla.due_after_hours,
    escalatesToRoleId: role.rows[0]?.id ?? null,
    blocksClose: false,
    queueSlaRuleId: resolved.ruleId,
  };
}

async function writeNoRateQueueItems(
  tx: DbClient,
  entityId: string,
  items: readonly BillingNoRateQueueItem[],
): Promise<void> {
  if (items.length === 0) return;
  const sla = await billingNoRateSla(tx, entityId);
  await raiseQueueItems(tx, items, () => sla);
}

export async function resolveBillingNoRateItems(
  tx: DbClient,
  entityId: string,
  billingLineIds: readonly string[],
  context: BillingWriteContext,
): Promise<void> {
  if (billingLineIds.length === 0) return;
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id
       FROM review_queue_item
      WHERE legal_entity_id = $1
        AND kind = 'billing_no_rate'
        AND status <> 'resolved'
        AND subject_ref->>'billing_line_id' = ANY($2::text[])
      ORDER BY id
      FOR UPDATE`,
    [entityId, billingLineIds],
  );
  // Reuse the house queue action so the transition, admissible resolution and
  // audit event stay identical to a human acknowledgement. `resolve()` joins
  // this run transaction through the platform's AsyncLocalStorage.
  const queue = createQueueService();
  for (const row of rows) {
    await queue.resolve(
      row.id,
      { resolution_kind: 'acknowledged', resolution_ref: null, note: 'billing line was re-priced' },
      { ...context, legalEntityId: entityId } as WriteContext,
    );
  }
}

type PendingAttendanceBillingLine = {
  insert: BillingLineInsert;
  draft: BillingLineDraft;
};

type PendingAttendanceTrace = {
  candidate: AttendanceCandidate;
  classification: Classification;
  traceId: string;
  recordLineIds: string[];
  traceSteps: ResolutionTraceStep[];
  lines: PendingAttendanceBillingLine[];
};

async function createAttendanceLines(
  tx: DbClient,
  entityId: string,
  runId: string,
  candidates: AttendanceCandidate[],
  classifications: Classification[],
  overrides: ExistingOverride[],
  approvalByRecordId: ReadonlyMap<string, { approval_instance_id: string | null; approved_fingerprint: string | null }>,
  acceptedUnauthorisedOvertimeByRecordId: ReadonlyMap<string, string>,
  midnightChoiceIds: ReadonlySet<string>,
  openConflictRecordIds: ReadonlySet<string>,
  payrollRead: CurrentPayrollPeriodRead,
): Promise<{ lineIds: string[]; noRate: number; held: number }> {
  const classificationById = new Map(classifications.map((classification) => [classification.attendance_record_id, classification]));
  const overrideById = new Map(overrides.map((override) => [override.attendanceRecordId, override]));
  const pricer = createLinePricer();
  const lineIds: string[] = [];
  const noRateQueueItems: BillingNoRateQueueItem[] = [];
  const pendingTraces: PendingAttendanceTrace[] = [];
  let pendingLineCount = 0;
  let noRate = 0;
  let held = 0;

  const flush = async () => {
    if (pendingTraces.length === 0) return;
    const insertedLines = await insertBillingLines(
      tx,
      pendingTraces.flatMap((trace) => trace.lines.map((line) => line.insert)),
    );
    let insertedIndex = 0;
    for (const trace of pendingTraces) {
      for (const pendingLine of trace.lines) {
        const line = insertedLines[insertedIndex++]!;
        lineIds.push(String(line.id));
        if (line.status === "held") held += 1;
        if (line.hold_reason === "no_rate") {
          noRate += 1;
          noRateQueueItems.push(
            noRateQueueItemForLine(
              entityId,
              line,
              pendingLine.draft,
              trace.candidate.entry_date.slice(0, 7),
            ),
          );
        }
        trace.traceSteps.push({
          kind: "formula",
          label: "billing price",
          from: pendingLine.draft.price_list_item_id ?? pendingLine.draft.rate_source ?? "held",
          value: JSON.stringify({
            hour_class: pendingLine.draft.hour_class,
            unit_rate: pendingLine.draft.unit_rate,
            amount: pendingLine.draft.amount,
          }),
          unit: "money",
        });
        trace.traceSteps.push(...pendingLine.draft.trace_steps);
        trace.traceSteps.push(
          await payrollTraceStep(payrollRead, trace.candidate, pendingLine.draft.hour_class),
        );
        if (pendingLine.draft.hold_reason) {
          trace.traceSteps.push({
            kind: "parameter",
            label: "held class",
            from: pendingLine.draft.hold_reason,
            value: String(pendingLine.draft.billable),
            unit: "boolean",
          });
        }
      }
      await insertTrace(
        tx,
        trace.traceId,
        { attendance_record_id: trace.candidate.id },
        { line_ids: trace.recordLineIds },
        trace.traceSteps,
        trace.classification.rule_set_id ?? "billing",
        trace.classification.rule_set_version ?? 1,
      );
    }
    pendingTraces.length = 0;
    pendingLineCount = 0;
  };

  for (const candidate of candidates) {
    const classification = classificationById.get(candidate.id);
    if (!classification) continue;
    const approvalBasis = approvalByRecordId.get(candidate.id);
    if (!approvalBasis?.approval_instance_id || !approvalBasis.approved_fingerprint) {
      throw new Error(`billing candidate ${candidate.id} has no completed approval basis`);
    }
    const override = overrideById.get(candidate.id);
    if ((override?.titleId ?? candidate.billing_title_id) === null) {
      // A 0703 billing line must carry a real title.  A missing contract/job
      // billing title is a data gap, not a rate gap: no billing_no_rate item is
      // raised because that queue subject is an existing billing line.
      continue;
    }
    const context = asPricingContext(
      candidate,
      classification,
      override,
      acceptedUnauthorisedOvertimeByRecordId.get(candidate.id) ?? null,
    );
    const result = await pricer.price(classification, context);
    const trace: PendingAttendanceTrace = {
      candidate,
      classification,
      traceId: newTraceId(),
      recordLineIds: [],
      traceSteps: [
        {
          kind: "input",
          label: "classification source",
          from: `billing_classification:${classification.id}`,
          value: classification.source_code,
          unit: "seconds",
        },
      ],
      lines: [],
    };
    for (const originalDraft of result) {
      const draft: BillingLineDraft = { ...originalDraft };
      // PD-673 §15.4 — THE CONFLICT HOLD, checked BEFORE the midnight choice on purpose. Both
      // are `hold_reason === null` races and only one reason can survive on a line, so the order
      // decides what the client is told is outstanding. A conflict says «we do not yet agree
      // whose hours these are»; a midnight choice says «we know the hours, we owe a parameter
      // decision». The first is the more fundamental question, and answering it would not
      // resolve the second anyway.
      //
      // `no_rate` lines are left alone: they are already `held` for a stronger reason (there is
      // no price to hold at), and overwriting `no_rate` with `segment_conflict` would hide the
      // missing rate from the `no_rate` counter at :1281 and from the queue item it raises.
      if (openConflictRecordIds.has(candidate.id) && draft.hold_reason === null) {
        draft.hold_reason = 'segment_conflict';
        draft.status = 'held';
        draft.billable = false;
        draft.trace_steps = [
          ...draft.trace_steps,
          {
            kind: 'parameter',
            label: 'segment conflict pending',
            from: 'review_queue_item:segment_conflict',
            value: 'false',
            unit: 'boolean',
          },
        ];
      }
      if (midnightChoiceIds.has(candidate.id) && draft.hold_reason === null) {
        draft.hold_reason = 'midnight_choice_pending';
        draft.status = 'held';
        draft.billable = false;
        draft.trace_steps = [
          ...draft.trace_steps,
          {
            kind: 'parameter',
            label: 'midnight PH choice pending',
            from: 'review_queue_item:midnight_ph_choice',
            value: 'false',
            unit: 'boolean',
          },
        ];
      }
      const billableOverride = override?.billableByHourClass[draft.hour_class]
        ?? override?.billableByHourClass['*'];
      if (billableOverride !== undefined) {
        draft.billable = draft.status === 'held' ? false : billableOverride.billable;
      }
      const id = newId();
      trace.recordLineIds.push(id);
      trace.lines.push({
        draft,
        insert: {
          id,
          entityId,
          runId,
          traceId: trace.traceId,
          candidate,
          draft,
          titleOverrideReason: override?.titleId
            ? `${override.evidenceKey}: ${override.note}`
            : null,
          approvalInstanceId: approvalBasis.approval_instance_id,
          approvedFingerprint: approvalBasis.approved_fingerprint,
          nonLaborUsageId: null,
          costChargedToDepartmentId: billableOverride?.costChargedToDepartmentId,
        },
      });
    }
    pendingLineCount += trace.lines.length;
    pendingTraces.push(trace);
    if (pendingLineCount >= BILLING_LINE_INSERT_BATCH_SIZE) await flush();
  }
  await flush();
  await writeNoRateQueueItems(tx, entityId, noRateQueueItems);
  return { lineIds, noRate, held };
}

type ManualSubject = {
  legal_entity_id: string;
  employment_contract_id: string | null;
  person_id: string | null;
  work_package_id: string | null;
  commercial_contract_id: string;
  department_id: string | null;
  billing_title_id: string | null;
  grade_id: string | null;
  price_list_id: string | null;
  entry_date: string | null;
}

function manualLineDraft(
  sourceKind: 'rest_pay' | 'holiday_unworked' | 'lump_sum' | 'non_labor' | 'roster_required',
  hourClass: BillingLineDraft['hour_class'],
  subject: ManualSubject,
  period: string,
  quantitySeconds: number | null,
  quantity: string | null,
  rate: Awaited<ReturnType<ReturnType<typeof createRateResolver>['resolve']>>,
  priceListItemId: string | null,
  classificationSource: 'none' | 'roster_required' = 'none',
): BillingLineDraft {
  const priced = 'unit_rate' in rate;
  const money = priced
    ? lineAmount({ quantitySeconds, quantity, unitRate: rate.unit_rate })
    : null;
  return {
    source_kind: sourceKind,
    attendance_record_id: null,
    billing_classification_id: null,
    person_id: subject.person_id,
    employment_contract_id: subject.employment_contract_id,
    entry_date: subject.entry_date,
    period_of_work: period,
    work_package_id: subject.work_package_id,
    commercial_contract_id: subject.commercial_contract_id,
    department_id: subject.department_id,
    billing_title_id: sourceKind === 'non_labor' ? null : subject.billing_title_id,
    grade_id: sourceKind === 'non_labor' ? null : subject.grade_id,
    hour_class: hourClass,
    classification_source: classificationSource,
    // PD-673 R13: the only source that ever says otherwise is `roster_required`, and it can
    // only reach this function for a `roster_required` line (1155's
    // `billing_line_roster_required_basis` CHECK couples the two). Every other manual line
    // keeps the meaning it had: its hours came from neither a classification nor a roster.
    quantity_basis: classificationSource === 'roster_required'
      ? 'roster_required_hours'
      : 'actual_attendance',
    quantity_seconds: quantitySeconds,
    quantity,
    uom: quantitySeconds === null ? (sourceKind === 'lump_sum' ? 'month' : 'unit') : 'hour',
    unit_rate: priced ? rate.unit_rate : null,
    rate_source: priced ? rate.rate_source : 'none',
    price_list_item_id: priced ? (rate.price_list_item_id ?? priceListItemId) : priceListItemId,
    exact_amount: money?.exactAmount ?? null,
    amount: money?.amount ?? null,
    billable: priced,
    hold_reason: priced ? null : 'no_rate',
    status: priced ? 'draft' : 'held',
    trace_steps: rate.trace_steps,
  };
}

async function loadContractIdsForScope(
  tx: DbClient,
  entityId: string,
  scope: BillingRunScope,
  period?: string,
): Promise<string[]> {
  const kind = scopeKind(scope);
  const reference = scopeRef(scope);
  const query = kind === 'commercial_contract'
    ? {
        text: `SELECT id AS commercial_contract_id
                 FROM commercial_contract
                WHERE id = $1 AND legal_entity_id = $2`,
        values: [reference, entityId],
      }
    : kind === 'work_package'
      ? {
          text: `SELECT commercial_contract_id
                   FROM work_package
                  WHERE id = $1 AND legal_entity_id = $2
                    AND commercial_contract_id IS NOT NULL`,
          values: [reference, entityId],
        }
      : period === undefined
        ? {
            text: `SELECT DISTINCT wp.commercial_contract_id
                     FROM employment_contract ec
                     JOIN work_package wp ON wp.id = ec.work_package_id
                    WHERE ec.legal_entity_id = $1
                      AND ec.${kind === 'site' ? 'site_id' : 'department_id'} = $2
                      AND wp.commercial_contract_id IS NOT NULL`,
            values: [entityId, reference],
          }
        : {
            text: `SELECT DISTINCT scoped.commercial_contract_id
                     FROM (
                       SELECT wp.commercial_contract_id
                     FROM employment_contract ec
                     JOIN work_package wp ON wp.id = ec.work_package_id
                    WHERE ec.legal_entity_id = $1
                      AND ec.${kind === 'site' ? 'site_id' : 'department_id'} = $2
                      AND ec.effective_from < ($3::date + INTERVAL '1 month')
                      AND (ec.effective_to IS NULL OR $3::date < ec.effective_to)
                      AND wp.commercial_contract_id IS NOT NULL
                       UNION
                       SELECT scoped_wp.commercial_contract_id
                         FROM attendance_record ar
                         JOIN employment_contract ar_ec ON ar_ec.id = ar.employment_contract_id
                         JOIN work_package scoped_wp
                           ON scoped_wp.id = COALESCE(ar.work_package_id, ar_ec.work_package_id)
                        WHERE ar.legal_entity_id = $1
                          AND ar.entry_date >= $3::date
                          AND ar.entry_date < ($3::date + INTERVAL '1 month')
                          AND NOT ar.voided_by_reattribution
                          AND ar_ec.effective_from < ($3::date + INTERVAL '1 month')
                          AND (ar_ec.effective_to IS NULL OR $3::date < ar_ec.effective_to)
                          AND ${kind === 'site'
                            ? 'ar.site_id = $2'
                            : 'COALESCE(ar.department_id, ar_ec.department_id) = $2'}
                          AND scoped_wp.commercial_contract_id IS NOT NULL
                     ) scoped`,
            values: [entityId, reference, periodStart(period)],
          };
  const { rows } = await tx.query<{ commercial_contract_id: string | null }>(query.text, query.values);
  return rows
    .map((row) => row.commercial_contract_id)
    .filter((id): id is string => id !== null);
}

/**
 * Billing-line uniqueness is per contract-day, so scope locks are per commercial contract
 * rather than per run scope.  The sorted order makes a contract scope and a site/department
 * scope safe to overlap without a deadlock (delta item 18).
 */
async function lockScopeContracts(
  tx: DbClient,
  entityId: string,
  scope: BillingRunScope,
  period: string,
): Promise<string[]> {
  const contractIds = [...new Set((await loadContractIdsForScope(tx, entityId, scope, period)).toSorted())];
  for (const commercialContractId of contractIds) {
    await lockBillingContractPeriod(tx, entityId, commercialContractId, period);
  }
  return contractIds;
}

/** Attendance contract-days in the run's scope, independent of attendance candidates. */
async function loadEmploymentContractIdsForScope(
  tx: DbClient,
  entityId: string,
  scope: BillingRunScope,
  period: string,
  commercialContractIds: readonly string[],
): Promise<string[]> {
  if (commercialContractIds.length === 0) return [];
  const periodParameter = scopeKind(scope) === 'commercial_contract' ? 3 : 4;
  const values = scopeKind(scope) === 'commercial_contract'
    ? [entityId, commercialContractIds, periodStart(period)]
    : [entityId, commercialContractIds, scopeRef(scope), periodStart(period)];
  const { rows } = await tx.query<{ employment_contract_id: string }>(
    `SELECT ec.id AS employment_contract_id
       FROM employment_contract ec
       JOIN work_package wp ON wp.id = ec.work_package_id
       JOIN commercial_contract cc ON cc.id = wp.commercial_contract_id
      WHERE ec.legal_entity_id = $1
        AND cc.id = ANY($2::text[])
        AND ${contractInputScopePredicate(scope)}
        AND ec.effective_from < ($${periodParameter}::date + INTERVAL '1 month')
        AND (ec.effective_to IS NULL OR $${periodParameter}::date < ec.effective_to)
      ORDER BY ec.id`,
    values,
  );
  return rows.map((row) => row.employment_contract_id);
}

type RecognitionSubject = ManualSubject & {
  legal_entity_code: string
  client_id: string | null
  site_id: string | null
  contract_type_id: string | null
  attendance_type: string | null
  job_title_id: string | null
};

/**
 * The contract's subject from the shared runtime builder (`kernel/identity`'s
 * `contractSubject`), billed against the work package's commercial contract, so client,
 * commercial contract and the tags live on the date participate as the completeness check
 * certifies. A subject with no contract keeps the vector its lineage carries.
 */
async function recognitionTarget(subject: RecognitionSubject, entryDate: string): Promise<TargetingSubject> {
  if (subject.employment_contract_id !== null) {
    const shared = await contractSubject(currentTx() ?? appPool(), {
      employmentContractId: subject.employment_contract_id,
      date: entryDate,
      commercialContractId: subject.commercial_contract_id,
    });
    if (shared) return shared;
  }
  return {
    legal_entity: subject.legal_entity_code,
    client: subject.client_id ?? undefined,
    commercial_contract: subject.commercial_contract_id,
    site: subject.site_id ?? undefined,
    department: subject.department_id ?? undefined,
    contract_type: subject.contract_type_id ?? undefined,
    attendance_type: subject.attendance_type ?? undefined,
    job_title: subject.job_title_id ?? undefined,
    grade: subject.grade_id ?? undefined,
    person_id: subject.person_id ?? undefined,
    tags: [],
    date: entryDate,
  };
}

async function missingHolidayRecognition(subject: RecognitionSubject, entryDate: string): Promise<boolean> {
  const target = await recognitionTarget(subject, entryDate);
  try {
    const resolution = await createResolver().resolve('billing_recognition', target, entryDate);
    const parameters = billingRecognitionParameters.parse(resolution.parameters);
    if (parameters.public_holiday === 'not_recognised') return false;
    if (parameters.public_holiday === 'special') return parameters.bill_unworked;
    return true;
  } catch (error) {
    if (!(error instanceof NoRuleResolves)) throw error;
    // DD-8: a silent contract recognises a calendar public holiday.
    return true;
  }
}

/**
 * ONE read of the facts both exempt-billing sources need: the billing-face projection with
 * its per-day breakdown, the approved leave over the period, and the contract's employment
 * window. `rosterRequiredHours` and `exemptRestEntitlementSeconds` are the two consumers, and
 * they must not each grow their own walk — §12.3's «one implementation, no second walk» is
 * about the ANSWER, and two walks over the roster is how two answers start to differ.
 *
 * `face = 'billing'` (PD-118's face distinction) and refreshed INSIDE the caller's
 * transaction, because the invoice is priced from the roster as it stands, not from whatever
 * was last materialised (R13 requires the projection read in the run's transaction).
 */
async function readBillingProjection(
  tx: DbClient,
  employmentContractId: string,
  period: string,
): Promise<{
  legalEntityId: string
  effectiveFrom: string
  effectiveTo: string | null
  requiredSeconds: number
  inputsHash: string
  breakdown: Array<{ date: string; day_kind: string | null; required_seconds: number; roster_seconds: number }>
  leaveOn(date: string): boolean
  leaveTypeCodeOn(date: string): string
} | null> {
  const { rows: contractRows } = await tx.query<{
    legal_entity_id: string
    effective_from: string
    effective_to: string | null
  }>(
    `SELECT ec.legal_entity_id,
            to_char(ec.effective_from, 'YYYY-MM-DD') AS effective_from,
            to_char(ec.effective_to, 'YYYY-MM-DD') AS effective_to
       FROM employment_contract ec WHERE ec.id = $1`,
    [employmentContractId],
  );
  const contract = contractRows[0];
  if (contract === undefined) return null;

  await refreshRosteringProjection(tx, {
    contractIds: [employmentContractId],
    periods: [period],
    // No absence reduction: the projection stays the plain roster, and the leave arithmetic
    // is each source's own (R13 says the projection is not leave-aware).
    absenceReductionSeconds: {},
  });
  const { rows } = await tx.query<{
    required_seconds: number | string
    inputs_hash: string
    breakdown: Array<{ date: string; day_kind: string | null; required_seconds: number; roster_seconds: number }>
  }>(
    `SELECT required_seconds, inputs_hash, breakdown
       FROM rostering_projection
      WHERE employment_contract_id = $1 AND period = $2 AND face = 'billing'`,
    [employmentContractId, period],
  );
  const projection = rows[0];
  if (projection === undefined) return null;

  const { rows: leaveRows } = await tx.query<{ from_date: string; to_date: string; code: string }>(
    `SELECT to_char(lr.from_date, 'YYYY-MM-DD') AS from_date,
            to_char(lr.to_date, 'YYYY-MM-DD') AS to_date, lt.code
       FROM leave_request lr
       JOIN leave_type lt ON lt.id = lr.leave_type_id
      WHERE lr.employment_contract_id = $1
        AND lr.status = 'approved'
        AND lr.from_date <= ($2::date + INTERVAL '1 month' - INTERVAL '1 day')
        AND lr.to_date >= $2::date
      ORDER BY lr.from_date`,
    [employmentContractId, `${period}-01`],
  );
  const covering = (date: string) =>
    leaveRows.find((row) => row.from_date <= date && date <= row.to_date);

  return {
    legalEntityId: contract.legal_entity_id,
    effectiveFrom: contract.effective_from,
    effectiveTo: contract.effective_to,
    requiredSeconds: Number(projection.required_seconds),
    inputsHash: projection.inputs_hash,
    breakdown: projection.breakdown,
    leaveOn: (date) => covering(date) !== undefined,
    leaveTypeCodeOn: (date) => covering(date)?.code ?? '',
  };
}

/**
 * PD-673 R13 — «المطلوب» for one exempt contract and period, from the rostering projection.
 *
 * Three reads, in this order and for stated reasons:
 *   1. REFRESH the projection inside the caller's transaction. R13 requires the projection
 *      to be read in the run's transaction, and a run that read a stale materialisation would
 *      invoice last month's roster. The refresh takes the caller's handle rather than opening
 *      one of its own, which is the whole point of its signature (`projections/refresh.ts`).
 *   2. READ the `billing` face. Not `payroll`: that is the same person under a different
 *      commercial face, and using it would make the invoice depend on a payroll decision.
 *   3. SUBTRACT approved leave over the per-day breakdown. The projection is not leave-aware
 *      by design (its absence source is the `NoAbsences` placeholder), so the subtraction
 *      happens HERE, per day, exactly as §12.4 requires — and only over `work` days, because
 *      a rest day and a public holiday contribute `0` required seconds and are billed through
 *      `rest_pay` / `holiday_unworked` instead. Subtracting them would be a no-op at best and
 *      would double-count the deduction against a day already handled elsewhere at worst.
 *
 * `leaveDeductedSeconds` is returned alongside the quantity because it is the number an
 * operator asks for first: «why is my required hours lower than المطلوب?».
 */
async function rosterRequiredHours(
  tx: DbClient,
  employmentContractId: string,
  period: string,
): Promise<{ requiredSeconds: number; leaveDeductedSeconds: number; inputsHash: string }> {
  const projection = await readBillingProjection(tx, employmentContractId, period);
  if (projection === null) return { requiredSeconds: 0, leaveDeductedSeconds: 0, inputsHash: '' };

  let leaveDeductedSeconds = 0;
  for (const entry of projection.breakdown) {
    if (entry.day_kind !== 'work') continue;
    if (!projection.leaveOn(entry.date)) continue;
    leaveDeductedSeconds += Number(entry.required_seconds);
  }
  return {
    requiredSeconds: Math.max(0, projection.requiredSeconds - leaveDeductedSeconds),
    leaveDeductedSeconds,
    inputsHash: projection.inputsHash,
  };
}

/**
 * PD-673 R13 / OD-7 — the rest ENTITLEMENT of a fixed-pay exempt contract, in billable
 * seconds, priced by the SAME pure `rest_proration` rule payroll prices.
 *
 * NOT A NEW RULE. `createRestEntitlementCalculator()` is the one `rest_proration`
 * implementation (`templates/rest-proration.ts`), and it is pure: it is handed
 * `ContractDayInput[]` plus the resolved rule's parameters and returns the entitled seconds.
 * Payroll hands it a list built from classified days; this hands it the same list built from
 * the ROSTER, which for an exempt contract is not a shortcut but the whole truth — R9 means
 * the contract has no records, so `basicSeconds`/`actualSeconds` are 0 on every day and the
 * only inputs that can move the answer are the roster kind, the day's own pattern seconds,
 * the employment window and approved leave. All four are here.
 *
 * The `rest_proration` PARAMETERS come from the rule resolver, not from a constant, so a site
 * that proration-weights its weeks gets the same answer on an exempt contract as on an
 * attendance-based one. A contract with no resolvable `rest_proration` pays 0 here rather
 * than throwing: the run must not fail because a contract it is not pricing has no rule.
 *
 * WHY `proration: 'unprorated'` (owner ruling, 3 Oct 2026 — study, last appendix item 4): the
 * rule the calculator applies is proration-relative, and R9 leaves an exempt contract no
 * attendance, so `Σworked` is structurally 0 and EVERY weighting answers 0 — a price of 0 for
 * a contract whose roster may be fully rested. R13/OD-7 says exempt billing reads the ROSTER
 * and never attendance, and «المطلوب» is priced the same way, so the month is billed as fully
 * worked. It is a MODE on the one calculator: the gap, `nominal_day_hours`,
 * `min_qualifying_days`, `enabled`, the employment window and the leave are all still computed
 * exactly as attendance-based payroll computes them — only the worked ÷ available division is
 * skipped, and only for this caller.
 */
async function exemptRestEntitlementSeconds(
  tx: DbClient,
  employmentContractId: string,
  period: string,
  personId: string | null,
): Promise<number> {
  const projection = await readBillingProjection(tx, employmentContractId, period);
  if (projection === null) return 0;

  let parameters: Record<string, unknown> = {};
  let ruleId: string | null = null;
  try {
    // The SAME subject payroll resolves against (`kernel/identity`'s `contractSubject` — the
    // builder phase 4's runner and payroll's own `subjectFor` also use), so one vector decides
    // every rule. A hand-built three-field subject silently resolved NOTHING here and fell
    // through to `NoRuleResolves` → `{}` → the calculator's own defaults, which is how an exempt
    // contract could be priced against a nominal nobody chose.
    const subject = await contractSubject(tx, {
      employmentContractId,
      date: `${period}-01`,
    });
    // Match payroll's `subjectFor`: an absent contract subject is an integrity failure, not
    // a license to resolve against a partial vector that loses contract, site, and tag rules.
    // contractSubject() returns undefined only when the employment_contract row is absent.
    if (subject === undefined) {
      throw new Error(`exemptRestEntitlementSeconds: no targeting subject for contract ${employmentContractId}`)
    }
    const resolution = await createResolver().resolve('rest_proration', subject, `${period}-01`)
    parameters = resolution.parameters;
    ruleId = resolution.step.ruleId ?? null;
  } catch (error) {
    // EXACTLY what payroll does with an absent rule: `input.resolved.rest_proration?.parameters
    // ?? {}` (`run/compute.ts:535`). The calculator then applies its own schema defaults, so a
    // site with no `rest_proration` rule gets the SAME answer here as it does on payroll rather
    // than a second, billing-only reading of what «no rule» means. Only an AMBIGUOUS rule is
    // worth refusing the run over.
    if (!(error instanceof NoRuleResolves)) throw error;
  }

  const days: ContractDayInput[] = projection.breakdown.map((entry) => ({
    date: entry.date,
    isoWeekday: isoWeekdayOf(entry.date),
    rosterDayKind:
      entry.day_kind === 'work' || entry.day_kind === 'rest' || entry.day_kind === 'public_holiday'
        ? entry.day_kind
        : 'unassigned',
    // The rest rule is about what the pattern DEMANDED on a day, which is the pattern's own
    // hours — a public holiday keeps them (PRD-INV-22) even though it contributes 0 toRequired.
    patternSeconds: entry.roster_seconds,
    hasRecord: false,
    basicSeconds: 0,
    actualSeconds: 0,
    qualifiesAsWorkedDay: false,
    approvedLeave: projection.leaveOn(entry.date)
      ? { leaveTypeCode: projection.leaveTypeCodeOn(entry.date), countsTowardRestWeek: true }
      : null,
    employed: entry.date >= projection.effectiveFrom && entry.date < (projection.effectiveTo ?? '9999-12-31'),
    // No classification row exists for an exempt contract, so there is no per-date rule set
    // to attribute — and the single resolved parameter set above is the one that prices it.
    ruleSetId: null,
  }));

  const employedDays = days.filter((day) => day.employed).length;
  const rosterSeconds = days
    .filter((day) => day.employed && (day.rosterDayKind === 'work' || day.rosterDayKind === 'public_holiday'))
    .reduce((sum, day) => sum + (day.patternSeconds ?? 0), 0);

  return createRestEntitlementCalculator().compute({
    employmentContractId,
    personId: personId ?? '',
    periodRef: period,
    attendanceType: 'شهري',
    calendarDays: days.length,
    employedDays,
    rosterSeconds,
    days,
    parameters,
    ruleId,
    proration: 'unprorated',
  }).entitledSeconds;
}

/** ISO weekday, 1 = Monday … 7 = Sunday (the rostering convention, `cycle.ts`). */
function isoWeekdayOf(date: string): number {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

async function createAdditionalLines(
  tx: DbClient,
  entityId: string,
  runId: string,
  period: string,
  scope: BillingRunScope,
  scopeContractIds: readonly string[],
  payrollRead: CurrentPayrollPeriodRead,
): Promise<{ noBillingTitle: number; unmatchedHolidaySeconds: number }> {
  const contractIds = [...new Set(scopeContractIds)].toSorted();
  if (contractIds.length === 0) return { noBillingTitle: 0, unmatchedHolidaySeconds: 0 };
  const resolver = createRateResolver();
  const noRateQueueItems: BillingNoRateQueueItem[] = [];
  let unmatchedHolidaySeconds = 0n;
  const scopeContractPredicate = (() => {
    switch (scopeKind(scope)) {
      case 'commercial_contract': return 'cc.id = $3';
      case 'work_package': return 'ec.work_package_id = $3';
      case 'site': return 'ec.site_id = $3';
      case 'department': return 'ec.department_id = $3';
    }
  })();
  const subjectRows = await tx.query<RecognitionSubject & {
    legal_entity_code: string
    client_id: string | null
    site_id: string | null
    contract_type_id: string | null
    attendance_type: string | null
    job_title_id: string | null
    bills_rest_pay: boolean
  }>(
    `SELECT le.code AS legal_entity_code, cc.client_id,
            ec.site_id, ec.contract_type_id, ec.attendance_type, ec.job_title_id,
            ec.id AS employment_contract_id, ec.person_id, ec.work_package_id,
            cc.id AS commercial_contract_id, ec.department_id,
            CASE
              WHEN ec.billing_title_id IS NOT NULL THEN ec.billing_title_id
              -- Same phase-1 FR-BIL-1 rule as the run candidate read above.
              WHEN billing_job_title.is_billing_title THEN ec.job_title_id
              ELSE NULL
            END AS billing_title_id,
            ec.grade_id, cc.price_list_id, NULL::text AS entry_date,
            cc.bills_rest_pay, cc.legal_entity_id
       FROM employment_contract ec
       JOIN job_title billing_job_title ON billing_job_title.id = ec.job_title_id
       JOIN work_package wp ON wp.id = ec.work_package_id
       JOIN commercial_contract cc ON cc.id = wp.commercial_contract_id
       JOIN legal_entity le ON le.id = cc.legal_entity_id
      WHERE cc.legal_entity_id = $1
        AND cc.id = ANY($2::text[])
        AND ${scopeContractPredicate}
        AND ec.effective_from < ($4::date + INTERVAL '1 month')
        AND (ec.effective_to IS NULL OR $4::date < ec.effective_to)
      ORDER BY ec.id`,
    [entityId, contractIds, scopeRef(scope), periodStart(period)],
  );
  const writeManual = async (
    kind: 'rest_pay' | 'holiday_unworked' | 'lump_sum' | 'non_labor' | 'roster_required',
    hourClass: BillingLineDraft['hour_class'],
    subject: ManualSubject,
    quantitySeconds: number | null,
    quantity: string | null,
    rate: Awaited<ReturnType<ReturnType<typeof createRateResolver>['resolve']>>,
    priceListItemId: string | null,
    traceId: string,
    usageId: string | null = null,
    classificationSource: 'none' | 'roster_required' = 'none',
    extraTraceSteps: BillingLineDraft['trace_steps'] = [],
  ) => {
    const draft = manualLineDraft(kind, hourClass, subject, period, quantitySeconds, quantity, rate, priceListItemId, classificationSource);
    // Provenance steps ride the SAME trace the rate wrote — one trace per line, not one per
    // fact. A second `insertTrace` under the same `trace_id` is a primary-key collision, and
    // two traces for one line would split its explanation in half.
    draft.trace_steps = [...draft.trace_steps, ...extraTraceSteps];
    const line = await insertBillingLine(tx, entityId, runId, traceId, null, draft, null, usageId);
    if (draft.hold_reason === 'no_rate') noRateQueueItems.push(noRateQueueItemForLine(entityId, line, draft, period));
    await insertTrace(
      tx,
      traceId,
      { ...(usageId === null ? { employment_contract_id: subject.employment_contract_id } : { non_labor_usage_id: usageId }), period },
      { billing_line_id: String(line.id) },
      draft.trace_steps,
      'billing',
      1,
    );
    return line;
  };

  for (const subject of subjectRows.rows) {
    if (!subject.bills_rest_pay) continue;
    if (subject.billing_title_id === null) {
      // No billing title means no legal billing-line subject.  It is not a
      // billing_no_rate queue item: that queue is about an already-written line.
      continue;
    }
    const restContractId = String(subject.employment_contract_id);
    // Payroll's `rest_entitlement` exists for monthly ATTENDANCE-based contracts only, so an
    // exempt one has no row and `entitledSeconds` is 0. R13 / OD-7 says the exempt contract's
    // rest is billed by this source itself, so the SAME pure `rest_proration` rule that
    // payroll prices is priced here — fed from the roster, with no new quantity rule invented.
    const exempt = await isFixedPayExempt(restContractId, `${period}-01`);
    const entitledSeconds = exempt
      ? await exemptRestEntitlementSeconds(tx, restContractId, period, subject.person_id)
      : await payrollRead.restEntitlementSeconds({
          legalEntityId: entityId,
          employmentContractId: restContractId,
          period,
        });
    if (entitledSeconds <= 0) continue;
    const alreadyInvoiced = await tx.query(
      `SELECT 1 FROM billing_line
        WHERE legal_entity_id = $1 AND employment_contract_id = $2
          AND source_kind = 'rest_pay' AND period_of_work = $3
          AND adjusts_billing_line_id IS NULL AND status = 'invoiced'
        LIMIT 1`,
      [entityId, subject.employment_contract_id, period],
    );
    if (alreadyInvoiced.rows[0]) continue;
    const rate = await resolver.resolve({
      commercialContractId: subject.commercial_contract_id,
      priceListId: subject.price_list_id,
      departmentId: subject.department_id,
      personId: subject.person_id,
      billingTitleId: subject.billing_title_id ?? '',
      gradeId: subject.grade_id,
      hourClass: 'rest_pay',
      // PD-673 R13: the cell must be an HOURLY cell — `0703_billing_lines.sql` already
      // requires `uom = 'hour'` for this line kind, so the resolver is told the same thing
      // instead of being free to read a monthly cell as an hourly rate.
      uom: 'hour',
      workDate: `${period}-01`,
    });
    await writeManual(
      'rest_pay',
      'rest_pay',
      subject,
      entitledSeconds,
      null,
      rate,
      null,
      newTraceId(),
    );
  }

  // ── PD-673 R13 §12.4 item 3: the `roster_required` source ──────────────────────────────
  // A fixed-pay exempt contract is billed from its COMMERCIAL contract. Where the price is
  // HOURLY, the charge is «المطلوب» — the roster's required hours — and never a device
  // total. This loop is the one place in the system that writes a quantity nobody attended.
  //
  //   quantity = Σ the projection's `required_seconds` over the contract's employed WORK
  //              days  −  Σ the same over the days the person was on approved leave
  //   rate     = the commercial hourly rate, resolved with the `uom = 'hour'` filter
  //   class    = `regular` — never overtime, because there is no attendance to be late
  //
  // WHY `face = 'billing'` AND WHY THE PROJECTION IS REFRESHED HERE. The projection is read
  // INSIDE this transaction (R13) and refreshed first, so the number is the roster as it
  // stands when the invoice is written rather than whatever was last materialised. The
  // `billing` face is the one this invoice is priced from; the `payroll` face is a different
  // contract with the same person and would be a second answer to the same question.
  //
  // WHY LEAVE IS SUBTRACTED HERE AND NOT BY THE PROJECTION. The projection's absence source
  // is the `NoAbsences` placeholder, so it is deliberately NOT leave-aware (R13 says so, and
  // §12.4 repeats it as a prerequisite). Subtracting over the per-day breakdown is what makes
  // an exempt contract's bill agree with an attendance-based worker's: a person on leave
  // produces no billable line there, and must produce none here. PAID and UNPAID leave are
  // both subtracted — the paid flag decides whether the fixed salary also pays for the day
  // (§12.2 item 3), never whether the CLIENT is charged for it.
  //
  // The public-holiday and rest lines for the same exempt contract are NOT written here:
  // they are the same `holiday_unworked` / `rest_pay` lines an attendance-based contract
  // gets, and the loop below writes them from the shared per-date holiday computation.
  for (const subject of subjectRows.rows) {
    if (subject.billing_title_id === null) continue;
    const contractId = String(subject.employment_contract_id);
    // §12.0's one predicate, asked on the period's first day: a contract that is exempt for
    // the month is billed as exempt. `loadAttendance` excluded its records, so this is the
    // ONLY thing that can bill it.
    if (!(await isFixedPayExempt(contractId, `${period}-01`))) continue;
    const alreadyInvoiced = await tx.query<{
      id: string
      quantity_seconds: number | null
      unit_rate: string | null
      person_id: string | null
      employment_contract_id: string | null
      work_package_id: string | null
      department_id: string | null
      billing_title_id: string | null
      grade_id: string | null
      price_list_item_id: string | null
      uom: string
    }>(
      `SELECT id, quantity_seconds, unit_rate, person_id, employment_contract_id, work_package_id,
              department_id, billing_title_id, grade_id, price_list_item_id, uom
         FROM billing_line
        WHERE legal_entity_id = $1 AND employment_contract_id = $2
          AND source_kind = 'roster_required' AND period_of_work = $3
          AND adjusts_billing_line_id IS NULL AND status = 'invoiced'
        LIMIT 1`,
      [entityId, contractId, period],
    );
    const invoiced = alreadyInvoiced.rows[0];

    const rosteredHours = await rosterRequiredHours(tx, contractId, period);
    if (rosteredHours.requiredSeconds <= 0) continue;
    const rate = await resolver.resolve({
      commercialContractId: subject.commercial_contract_id,
      priceListId: subject.price_list_id,
      departmentId: subject.department_id,
      personId: subject.person_id,
      billingTitleId: subject.billing_title_id,
      gradeId: subject.grade_id,
      // `regular`, never `overtime`: R13 forbids an overtime line for an exempt contract,
      // and there is no attendance that could be late. The `uom` filter is what stops a
      // monthly cell being read as this hourly rate.
      hourClass: 'regular',
      uom: 'hour',
      workDate: `${period}-01`,
    });

    // ── AN INVOICED LINE IS NEVER TOUCHED. A CHANGED ROSTER BECOMES A CORRECTION ──────────
    // §12.4: «Corrections compare against a fresh projection, not attendance», and R-5's rule
    // that an INVOICED line is never edited or voided applies to every kind, not only the
    // attendance ones. So the draft → void + rewrite path above is for lines that are still
    // drafts; once the client holds one, the only honest move is a signed Δ against it.
    if (invoiced !== undefined) {
      const delta = rosteredHours.requiredSeconds - Number(invoiced.quantity_seconds ?? 0);
      if (delta === 0) continue;
      // The adjustment is priced from the current resolution. If its rate is now held, the
      // correction is held with the normal no-rate shape even though the invoiced line keeps
      // its historical captured rate.
      const priced = 'unit_rate' in rate
      const money = priced
        ? lineAmount({ quantitySeconds: delta, quantity: null, unitRate: rate.unit_rate })
        : null
      const traceId = newTraceId();
      const correctionFormula: BillingLineDraft['trace_steps'][number] = {
        kind: 'formula',
        label: 'roster_required_correction',
        from: `rostering_projection:${contractId}:${period}:billing:${rosteredHours.inputsHash}`,
        value: String(delta),
        unit: 'seconds',
      }
      const correctionDraft: BillingLineDraft = {
        source_kind: 'adjustment',
        attendance_record_id: null,
        billing_classification_id: null,
        person_id: invoiced.person_id,
        employment_contract_id: invoiced.employment_contract_id,
        entry_date: null,
        period_of_work: period,
        work_package_id: invoiced.work_package_id,
        commercial_contract_id: subject.commercial_contract_id,
        department_id: invoiced.department_id,
        billing_title_id: invoiced.billing_title_id,
        grade_id: invoiced.grade_id,
        hour_class: 'regular',
        classification_source: 'roster_required',
        quantity_basis: 'roster_required_hours',
        quantity_seconds: delta,
        quantity: null,
        uom: 'hour',
        unit_rate: priced ? rate.unit_rate : null,
        rate_source: priced ? rate.rate_source : 'none',
        price_list_item_id: priced ? rate.price_list_item_id : null,
        exact_amount: money?.exactAmount ?? null,
        amount: money?.amount ?? null,
        billable: priced,
        hold_reason: priced ? null : 'no_rate',
        status: priced ? 'draft' : 'held',
        trace_steps: [...rate.trace_steps, correctionFormula],
      }
      // Direct INSERT, the way `corrections/credit-note.service.ts:263` writes an adjustment:
      // `insertBillingLines` hardcodes `adjusts_billing_line_id` to NULL for every manual line,
      // and changing that shared hot path to serve one kind is a worse trade than a second
      // writer that the table's own `billing_line_subject_by_kind` already allows.
      const { rows: inserted } = await tx.query<{ id: string }>(
        `INSERT INTO billing_line
           (id, legal_entity_id, source_kind, person_id, employment_contract_id, entry_date,
            period_of_work, work_package_id, commercial_contract_id, department_id,
            billing_title_id, grade_id, hour_class, classification_source, quantity_basis,
            quantity_seconds, quantity, uom, unit_rate, rate_source, price_list_item_id,
            exact_amount, amount, billable, hold_reason, status, trace_id, run_id,
            adjusts_billing_line_id)
         VALUES ($1, $2, 'adjustment', $3, $4, NULL, $5, $6, $7, $8, $9, $10,
                 'regular', 'roster_required', 'roster_required_hours',
                 $11, NULL, 'hour', $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22)
         RETURNING id`,
        [
          newId(),
          entityId,
          correctionDraft.person_id,
          correctionDraft.employment_contract_id,
          correctionDraft.period_of_work,
          correctionDraft.work_package_id,
          correctionDraft.commercial_contract_id,
          correctionDraft.department_id,
          correctionDraft.billing_title_id,
          correctionDraft.grade_id,
          correctionDraft.quantity_seconds,
          correctionDraft.unit_rate,
          correctionDraft.rate_source,
          correctionDraft.price_list_item_id,
          correctionDraft.exact_amount,
          correctionDraft.amount,
          correctionDraft.billable,
          correctionDraft.hold_reason,
          correctionDraft.status,
          traceId,
          runId,
          invoiced.id,
        ],
      );
      const correctionId = inserted[0]?.id
      if (correctionId === undefined) throw new Error(`roster_required adjustment for ${invoiced.id} was not inserted`)
      if (correctionDraft.hold_reason === 'no_rate') {
        noRateQueueItems.push(noRateQueueItemForLine(entityId, { id: correctionId }, correctionDraft, period))
      }
      await insertTrace(
        tx,
        traceId,
        { employment_contract_id: contractId, period },
        { billing_line_id: correctionId },
        correctionDraft.trace_steps,
        'billing',
        1,
      );
      continue;
    }

    const traceId = newTraceId();
    // The provenance R13 asks the run to keep: the projection's own hash and the leave slice
    // that moved the number, so a re-run can EXPLAIN the quantity rather than only reproduce
    // it. A changed roster moves the hash, which is what makes a correction readable as a
    // correction against the roster rather than as a mystery delta.
    await writeManual(
      'roster_required',
      'regular',
      subject,
      rosteredHours.requiredSeconds,
      null,
      rate,
      null,
      traceId,
      null,
      'roster_required',
      [
        {
          kind: 'formula',
          label: 'roster_required_hours',
          from: `rostering_projection:${contractId}:${period}:billing:${rosteredHours.inputsHash}`,
          value: String(rosteredHours.requiredSeconds),
          unit: 'seconds',
        },
        {
          kind: 'formula',
          label: 'leave_deducted_seconds',
          from: `${contractId}:${period}:approved_leave`,
          value: String(rosteredHours.leaveDeductedSeconds),
          unit: 'seconds',
        },
      ],
    );
  }

  const recognitionRows = await tx.query<{
    commercial_contract_id: string
    holiday_date: string
    recognised: boolean
    billing_treatment: 'as_worked' | 'as_holiday' | 'not_billed'
  }>(
    `SELECT chr.commercial_contract_id, h.date::text AS holiday_date,
            chr.recognised, chr.billing_treatment
       FROM client_holiday_recognition chr
       JOIN holiday h ON h.id = chr.holiday_id
       JOIN commercial_contract cc
         ON cc.id = chr.commercial_contract_id
        AND cc.legal_entity_id = $3
      WHERE chr.commercial_contract_id = ANY($1::text[])
        AND h.date >= $2::date AND h.date < ($2::date + INTERVAL '1 month')
      ORDER BY chr.commercial_contract_id, h.date, chr.holiday_id`,
    [contractIds, `${period}-01`, entityId],
  );
  const recognitionByContractDate = new Map(
    recognitionRows.rows.map((row) => [`${row.commercial_contract_id}:${row.holiday_date}`, row]),
  );

  for (const subject of subjectRows.rows) {
    const allowances = await payrollRead.holidayAllowance({
      legalEntityId: entityId,
      employmentContractId: String(subject.employment_contract_id),
      period,
    });
    const unmatchedForSubject = allowances[0]?.unmatchedSeconds ?? 0;
    unmatchedHolidaySeconds += BigInt(String(unmatchedForSubject));
    if (subject.billing_title_id === null) {
      continue;
    }
    let totalSeconds = 0n;
    let recognisedAny = false;
    const datedTotalSeconds = allowances
      .filter((allowance) => allowance.holidayDate !== null)
      .reduce((sum, allowance) => sum + BigInt(String(allowance.quantitySeconds)), 0n);
    const payrollTotalSeconds = BigInt(String(allowances[0]?.aggregateSeconds ?? 0));
    // PD-673 §12.4b option (a) — the cap is a SAFETY NET, not the quantity's source. It
    // exists so the dated figures can never bill more than payroll's own aggregate
    // `holiday_allowance` line accounted for. A ZERO aggregate is not that case: payroll's
    // allowance is monthly-only (BR-23) and is absent entirely when no run has been priced,
    // while whether the CLIENT is billed for an unworked holiday is the recognition
    // question this loop answers. Capping to zero there would silently drop the line and
    // put R10 back — so the cap applies only when there is an aggregate to cap to.
    const capToPayrollAggregate = payrollTotalSeconds > 0n && datedTotalSeconds > payrollTotalSeconds;
    let remainingAllowanceSeconds = allowances.reduce(
      (sum, allowance) => sum + BigInt(String(allowance.quantitySeconds)),
      0n,
    );
    if (capToPayrollAggregate) remainingAllowanceSeconds = payrollTotalSeconds;
    for (const allowance of allowances) {
      if (allowance.holidayDate === null) continue;
      const recognition = allowance.holidayDate === null
        ? undefined
        : recognitionByContractDate.get(`${subject.commercial_contract_id}:${allowance.holidayDate}`);
      let bill = true;
      if (recognition !== undefined) {
        bill = recognition.recognised && recognition.billing_treatment === 'as_holiday';
        // `as_worked` is billed by the attendance class, never as an unworked
        // allowance line (spec §2.8/R-3).
      } else if (allowance.holidayDate !== null) {
        bill = await missingHolidayRecognition(subject, allowance.holidayDate);
      }
      if (bill) {
        recognisedAny = true;
        const quantitySeconds = BigInt(String(allowance.quantitySeconds));
        // When payroll's aggregate and its dated rows disagree, the dated
        // rows are the only billable evidence.  Never let an over-large dated
        // sum bill more than the payroll aggregate; the unmatched part is
        // reported on the run trace (delta 14).
        const billableSeconds = capToPayrollAggregate
          ? quantitySeconds < remainingAllowanceSeconds
            ? quantitySeconds
            : remainingAllowanceSeconds
          : quantitySeconds;
        totalSeconds += billableSeconds;
        if (capToPayrollAggregate) {
          remainingAllowanceSeconds = remainingAllowanceSeconds > billableSeconds
            ? remainingAllowanceSeconds - billableSeconds
            : 0n;
        }
      }
    }
    if (!recognisedAny || totalSeconds === 0n) continue;
    const alreadyInvoiced = await tx.query(
      `SELECT 1 FROM billing_line
        WHERE legal_entity_id = $1 AND employment_contract_id = $2
          AND source_kind = 'holiday_unworked' AND period_of_work = $3
          AND adjusts_billing_line_id IS NULL AND status = 'invoiced'
        LIMIT 1`,
      [entityId, subject.employment_contract_id, period],
    );
    if (alreadyInvoiced.rows[0]) continue;
    const rate = await resolver.resolve({
      commercialContractId: subject.commercial_contract_id,
      priceListId: subject.price_list_id,
      departmentId: subject.department_id,
      personId: subject.person_id,
      billingTitleId: subject.billing_title_id ?? '',
      gradeId: subject.grade_id,
      hourClass: 'holiday_unworked',
      // As with `rest_pay`: the line is `uom = 'hour'` by the table's own constraint, so the
      // cell is resolved as an hourly one (PD-673 R13).
      uom: 'hour',
      workDate: `${period}-01`,
    });
    await writeManual(
      'holiday_unworked',
      'holiday_unworked',
      subject,
      Number(totalSeconds),
      null,
      rate,
      null,
      newTraceId(),
    );
  }

  if (scopeKind(scope) === 'commercial_contract') {
    // R-30 chooses the lineage version in force on the FIRST day of the work
    // month.  Check the versions independently of their items: two same-day
    // versions are ambiguous even when one has no monthly cell yet.
    const inForceLists = await tx.query<{
      commercial_contract_id: string
      price_list_id: string
    }>(
      `SELECT cc.id AS commercial_contract_id, pl.id AS price_list_id
         FROM commercial_contract cc
         JOIN price_list pointer
           ON pointer.id = cc.price_list_id
          AND pointer.legal_entity_id = cc.legal_entity_id
          AND ${priceListOwnerInContractChainSql('cc.id', 'cc.legal_entity_id', 'pointer.commercial_contract_id')}
         JOIN price_list pl
           ON pl.legal_entity_id = cc.legal_entity_id
          AND pl.commercial_contract_id = pointer.commercial_contract_id
          AND pl.code = pointer.code
          AND pl.status <> 'draft'
          AND pl.valid_from <= $3::date
          AND (pl.valid_to IS NULL OR $3::date < pl.valid_to)
        WHERE cc.legal_entity_id = $1
          AND cc.id = ANY($2::text[])
        ORDER BY cc.id, pl.id`,
      [entityId, contractIds, `${period}-01`],
    )
    const inForceLineages = new Map<string, Set<string>>()
    for (const row of inForceLists.rows) {
      const listIds = inForceLineages.get(row.commercial_contract_id) ?? new Set<string>()
      listIds.add(row.price_list_id)
      inForceLineages.set(row.commercial_contract_id, listIds)
    }
    for (const [commercialContractId, listIds] of inForceLineages) {
      const sorted = [...listIds].toSorted()
      if (sorted.length > 1) {
        throw new AmbiguousRuleResolution({
          kind: 'price_list_lineage',
          subject: { commercial_contract_id: commercialContractId, period },
          rules: [sorted[0]!, sorted[1]!],
        })
      }
    }
    const lumpSums = await tx.query<ManualSubject & {
      price_list_item_id: string
      hour_class: BillingLineDraft['hour_class']
      unit_rate: string
      lineage_code: string
    }>(
      `SELECT cc.legal_entity_id, NULL::text AS employment_contract_id, NULL::text AS person_id,
              CASE WHEN $4 = 'work_package' THEN $5::text ELSE NULL::text END AS work_package_id,
              cc.id AS commercial_contract_id, NULL::text AS department_id,
              pli.billing_title_id, pli.grade_id, pl.id AS price_list_id, NULL::text AS entry_date,
              pointer.code AS lineage_code,
              pli.id AS price_list_item_id, pli.hour_class, pli.unit_rate::text AS unit_rate
         FROM commercial_contract cc
         JOIN price_list pointer
           ON pointer.id = cc.price_list_id
          AND pointer.legal_entity_id = cc.legal_entity_id
          AND ${priceListOwnerInContractChainSql('cc.id', 'cc.legal_entity_id', 'pointer.commercial_contract_id')}
         JOIN price_list pl
           ON pl.legal_entity_id = cc.legal_entity_id
          AND pl.commercial_contract_id = pointer.commercial_contract_id
          AND pl.code = pointer.code
          AND pl.status <> 'draft'
          AND pl.valid_from <= $3::date
          AND (pl.valid_to IS NULL OR $3::date < pl.valid_to)
         JOIN price_list_item pli ON pli.price_list_id = pl.id
        WHERE cc.legal_entity_id = $1
          AND cc.id = ANY($2::text[])
          AND pli.uom = 'month'
          AND pli.person_id IS NULL
          AND pli.archived_at IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM billing_line existing
             WHERE existing.legal_entity_id = $1
               AND existing.commercial_contract_id = cc.id
               AND existing.source_kind = 'lump_sum'
               AND existing.period_of_work = $6
               AND existing.price_list_item_id = pli.id
               AND existing.adjusts_billing_line_id IS NULL
               AND existing.status = 'invoiced'
          )
        ORDER BY cc.id, pli.id`,
      [entityId, contractIds, `${period}-01`, scopeKind(scope), scopeRef(scope), period],
    );
    for (const row of lumpSums.rows) {
      // The resolver's normal cell lookup is hour-class based.  A lump sum is
      // explicitly the selected `uom = month` cell, so carry this row's rate
      // directly after the R-25 lineage/date query above (delta item 15).
      const rate = {
        unit_rate: row.unit_rate,
        rate_source: 'price_list' as const,
        price_list_item_id: row.price_list_item_id,
        trace_steps: [{
          kind: 'formula' as const,
          label: 'monthly price-list item',
          from: `price_list_item:${row.price_list_item_id}`,
          value: row.unit_rate,
          unit: 'money',
        }],
      };
      await writeManual(
        'lump_sum',
        row.hour_class,
        row,
        null,
        '1',
        rate,
        row.price_list_item_id,
        newTraceId(),
      );
    }
    // A contract without an in-force monthly item has no lump-sum subject.  It
    // is not a no-rate line: the monthly item itself carries the lump rate.
  }

  const usageScope = (() => {
    switch (scopeKind(scope)) {
      case 'commercial_contract': return 'nlu.commercial_contract_id = $3';
      case 'work_package': return 'nlu.work_package_id = $3';
      case 'site': return `EXISTS (SELECT 1 FROM employment_contract usage_ec
        WHERE usage_ec.work_package_id = nlu.work_package_id AND usage_ec.site_id = $3)`;
      case 'department': return `EXISTS (SELECT 1 FROM employment_contract usage_ec
        WHERE usage_ec.work_package_id = nlu.work_package_id AND usage_ec.department_id = $3)`;
    }
  })();
  const usages = await tx.query<ManualSubject & {
    usage_id: string
    non_labor_item_id: string
    quantity: string
    used_on: string
  }>(
    `SELECT nlu.id AS usage_id, nlu.non_labor_item_id, nlu.quantity::text AS quantity,
            nlu.used_on::text AS used_on, nlu.legal_entity_id,
            NULL::text AS employment_contract_id, NULL::text AS person_id,
            nlu.work_package_id, nlu.commercial_contract_id, NULL::text AS department_id,
            NULL::text AS billing_title_id, NULL::text AS grade_id, NULL::text AS price_list_id,
            nlu.used_on::text AS entry_date
       FROM non_labor_usage nlu
      WHERE nlu.legal_entity_id = $1
        AND nlu.commercial_contract_id = ANY($2::text[])
        AND nlu.period = $4
        AND ${usageScope}
        AND nlu.billing_line_id IS NULL
        AND nlu.voided_at IS NULL
      ORDER BY nlu.id`,
    [entityId, contractIds, scopeRef(scope), period],
  );
  for (const row of usages.rows) {
    const rate = await resolver.resolve({
      commercialContractId: row.commercial_contract_id,
      priceListId: null,
      departmentId: null,
      personId: null,
      billingTitleId: '',
      gradeId: null,
      hourClass: 'non_labor',
      workDate: row.used_on,
      nonLaborItemId: row.non_labor_item_id,
    });
    const line = await writeManual(
      'non_labor',
      'non_labor',
      row,
      null,
      row.quantity,
      rate,
      null,
      newTraceId(),
      row.usage_id,
    );
    await tx.query(
      `UPDATE non_labor_usage SET billing_line_id = $2
       WHERE id = $1 AND legal_entity_id = $3 AND billing_line_id IS NULL`,
      [row.usage_id, line.id, entityId],
    );
  }
  await writeNoRateQueueItems(tx, entityId, noRateQueueItems);
  return {
    // The no-title warning is record-scoped. Manual subjects have no attendance
    // record and monthly items carry their own `uom = month` rate, so neither is
    // a no-title or no-rate attendance finding.
    noBillingTitle: 0,
    unmatchedHolidaySeconds: Number(unmatchedHolidaySeconds),
  };
}

/**
 * The departments behind the `no_chain` count (PD-720 §6). Grouped from the same blocked predicate
 * rows the reason counts come from, so the list and the count cannot disagree; only the site and the
 * client are read here, the chain is not resolved again.
 */
async function loadNoChainDepartments(
  tx: DbClient,
  entityId: string,
  blockedRows: Awaited<ReturnType<typeof readAttendanceApprovals>>,
): Promise<ApprovalNoChainDepartment[]> {
  const dayCounts = new Map<string, number>();
  for (const row of blockedRows) {
    if (row.reason !== 'no_chain' || row.department_id === null) continue;
    dayCounts.set(row.department_id, (dayCounts.get(row.department_id) ?? 0) + 1);
  }
  if (dayCounts.size === 0) return [];
  const { rows } = await tx.query<Omit<ApprovalNoChainDepartment, 'day_count'>>(
    `SELECT d.id AS department_id, d.name_ar AS department_name_ar, s.name_ar AS site_name_ar, c.id AS client_id
       FROM department d
       JOIN site s ON s.id = d.site_id AND s.legal_entity_id = d.legal_entity_id
       JOIN client c ON c.id = s.client_id AND c.legal_entity_id = d.legal_entity_id
      WHERE d.legal_entity_id = $1 AND d.id = ANY($2::text[])`,
    [entityId, [...dayCounts.keys()]],
  );
  return rows
    .map((row) => ({ ...row, day_count: dayCounts.get(row.department_id) ?? 0 }))
    .sort((a, b) => a.department_name_ar.localeCompare(b.department_name_ar) || a.department_id.localeCompare(b.department_id));
}

async function loadCounts(
  tx: DbClient,
  entityId: string,
  runId: string,
  recordCount: number,
  approvalIncomplete: number,
  approvalReasonCounts: AttendanceApprovalReasonCounts,
  approvalNoChainDepartments: ApprovalNoChainDepartment[],
): Promise<BillingRunCounts> {
  const { rows } = await tx.query<{
    hour_class: string;
    line_count: string;
    held_count: string;
    no_rate_count: string;
    amount: string;
  }>(
    `SELECT hour_class,
            COUNT(*)::text AS line_count,
            COUNT(*) FILTER (WHERE status = 'held')::text AS held_count,
            COUNT(*) FILTER (WHERE hold_reason = 'no_rate')::text AS no_rate_count,
            COALESCE(SUM(amount) FILTER (WHERE status <> 'void' AND billable), 0)::text AS amount
     FROM billing_line
     WHERE legal_entity_id = $1 AND run_id = $2 AND status <> 'void'
     GROUP BY hour_class`,
    [entityId, runId],
  );
  const linesByClass = Object.fromEntries(rows.map((row) => [row.hour_class, Number(row.line_count)]));
  const held = rows.reduce((sum, row) => sum + Number(row.held_count), 0);
  const noRate = rows.reduce((sum, row) => sum + Number(row.no_rate_count), 0);
  return billingRunCountsSchema.parse({
    records: recordCount,
    lines_by_hour_class: linesByClass,
    held,
    no_rate: noRate,
    approval_incomplete: approvalIncomplete,
    approval_incomplete_by_reason: approvalReasonCounts,
    approval_no_chain_departments: approvalNoChainDepartments,
  });
}

async function markOldRunsVoid(
  tx: DbClient,
  entityId: string,
  oldRunIds: Set<string>,
  currentRunId: string,
  scope: BillingRunScope,
  period: string,
): Promise<void> {
  const ids = [...oldRunIds].filter((id) => id !== currentRunId);
  if (ids.length === 0) return;
  await tx.query(
    `UPDATE billing_run
     SET status = 'void', finished_at = now()
     WHERE legal_entity_id = $1 AND id = ANY($2::text[])
       AND scope_kind = $3 AND scope_ref = $4 AND period = $5
       AND status <> 'void'`,
    [entityId, ids, scopeKind(scope), scopeRef(scope), period],
  );
}

async function runInsideTransaction(input: RunInput): Promise<BillingRunExecution> {
  const { request, context, actorId, runId, computeExisting } = input;
  assertPeriod(request.period);

  let computeFailed = false;
  let computeError: unknown;
  let classificationRefusal: ClassificationIncompleteDetails | null = null;
  const result = await withTransaction(async (tx) => {
    const entityId = await entityFromWrite(tx, context);
    await assertScopeBelongsToEntity(tx, entityId, request.scope);
    const existingExecution = (id: string, jobId: string): BillingRunExecution => ({
      response: { run_id: id, job_id: jobId },
      legalEntityId: entityId,
      detectorRecordIds: [],
      trace: null,
      totalRecords: 0,
    });
    // The lock is acquired before the snapshot read.  It serialises overlapping
    // scopes on the same commercial contract and makes the snapshot/idempotency
    // decision and one-price writes one ordered critical section (delta item 18).
    const scopeContractIds = await lockScopeContracts(tx, entityId, request.scope, request.period);
    const scopeEmploymentContractIds = await loadEmploymentContractIdsForScope(
      tx,
      entityId,
      request.scope,
      request.period,
      scopeContractIds,
    );
    const candidates = await loadAttendance(tx, entityId, request);
    const approvalRows = await readAttendanceApprovals({
      tx,
      legalEntityId: entityId,
      attendanceRecordIds: candidates.map((candidate) => candidate.id),
    });
    const approvalByRecordId = new Map(approvalRows.map((row) => [row.attendance_record_id, row]));
    const blockedRows = approvalRows.filter((row) => !row.approved);
    const blockedIds = new Set(blockedRows.map((row) => row.attendance_record_id));
    const approvalReasonCounts: AttendanceApprovalReasonCounts = {};
    for (const row of blockedRows) {
      if (row.reason === 'approved') continue;
      approvalReasonCounts[row.reason] = (approvalReasonCounts[row.reason] ?? 0) + 1;
    }
    const approvalNoChainDepartments = await loadNoChainDepartments(tx, entityId, blockedRows);
    const approvedCandidates = candidates.filter((candidate) => !blockedIds.has(candidate.id));
    // PD-543: a record this run would bill with a missing or stale day classification
    // refuses the run, before any snapshot, row or line is written (classification-gate.ts).
    classificationRefusal = await readBillingClassificationGaps(
      tx,
      entityId,
      request.scope,
      request.period,
      approvedCandidates,
      scopeEmploymentContractIds,
    );
    if (classificationRefusal) throw billingClassificationIncomplete(classificationRefusal);
    const candidateIds = candidates.map((candidate) => candidate.id);
    const existingOverrides = await loadOverrides(tx, entityId, candidateIds);
    const payrollRead = createCurrentPayrollPeriodRead(tx);
    const snapshotInput = await loadSnapshotInputs(
      tx,
      entityId,
      request,
      candidates,
      existingOverrides,
      approvalRows,
      payrollRead,
    );
    const inputSnapshot = snapshotHash(snapshotInput);
    let runTraceId = newTraceId();

    if (computeExisting) {
      // The worker receives the row claimed by the enqueue path.  Payroll's
      // worker reuses that row (`run/service.ts:260-265`); billing must not
      // attempt a second INSERT with the same primary key.
      const claimed = await tx.query<RunRow>(
        `SELECT id, legal_entity_id, scope_kind, scope_ref, trim(period) AS period,
                input_snapshot, status, counts, job_id, trace_id, started_at, finished_at, created_by
           FROM billing_run
          WHERE id = $1 AND legal_entity_id = $2
          FOR UPDATE`,
        [runId, entityId],
      );
      const row = claimed.rows[0];
      if (!row) throw new NotFoundException('billing run worker row not found');
      if (
        row.scope_kind !== scopeKind(request.scope)
        || row.scope_ref !== scopeRef(request.scope)
        || row.period !== request.period
      ) {
        throw new Error('billing worker row does not match its requested scope');
      }
      if (row.status === 'complete') {
        return existingExecution(row.id, row.job_id ?? row.id);
      }
      if (row.status !== 'running') {
        throw new Error(`billing worker cannot compute a ${row.status} run`);
      }
      runTraceId = row.trace_id ?? newTraceId();
      await tx.query(
        `UPDATE billing_run
            SET input_snapshot = $2, trace_id = COALESCE(trace_id, $3)
          WHERE id = $1 AND legal_entity_id = $4`,
        [runId, inputSnapshot, runTraceId, entityId],
      );
    }

    const existing = await tx.query<{ id: string; job_id: string | null; status: RunRow['status'] }>(
      `SELECT id, job_id, status
       FROM billing_run
       WHERE legal_entity_id = $1
         AND scope_kind = $2
         AND scope_ref = $3
         AND period = $4
         AND input_snapshot = $5
         AND status IN ('running', 'complete')
       LIMIT 1`,
      [entityId, scopeKind(request.scope), scopeRef(request.scope), request.period, inputSnapshot],
    );
    if (!computeExisting && existing.rows[0]) {
      return existingExecution(existing.rows[0].id, existing.rows[0].job_id ?? existing.rows[0].id);
    }

    if (!computeExisting && !existing.rows[0]) {
      const inserted = await tx.query<{ id: string }>(
        `INSERT INTO billing_run (
           id, legal_entity_id, scope_kind, scope_ref, period, input_snapshot, status,
           counts, job_id, trace_id, started_at, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,'running','{}'::jsonb,$1,$7,now(),$8)
           ON CONFLICT (scope_kind, scope_ref, period, input_snapshot)
             WHERE status NOT IN ('void', 'failed')
           DO NOTHING
         RETURNING id`,
        [runId, entityId, scopeKind(request.scope), scopeRef(request.scope), request.period, inputSnapshot, runTraceId, actorId],
      );
      if (!inserted.rows[0]) {
        const winner = await tx.query<{ id: string; job_id: string | null }>(
          `SELECT id, job_id
             FROM billing_run
            WHERE legal_entity_id = $1 AND scope_kind = $2 AND scope_ref = $3
              AND period = $4 AND input_snapshot = $5 AND status IN ('running', 'complete')
            LIMIT 1`,
          [entityId, scopeKind(request.scope), scopeRef(request.scope), request.period, inputSnapshot],
        );
        if (winner.rows[0]) {
          return existingExecution(winner.rows[0].id, winner.rows[0].job_id ?? winner.rows[0].id);
        }
        throw new Error('billing run insert conflicted without a live winner');
      }
    }
    await tx.query('SAVEPOINT billing_run_compute');
    try {
      const invoiced = await loadExistingInvoiced(tx, entityId, candidateIds);
      const invoicedInScope = await loadInvoicedRecordIdsForScope(tx, entityId, request.scope, request.period);
      const allInvoiced = new Set([...invoiced, ...invoicedInScope]);
      const candidateSet = new Set(candidateIds);
      const runRecordCount = candidates.length + [...allInvoiced].filter((id) => !candidateSet.has(id)).length;
      const repriceIds = candidates.filter((candidate) => !invoiced.has(candidate.id)).map((candidate) => candidate.id);
      const oldRunIds = await voidDraftLines(
        tx,
        entityId,
        repriceIds,
        candidateIds,
        request.scope,
        request.period,
        context,
      );
      await markOldRunsVoid(tx, entityId, oldRunIds, runId, request.scope, request.period);

      const classifiedIds = await loadClassifiedAttendanceIds(tx, entityId, candidateIds);
      const classifyIds = approvedCandidates
        .filter((candidate) => classifiedIds.has(candidate.id))
        .map((candidate) => candidate.id);
      if (classifyIds.length > 0) {
        // R-27: an invoiced original is excluded from PRICING, not from the T06
        // mapping.  The detector reads the refreshed billing_classification row.
        const writer = createBillingClassificationWriter();
        const writerContext = { ...context, legalEntityId: entityId } as WriteContext;
        await writer.writeFor(classifyIds, writerContext);
      }
      const priceCandidates = approvedCandidates.filter((candidate) =>
        !invoiced.has(candidate.id)
        && classifiedIds.has(candidate.id));
      const priceIds = priceCandidates.map((candidate) => candidate.id);
      if (priceIds.length > 0) {
        const currentClassifications = await loadClassifications(tx, entityId, priceIds);
        const openMidnightChoiceIds = new Set(
          (snapshotInput.open_midnight_ph_choices as Array<{ attendance_record_id: string }>).map(
            (row) => row.attendance_record_id,
          ),
        );
        // PD-673 §15.4 — the records whose lines an open conflict freezes. Built from the
        // snapshot (never re-read live) so a ticket opened after this run started cannot change
        // a computed invoice; a ticket RESOLVED after it started equally cannot, which is the
        // release story: rerun, and the record drops out of the new snapshot and prices.
        const openConflictRecordIds = new Set(
          (snapshotInput.open_segment_conflicts as Array<{ attendance_record_id: string }>).map(
            (row) => row.attendance_record_id,
          ),
        );
        const acceptedUnauthorisedOvertimeByRecordId = new Map(
          ((snapshotInput.unauthorised_overtime_reviews ?? []) as Array<{
            attendance_record_id: string
            item_id: string
            status: string
            resolution_kind: string | null
          }>)
            .filter((row) => row.status === 'resolved' && row.resolution_kind === 'accepted_unauthorised')
            .map((row) => [row.attendance_record_id, row.item_id] as const),
        );
        await createAttendanceLines(
          tx,
          entityId,
          runId,
          priceCandidates,
          currentClassifications,
          existingOverrides,
          approvalByRecordId,
          acceptedUnauthorisedOvertimeByRecordId,
          openMidnightChoiceIds,
          openConflictRecordIds,
          payrollRead,
        );
      }
      const additional = await createAdditionalLines(
        tx,
        entityId,
        runId,
        request.period,
        request.scope,
        scopeContractIds,
        payrollRead,
      );

      const counts = await loadCounts(
        tx,
        entityId,
        runId,
        runRecordCount,
        blockedRows.length,
        approvalReasonCounts,
        approvalNoChainDepartments,
      );
      const unclassifiedCount = approvedCandidates.filter((candidate) => !classifiedIds.has(candidate.id)).length;
      const titleOverridesByRecord = new Map(existingOverrides.map((override) => [override.attendanceRecordId, override]));
      const noBillingTitleCount = approvedCandidates.filter((candidate) =>
        (titleOverridesByRecord.get(candidate.id)?.titleId ?? candidate.billing_title_id) === null,
      ).length;
      const producedValue = {
        records: runRecordCount,
        approval_incomplete: blockedRows.length,
        approval_incomplete_by_reason: approvalReasonCounts,
        approval_no_chain_departments: approvalNoChainDepartments,
        invoiced_originals: allInvoiced.size,
        unclassified: unclassifiedCount,
        no_billing_title: noBillingTitleCount,
        holiday_unmatched_seconds: additional.unmatchedHolidaySeconds,
      };
      const traceSteps: ResolutionTraceStep[] = [
        { kind: 'formula', label: 'billing run candidate records', from: 'attendance_record source scope', value: String(candidates.length), unit: 'records' },
        { kind: 'parameter', label: 'approval incomplete', from: 'attendance approval predicate', value: JSON.stringify({ count: blockedRows.length, reasons: approvalReasonCounts }), unit: 'records' },
        { kind: 'parameter', label: 'invoiced original excluded', from: 'R-27', value: String(allInvoiced.size), unit: 'records' },
        { kind: 'parameter', label: 'missing day classification excluded', from: 'day_classification', value: String(unclassifiedCount), unit: 'records' },
      ];
      await insertTrace(
        tx,
        runTraceId,
        { billing_run_id: runId },
        producedValue,
        traceSteps,
        'billing-run',
        1,
      );
      await tx.query(
        `UPDATE billing_run
         SET status = 'complete', counts = $2::jsonb, finished_at = now()
         WHERE id = $1 AND legal_entity_id = $3`,
        [runId, JSON.stringify(counts), entityId],
      );
      return {
        response: { run_id: runId, job_id: runId },
        legalEntityId: entityId,
        detectorRecordIds: [...allInvoiced],
        trace: {
          id: runTraceId,
          subject: { billing_run_id: runId },
          producedValue,
          steps: traceSteps,
          ruleSetId: 'billing-run',
          ruleSetVersion: 1,
        },
        totalRecords: runRecordCount,
      };
    } catch (error) {
      await tx.query('ROLLBACK TO SAVEPOINT billing_run_compute');
      await tx.query(
        `UPDATE billing_run
            SET status = 'failed', finished_at = now()
          WHERE id = $1 AND legal_entity_id = $2 AND status = 'running'`,
        [runId, entityId],
      );
      onCommit(tx, () => publishEvent({
        kind: "billing_run_progress",
        run_id: runId,
        done: 0,
        total: candidates.length,
        status: "failed",
      }));
      computeFailed = true;
      computeError = error;
      return existingExecution(runId, runId);
    }
  }).catch(async (error: unknown) => {
    // The refusal's audit row is written after the rollback, so it outlives it.
    if (classificationRefusal) {
      await writeBillingClassificationRefusalAudit(runId, context, classificationRefusal);
    }
    throw error;
  });
  if (computeFailed) throw computeError;
  return result;
}

async function finishBillingRun(
  execution: BillingRunExecution,
  context: BillingWriteContext,
): Promise<BillingRunCreateResponse> {
  if (execution.trace === null) return execution.response;

  let detection;
  try {
    // The detector is deliberately after the run transaction commits: the run's
    // contract-period advisory locks are then released before its per-record
    // correction locks are taken, so the two lock families cannot deadlock.
    detection = await createCorrectionDetector().detect(
      { ...context, legalEntityId: execution.legalEntityId } as WriteContext,
      { attendanceRecordIds: execution.detectorRecordIds },
    );
  } catch (error) {
    await markBillingRunFailed(execution.response.run_id, execution.legalEntityId);
    publishEvent({
      kind: 'billing_run_progress',
      run_id: execution.response.run_id,
      done: 0,
      total: execution.totalRecords,
      status: 'failed',
    });
    throw error;
  }

  const finalTraceId = newTraceId();
  const producedValue = {
    ...execution.trace.producedValue,
    correction_detection: detection,
  };
  const steps: ResolutionTraceStep[] = [
    ...execution.trace.steps,
    {
      kind: 'formula',
      label: 'correction detector result',
      from: 'billing_line.status=invoiced (R-27)',
      value: JSON.stringify({
        correction_ids: detection.correction_ids,
        blocked_count: detection.blocked_count,
        skipped_count: detection.skipped_count,
      }),
      unit: 'records',
    },
  ];
  await withTransaction(async (tx) => {
    await insertTrace(
      tx,
      finalTraceId,
      execution.trace!.subject,
      producedValue,
      steps,
      execution.trace!.ruleSetId,
      execution.trace!.ruleSetVersion,
    );
    await tx.query(
      `UPDATE billing_run
          SET trace_id = $2
        WHERE id = $1 AND legal_entity_id = $3 AND status = 'complete'`,
      [execution.response.run_id, finalTraceId, execution.legalEntityId],
    );
  });
  publishEvent({
    kind: 'billing_run_progress',
    run_id: execution.response.run_id,
    done: execution.totalRecords,
    total: execution.totalRecords,
    status: 'completed',
  });
  return execution.response;
}

async function markBillingRunFailed(runId: string, legalEntityId?: string): Promise<void> {
  await appPool().query(
    `UPDATE billing_run
        SET status = 'failed', finished_at = now()
      WHERE id = $1
        AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())
        AND status IN ('running', 'complete')`,
    [runId, legalEntityId ?? null],
  );
}

function contextForRun(context: ScopeContext | WriteContext): BillingWriteContext {
  return context as BillingWriteContext;
}

export function createBillingRunService(): BillingRunService {
  return {
    async start(input, context) {
      const actorId = (context as WriteContext).actorId ?? "system";
      const runId = newId();
      try {
        const execution = await runInsideTransaction({
          request: input,
          context: contextForRun(context),
          actorId,
          runId,
          computeExisting: false,
        });
        return await finishBillingRun(execution, contextForRun(context));
      } catch (error) {
        await markBillingRunFailed(runId, contextForRun(context).legalEntityId);
        throw error;
      }
    },

    async get(context, runId): Promise<BillingRunResponse> {
      const query = scoped(
        {
          text: `SELECT id, legal_entity_id, scope_kind, scope_ref, period, input_snapshot, status,
                  counts, job_id, trace_id, started_at, finished_at, created_by
           FROM billing_run
           WHERE id = $1`,
          values: [runId],
        },
        context,
        { legal_entity: "billing_run.legal_entity_id" },
      );
      const result = await appPool().query<RunRow>(query.text, query.values);
      const row = result.rows[0];
      if (!row) throw new NotFoundException("billing run not found");
      const storedCounts = row.counts && typeof row.counts === 'object'
        ? row.counts as Record<string, unknown>
        : {}
      const counts = billingRunCountsSchema.parse({
        records: 0,
        lines_by_hour_class: {},
        held: 0,
        no_rate: 0,
        approval_incomplete: 0,
        approval_incomplete_by_reason: {},
        approval_no_chain_departments: [],
        ...storedCounts,
      });
      return billingRunResponseSchema.parse({
        run_id: row.id,
        status: apiStatus(row.status),
        period: row.period,
        scope: responseScope(row.scope_kind, row.scope_ref),
        counts,
        job_id: row.job_id ?? row.id,
        trace_id: row.trace_id,
      });
    },
  };
}

export async function runBillingJob(data: { runId: string; request: BillingRunCreateRequest; context: BillingWriteContext }): Promise<void> {
  // Copied from payroll's `api/src/money/payroll/run/job.ts:27-46`: its handler calls the SAME
  // compute path as the synchronous route and its register function owns queue/worker setup.
  // `registerBillingRunJob()` is the billing async registration; the route remains awaitable
  // for the test/application path while a queued worker can finish a row it already claimed.
  try {
    const execution = await runInsideTransaction({
      request: data.request,
      context: data.context,
      actorId: data.context.actorId ?? 'system',
      runId: data.runId,
      computeExisting: true,
    });
    await finishBillingRun(execution, data.context);
  } catch (error) {
    await markBillingRunFailed(data.runId, data.context.legalEntityId);
    throw error;
  }
}

export {
  asPricingContext,
  insertBillingLine,
  payrollTraceStep,
};
