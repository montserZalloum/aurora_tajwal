import { z } from 'zod'
import { dateString, id, moneyString, nameAr, periodString, reasonText } from '../common.js'
import { ListResponseSchema } from '../list-totals.js'
import { pageQuerySchema } from '../pagination.js'
import {
  billingLineStatus,
  correctionStatus,
  creditNoteStatus,
  hourClass,
  invoiceStatus,
  profitabilityScopeKind,
  quotationLineKind,
  quotationStatus,
  uom,
} from './enums.js'
import {
  billingCorrectionRowSchema,
  billingLineRowSchema,
  coverageCommitmentSnapshotRowSchema,
  creditNoteLineRowSchema,
  creditNoteRowSchema,
  invoiceLineRowSchema,
  invoiceRowSchema,
  invoiceTemplateLayoutSchema,
  invoiceTemplateRowSchema,
  nonLaborItemRowSchema,
  nonLaborUsageRowSchema,
  profitabilitySnapshotRowSchema,
  quotationLineRowSchema,
  quotationRowSchema,
} from './rows.js'
import { classificationSourceParameters } from '../rules/templates/classification_source.js'
import { attendanceApprovalReasonCountsSchema } from '../workflow/attendance-approval.js'

/**
 * The wire contracts of the billing module (phase-7 spec §4). One schema per route,
 * named after the route; every list states its `total_row_count` and `totals` (INV-9,
 * CONVENTIONS §4), and every money-producing response can carry a `trace_id`.
 *
 * Money crosses the wire as a decimal STRING, durations as integer SECONDS (INV-5);
 * nothing here prices — the services are api/src's (T05–T12).
 */

const int = z.int()
const count = z.int().nonnegative()

/** A query-string boolean (`?billable=true|false|1|0`). */
const queryBoolean = z.preprocess(
  (value) => (value === undefined ? undefined : value === 'true' || value === '1' || value === true),
  z.boolean(),
)

// ------------------------------------------------------------------------- the run

/** `billing_run.status` — the job's own lifecycle (no DDL vocabulary; the run is a job). */
export const BILLING_RUN_STATUSES = ['queued', 'running', 'completed', 'failed', 'void'] as const
export type BillingRunStatus = (typeof BILLING_RUN_STATUSES)[number]
export const billingRunStatus = z.enum(BILLING_RUN_STATUSES)
export const BILLING_RUN_STATUS_LABEL_AR = {
  queued: 'في قائمة الانتظار',
  running: 'قيد الاحتساب',
  completed: 'مكتمل',
  failed: 'تعذّر الاحتساب',
  void: 'ملغاة',
} as const satisfies Record<BillingRunStatus, string>

/** `POST /billing/runs`'s scope: exactly one of the four subjects (spec §2.1). */
export const billingRunScopeSchema = z
  .strictObject({
    commercial_contract_id: id.optional(),
    work_package_id: id.optional(),
    site_id: id.optional(),
    department_id: id.optional(),
  })
  .superRefine((scope, ctx) => {
    const named = Object.values(scope).filter((value) => value !== undefined).length
    if (named !== 1) {
      ctx.addIssue({
        code: 'custom',
        message:
          'exactly one of commercial_contract_id, work_package_id, site_id or department_id names the run scope',
      })
    }
  })
export type BillingRunScope = z.infer<typeof billingRunScopeSchema>

/** `POST /billing/runs` (spec §4): idempotent on the input snapshot. */
export const billingRunCreateRequestSchema = z.strictObject({
  scope: billingRunScopeSchema,
  period: periodString,
})
export type BillingRunCreateRequest = z.infer<typeof billingRunCreateRequestSchema>

export const billingRunCreateResponseSchema = z.strictObject({
  job_id: z.string().nullable(),
  run_id: id,
})
export type BillingRunCreateResponse = z.infer<typeof billingRunCreateResponseSchema>

/** A department behind the `no_chain` count (PD-720 §6): its blocked days have no effective chain. */
export const approvalNoChainDepartmentSchema = z.strictObject({
  department_id: id,
  department_name_ar: nameAr,
  site_name_ar: nameAr,
  client_id: id,
  /** The blocked attendance day rows of this department, the same rows the reason count counts. */
  day_count: count,
})
export type ApprovalNoChainDepartment = z.infer<typeof approvalNoChainDepartmentSchema>

/** `GET /billing/runs/{id}` — counts server-side: records, lines by class, held, no-rate. */
export const billingRunCountsSchema = z.strictObject({
  records: count,
  lines_by_hour_class: z.record(z.string(), count),
  held: count,
  no_rate: count,
  approval_incomplete: count,
  approval_incomplete_by_reason: attendanceApprovalReasonCountsSchema,
  /** The departments behind `approval_incomplete_by_reason.no_chain`, ordered by name; empty when none. */
  approval_no_chain_departments: z.array(approvalNoChainDepartmentSchema),
})
export type BillingRunCounts = z.infer<typeof billingRunCountsSchema>

export const billingRunResponseSchema = z.strictObject({
  run_id: id,
  status: billingRunStatus,
  period: periodString,
  scope: billingRunScopeSchema,
  counts: billingRunCountsSchema,
  job_id: z.string().nullable(),
  trace_id: id.nullable(),
})
export type BillingRunResponse = z.infer<typeof billingRunResponseSchema>

// ----------------------------------------------------------------- the billing lines

/** `GET /billing/lines` (spec §4): the filters B-1 offers. */
export const billingLinesListQuerySchema = z.strictObject({
  contract: id.optional(),
  package: id.optional(),
  department: id.optional(),
  period: periodString.optional(),
  hour_class: hourClass.optional(),
  billable: queryBoolean.optional(),
  status: billingLineStatus.optional(),
  invoice: id.optional(),
  /** Staff-only; field visibility masks the name for roles without it (spec §5). */
  person: id.optional(),
  ...pageQuerySchema.shape,
})
export type BillingLinesListQuery = z.infer<typeof billingLinesListQuerySchema>

export const billingLinesListTotalsSchema = z.strictObject({
  by_hour_class: z.record(z.string(), moneyString),
  by_cost_department: z.record(z.string(), moneyString),
  revenue: moneyString,
  unbilled: moneyString,
})
export type BillingLinesListTotals = z.infer<typeof billingLinesListTotalsSchema>

/** B-1 adds the tenant-scoped display name to the list row (spec §4; phase-5 list idiom). */
export const billingLineListRowSchema = billingLineRowSchema.extend({
  person_name_ar: nameAr.nullable().optional(),
})
export type BillingLineListRow = z.infer<typeof billingLineListRowSchema>

export const billingLinesListResponseSchema = ListResponseSchema(
  billingLineListRowSchema,
  billingLinesListTotalsSchema,
)
export type BillingLinesListResponse = z.infer<typeof billingLinesListResponseSchema>

/** `GET /billing/sheet/source` — the persisted sources that classified this period (R-40). */
export const billingSheetSourceQuerySchema = z.strictObject({
  contract: id,
  period: periodString,
})
export type BillingSheetSourceQuery = z.infer<typeof billingSheetSourceQuerySchema>

export const billingSheetSourceEntrySchema = z.strictObject({
  kind_source: classificationSourceParameters.shape.source,
  day_count: count,
  rule_id: id.nullable(),
  rule_set_id: id,
  rule_set_version: int,
  parameters: classificationSourceParameters.nullable(),
})
export type BillingSheetSourceEntry = z.infer<typeof billingSheetSourceEntrySchema>

export const billingSheetSourceResponseSchema = z.strictObject({
  rows: z.array(billingSheetSourceEntrySchema),
})
export type BillingSheetSourceResponse = z.infer<typeof billingSheetSourceResponseSchema>

/** `GET /billing/sheet` — one page of people, with the complete-period totals (R-40). */
export const billingSheetListQuerySchema = z.strictObject({
  contract: id,
  period: periodString,
  ...pageQuerySchema.shape,
})
export type BillingSheetListQuery = z.infer<typeof billingSheetListQuerySchema>

export const billingSheetCellSchema = z.strictObject({
  entry_date: dateString,
  hour_class: hourClass,
  quantity_seconds: int,
  held: z.boolean(),
})
export type BillingSheetCell = z.infer<typeof billingSheetCellSchema>

export const billingSheetPersonSchema = z.strictObject({
  person_id: id,
  person_name_ar: z.string().nullable(),
  cells: z.array(billingSheetCellSchema),
})
export type BillingSheetPerson = z.infer<typeof billingSheetPersonSchema>

export const billingSheetTotalsSchema = z.strictObject({
  by_hour_class: z.strictObject({
    regular: int,
    overtime: int,
    overtime_holiday: int,
  }),
  computed_seconds: int,
  signed_seconds: int,
  difference_seconds: int,
})
export type BillingSheetTotals = z.infer<typeof billingSheetTotalsSchema>

export const billingSheetListResponseSchema = ListResponseSchema(
  billingSheetPersonSchema,
  billingSheetTotalsSchema,
)
export type BillingSheetListResponse = z.infer<typeof billingSheetListResponseSchema>

/** One step of a line's «Why this number» trace (PRD §4.5). */
export const billingTraceStepSchema = z.strictObject({
  kind: z.string().min(1),
  label: z.string().min(1),
  from: z.string().min(1),
  value: z.string().optional(),
  unit: z.string().optional(),
  expr: z.string().optional(),
  rule_id: id.optional(),
  rule_set_version: int.optional(),
  template_code: z.string().optional(),
  template_version: int.optional(),
})
export type BillingTraceStep = z.infer<typeof billingTraceStepSchema>

/** `GET /billing/lines/{id}` — the line and its trace (the popover's subject). */
export const billingLineResponseSchema = z.strictObject({
  line: billingLineRowSchema,
  trace: z.array(billingTraceStepSchema),
})
export type BillingLineResponse = z.infer<typeof billingLineResponseSchema>

/** `GET /traces/{trace_id}`. */
export const billingTraceResponseSchema = z.strictObject({
  trace_id: id,
  steps: z.array(billingTraceStepSchema),
})
export type BillingTraceResponse = z.infer<typeof billingTraceResponseSchema>

/** `PUT /billing/lines/{id}/billable` — draft lines only; invoiced is a correction. */
export const billingLineSetBillableRequestSchema = z.strictObject({
  billable: z.boolean(),
  cost_charged_to_department_id: id.nullable().optional(),
  reason_code_id: id,
  note: z.string().nullable().optional(),
})
export type BillingLineSetBillableRequest = z.infer<typeof billingLineSetBillableRequestSchema>

/** `PUT /billing/lines/{id}/title-override` — K5: a reasoned, evidenced per-record title. */
export const billingLineSetTitleOverrideRequestSchema = z.strictObject({
  billing_title_id: id,
  reason_code_id: id,
  evidence_key: z.string().min(1),
  note: z.string().nullable().optional(),
})
export type BillingLineSetTitleOverrideRequest = z.infer<
  typeof billingLineSetTitleOverrideRequestSchema
>

// ------------------------------------------------------------------------ invoices

/** `POST /invoices/preview` and `POST /invoices` share the body (spec §4). */
export const invoicePreviewRequestSchema = z.strictObject({
  commercial_contract_id: id,
  work_package_id: id.nullable().optional(),
  period: periodString,
  template_id: id.nullable().optional(),
})
export type InvoicePreviewRequest = z.infer<typeof invoicePreviewRequestSchema>

export const invoicePreviewLineSchema = z.strictObject({
  billing_title_id: id.nullable(),
  grade_id: id.nullable(),
  hour_class: hourClass.nullable(),
  non_labor_item_id: id.nullable(),
  description_ar: z.string().min(1),
  quantity_seconds: int.nullable(),
  quantity: moneyString.nullable(),
  uom,
  unit_rate: moneyString,
  amount: moneyString,
  period_of_work: periodString,
  source_line_count: count,
})
export type InvoicePreviewLine = z.infer<typeof invoicePreviewLineSchema>

/** A reason the issue transaction would refuse (spec §2.6, §4). */
export const invoiceBlockerSchema = z.strictObject({
  kind: z.enum([
    'held_lines',
    'open_queue_items',
    'approval_chain_incomplete',
    'changed_since_billing_run',
    'no_lines',
  ]),
  message_ar: z.string().min(1),
  count: count.optional(),
  reason_counts: attendanceApprovalReasonCountsSchema.optional(),
})
export type InvoiceBlocker = z.infer<typeof invoiceBlockerSchema>

export const invoicePreviewResponseSchema = z.strictObject({
  lines: z.array(invoicePreviewLineSchema),
  subtotals: z.strictObject({
    labor: moneyString,
    non_labor: moneyString,
    adjustments: moneyString,
  }),
  tax: moneyString,
  grand_total: moneyString,
  line_row_count: count,
  blockers: z.array(invoiceBlockerSchema),
})
export type InvoicePreviewResponse = z.infer<typeof invoicePreviewResponseSchema>

export const invoiceCreateRequestSchema = invoicePreviewRequestSchema
export type InvoiceCreateRequest = InvoicePreviewRequest

export const invoiceResponseSchema = z.strictObject({
  invoice: invoiceRowSchema,
  lines: z.array(invoiceLineRowSchema),
})
export type InvoiceResponse = z.infer<typeof invoiceResponseSchema>

export const invoiceIssueRequestSchema = z.strictObject({ reason: reasonText.optional() })
export type InvoiceIssueRequest = z.infer<typeof invoiceIssueRequestSchema>

export const invoiceCancelRequestSchema = z.strictObject({ reason_code_id: id })
export type InvoiceCancelRequest = z.infer<typeof invoiceCancelRequestSchema>

export const invoiceSupersedeRequestSchema = z.strictObject({
  reason_code_id: id,
  note: z.string().nullable().optional(),
})
export type InvoiceSupersedeRequest = z.infer<typeof invoiceSupersedeRequestSchema>

/**
 * The supersede, two hands (R-23/PD-498 — the owner's ruling of 23 Sep 2026):
 *   · `POST /invoices/{id}/supersede` — the REQUEST: the full credit note in
 *     `pending_second_approval` (`purpose = 'supersede'`, prepared_by = the requester, no lines yet);
 *     `replacement_invoice` is null and the invoice is still `issued`.
 *   · `POST /invoices/{id}/supersede/approve` — a DIFFERENT user; ONE transaction issues the credit
 *     note with its lines (approved_by = the approver), opens the replacement draft and moves the
 *     original to `superseded`, linked both ways (spec §2.6).
 *   · `POST /invoices/{id}/supersede/reject` — voids the pending request; the invoice is untouched.
 */
export const invoiceSupersedeResponseSchema = z.strictObject({
  credit_note: creditNoteRowSchema,
  replacement_invoice: invoiceRowSchema.nullable(),
})
export type InvoiceSupersedeResponse = z.infer<typeof invoiceSupersedeResponseSchema>

export const invoiceSupersedeDecisionRequestSchema = z.strictObject({ reason: reasonText.optional() })
export type InvoiceSupersedeDecisionRequest = z.infer<typeof invoiceSupersedeDecisionRequestSchema>

export const invoicesListQuerySchema = z.strictObject({
  client: id.optional(),
  contract: id.optional(),
  package: id.optional(),
  period: periodString.optional(),
  status: invoiceStatus.optional(),
  ...pageQuerySchema.shape,
})
export type InvoicesListQuery = z.infer<typeof invoicesListQuerySchema>

export const invoicesListTotalsSchema = z.strictObject({
  total: moneyString,
  tax: moneyString,
  grand_total: moneyString,
})
export type InvoicesListTotals = z.infer<typeof invoicesListTotalsSchema>

export const invoicesListResponseSchema = ListResponseSchema(invoiceRowSchema, invoicesListTotalsSchema)
export type InvoicesListResponse = z.infer<typeof invoicesListResponseSchema>

// --------------------------------------------------------------------- credit notes

/** `POST /invoices/{id}/credit-notes` — adjusting lines or a quantity/rate correction. */
export const creditNoteCreateRequestSchema = z.strictObject({
  lines: z
    .array(
      z.strictObject({
        adjusting_billing_line_id: id.optional(),
        billing_line_id: id.optional(),
        quantity: moneyString.optional(),
        unit_rate: moneyString.optional(),
      }),
    )
    .min(1),
  reason_code_id: id,
  note: z.string().nullable().optional(),
})
export type CreditNoteCreateRequest = z.infer<typeof creditNoteCreateRequestSchema>

export const creditNoteTransitionRequestSchema = z.strictObject({ reason: reasonText.optional() })
export type CreditNoteTransitionRequest = z.infer<typeof creditNoteTransitionRequestSchema>

export const creditNoteResponseSchema = z.strictObject({
  credit_note: creditNoteRowSchema,
  lines: z.array(creditNoteLineRowSchema),
})
export type CreditNoteResponse = z.infer<typeof creditNoteResponseSchema>

export const creditNotesListQuerySchema = z.strictObject({
  invoice: id.optional(),
  status: creditNoteStatus.optional(),
  ...pageQuerySchema.shape,
})
export type CreditNotesListQuery = z.infer<typeof creditNotesListQuerySchema>

export const creditNotesListTotalsSchema = z.strictObject({
  by_status: z.record(z.string(), count),
  total: moneyString,
})
export type CreditNotesListTotals = z.infer<typeof creditNotesListTotalsSchema>

export const creditNotesListResponseSchema = ListResponseSchema(
  creditNoteRowSchema,
  creditNotesListTotalsSchema,
)
export type CreditNotesListResponse = z.infer<typeof creditNotesListResponseSchema>

// --------------------------------------------------------------------- corrections

export const billingCorrectionsListQuerySchema = z.strictObject({
  contract: id.optional(),
  period: periodString.optional(),
  status: correctionStatus.optional(),
  ...pageQuerySchema.shape,
})
export type BillingCorrectionsListQuery = z.infer<typeof billingCorrectionsListQuerySchema>

export const billingCorrectionsListTotalsSchema = z.strictObject({
  by_status: z.record(z.string(), count),
})
export type BillingCorrectionsListTotals = z.infer<typeof billingCorrectionsListTotalsSchema>

export const billingCorrectionsListResponseSchema = ListResponseSchema(
  billingCorrectionRowSchema,
  billingCorrectionsListTotalsSchema,
)
export type BillingCorrectionsListResponse = z.infer<typeof billingCorrectionsListResponseSchema>

/** `POST /billing/corrections/{id}/choose` — `client_choice` only (spec §2.7). */
export const billingCorrectionChooseRequestSchema = z.strictObject({
  policy: z.enum(['credit_note', 'next_period_adjustment']),
})
export type BillingCorrectionChooseRequest = z.infer<typeof billingCorrectionChooseRequestSchema>

export const billingCorrectionResponseSchema = z.strictObject({
  correction: billingCorrectionRowSchema,
})
export type BillingCorrectionResponse = z.infer<typeof billingCorrectionResponseSchema>

// ----------------------------------------------------------------------- non-labor

export const nonLaborItemsListQuerySchema = z.strictObject({
  contract: id,
  as_of: dateString.optional(),
  ...pageQuerySchema.shape,
})
export type NonLaborItemsListQuery = z.infer<typeof nonLaborItemsListQuerySchema>

export const nonLaborItemWriteSchema = z.strictObject({
  commercial_contract_id: id,
  series_id: id.optional(),
  kind_id: id,
  description_ar: z.string().min(1),
  description_en: z.string().nullable().optional(),
  uom: z.string().min(1),
  unit_rate: moneyString,
  cost_rate: moneyString.nullable().optional(),
  valid_from: dateString,
  valid_to: dateString.nullable().optional(),
})
export type NonLaborItemWrite = z.infer<typeof nonLaborItemWriteSchema>

export const nonLaborItemRetireRequestSchema = z.strictObject({
  reason_code_id: id,
  note: z.string().nullable().optional(),
})
export type NonLaborItemRetireRequest = z.infer<typeof nonLaborItemRetireRequestSchema>

export const nonLaborItemsListTotalsSchema = z.strictObject({ active_count: count })
export type NonLaborItemsListTotals = z.infer<typeof nonLaborItemsListTotalsSchema>

export const nonLaborItemsListResponseSchema = ListResponseSchema(
  nonLaborItemRowSchema,
  nonLaborItemsListTotalsSchema,
)
export type NonLaborItemsListResponse = z.infer<typeof nonLaborItemsListResponseSchema>

export const nonLaborItemResponseSchema = z.strictObject({ item: nonLaborItemRowSchema })
export type NonLaborItemResponse = z.infer<typeof nonLaborItemResponseSchema>

/** `POST /non-labor-usage` — one usage produces exactly one billing line (spec §1.1). */
export const nonLaborUsageCreateRequestSchema = z.strictObject({
  series_id: id,
  work_package_id: id,
  used_on: dateString,
  quantity: moneyString,
  unit_rate: moneyString.optional(),
  note: z.string().nullable().optional(),
  evidence_key: z.string().nullable().optional(),
})
export type NonLaborUsageCreateRequest = z.infer<typeof nonLaborUsageCreateRequestSchema>

export const nonLaborUsageListQuerySchema = z.strictObject({
  package: id.optional(),
  period: periodString.optional(),
  ...pageQuerySchema.shape,
})
export type NonLaborUsageListQuery = z.infer<typeof nonLaborUsageListQuerySchema>

export const nonLaborUsageListTotalsSchema = z.strictObject({ total_amount: moneyString })
export type NonLaborUsageListTotals = z.infer<typeof nonLaborUsageListTotalsSchema>

export const nonLaborUsageListResponseSchema = ListResponseSchema(
  nonLaborUsageRowSchema,
  nonLaborUsageListTotalsSchema,
)
export type NonLaborUsageListResponse = z.infer<typeof nonLaborUsageListResponseSchema>

export const nonLaborUsageResponseSchema = z.strictObject({ usage: nonLaborUsageRowSchema })
export type NonLaborUsageResponse = z.infer<typeof nonLaborUsageResponseSchema>

export const nonLaborUsageVoidRequestSchema = z.strictObject({
  reason_code_id: id,
  note: z.string().nullable().optional(),
})
export type NonLaborUsageVoidRequest = z.infer<typeof nonLaborUsageVoidRequestSchema>

// ---------------------------------------------------------------- invoice templates

export const invoiceTemplatesListQuerySchema = z.strictObject({
  contract: id.optional(),
  ...pageQuerySchema.shape,
})
export type InvoiceTemplatesListQuery = z.infer<typeof invoiceTemplatesListQuerySchema>

export const invoiceTemplateWriteSchema = z.strictObject({
  series_id: id.optional(),
  name_ar: z.string().min(1),
  commercial_contract_id: id.nullable().optional(),
  layout: invoiceTemplateLayoutSchema,
  valid_from: dateString,
  valid_to: dateString.nullable().optional(),
})
export type InvoiceTemplateWrite = z.infer<typeof invoiceTemplateWriteSchema>

export const invoiceTemplatesListTotalsSchema = z.strictObject({ active_count: count })
export type InvoiceTemplatesListTotals = z.infer<typeof invoiceTemplatesListTotalsSchema>

export const invoiceTemplatesListResponseSchema = ListResponseSchema(
  invoiceTemplateRowSchema,
  invoiceTemplatesListTotalsSchema,
)
export type InvoiceTemplatesListResponse = z.infer<typeof invoiceTemplatesListResponseSchema>

export const invoiceTemplateResponseSchema = z.strictObject({ template: invoiceTemplateRowSchema })
export type InvoiceTemplateResponse = z.infer<typeof invoiceTemplateResponseSchema>

// ---------------------------------------------------------------------- quotations

export const quotationsListQuerySchema = z.strictObject({
  client: id.optional(),
  status: quotationStatus.optional(),
  ...pageQuerySchema.shape,
})
export type QuotationsListQuery = z.infer<typeof quotationsListQuerySchema>

export const quotationLineWriteSchema = z.strictObject({
  kind: quotationLineKind,
  billing_title_id: id.nullable().optional(),
  grade_id: id.nullable().optional(),
  person_id: id.nullable().optional(),
  hour_class: hourClass.nullable().optional(),
  uom: z.string().min(1),
  unit_rate: moneyString,
  note: z.string().nullable().optional(),
})
export type QuotationLineWrite = z.infer<typeof quotationLineWriteSchema>

export const quotationCreateRequestSchema = z.strictObject({
  client_id: id,
  commercial_contract_id: id.nullable().optional(),
  title_ar: z.string().min(1),
  valid_from: dateString,
  valid_to: dateString.nullable().optional(),
  currency: z.string().min(1).optional(),
  tax_rate: moneyString.optional(),
  notes: z.string().nullable().optional(),
  lines: z.array(quotationLineWriteSchema).min(1),
})
export type QuotationCreateRequest = z.infer<typeof quotationCreateRequestSchema>

export const quotationUpdateRequestSchema = quotationCreateRequestSchema
export type QuotationUpdateRequest = QuotationCreateRequest

export const quotationTransitionRequestSchema = z.strictObject({ reason: reasonText.optional() })
export type QuotationTransitionRequest = z.infer<typeof quotationTransitionRequestSchema>

export const quotationSupersedeRequestSchema = z.strictObject({ replacement_quotation_id: id })
export type QuotationSupersedeRequest = z.infer<typeof quotationSupersedeRequestSchema>

export const quotationsListTotalsSchema = z.strictObject({
  by_status: z.record(z.string(), count),
})
export type QuotationsListTotals = z.infer<typeof quotationsListTotalsSchema>

export const quotationsListResponseSchema = ListResponseSchema(
  quotationRowSchema,
  quotationsListTotalsSchema,
)
export type QuotationsListResponse = z.infer<typeof quotationsListResponseSchema>

export const quotationResponseSchema = z.strictObject({
  quotation: quotationRowSchema,
  lines: z.array(quotationLineRowSchema),
})
export type QuotationResponse = z.infer<typeof quotationResponseSchema>

/** `POST /quotations/{id}/accept/preview` — every price-list row before any write (spec §2.11). */
export const QUOTATION_ACCEPT_ACTIONS = ['create', 'amend'] as const
export const QUOTATION_ACCEPT_CONTRACT_ACTIONS = ['create_contract', 'amend_contract', 'none'] as const
export const QUOTATION_ACCEPT_ACTION_LABEL_AR = {
  create: 'سعر جديد',
  amend: 'تعديل سعر قائم',
} as const satisfies Record<(typeof QUOTATION_ACCEPT_ACTIONS)[number], string>
export const QUOTATION_ACCEPT_CONTRACT_ACTION_LABEL_AR = {
  create_contract: 'إنشاء عقد تجاري',
  amend_contract: 'تعديل العقد',
  none: 'لا تغيير على العقد',
} as const satisfies Record<(typeof QUOTATION_ACCEPT_CONTRACT_ACTIONS)[number], string>

export const quotationAcceptPreviewRowSchema = z.strictObject({
  price_list_id: id,
  billing_title_id: id.nullable(),
  grade_id: id.nullable(),
  person_id: id.nullable(),
  hour_class: hourClass.nullable(),
  unit_rate: moneyString,
  action: z.enum(QUOTATION_ACCEPT_ACTIONS),
})
export type QuotationAcceptPreviewRow = z.infer<typeof quotationAcceptPreviewRowSchema>

export const quotationAcceptPreviewResponseSchema = z.strictObject({
  price_list_rows_to_create: z.array(quotationAcceptPreviewRowSchema),
  contract_action: z.enum(QUOTATION_ACCEPT_CONTRACT_ACTIONS),
})
export type QuotationAcceptPreviewResponse = z.infer<typeof quotationAcceptPreviewResponseSchema>

export const quotationAcceptRequestSchema = z.strictObject({
  accepted_evidence_key: z.string().min(1),
  accepted_by_contact: z.string().min(1),
})
export type QuotationAcceptRequest = z.infer<typeof quotationAcceptRequestSchema>

// -------------------------------------------------------------------- profitability

export const profitabilityReadQuerySchema = z.strictObject({
  scope_kind: profitabilityScopeKind,
  scope_ref: id,
  from: periodString,
  to: periodString,
})
export type ProfitabilityReadQuery = z.infer<typeof profitabilityReadQuerySchema>

/** One explanatory decomposition row (its own row count and trace, INV-9). */
export const profitabilityDecompositionRowSchema = z.strictObject({
  scope_ref: id,
  period: periodString,
  amount: profitabilitySnapshotRowSchema.shape.special_month_gap,
  row_count: count,
  trace_id: id.nullable(),
})
export type ProfitabilityDecompositionRow = z.infer<typeof profitabilityDecompositionRowSchema>

export const profitabilityReadResponseSchema = z.strictObject({
  rows: z.array(profitabilitySnapshotRowSchema),
  lines: z.strictObject({
    special_month_gap: z.array(profitabilityDecompositionRowSchema),
    roster_variance: z.array(profitabilityDecompositionRowSchema),
    coverage_gap: z.array(profitabilityDecompositionRowSchema),
    unbilled_cost: z.array(profitabilityDecompositionRowSchema),
  }),
  row_counts: z.record(z.string(), count),
})
export type ProfitabilityReadResponse = z.infer<typeof profitabilityReadResponseSchema>

export const profitabilityComputeRequestSchema = z.strictObject({
  scope_kind: profitabilityScopeKind,
  scope_ref: id,
  from: periodString,
  to: periodString,
})
export type ProfitabilityComputeRequest = z.infer<typeof profitabilityComputeRequestSchema>

export const profitabilityComputeResponseSchema = z.strictObject({
  job_id: z.string().nullable(),
  snapshot_ids: z.array(id),
})
export type ProfitabilityComputeResponse = z.infer<typeof profitabilityComputeResponseSchema>

// ------------------------------------------------------------------------- coverage

export const coverageReadQuerySchema = z.strictObject({
  contract: id,
  department: id.optional(),
  period: periodString.optional(),
  ...pageQuerySchema.shape,
})
export type CoverageReadQuery = z.infer<typeof coverageReadQuerySchema>

export const coverageReadTotalsSchema = z.strictObject({
  by_department: z.record(z.string(), count),
})
export type CoverageReadTotals = z.infer<typeof coverageReadTotalsSchema>

export const coverageReadResponseSchema = ListResponseSchema(
  coverageCommitmentSnapshotRowSchema,
  coverageReadTotalsSchema,
)
export type CoverageReadResponse = z.infer<typeof coverageReadResponseSchema>

// -------------------------------------------------------------------- reconciliation

/** Spec §2.13: the four verdicts the parallel-statement classifier returns. */
export const RECONCILIATION_VERDICTS = [
  'sale_rate_statement',
  'payroll_rate_recalc',
  'department_rate_snapshot',
  'unknown',
] as const
export type ReconciliationVerdict = (typeof RECONCILIATION_VERDICTS)[number]
export const reconciliationVerdict = z.enum(RECONCILIATION_VERDICTS)

/** Spec §2.13: the per-row findings. */
export const RECONCILIATION_FINDINGS = [
  'billed_vs_paid_hours',
  'billed_without_contract',
  'ot_double_counted',
  'worker_rate_in_billing',
] as const
export type ReconciliationFinding = (typeof RECONCILIATION_FINDINGS)[number]
export const reconciliationFinding = z.enum(RECONCILIATION_FINDINGS)

/**
 * One row of an external statement (spec §2.13). The customer's parallel statements are not one shape:
 * Maint's Sheet1 prices a flat rate per worker (K1), GAS/Cementra's restate a wage scale ÷ 248 (K2), JPMC's
 * price a department at one rate and add the overtime hours on top of a total that already holds them
 * (K3, AR = (AG + AH) × rate). So a row carries its COMPONENTS where the statement has them — regular and
 * overtime hours, their rates and amounts — and its totals always; the classifier's findings
 * (`worker_rate_in_billing` is an OT amount ÷ OT hours, `ot_double_counted` is AG + AH) need both. Every
 * number is a decimal string exactly as the sheet stores it (INV-5); `row_ref` is the sheet's own row
 * reference so a finding can point back at it.
 */
export const reconciliationStatementRowSchema = z.strictObject({
  row_ref: z.string().min(1),
  /** The worker's reference as the statement prints it; NULL when the sheet has none (K2 has six). */
  person_ref: z.string().min(1).nullable(),
  name: z.string().nullable(),
  department: z.string().nullable(),
  regular_hours: moneyString.nullable(),
  overtime_hours: moneyString.nullable(),
  /** The total hours the row bills (or pays). */
  hours: moneyString,
  regular_rate: moneyString.nullable(),
  overtime_rate: moneyString.nullable(),
  /** A single flat rate, when the statement states one rate for the row. */
  rate: moneyString.nullable(),
  regular_amount: moneyString.nullable(),
  overtime_amount: moneyString.nullable(),
  /** The row's total amount. */
  amount: moneyString,
})
export type ReconciliationStatementRow = z.infer<typeof reconciliationStatementRowSchema>

export const reconciliationStatementSchema = z.strictObject({
  /** What the statement is (e.g. «Maint_Salary_5_2026.xlsx › Sheet1») — the report names it. */
  source_label: z.string().min(1),
  site_id: id.optional(),
  commercial_contract_id: id.optional(),
  period: periodString,
  rows: z.array(reconciliationStatementRowSchema).min(1),
})
export type ReconciliationStatement = z.infer<typeof reconciliationStatementSchema>

export const reconciliationFindingRowSchema = z.strictObject({
  row_index: count,
  /** The statement row's own `row_ref`. */
  row_ref: z.string().min(1),
  finding: reconciliationFinding,
  billed_hours: moneyString.nullable(),
  paid_hours: moneyString.nullable(),
  /** The rate the finding is about (`worker_rate_in_billing`'s pasted worker rate, K1). */
  rate: moneyString.nullable(),
  detail: z.string().nullable(),
})
export type ReconciliationFindingRow = z.infer<typeof reconciliationFindingRowSchema>

export const reconciliationClassifyResponseSchema = z.strictObject({
  verdict: reconciliationVerdict,
  findings: z.array(reconciliationFindingRowSchema),
  row_count: count,
})
export type ReconciliationClassifyResponse = z.infer<typeof reconciliationClassifyResponseSchema>
