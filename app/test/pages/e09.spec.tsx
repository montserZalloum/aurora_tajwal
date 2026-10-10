/**
 * E-9 contract test: docs/phases/phase-8-reporting-migration/spec.md §5 and gate.md:28,38;
 * P8-RULINGS.md R-6/R-9/A-6/A-7/A-10/A-15. PD-164, P8-T16. Golden batch values are
 * synthetic. The page currently imports @tajwal/seed-data instead of reading these API
 * contracts, so the fetch-flow cases are red until the P8-T16 wiring lands.
 */
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  authMeResponseSchema,
  migrationControlTotalRowSchema,
  openingBalanceBatchRowSchema,
  openingBalanceBatchesResponseSchema,
  openingBalanceBatchDetailResponseSchema,
  openingBalancePasteRequestSchema,
  openingBalancePasteDiffResponseSchema,
  applyOpeningBalancePasteResponseSchema,
  applyOpeningBalancePasteRequestSchema,
  explainControlTotalResponseSchema,
  postOpeningBalanceBatchResponseSchema,
  openingBalancePlanRowSchema,
  openingBalanceReconciliationResponseSchema,
  createOpeningBalanceBatchRequestSchema,
  overrideListResponseSchema,
  overrideListQuerySchema,
  payrollOverrideRowSchema,
  verifyOpeningBalancePlanRequestSchema,
  explainControlTotalRequestSchema,
  closeOpeningBalanceBatchRequestSchema,
  supplyControlTotalsRequestSchema,
  voidOpeningBalancePlanRequestSchema,
  voidOverrideSchema,
  reportRunEnqueueRequestSchema,
  reportRunRowSchema,
  openingBalancePlanCreateSchema,
  standingOverrideMigrationRequestSchema,
  approveStandingOverrideMigrationRequestSchema,
} from '@tajwal/contracts'
import E09OpeningBalances from '../../src/pages/employee/E09OpeningBalances'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

const BATCH_ID = 'SYNTHETIC-P8-E09-BATCH'
const EXPORT_RUN_ID = 'SYNTHETIC-P8-E09-RUN'
const PERSON_ID = 'SYNTHETIC-P8-E09-PERSON'
const ENTERER_ID = 'SYNTHETIC-P8-E09-ENTERER'
const PLAN_KINDS = [
  'advance_plan', 'withheld_unvouchered', 'suspense', 'leave_balance',
  'ss_registered_wage', 'hire_date', 'in_flight_transfer', 'open_review_item',
] as const
const CONTROL_KEYS = [
  'advances_total', 'advances_outstanding_total', 'advances_withheld_total',
  'withheld_unvouchered_total', 'suspense_held_total', 'leave_liability_days:leave-type-annual-id',
  'ss_registered_wage_total', 'hire_date_verified_count', 'persons_in_batch_count',
  'in_flight_transfer_count', 'open_review_item_count',
] as const
const KIND_LABELS: Record<(typeof PLAN_KINDS)[number], string> = {
  advance_plan: 'خطط السلف',
  withheld_unvouchered: 'سلم لم توزع',
  suspense: 'الأمانات',
  leave_balance: 'أرصدة الإجازات',
  ss_registered_wage: 'أجر الضمان المسجّل',
  hire_date: 'تاريخ التعيين',
  in_flight_transfer: 'التحويلات قيد الحركة',
  open_review_item: 'بنود المراجعة المفتوحة',
}
const CONTROL_LABELS: Record<(typeof CONTROL_KEYS)[number], string> = {
  advances_total: 'إجمالي السلف الافتتاحية',
  advances_outstanding_total: 'رصيد السلف المتبقي',
  advances_withheld_total: 'الأقساط المرحّلة قبل القطع',
  withheld_unvouchered_total: 'سلم لم توزع',
  suspense_held_total: 'الأمانات الموقوفة',
  'leave_liability_days:leave-type-annual-id': 'أيام الإجازة السنوية',
  ss_registered_wage_total: 'أجر الضمان المسجّل',
  hire_date_verified_count: 'تواريخ التعيين المثبتة',
  persons_in_batch_count: 'الأشخاص في الدفعة',
  in_flight_transfer_count: 'التحويلات قيد الحركة',
  open_review_item_count: 'بنود المراجعة المفتوحة',
}

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const E9 = screenDef('E-9')
const when = '2026-09-01T00:00:00.000Z'

/** `/reason-codes?domain=migration` — the ids the UI sends, never the codes. */
const REASON_CODE_ROWS = [
  { id: 'seedId-mig-control-explained', domain: 'migration', system_key: 'migration.control_explained', name_ar: 'تفسير فرق مطابقة', name_en: null, requires_note: true, requires_approval: false, created_at: when, retired_at: null },
  { id: 'seedId-mig-exempt', domain: 'migration', system_key: 'migration.exempt', name_ar: 'قائمة إعفاء', name_en: null, requires_note: true, requires_approval: false, created_at: when, retired_at: null },
  { id: 'seedId-mig-hold', domain: 'migration', system_key: 'migration.hold', name_ar: 'إيقاف صرف', name_en: null, requires_note: true, requires_approval: false, created_at: when, retired_at: null },
  { id: 'seedId-mig-unexplained', domain: 'migration', system_key: 'migration.unexplained', name_ar: 'بلا سبب موثّق', name_en: null, requires_note: true, requires_approval: false, created_at: when, retired_at: null },
] as const

/** The 422 a strict body parse produces, in the envelope the app reads. */
function unprocessable(route: string): Response {
  return new Response(JSON.stringify({
    code: 'ValidationFailed', message_ar: 'بيانات الطلب غير صالحة', message_en: `invalid body for ${route}`, details: {}, trace_id: 'synthetic',
  }), { status: 422, headers: { 'content-type': 'application/json' } })
}

/** A domain-error envelope the app turns into Arabic by its code. */
function errorResponse(status: number, code: string, messageAr: string, details: Record<string, unknown> = {}): Response {
  return new Response(JSON.stringify({
    code, message_ar: messageAr, message_en: code, details, trace_id: 'synthetic',
  }), { status, headers: { 'content-type': 'application/json' } })
}

/** Every row stub is parsed by the contract that the app and API share. */
function contractPayloads() {
  const batch = openingBalanceBatchRowSchema.parse({
    id: BATCH_ID,
    legal_entity_id: 'SYNTHETIC-LEGAL-ENTITY',
    as_of_date: '2026-09-01',
    label_ar: 'دفعة ترحيل اصطناعية — E-9',
    status: 'entering',
    opened_by: ENTERER_ID,
    opened_at: when,
    closed_by: null,
    closed_at: null,
    customer_control_sheet_key: 'synthetic/e09/control-totals.xlsx',
    control_source: 'customer',
    notes: 'Synthetic E-9 page test; no client data.',
  })
  const plans = PLAN_KINDS.map((kind, index) => openingBalancePlanRowSchema.parse({
    id: `SYNTHETIC-P8-E09-PLAN-${index + 1}`,
    batch_id: BATCH_ID,
    legal_entity_id: batch.legal_entity_id,
    person_id: PERSON_ID,
    employment_contract_id: 'SYNTHETIC-P8-E09-CONTRACT',
    kind,
    status: kind === 'hire_date' || kind === 'withheld_unvouchered' ? 'entered' : 'verified',
    amount: kind === 'advance_plan' ? '1000.0000' : kind === 'suspense' ? '568.33' : null,
    days: kind === 'leave_balance' ? '6.00' : null,
    leave_type_id: kind === 'leave_balance' ? 'SYNTHETIC-ANNUAL' : null,
    contract_year_anchor: kind === 'leave_balance' ? '2026-01-01' : null,
    expires_on: null,
    voucher_no: kind === 'advance_plan' ? 'SYN-E09-1000' : null,
    voucher_date: kind === 'advance_plan' ? '2026-08-01' : null,
    disbursed_channel: kind === 'advance_plan' ? 'bank' : null,
    installments_total: kind === 'advance_plan' ? 3 : null,
    installments_posted: kind === 'advance_plan' ? 1 : null,
    ...(kind === 'advance_plan' ? {
      installments: [
        { sequence: 1, due_period: '2026-08', amount: '333.3334', state: 'posted_before_cutover' as const, posted_reference: 'SYNTHETIC-P8-E09-POSTED-1' },
        { sequence: 2, due_period: '2026-09', amount: '333.3333', state: 'scheduled' as const, posted_reference: null },
        { sequence: 3, due_period: '2026-10', amount: '333.3333', state: 'scheduled' as const, posted_reference: null },
      ],
    } : {}),
    hold_reason_code_id: kind === 'suspense' ? 'SYNTHETIC-MIG-HOLD' : null,
    held_since: kind === 'suspense' ? '2026-08-01' : null,
    ss_enrolled: kind === 'ss_registered_wage' ? true : null,
    ss_number: kind === 'ss_registered_wage' ? 'SYN-SS-E09' : null,
    ss_enrolled_from: kind === 'ss_registered_wage' ? '2022-01-01' : null,
    hire_date: kind === 'hire_date' ? '2019-03-01' : null,
    transfer_from_ref: null,
    transfer_to_ref: null,
    transfer_kind: null,
    transfer_seconds: null,
    review_kind: null,
    review_subject_ref: null,
    source_ref: `SYNTHETIC/E09/${kind}/A${index + 2}`,
    note: 'Synthetic E-9 contract fixture.',
    entered_by: kind === 'withheld_unvouchered' ? 'SYNTHETIC-P8-E09-OTHER-ENTERER' : ENTERER_ID,
    entered_at: when,
    verified_by: kind === 'hire_date' || kind === 'withheld_unvouchered' ? null : 'SYNTHETIC-P8-E09-VERIFIER',
    verified_at: kind === 'hire_date' || kind === 'withheld_unvouchered' ? null : when,
    posted_at: null,
    posted_ref: null,
    void_reason_code_id: null,
    voided_by: null,
    voided_at: null,
    superseded_by_plan_id: null,
  }))
  const controlRows = CONTROL_KEYS.map((key, index) => migrationControlTotalRowSchema.parse({
    id: `SYNTHETIC-P8-E09-CONTROL-${index + 1}`,
    batch_id: BATCH_ID,
    legal_entity_id: batch.legal_entity_id,
    key,
    label_ar: CONTROL_LABELS[key],
    unit: key.startsWith('leave_liability_days:') ? 'days' : key.endsWith('_count') ? 'count' : 'money',
    control_value: key === 'advances_outstanding_total' ? '666.6667' : '0.0000',
    supplied_by: 'Synthetic E-9 workbook',
    supplied_at: when,
    source_document_key: `synthetic/e09/control-totals/${key}.xlsx`,
    system_value: key === 'advances_outstanding_total' ? '656.6667' : '0.0000',
    live_value: null,
    difference: key === 'advances_outstanding_total' ? '-10.0000' : '0.0000',
    computed_at: when,
    status: key === 'advances_outstanding_total' ? 'mismatch' : 'match',
    explained_by: null,
    explanation_reason_code_id: null,
    explanation_note: null,
    explained_at: null,
  }))
  const pasteDiff = openingBalancePasteDiffResponseSchema.parse({
    diff_id: 'SYNTHETIC-P8-E09-DIFF',
    mapping: {
      A: { field: 'job_number', unit: 'identifier' },
      B: { field: 'amount', unit: 'JOD' },
      C: { field: 'voucher_no', unit: 'text' },
    },
    rows: [
      { row_number: 2, person: { person_id: PERSON_ID, job_number: 'SYN-82001', name_ar: 'موظف اصطناعي' }, values: { amount: { value: '1000.0000', unit: 'JOD' }, voucher_no: { value: 'SYN-E09-1000', unit: 'text' }, disbursed_channel: { value: 'bank', unit: 'money' } }, warnings: [], errors: [] },
      {
        row_number: 3,
        person: { person_id: PERSON_ID, job_number: 'SYN-82002', name_ar: 'موظف اصطناعي ثانٍ' },
        values: { amount: { value: '200.0000', unit: 'JOD' } },
        warnings: ['person name does not match job number 82002; person was resolved by job number'],
        errors: ['G3: malformed voucher date 19-4--2026.'],
        warning_codes: [{ code: 'PASTE_NAME_MISMATCH' }],
        error_codes: [{ code: 'PASTE_PARSE_ERROR', params: { cell: 'G3' } }],
      },
    ],
    computed_totals: { amount: { value: '1200.0000', unit: 'JOD' } },
    unattributed_totals: {},
    sheet_totals_ignored: [{
      row_number: 4,
      label_columns: ['A'],
      raw_text: 'إجمالي الورقة',
      totals: { amount: { value: '1150.0000', unit: 'JOD' } },
      errors: [],
    }],
  })
  const overrides = overrideListResponseSchema.parse({
    rows: [
      {
        id: 'SYNTHETIC-P8-E09-OVERRIDE',
        subject_ref: { person_id: PERSON_ID, employment_contract_id: 'SYNTHETIC-P8-E09-CONTRACT', migration: { kind: 'unexplained' } },
        status: 'applied',
        proposed_by: ENTERER_ID,
        approved_by: 'SYNTHETIC-P8-E09-VERIFIER',
        proposed_by_display_name: 'مدخل اصطناعي',
        approved_by_display_name: 'مراجع اصطناعي',
        applied_value: '45.0000',
        money_effect: '5.0000',
      },
      {
        id: 'SYNTHETIC-P8-E09-EXPLAINED-OVERRIDE',
        subject_ref: { person_id: PERSON_ID, employment_contract_id: 'SYNTHETIC-P8-E09-CONTRACT', migration: { kind: 'control_explained' } },
        status: 'applied',
        proposed_by: ENTERER_ID,
        approved_by: 'SYNTHETIC-P8-E09-VERIFIER',
        proposed_by_display_name: 'مدخل اصطناعي',
        approved_by_display_name: 'مراجع اصطناعي',
        applied_value: '40.0000',
        money_effect: null,
      },
      {
        id: 'SYNTHETIC-P8-E09-PROPOSED-OVERRIDE',
        subject_ref: { person_id: PERSON_ID, employment_contract_id: 'SYNTHETIC-P8-E09-CONTRACT', migration: { kind: 'personal_rate' } },
        status: 'proposed',
        proposed_by: ENTERER_ID,
        approved_by: null,
        proposed_by_display_name: 'مدخل اصطناعي',
        applied_value: '46.0000',
        money_effect: '6.0000',
      },
      {
        // A migrated row another hand proposed; the panel's approve names its migration id (W2-1).
        id: 'SYNTHETIC-P8-E09-APPROVABLE-OVERRIDE',
        subject_ref: { person_id: PERSON_ID, employment_contract_id: 'SYNTHETIC-P8-E09-CONTRACT', migration: { kind: 'hold' } },
        status: 'proposed',
        proposed_by: 'SYNTHETIC-P8-E09-OTHER-PROPOSER',
        approved_by: null,
        proposed_by_display_name: 'مُدخِل آخر',
        applied_value: '44.0000',
        money_effect: '4.0000',
        migration_id: 'SYNTHETIC-P8-E09-MIGRATION',
      },
    ],
    total_row_count: 4,
    totals: {},
  })
  const reconciliation = openingBalanceReconciliationResponseSchema.parse({
    control_totals: controlRows,
    required_keys: CONTROL_KEYS.map((key) => ({
      key,
      label_ar: CONTROL_LABELS[key],
      unit: key.startsWith('leave_liability_days:') ? 'days' : key.endsWith('_count') ? 'count' : 'money',
    })),
    kind_counts: Object.fromEntries(PLAN_KINDS.map((kind) => [kind, 1])),
    plan_count: PLAN_KINDS.length,
    mismatch_count: 1,
    pending_verification_count: 2,
  })
  return {
    batch,
    batches: openingBalanceBatchesResponseSchema.parse({ rows: [batch], total_row_count: 1 }),
    plans,
    controls: controlRows,
    reconciliation,
    pasteDiff,
    overrides,
  }
}

const DEFAULT_PERMISSIONS = [
  'payroll.opening_balance.manage', 'payroll.opening_balance.verify',
  'payroll.opening_balance.explain', 'payroll.opening_balance.post',
  'payroll.opening_balance.internal_close', 'audit.override.migrate',
  'audit.override.approve', 'payroll.override.apply', 'payroll.override.read',
  'reporting.report.run',
]

type StubOptions = {
  permissions?: string[]
  /** 409 SameActor from the verify route, shown in Arabic. */
  verifySameActor?: boolean
  /** 409 ReconciliationIncomplete listing this control key at post. */
  postReconciliationKey?: string
  /** The Arabic label of `postReconciliationKey` when it has no stored control row. */
  postReconciliationLabel?: string
  /** 409 OpeningBatchPosted from the reconcile action, shown in Arabic. */
  reconcileError?: boolean
  /** 409 ReconciliationIncomplete whose only key is `reconciliation_not_complete`. */
  postNotComplete?: boolean
  /** 409 OpeningBalanceAfterClose from the plan-entry route (§3.8). */
  closedPeriodPlan?: boolean
  /** No batches yet — the batch-open form is shown. */
  emptyBatches?: boolean
}

function installFetchStub(options: StubOptions = {}) {
  const payload = contractPayloads()
  if (options.postReconciliationKey) {
    // A required key with NO stored control row: the post error must name its server label.
    const unit: 'money' | 'days' | 'count' = options.postReconciliationKey.startsWith('leave_liability_days:')
      ? 'days' : options.postReconciliationKey.endsWith('_count') ? 'count' : 'money'
    payload.reconciliation.required_keys.push({
      key: options.postReconciliationKey,
      label_ar: options.postReconciliationLabel ?? 'بند مطابقة بلا صف مخزَّن',
      unit,
    })
  }
  let status = payload.batch.status
  const requests: Array<{ path: string; method: string; body: unknown }> = []
  const fetchStub = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    const method = init?.method?.toUpperCase() ?? 'GET'
    const path = url.pathname
    const sentBody = init?.body === undefined ? undefined : JSON.parse(String(init.body)) as unknown
    requests.push({ path, method, body: sentBody })
    let body: unknown = { rows: [], total_row_count: 0 }
    if (path.endsWith('/auth/me') && method === 'GET') body = authMeResponseSchema.parse({
      user: { id: ENTERER_ID, login: 'synthetic-enterer', display_name: 'مدخل اصطناعي' },
      realm: 'staff',
      roles: ['payroll_accountant'],
      permissions: options.permissions ?? DEFAULT_PERMISSIONS,
      scopes: [{ kind: 'legal_entity', ref: 'SYNTHETIC-LEGAL-ENTITY' }],
      field_visibility: {},
    })
    else if (path.endsWith('/reason-codes') && method === 'GET') body = { rows: REASON_CODE_ROWS, total_row_count: REASON_CODE_ROWS.length, totals: {} }
    else if (path.endsWith('/report-runs') && method === 'POST') {
      if (!reportRunEnqueueRequestSchema.safeParse(sentBody).success) return unprocessable('/report-runs')
      body = { run_id: EXPORT_RUN_ID }
    }
    else if (path.includes('/report-runs/') && method === 'GET') {
      body = reportRunRowSchema.parse({
        id: EXPORT_RUN_ID, template_id: 'SYNTHETIC-P8-E09-TEMPLATE', template_version: 1,
        legal_entity_id: 'SYNTHETIC-LEGAL-ENTITY', requested_by: ENTERER_ID, trigger: 'manual',
        schedule_id: null, period_ref: null, params: { batch_id: BATCH_ID }, scope_snapshot: {},
        queued_at: when, started_at: when, finished_at: when, status: 'succeeded',
        requested_exports: ['pdf', 'xlsx'], row_count: 0, totals: null, kpis: {}, error: null,
        export_keys: { pdf: 'synthetic/reconciliation.pdf', xlsx: 'synthetic/reconciliation.xlsx' },
        export_errors: {}, trace_id: 'synthetic',
      })
    }
    else if (path.endsWith('/opening-balances/batches') && method === 'GET') {
      body = options.emptyBatches
        ? openingBalanceBatchesResponseSchema.parse({ rows: [], total_row_count: 0 })
        : payload.batches
    }
    else if (path.endsWith('/opening-balances/batches') && method === 'POST') {
      if (!createOpeningBalanceBatchRequestSchema.safeParse(sentBody).success) return unprocessable('/opening-balances/batches')
      body = openingBalanceBatchRowSchema.parse({ ...payload.batch, status: 'open' })
    }
    else if (path.endsWith(`/opening-balances/batches/${BATCH_ID}`) && method === 'GET') body = openingBalanceBatchDetailResponseSchema.parse({
      batch: openingBalanceBatchRowSchema.parse({ ...payload.batch, status }),
      plans: payload.plans,
      control_totals: payload.controls,
    })
    else if (path.endsWith(`/opening-balances/batches/${BATCH_ID}/reconciliation`) && method === 'GET') body = payload.reconciliation
    else if (path.endsWith('/persons') && method === 'GET') body = { rows: [{ id: PERSON_ID, master_job_number: 'SYN-82001', name_ar: 'موظف اصطناعي', status: 'active', sites: [], attendance_types: [], tags: [], merged: false }], total_row_count: 1 }
    else if (path.endsWith('/plans') && method === 'POST') {
      if (!openingBalancePlanCreateSchema.safeParse(sentBody).success) return unprocessable('/plans')
      if (options.closedPeriodPlan) return errorResponse(409, 'OpeningBalanceAfterClose', 'الفترة المحاسبية 2026-09 مقفلة', { period_id: 'SYNTHETIC-PERIOD', year_month: '2026-09', status: 'closed' })
      body = openingBalancePlanRowSchema.parse({ ...payload.plans[0], status: 'entered' })
    }
    else if (path.includes('/plans/') && method === 'PUT') {
      const parsed = openingBalancePlanCreateSchema.safeParse(sentBody)
      if (!parsed.success) {
        const sumIssue = parsed.error.issues.some((issue) => issue.path[0] === 'installments' && issue.message.includes('sum'))
        if (sumIssue) return errorResponse(422, 'InstallmentsDoNotSum', 'تم رفض مجموع الأقساط من الخادم')
        return unprocessable('/plans/{id}')
      }
      body = openingBalancePlanRowSchema.parse({ ...payload.plans[0], status: 'entered' })
    }
    else if (path.includes('/plans/') && path.endsWith('/void') && method === 'POST') {
      if (!voidOpeningBalancePlanRequestSchema.safeParse(sentBody).success) return unprocessable('/plans/{id}/void')
      body = openingBalancePlanRowSchema.parse({ ...payload.plans[0], status: 'void' })
    }
    else if (path.includes('/plans') && method === 'GET') body = payload.plans
    else if (path.includes('/control-totals') && method === 'GET') body = payload.controls
    else if (path.endsWith('/paste') && method === 'POST') {
      if (!openingBalancePasteRequestSchema.safeParse(sentBody).success) return unprocessable('/paste')
      body = openingBalancePasteDiffResponseSchema.parse(payload.pasteDiff)
    }
    else if (path.endsWith('/apply') && method === 'POST') {
      if (!applyOpeningBalancePasteRequestSchema.safeParse(sentBody ?? {}).success) return unprocessable('/apply')
      body = applyOpeningBalancePasteResponseSchema.parse({ applied_plan_count: 1, skipped: [] })
    }
    else if (path.endsWith('/verify') && method === 'POST') {
      if (!verifyOpeningBalancePlanRequestSchema.safeParse(sentBody ?? {}).success) return unprocessable('/verify')
      if (options.verifySameActor) return errorResponse(409, 'SameActor', 'لا يمكن لمن أَدخل الخطة أن يتحقق منها')
      const planId = path.split('/').at(-2)
      const target = payload.plans.find((plan) => plan.id === planId) ?? payload.plans[0]
      if (!target) throw new Error('synthetic E-9 verify response row is missing')
      body = openingBalancePlanRowSchema.parse({ ...target, status: 'verified', verified_by: 'SYNTHETIC-P8-E09-VERIFIER', verified_at: when })
    }
    else if (path.endsWith('/control-totals') && method === 'PUT') {
      if (!supplyControlTotalsRequestSchema.safeParse(sentBody).success) return unprocessable('/control-totals')
      body = payload.controls.map((row) => migrationControlTotalRowSchema.parse(row))
    }
    else if (path.endsWith('/reconcile') && method === 'POST') {
      if (options.reconcileError) return errorResponse(409, 'OpeningBatchPosted', 'رُحّلت دفعة الأرصدة الافتتاحية', { batch_id: BATCH_ID })
      body = payload.controls.map((row) => migrationControlTotalRowSchema.parse(row))
    }
    else if (path.endsWith('/explain') && method === 'POST') {
      if (!explainControlTotalRequestSchema.safeParse(sentBody).success) return unprocessable('/explain')
      body = explainControlTotalResponseSchema.parse({ ...payload.controls[1], status: 'explained', explained_by: ENTERER_ID, explanation_reason_code_id: 'seedId-mig-control-explained', explanation_note: 'Synthetic explanation.', explained_at: when })
    }
    else if (path.endsWith('/post') && method === 'POST') {
      if (!closeOpeningBalanceBatchRequestSchema.safeParse(sentBody ?? {}).success) return unprocessable('/post')
      if (options.postReconciliationKey) {
        return errorResponse(409, 'ReconciliationIncomplete', 'لا يمكن ترحيل الأرصدة — توجد مفاتيح مطابقة ناقصة أو غير محسومة', { keys: [options.postReconciliationKey] })
      }
      if (options.postNotComplete) {
        return errorResponse(409, 'ReconciliationIncomplete', 'لا يمكن ترحيل الأرصدة — توجد مفاتيح مطابقة ناقصة أو غير محسومة', { keys: ['reconciliation_not_complete'] })
      }
      status = 'posted'
      body = postOpeningBalanceBatchResponseSchema.parse({ batch_id: BATCH_ID, posted_plan_count: PLAN_KINDS.length })
    }
    else if (path.endsWith('/overrides/migrate') && method === 'POST') {
      if (!standingOverrideMigrationRequestSchema.safeParse(sentBody).success) return unprocessable('/overrides/migrate')
      body = { migration_id: 'SYNTHETIC-P8-E09-MIGRATION', created: 1, unexplained: 0, follow_ups: [] }
    }
    else if (path.includes('/overrides/migrate/') && path.endsWith('/approve') && method === 'POST') {
      if (!approveStandingOverrideMigrationRequestSchema.safeParse(sentBody).success) return unprocessable('/overrides/migrate/{id}/approve')
      body = { migration_id: 'SYNTHETIC-P8-E09-MIGRATION', approved: 1 }
    }
    else if (path.endsWith('/overrides') && method === 'GET') {
      if (!overrideListQuerySchema.safeParse(Object.fromEntries(url.searchParams)).success) return unprocessable('/overrides')
      body = payload.overrides
    }
    else if (path.includes('/overrides/') && path.endsWith('/void') && method === 'POST') {
      if (!voidOverrideSchema.safeParse(sentBody).success) return unprocessable('/overrides/void')
      body = payrollOverrideRowSchema.parse({ ...payload.overrides.rows[0], status: 'void' })
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  })
  vi.stubGlobal('fetch', fetchStub)
  return { fetchStub, requests }
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[E9.path]}>
        <E09OpeningBalances screen={E9} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('E-9 opening balances (P8-T16)', () => {
  it('loads the batch header, all eight per-kind cards, and the exact control-total set', async () => {
    const { fetchStub } = installFetchStub()
    renderPage()
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/opening-balances/batches')), 'P8-T16 must fetch the opening-balance batch from the API').toBe(true))
    // Rendering follows the fetch by at least a macrotask: wait for a rendered node, not the call.
    expect(await screen.findByText('دفعة ترحيل اصطناعية — E-9')).toBeInTheDocument()
    for (const label of Object.values(KIND_LABELS)) expect(screen.getAllByText(label).length).toBeGreaterThan(0)
    const accessibleRows = screen.getAllByRole('row')
    for (const label of Object.values(CONTROL_LABELS)) {
      expect(accessibleRows.some((row) => row.textContent?.includes(label))).toBe(true)
    }
    expect(screen.getByText('-10.0000')).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/±\s*0\.5/)
    const hireDateRow = screen.getAllByRole('row').find((row) => row.textContent?.includes('تاريخ التعيين') && row.querySelector('button'))
    expect(hireDateRow).toBeDefined()
    expect(within(hireDateRow as HTMLElement).getByRole('button', { name: /تحقق|verify/i })).toBeDisabled()
    const otherEntererRow = screen.getAllByRole('row').find((row) => row.textContent?.includes('سلم لم توزع') && row.querySelector('button'))
    expect(otherEntererRow).toBeDefined()
    expect(within(otherEntererRow as HTMLElement).getByRole('button', { name: /تحقق|verify/i })).toBeEnabled()
    expect(document.body.textContent).not.toContain('hire_date')
    expect(document.body.textContent).not.toContain('advances_outstanding_total')
    for (const key of [...PLAN_KINDS, ...CONTROL_KEYS]) expect(document.body.textContent).not.toContain(key)
    // W3-12 — the export enqueues a report run, polls it, then offers the two export links.
    fireEvent.click(screen.getByRole('button', { name: /تصدير التقرير/i }))
    const pdfLink = await screen.findByRole('link', { name: /pdf/i })
    const excelLink = screen.getByRole('link', { name: /excel/i })
    expect(pdfLink).toHaveAttribute('href', `/api/report-runs/${EXPORT_RUN_ID}/export/pdf`)
    expect(excelLink).toHaveAttribute('href', `/api/report-runs/${EXPORT_RUN_ID}/export/xlsx`)
    const enqueue = fetchStub.mock.calls.find(([url, init]) => String(url).endsWith('/report-runs') && (init as RequestInit | undefined)?.method === 'POST')
    expect(JSON.parse(String((enqueue?.[1] as RequestInit | undefined)?.body))).toMatchObject({
      key: 'opening_balance_reconciliation',
      params: { batch_id: BATCH_ID },
      exports: ['pdf', 'xlsx'],
    })
  })

  it('pastes, maps, diffs, applies, enforces four eyes, reconciles at zero tolerance, explains, posts and locks', async () => {
    const { fetchStub, requests } = installFetchStub()
    renderPage()
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/opening-balances/batches')), 'P8-T16 must fetch the opening-balance batch before paste').toBe(true))
    fireEvent.click(await screen.findByRole('button', { name: /لصق|paste/i }))
    const mapping = await screen.findByRole('dialog')
    expect(within(mapping).getByText(/job number|رقم الوظيفة/i)).toBeInTheDocument()
    expect(within(mapping).getByText(/JOD|دينار/i)).toBeInTheDocument()
    fireEvent.click(within(mapping).getByRole('button', { name: /معاينة|عرض الفروقات|diff/i }))
    // W3-10/item 5: the finding is Arabic by its stable CODE, carrying the cell reference —
    // never the server's English prose.
    expect(await screen.findByText(/تعذّر قراءة الخلية/)).toBeInTheDocument()
    expect(screen.getByText(/الاسم لا يطابق رقم الوظيفة/)).toBeInTheDocument()
    expect(screen.getByText(/G3/)).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('malformed')
    expect(document.body.textContent).not.toContain('Name differs')
    const diffDialog = screen.getByRole('dialog')
    const errorRow = within(diffDialog).getByText(/تعذّر قراءة الخلية/).closest('tr')
    const warningRow = within(diffDialog).getByText(/الاسم لا يطابق رقم الوظيفة/).closest('tr')
    expect(errorRow?.className).toMatch(/red/)
    expect(warningRow?.className).toMatch(/amber/)
    // The person column shows the server's name + job number (item 4), not a raw id.
    expect(within(diffDialog).getByText('موظف اصطناعي ثانٍ')).toBeInTheDocument()
    expect(within(diffDialog).getByText('SYN-82002')).toBeInTheDocument()
    expect(within(diffDialog).getByText('حوالة بنكية')).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/\bbank\b|\bmoney\b/)
    const valueRow = within(diffDialog).getByText(/1000\.0000/).closest('tr')
    expect(valueRow).not.toBeNull()
    expect((valueRow as HTMLElement).textContent).toContain('دينار')
    expect((valueRow as HTMLElement).textContent).not.toMatch(/\bJOD\b/)
    // Nothing is verifiable from an unapplied diff: the dialog offers apply, never verify.
    expect(within(diffDialog).queryByRole('button', { name: /تحقق|verify/i })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /تطبيق|apply/i }))
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/apply'))).toBe(true))
    expect(screen.getByText(/1200\.0000/)).toBeInTheDocument()
    expect(screen.getByText(/1150\.0000/)).toBeInTheDocument()
    expect(requests.some((request) => request.method === 'POST' && request.path.endsWith('/paste'))).toBe(true)
    expect(requests.some((request) => request.method === 'POST' && request.path.endsWith('/apply'))).toBe(true)
    // The apply body parses with the contract's own request schema.
    expect(applyOpeningBalancePasteRequestSchema.safeParse(requests.find((request) => request.path.endsWith('/apply'))?.body).success).toBe(true)
    // The paste body carries the server's own field/unit vocabulary, never a free-text unit.
    expect(requests.find((request) => request.method === 'POST' && request.path.endsWith('/paste'))?.body).toMatchObject({
      mapping: {
        A: { field: 'job_number', unit: 'identifier' },
        B: { field: 'amount', unit: 'JOD' },
        C: { field: 'voucher_no', unit: 'text' },
      },
    })
    fireEvent.click(screen.getByRole('button', { name: /مطابقة|reconcile/i }))
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/reconcile'))).toBe(true))
    expect(screen.getByText(/10\.0000/)).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/±\s*0?\.5/)
    fireEvent.click(screen.getByRole('row', { name: /رصيد السلف المتبقي/ }))
    expect(await screen.findByRole('dialog', { name: /شرح|explain/i })).toBeInTheDocument()
    // The reason code is chosen by ID from /reason-codes?domain=migration.
    fireEvent.change(screen.getByLabelText(/سبب|reason/i), { target: { value: 'seedId-mig-control-explained' } })
    fireEvent.change(screen.getByLabelText(/ملاحظة|note/i), { target: { value: 'Synthetic control-sheet explanation.' } })
    fireEvent.click(screen.getByRole('button', { name: /حفظ التفسير|explain/i }))
    fireEvent.click(screen.getByRole('button', { name: /ترحيل الدفعة|post/i }))
    const confirm = await screen.findByRole('dialog', { name: /تأكيد الترحيل|confirm post/i })
    for (const label of Object.values(KIND_LABELS)) {
      expect(within(confirm).getByText(new RegExp(`${label}[^\d]*1|1[^\d]*${label}`))).toBeInTheDocument()
    }
    // The post is a sensitive close: the reason is required and travels in the body.
    fireEvent.change(within(confirm).getByLabelText(/سبب|reason/i), { target: { value: 'Synthetic posting reason.' } })
    fireEvent.click(within(confirm).getByRole('button', { name: /تأكيد|post/i }))
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).endsWith('/post'))).toBe(true))
    expect(screen.getByText(/مقفل|locked/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /لصق|paste/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /ترحيل الدفعة|post/i })).toBeDisabled()
    for (const edit of screen.getAllByRole('button', { name: /تعديل|edit/i })) expect(edit).toBeDisabled()
    expect(requests.find((request) => request.path.endsWith('/explain') && request.method === 'POST')?.body).toMatchObject({ reason_code_id: 'seedId-mig-control-explained', note: 'Synthetic control-sheet explanation.' })
    expect(requests.find((request) => request.path.endsWith('/post') && request.method === 'POST')?.body).toMatchObject({ reason: 'Synthetic posting reason.' })
  })

  it('shows the migrated overrides panel and the MIG-UNEXPLAINED chase-list row', async () => {
    const { fetchStub, requests } = installFetchStub()
    renderPage()
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/opening-balances/batches'))).toBe(true))
    await screen.findByText('دفعة ترحيل اصطناعية — E-9')
    // item 5 — the query does NOT fire until the panel is opened.
    expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/overrides'))).toBe(false)
    fireEvent.click(await screen.findByRole('button', { name: /تجاوزات مرحّلة/ }))
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/overrides')), 'P8-T16 must fetch the migrated overrides for the A-10 panel').toBe(true))
    // W3-9 — the panel asks the SERVER for the migrated page; the query parses with
    // `overrideListQuerySchema` and carries `migrated=true` (never a client-side filter).
    const overridesUrl = new URL(String(fetchStub.mock.calls.find(([url]) => String(url).includes('/overrides'))?.[0]), 'http://localhost')
    expect(overrideListQuerySchema.safeParse(Object.fromEntries(overridesUrl.searchParams)).success).toBe(true)
    expect(overridesUrl.searchParams.get('migrated')).toBe('true')
    // The panel shows the migration kind's ARABIC label; the code is only on the test id.
    const unexplainedKind = await screen.findByTestId('e9-override-kind-unexplained')
    const unexplainedRow = unexplainedKind.closest('tr')
    expect(unexplainedRow).not.toBeNull()
    expect(screen.queryByText('MIG-UNEXPLAINED')).toBeNull()
    const proposedRow = screen.getByTestId('e9-override-kind-personal_rate').closest('tr')
    if (!proposedRow) throw new Error('synthetic proposed override row is missing')
    expect(within(proposedRow).getByRole('button', { name: /اعتماد|approve/i })).toBeDisabled()
    expect(screen.getByTestId('e9-override-kind-control_explained')).toBeInTheDocument()
    fireEvent.click(within(unexplainedRow as HTMLElement).getByRole('button', { name: /إبطال|void/i }))
    const voidDialog = await screen.findByRole('dialog', { name: /إبطال|void/i })
    fireEvent.change(within(voidDialog).getByLabelText(/السبب|reason code/i), { target: { value: 'seedId-mig-exempt' } })
    fireEvent.change(within(voidDialog).getByLabelText(/ملاحظة|note/i), { target: { value: 'Synthetic replacement reason differs from the new standing reason.' } })
    fireEvent.click(within(voidDialog).getByRole('button', { name: /حفظ|إبطال|void/i }))
    await waitFor(() => expect(requests.some((request) => request.method === 'POST' && request.path.endsWith('/void'))).toBe(true))
    expect(requests.find((request) => request.method === 'POST' && request.path.endsWith('/void'))?.body).toMatchObject({ reason_code_id: 'seedId-mig-exempt', note: 'Synthetic replacement reason differs from the new standing reason.' })
    expect(screen.getByRole('button', { name: /ترحيل صف|migrate one row/i })).toBeInTheDocument()
  })

  it('shows the verify refusal (SameActor) in Arabic by its domain code', async () => {
    const { fetchStub, requests } = installFetchStub({ verifySameActor: true })
    renderPage()
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/opening-balances/batches'))).toBe(true))
    const row = (await screen.findAllByRole('row')).find((entry) => entry.textContent?.includes('سلم لم توزع') && entry.querySelector('button'))
    if (!row) throw new Error('synthetic withheld plan row is missing')
    fireEvent.click(within(row).getByRole('button', { name: /تحقق|verify/i }))
    const dialog = await screen.findByRole('dialog', { name: /تحقق من الخطة/ })
    fireEvent.change(within(dialog).getByLabelText(/ملاحظة|note/i), { target: { value: 'Synthetic verify note.' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /تحقق|verify/i }))
    // The Arabic comes from the CODE, not from the server's English message.
    expect(await screen.findByText(/لا يمكن لمن أَدخل الخطة أن يتحقق منها/)).toBeInTheDocument()
    expect(requests.some((request) => request.method === 'POST' && request.path.endsWith('/verify') && (request.body as { note?: string }).note === 'Synthetic verify note.')).toBe(true)
    expect(document.body.textContent).not.toContain('SameActor')
  })

  it('refuses a post with ReconciliationIncomplete and names the Arabic control label', async () => {
    // The refused key has NO stored control row: its label can only come from the
    // reconciliation read's `required_keys`, never from a stored row (item 2).
    const { fetchStub } = installFetchStub({ postReconciliationKey: 'leave_liability_days:leave-type-sick-id', postReconciliationLabel: 'أيام الإجازة المرضية' })
    renderPage()
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/opening-balances/batches'))).toBe(true))
    fireEvent.click(await screen.findByRole('button', { name: /ترحيل الدفعة|post/i }))
    const confirm = await screen.findByRole('dialog', { name: /تأكيد الترحيل/ })
    fireEvent.change(within(confirm).getByLabelText(/سبب|reason/i), { target: { value: 'Synthetic posting reason.' } })
    fireEvent.click(within(confirm).getByRole('button', { name: /تأكيد|post/i }))
    expect(await screen.findByText(/لا يمكن الترحيل قبل مطابقة: أيام الإجازة المرضية/)).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('leave_liability_days:leave-type-sick-id')
  })

  it('shows the reconcile action refusal (opening batch posted) in Arabic', async () => {
    const { fetchStub, requests } = installFetchStub({ reconcileError: true })
    renderPage()
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/opening-balances/batches'))).toBe(true))
    await screen.findByText('دفعة ترحيل اصطناعية — E-9')
    fireEvent.click(screen.getByRole('button', { name: /مطابقة|reconcile/i }))
    await waitFor(() => expect(requests.some((request) => request.method === 'POST' && request.path.endsWith('/reconcile'))).toBe(true))
    // The reconcile action's OWN error is rendered (item 1), Arabic by code.
    expect(await screen.findByText(/الدفعة مُرحَّلة ومقفلة/)).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('OpeningBatchPosted')
  })

  it('says in Arabic that the batch is not reconciled yet, without naming the internal key', async () => {
    const { fetchStub } = installFetchStub({ postNotComplete: true })
    renderPage()
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/opening-balances/batches'))).toBe(true))
    fireEvent.click(await screen.findByRole('button', { name: /ترحيل الدفعة|post/i }))
    const confirm = await screen.findByRole('dialog', { name: /تأكيد الترحيل/ })
    fireEvent.change(within(confirm).getByLabelText(/سبب|reason/i), { target: { value: 'Synthetic posting reason.' } })
    fireEvent.click(within(confirm).getByRole('button', { name: /تأكيد|post/i }))
    expect(await screen.findByText(/لم تكتمل المطابقة بعد/)).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('reconciliation_not_complete')
  })

  it('hides the explain and post controls from a user who lacks those permissions', async () => {
    const { fetchStub } = installFetchStub({ permissions: ['payroll.opening_balance.manage'] })
    renderPage()
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/opening-balances/batches'))).toBe(true))
    await screen.findByText('دفعة ترحيل اصطناعية — E-9')
    expect(screen.queryByRole('button', { name: /ترحيل الدفعة|post/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /لصق|paste/i })).toBeInTheDocument()
    // item 5 — without `payroll.override.read` the panel toggle is hidden and never fetches.
    expect(screen.queryByRole('button', { name: /تجاوزات مرحّلة/ })).toBeNull()
    expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/overrides'))).toBe(false)
    const mismatchRow = screen.getByRole('row', { name: /رصيد السلف المتبقي/ })
    fireEvent.click(mismatchRow)
    expect(screen.queryByRole('dialog', { name: /شرح|explain/i })).toBeNull()
  })

  it('hides the post control from an internal_close-only holder on a customer-source batch (item 11)', async () => {
    const { fetchStub } = installFetchStub({ permissions: ['payroll.opening_balance.manage', 'payroll.opening_balance.internal_close'] })
    renderPage()
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/opening-balances/batches'))).toBe(true))
    await screen.findByText('دفعة ترحيل اصطناعية — E-9')
    // The service posts a customer-source batch under `payroll.opening_balance.post`
    // (opening-balance.service.ts:1844); an internal_close-only holder must not see the control.
    expect(screen.queryByRole('button', { name: /ترحيل الدفعة|post/i })).toBeNull()
  })

  it('refuses a plan for a person in a closed department and names the فروقات path (§3.8)', async () => {
    const { fetchStub, requests } = installFetchStub({ closedPeriodPlan: true })
    renderPage()
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/opening-balances/batches'))).toBe(true))
    await screen.findByText('دفعة ترحيل اصطناعية — E-9')
    fireEvent.click(screen.getByRole('button', { name: /إدخال خطة/ }))
    const form = await screen.findByRole('dialog', { name: /إدخال خطة/ })
    fireEvent.change(within(form).getByLabelText('النوع'), { target: { value: 'withheld_unvouchered' } })
    const personInput = within(form).getByPlaceholderText('اسم أو رقم وظيفي…')
    fireEvent.focus(personInput)
    fireEvent.change(personInput, { target: { value: 'موظف' } })
    fireEvent.click(await within(form).findByTestId('e9-plan-person-option'))
    fireEvent.change(within(form).getByLabelText('المبلغ'), { target: { value: '100.00' } })
    fireEvent.change(within(form).getByLabelText('المرجع'), { target: { value: 'SYN/E09/CLOSED' } })
    fireEvent.click(within(form).getByRole('button', { name: /إدخال الخطة/ }))
    // The refusal is Arabic and points at the فروقات path (R-8).
    expect(await screen.findByText(/مسار الفروقات/)).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('OpeningBalanceAfterClose')
    expect(requests.some((request) => request.method === 'POST' && request.path.endsWith('/plans') && (request.body as { kind?: string }).kind === 'withheld_unvouchered')).toBe(true)
  })

  it('supplies the batch\'s required control totals, each count key with its count unit (item 1)', async () => {
    const { fetchStub } = installFetchStub()
    renderPage()
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/opening-balances/batches'))).toBe(true))
    await screen.findByText('دفعة ترحيل اصطناعية — E-9')
    fireEvent.click(screen.getByRole('button', { name: /أرقام الضبط/ }))
    const dialog = await screen.findByTestId('e9-supply-dialog')
    // Built from the SERVER's required keys with the server's Arabic labels and units.
    for (const key of CONTROL_KEYS) {
      expect(within(dialog).getByLabelText(new RegExp(`${CONTROL_LABELS[key]} — رقم العميل`))).toBeInTheDocument()
    }
    // item 8 — an empty value or a missing source document blocks saving.
    const save = within(dialog).getByRole('button', { name: /حفظ الأرقام/ })
    const firstValue = within(dialog).getByLabelText(new RegExp(`${CONTROL_LABELS[CONTROL_KEYS[0]]} — رقم العميل`))
    const firstDocument = within(dialog).getByLabelText(new RegExp(`${CONTROL_LABELS[CONTROL_KEYS[0]]} — المستند المصدر`))
    expect(save).toBeEnabled()
    fireEvent.change(firstValue, { target: { value: '' } })
    expect(save).toBeDisabled()
    fireEvent.change(firstValue, { target: { value: '0.0000' } })
    expect(save).toBeEnabled()
    fireEvent.change(firstDocument, { target: { value: '' } })
    expect(save).toBeDisabled()
    fireEvent.change(firstDocument, { target: { value: 'synthetic/e09/control-totals/replaced.xlsx' } })
    expect(save).toBeEnabled()
    fireEvent.click(save)
    await waitFor(() => expect(fetchStub.mock.calls.some(([url, init]) => String(url).endsWith('/control-totals') && (init as RequestInit | undefined)?.method === 'PUT')).toBe(true))
    const putCall = fetchStub.mock.calls.find(([url, init]) => String(url).endsWith('/control-totals') && (init as RequestInit | undefined)?.method === 'PUT')
    const body = JSON.parse(String((putCall?.[1] as RequestInit | undefined)?.body)) as Array<{ key: string; unit: string; source_document_key?: string }>
    expect(supplyControlTotalsRequestSchema.safeParse(body).success).toBe(true)
    for (const row of body.filter((entry) => entry.key.endsWith('_count'))) expect(row.unit).toBe('count')
    for (const row of body) expect(row.source_document_key).toBeTruthy()
  })

  it('edits a verified plan and voids another, validating both bodies (item 12)', async () => {
    const { fetchStub, requests } = installFetchStub()
    renderPage()
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/opening-balances/batches'))).toBe(true))
    await screen.findByText('دفعة ترحيل اصطناعية — E-9')
    const advanceRow = (await screen.findAllByRole('row')).find((row) => row.textContent?.includes('خطط السلف') && row.querySelector('button'))
    if (!advanceRow) throw new Error('synthetic advance plan row is missing')
    fireEvent.click(within(advanceRow).getByRole('button', { name: /تعديل|edit/i }))
    const form = await screen.findByRole('dialog', { name: /تعديل خطة/ })
    expect(within(form).getByLabelText('مبلغ القسط 1')).toHaveValue('333.3334')
    expect(within(form).getByLabelText('مبلغ القسط 2')).toHaveValue('333.3333')
    fireEvent.change(within(form).getByLabelText('مبلغ القسط 1'), { target: { value: '343.3334' } })
    fireEvent.change(within(form).getByLabelText('مبلغ القسط 2'), { target: { value: '323.3333' } })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ التعديل/ }))
    await waitFor(() => expect(requests.some((request) => request.method === 'PUT' && request.path.includes('/plans/'))).toBe(true))
    const updateBody = requests.find((request) => request.method === 'PUT')?.body
    expect(openingBalancePlanCreateSchema.safeParse(updateBody).success).toBe(true)
    expect(updateBody).toMatchObject({
      amount: '1000.0000',
      installments: [
        { sequence: 1, due_period: '2026-08', amount: '343.3334', state: 'posted_before_cutover', posted_reference: 'SYNTHETIC-P8-E09-POSTED-1' },
        { sequence: 2, due_period: '2026-09', amount: '323.3333', state: 'scheduled', posted_reference: null },
        { sequence: 3, due_period: '2026-10', amount: '333.3333', state: 'scheduled', posted_reference: null },
      ],
    })

    const suspenseRow = (await screen.findAllByRole('row')).find((row) => row.textContent?.includes('الأمانات') && row.querySelector('button'))
    if (!suspenseRow) throw new Error('synthetic suspense plan row is missing')
    fireEvent.click(within(suspenseRow).getByRole('button', { name: /إلغاء/ }))
    const voidDialog = await screen.findByRole('dialog', { name: /إبطال الخطة/ })
    fireEvent.change(within(voidDialog).getByLabelText('السبب'), { target: { value: 'seedId-mig-hold' } })
    fireEvent.change(within(voidDialog).getByLabelText('ملاحظة'), { target: { value: 'Synthetic void reason.' } })
    fireEvent.click(within(voidDialog).getByRole('button', { name: /^إبطال$/ }))
    await waitFor(() => expect(requests.some((request) => request.method === 'POST' && request.path.includes('/plans/') && request.path.endsWith('/void'))).toBe(true))
    const voidCall = requests.find((request) => request.method === 'POST' && request.path.includes('/plans/') && request.path.endsWith('/void'))
    expect(voidOpeningBalancePlanRequestSchema.safeParse(voidCall?.body).success).toBe(true)
  })

  it('sends installment edits to the server and shows its sum rejection in Arabic', async () => {
    const { fetchStub, requests } = installFetchStub()
    renderPage()
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/opening-balances/batches'))).toBe(true))
    const advanceRow = (await screen.findAllByRole('row')).find((row) => row.textContent?.includes('خطط السلف') && row.querySelector('button'))
    if (!advanceRow) throw new Error('synthetic advance plan row is missing')
    fireEvent.click(within(advanceRow).getByRole('button', { name: /تعديل|edit/i }))
    const form = await screen.findByRole('dialog', { name: /تعديل خطة/ })
    fireEvent.change(within(form).getByLabelText('مبلغ القسط 1'), { target: { value: '350.0000' } })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ التعديل/ }))
    await waitFor(() => expect(requests.some((request) => request.method === 'PUT' && request.path.includes('/plans/'))).toBe(true))
    const update = requests.find((request) => request.method === 'PUT' && request.path.includes('/plans/'))
    expect(openingBalancePlanCreateSchema.safeParse(update?.body).success).toBe(false)
    expect((update?.body as { installments: Array<{ amount: string }> }).installments[0]?.amount).toBe('350.0000')
    expect(await screen.findByText('مجموع الأقساط لا يساوي مبلغ السلفة تماماً.')).toBeInTheDocument()
  })

  it('opens the entity\'s first batch, validating the open body (item 12)', async () => {
    const { fetchStub, requests } = installFetchStub({ emptyBatches: true })
    renderPage()
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/opening-balances/batches'))).toBe(true))
    const openButton = await screen.findByRole('button', { name: /فتح الدفعة/ })
    fireEvent.click(openButton)
    await waitFor(() => expect(requests.some((request) => request.method === 'POST' && request.path.endsWith('/opening-balances/batches'))).toBe(true))
    const openCall = requests.find((request) => request.method === 'POST' && request.path.endsWith('/opening-balances/batches'))
    expect(createOpeningBalanceBatchRequestSchema.safeParse(openCall?.body).success).toBe(true)
  })

  it('migrates one override row and approves it by the second hand, validating both bodies (item 12)', async () => {
    const { fetchStub, requests } = installFetchStub()
    renderPage()
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/opening-balances/batches'))).toBe(true))
    fireEvent.click(await screen.findByRole('button', { name: /تجاوزات مرحّلة/ }))
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/overrides'))).toBe(true))
    fireEvent.click(await screen.findByRole('button', { name: /ترحيل صف/ }))
    const dialog = await screen.findByRole('dialog', { name: /ترحيل صف تجاوز/ })
    const personInput = within(dialog).getByPlaceholderText('اسم أو رقم وظيفي…')
    fireEvent.focus(personInput)
    fireEvent.change(personInput, { target: { value: 'موظف' } })
    fireEvent.click(await within(dialog).findByTestId('person-picker-option'))
    fireEvent.change(within(dialog).getByLabelText('القيمة المحتسبة'), { target: { value: '1.0000' } })
    fireEvent.change(within(dialog).getByLabelText('القيمة المطبَّقة'), { target: { value: '2.0000' } })
    fireEvent.change(within(dialog).getByLabelText('المرجع (ملف/ورقة/خلية)'), { target: { value: 'SYNTHETIC/REGISTER/ROW!B7' } })
    fireEvent.change(within(dialog).getByLabelText('سبب الترحيل'), { target: { value: 'Synthetic migration reason.' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /ترحيل الصف/ }))
    await waitFor(() => expect(requests.some((request) => request.method === 'POST' && request.path.endsWith('/overrides/migrate'))).toBe(true))
    const migrateBody = requests.find((request) => request.path.endsWith('/overrides/migrate'))?.body as { rows?: Array<{ source_ref?: string }> }
    expect(standingOverrideMigrationRequestSchema.safeParse(migrateBody).success).toBe(true)
    // item 7 — the source_ref is the register row the user typed, not an invented MIG/ROW/….
    expect(migrateBody.rows?.[0]?.source_ref).toBe('SYNTHETIC/REGISTER/ROW!B7')

    const approvable = (await screen.findAllByRole('row')).find((row) => row.querySelector('[data-testid="e9-override-kind-hold"]'))
    if (!approvable) throw new Error('synthetic approvable migrated override row is missing')
    fireEvent.click(within(approvable).getByRole('button', { name: /اعتماد|approve/i }))
    const approveDialog = await screen.findByRole('dialog', { name: /اعتماد ترحيل التجاوز/ })
    fireEvent.change(within(approveDialog).getByLabelText('سبب الاعتماد'), { target: { value: 'Synthetic second-hand approval.' } })
    fireEvent.click(within(approveDialog).getByRole('button', { name: /^اعتماد$/ }))
    await waitFor(() => expect(requests.some((request) => request.method === 'POST' && request.path.endsWith('/approve'))).toBe(true))
    expect(approveStandingOverrideMigrationRequestSchema.safeParse(requests.find((request) => request.path.endsWith('/approve'))?.body).success).toBe(true)
  })

  it('uses API-owned rows instead of seed data', async () => {
    const source = await readFile(resolve(process.cwd(), 'src/pages/employee/E09OpeningBalances.tsx'), 'utf8')
    expect(source.includes('@tajwal/seed-data'), 'E09 still reads @tajwal/seed-data').toBe(false)
  })

  it('does not compute totals in the browser', async () => {
    const source = await readFile(resolve(process.cwd(), 'src/pages/employee/E09OpeningBalances.tsx'), 'utf8')
    expect(source.match(/\.reduce\s*\(/g), 'E09 still calculates totals in the browser').toBeNull()
  })
})
