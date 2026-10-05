import type {
  ClassificationSourceParameters,
  BillingClassificationRow,
  BillingCorrectionChooseRequest,
  BillingCorrectionResponse,
  BillingCorrectionsListQuery,
  BillingCorrectionsListResponse,
  BillingLineResponse,
  BillingLineRow,
  BillingLineSetBillableRequest,
  BillingLineSetTitleOverrideRequest,
  BillingLinesListQuery,
  BillingLinesListResponse,
  BillingLineStatus,
  BillingRunCreateRequest,
  BillingRunCreateResponse,
  BillingRunResponse,
  BillingTraceResponse,
  CoverageReadQuery,
  CoverageReadResponse,
  CreditNoteCreateRequest,
  CreditNoteResponse,
  CreditNotesListQuery,
  CreditNotesListResponse,
  CreditNoteTransitionRequest,
  HourClass,
  InvoiceCancelRequest,
  InvoiceCreateRequest,
  InvoiceIssueRequest,
  InvoicePreviewRequest,
  InvoicePreviewResponse,
  InvoiceResponse,
  InvoicesListQuery,
  InvoicesListResponse,
  InvoiceSupersedeDecisionRequest,
  InvoiceSupersedeRequest,
  InvoiceSupersedeResponse,
  InvoiceTemplateResponse,
  InvoiceTemplatesListQuery,
  InvoiceTemplatesListResponse,
  InvoiceTemplateWrite,
  NonLaborItemResponse,
  NonLaborItemsListQuery,
  NonLaborItemsListResponse,
  NonLaborItemRetireRequest,
  NonLaborItemWrite,
  NonLaborUsageCreateRequest,
  NonLaborUsageListQuery,
  NonLaborUsageListResponse,
  NonLaborUsageResponse,
  NonLaborUsageVoidRequest,
  ProfitabilityComputeRequest,
  ProfitabilityComputeResponse,
  ProfitabilityReadQuery,
  ProfitabilityReadResponse,
  QuotationAcceptPreviewResponse,
  QuotationAcceptRequest,
  QuotationCreateRequest,
  QuotationResponse,
  QuotationsListQuery,
  QuotationsListResponse,
  QuotationSupersedeRequest,
  QuotationTransitionRequest,
  QuotationUpdateRequest,
  RateSource,
  ReconciliationClassifyResponse,
  ReconciliationStatement,
  ResolutionTraceStep,
  SourceKind,
  Uom,
} from '@tajwal/contracts'
import type { BillingQuantityBasis } from '@tajwal/contracts'
import type { ScopeContext } from '../../kernel/iam/index.js'
import type { WriteContext } from '../../platform/db/repository.js'

/**
 * money/billing — the module's PUBLIC API (PRD §2.3, CONVENTIONS §1, phase-7 spec §1–§4).
 *
 * WHAT THE MODULE OWNS. The billing run and its lines; the billing-side classification
 * (`billing_classification`, a MAPPING of `day_classification` — R-1); the sale-rate
 * resolver (§2.2) and the line pricer (§2.3); invoices, templates, credit notes and the
 * document number sequence; non-labor items and usage; quotations; corrections after
 * issuance (§2.7); profitability and coverage snapshots; the parallel-statement
 * reconciliation tool (§2.13).
 *
 * THE DEPENDENCY LAW (R-7, CONVENTIONS §1). `money/billing` imports `kernel/*` and
 * `operations/*` barrels, and imports `money/payroll` ONLY through its `index.js`. It
 * imports NOTHING from `operations/classification/**` — billing and classification are
 * siblings reading the same persisted output. `api/test/gates/p7/dependency-law.spec.ts`
 * (T04) scans for the payroll edge; the landed `gates/p4/dependency-law.spec.ts` scans
 * classification. Nothing in this barrel imports payroll today: the lanes that need a
 * payroll read add the one `../payroll/index.js` import.
 *
 * THE ONE BILLING MONEY FILE (R-6, PD-17 amended). Every `truncate()` in billing lives in
 * `amounts.ts`, exactly three calls: the line amount (4), the tax (4) and the document
 * grand total (3). Nothing in these interfaces prices.
 *
 * WHY THE SIGNATURES ARE HERE BEFORE THE IMPLEMENTATIONS (the phase-3/4/5 barrel's
 * rationale, restated): the orchestrator writes the contracts and the failing tests; the
 * lanes make them green. The interfaces and factory signatures land with P7-T02b so every
 * phase-7 spec is red because the behaviour is missing and never because the file does not
 * compile. Until a lane lands, its factory THROWS and names the task that owes it
 * (`not-implemented.ts`). The HTTP surface is each lane's controller inside its own Nest
 * module; the factories below are what those controllers import.
 *
 * A READ takes `ScopeContext`, a WRITE takes `WriteContext` — the same pair every payroll
 * service takes (`money/payroll/index.ts`).
 */

/* ───────────────────────────── the domain errors the routes raise (T07–T10) */
//
// RE-EXPORTED, NEVER REDEFINED. Every one already exists in
// `packages/contracts/src/errors.ts`; `AmbiguousRuleResolution` is the engine's halt the
// rate resolver reuses (R-7's dependency law, spec §4).

export {
  AmbiguousRuleResolution,
  ApprovalChainIncomplete,
  HeldLines,
  InvoiceImmutable,
  NoBillingRate,
  OpenQueueItems,
  SecondApproverRequired,
  UseCorrection,
} from '@tajwal/contracts'

/* ───────────────────────────────────────────────────── T05 · rate + price */

/**
 * T05 — what the §2.2 precedence chain is handed for one line. Everything the resolver
 * reads is a value: it never queries. `workDate` is the day the shift started
 * (`billing_line.entry_date`, BR-5); `hourClass` selects the price-list cell.
 */
export type RateResolverInput = {
  commercialContractId: string
  /** The contract's price list in force on `workDate`; null when the contract has none. */
  priceListId: string | null
  /** The department's `price_list_override_id`, precedence step 3 (§2.2). */
  departmentId: string | null
  personId: string | null
  billingTitleId: string
  gradeId: string | null
  hourClass: HourClass
  workDate: string
  /**
   * PD-673 R13 / study §12.4 item 3: the unit the price-list CELL must carry, or null for
   * no unit requirement.
   *
   * The cell lookup used to select on hour class alone, so a `uom = 'month'` cell could be
   * read as an HOURLY rate — a month priced per hour. Every labour line is `uom = 'hour'`
   * (`0703_billing_lines.sql`: the `rest_pay`/`holiday_unworked` branch requires it), so
   * every labour call site passes `'hour'`. A `lump_sum` does NOT come through here: it
   * carries its own selected `uom = 'month'` cell and price (`createAdditionalLines`).
   */
  uom?: Uom | null
  /** A non-labor item prices from `non_labor_item`, never the price list (§2.2 step 4b). */
  nonLaborItemId?: string | null
}

/** T05 — the winning rate and the step that produced it (§2.2 steps 1–4). */
export type ResolvedRate = {
  unit_rate: string
  rate_source: RateSource
  price_list_item_id: string | null
  trace_steps: ResolutionTraceStep[]
}

/** T05 — §2.2 step 5: no rate. A HOLD, never a zero (PRD §5.8, D2). */
export type HeldRate = {
  hold_reason: 'no_rate'
  trace_steps: ResolutionTraceStep[]
}

export type RateResolution = ResolvedRate | HeldRate

/** T05 — the sale-rate precedence chain of spec §2.2, in order. */
export interface RateResolver {
  resolve(input: RateResolverInput): Promise<RateResolution>
}

/**
 * T05 — one `billing_line` draft the pricer produced, before its id and audit columns.
 * The lane fills `legal_entity_id`/`id`/`created_at` at insert; the money fields already
 * carry the R-6 truncation (`amounts.lineAmount`).
 */
export type BillingLineDraft = {
  source_kind: SourceKind
  attendance_record_id: string | null
  billing_classification_id: string | null
  person_id: string | null
  employment_contract_id: string | null
  entry_date: string | null
  period_of_work: string
  work_package_id: string | null
  commercial_contract_id: string
  department_id: string | null
  billing_title_id: string | null
  grade_id: string | null
  hour_class: HourClass
  classification_source: string
  /**
   * PD-673 R13 (1155): what the quantity is a measurement OF. `actual_attendance` is the
   * default and the meaning of every line that predates the column; `roster_required_hours`
   * is «المطلوب» from the rostering projection. The two never appear on one line.
   */
  quantity_basis: BillingQuantityBasis
  quantity_seconds: number | null
  quantity: string | null
  uom: Uom
  unit_rate: string | null
  rate_source: RateSource
  price_list_item_id: string | null
  exact_amount: string | null
  amount: string | null
  billable: boolean
  hold_reason: string | null
  status: BillingLineStatus
  trace_steps: ResolutionTraceStep[]
}

/** T05 — what the pricer is handed for one classified record. */
export type LinePricerContext = {
  commercialContractId: string
  personId: string
  employmentContractId: string
  billingTitleId: string
  gradeId: string | null
  workPackageId: string | null
  departmentId: string | null
  periodOfWork: string
  priceListId: string | null
  /** K5: the priced title may differ from the contract's (`billing_title_override`). */
  billingTitleOverrideId: string | null
  billingTitleOverrideReason: string | null
  /** Latest accepted unauthorised-OT queue item captured by the pricing caller. */
  acceptedUnauthorisedOvertimeItemId?: string | null
}

/** T05 — the classification-to-line mapper of spec §2.3 (R-2's held OT twin included). */
export interface LinePricer {
  price(
    classification: BillingClassificationRow,
    context: LinePricerContext,
  ): Promise<BillingLineDraft[]>
}

/* ─────────────────────────────────────────── T06 · billing classification */

/**
 * T06 — writes `billing_classification` as a MAPPING of the persisted `day_classification`
 * row, for EVERY source (R-1). It NEVER re-runs `firstPass` or the second/third passes; a
 * re-run stamps `superseded_at` on the live row and inserts a new one (R-13).
 */
export interface BillingClassificationWriter {
  writeFor(
    attendanceRecordIds: readonly string[],
    ctx: WriteContext,
  ): Promise<BillingClassificationRow[]>
}

/**
 * T06 — the signed-daily-sheet duration parser (spec §2.4, gate `checkout-hhmm-parsing`). The paper
 * writes durations in `hh:mm` notation, and AMCO's July sheets carry three cells written «6.3» for six
 * and a half hours — the 0.6 h defect. The parser reads a duration under the contract's
 * `classification_source.time_parsing` and `partial_hour_unit` (R-4: parameters of THIS parser, never
 * of the pure `firstPass`), returns INTEGER SECONDS, and refuses decimal notation by name rather than
 * reading «6.3» as 6 h 18 min or as 6.3 h.
 */
/**
 * T06 — R-18's cross-check. `checkout_threshold` prices overtime as the actual hours beyond `regular_hours`;
 * the contract's `checkout_bands` / `night_bands` state the same schedule by checkout time and are kept as a
 * CROSS-CHECK: a day whose band overtime differs from the computed overtime (AMCO July, day 4 worker #25:
 * IN 09:00 OUT 19:00 — computed 1 h, band 2 h) is listed on B-5's consolidation card, never priced.
 * Pure; seconds in, seconds out.
 */
export interface CheckoutBandCrossCheck {
  check(
    day: { in_at: string; out_at: string; actual_seconds: number; entry_date: string },
    params: ClassificationSourceParameters,
  ): {
    computed_overtime_seconds: number
    band_overtime_seconds: number
    agrees: boolean
    cross_checkable: boolean
  }
}

export interface SignedSheetParser {
  parseDuration(text: string, params: { time_parsing: 'hh:mm'; partial_hour_unit: string }): number
}

/* ─────────────────────────────────────────────────────── T07 · documents */

/** T07 — invoices: preview, draft, regenerate, issue, cancel, supersede, read (§2.6). */
export interface InvoiceService {
  preview(input: InvoicePreviewRequest, ctx: ScopeContext): Promise<InvoicePreviewResponse>
  createDraft(input: InvoiceCreateRequest, ctx: WriteContext): Promise<InvoiceResponse>
  regenerate(invoiceId: string, ctx: WriteContext): Promise<InvoiceResponse>
  issue(invoiceId: string, input: InvoiceIssueRequest, ctx: WriteContext): Promise<InvoiceResponse>
  cancel(invoiceId: string, input: InvoiceCancelRequest, ctx: WriteContext): Promise<InvoiceResponse>
  /**
   * The supersede is two hands (R-23/PD-498): `supersede` is the REQUEST (the full credit note,
   * `pending_second_approval`, `purpose = 'supersede'`, no lines; `replacement_invoice` null);
   * `approveSupersede` — by a user other than the requester, else `SecondApproverRequired` — runs
   * spec §2.6's one transaction; `rejectSupersede` voids the pending request.
   */
  supersede(
    invoiceId: string,
    input: InvoiceSupersedeRequest,
    ctx: WriteContext,
  ): Promise<InvoiceSupersedeResponse>
  approveSupersede(
    invoiceId: string,
    input: InvoiceSupersedeDecisionRequest,
    ctx: WriteContext,
  ): Promise<InvoiceSupersedeResponse>
  rejectSupersede(
    invoiceId: string,
    input: InvoiceSupersedeDecisionRequest,
    ctx: WriteContext,
  ): Promise<InvoiceSupersedeResponse>
  get(ctx: ScopeContext, invoiceId: string): Promise<InvoiceResponse>
  list(ctx: ScopeContext, query: InvoicesListQuery): Promise<InvoicesListResponse>
  /** `GET /invoices/{id}/preview.html` — the rendered document (phase 8 owns PDF/Excel). */
  previewHtml(ctx: ScopeContext, invoiceId: string): Promise<string>
}

/** T07 — invoice templates: configuration, not a screen (third meeting §3). */
export interface InvoiceTemplateService {
  list(ctx: ScopeContext, query: InvoiceTemplatesListQuery): Promise<InvoiceTemplatesListResponse>
  create(input: InvoiceTemplateWrite, ctx: WriteContext): Promise<InvoiceTemplateResponse>
  update(
    templateId: string,
    input: InvoiceTemplateWrite,
    ctx: WriteContext,
  ): Promise<InvoiceTemplateResponse>
}

/** T07 — non-labor items and the usage rows that put them on an invoice (FR-BIL-2). */
export interface NonLaborService {
  listItems(ctx: ScopeContext, query: NonLaborItemsListQuery): Promise<NonLaborItemsListResponse>
  createItem(input: NonLaborItemWrite, ctx: WriteContext): Promise<NonLaborItemResponse>
  updateItem(
    itemId: string,
    input: NonLaborItemWrite,
    ctx: WriteContext,
  ): Promise<NonLaborItemResponse>
  retireItem(
    itemId: string,
    input: NonLaborItemRetireRequest,
    ctx: WriteContext,
  ): Promise<NonLaborItemResponse>
  recordUsage(input: NonLaborUsageCreateRequest, ctx: WriteContext): Promise<NonLaborUsageResponse>
  listUsage(ctx: ScopeContext, query: NonLaborUsageListQuery): Promise<NonLaborUsageListResponse>
  voidUsage(
    usageId: string,
    input: NonLaborUsageVoidRequest,
    ctx: WriteContext,
  ): Promise<NonLaborUsageResponse>
}

/* ────────────────────────────────────────────────────── T08 · quotations */

/** T08 — quotations: list, draft, send, reject, supersede, and accept-after-preview (§2.11). */
export interface QuotationService {
  list(ctx: ScopeContext, query: QuotationsListQuery): Promise<QuotationsListResponse>
  get(ctx: ScopeContext, quotationId: string): Promise<QuotationResponse>
  create(input: QuotationCreateRequest, ctx: WriteContext): Promise<QuotationResponse>
  update(
    quotationId: string,
    input: QuotationUpdateRequest,
    ctx: WriteContext,
  ): Promise<QuotationResponse>
  send(
    quotationId: string,
    input: QuotationTransitionRequest,
    ctx: WriteContext,
  ): Promise<QuotationResponse>
  reject(
    quotationId: string,
    input: QuotationTransitionRequest,
    ctx: WriteContext,
  ): Promise<QuotationResponse>
  supersede(
    quotationId: string,
    input: QuotationSupersedeRequest,
    ctx: WriteContext,
  ): Promise<QuotationResponse>
  /** `POST /quotations/{id}/accept/preview` — every price-list row before any write. */
  acceptPreview(ctx: ScopeContext, quotationId: string): Promise<QuotationAcceptPreviewResponse>
  accept(
    quotationId: string,
    input: QuotationAcceptRequest,
    ctx: WriteContext,
  ): Promise<QuotationResponse>
}

/* ────────────────────────────────────────────── T09 · the run and the lines */

/** T09 — the billing run: start (idempotent on the input snapshot) and read (§2.1). */
export interface BillingRunService {
  start(input: BillingRunCreateRequest, ctx: WriteContext): Promise<BillingRunCreateResponse>
  get(ctx: ScopeContext, runId: string): Promise<BillingRunResponse>
}

/** T09 — billing lines: the B-1 list, the trace popover, the billable flag and the K5 title. */
export interface BillingLineService {
  list(ctx: ScopeContext, query: BillingLinesListQuery): Promise<BillingLinesListResponse>
  get(ctx: ScopeContext, lineId: string): Promise<BillingLineResponse>
  /** `GET /traces/{trace_id}` — the «Why this number» popover's subject. */
  trace(ctx: ScopeContext, traceId: string): Promise<BillingTraceResponse>
  /** Draft lines only; an invoiced line is a correction (409 `UseCorrection`). */
  setBillable(
    lineId: string,
    input: BillingLineSetBillableRequest,
    ctx: WriteContext,
  ): Promise<BillingLineRow>
  /** K5: a reasoned, evidenced per-record title override — an `override`, never a swap. */
  setTitleOverride(
    lineId: string,
    input: BillingLineSetTitleOverrideRequest,
    ctx: WriteContext,
  ): Promise<BillingLineRow>
}

/* ───────────────────────────────────────────────────── T10 · corrections */

/**
 * T10 — the detector: one `billing_correction` per invoiced line whose source changed
 * (spec §2.7). Runs inside every billing run and on the events that re-open work.
 */
export type CorrectionDetectionResult = {
  correction_ids: string[]
  blocked_record_ids: string[]
  blocked_count: number
  skipped_record_ids: string[]
  skipped_count: number
}

export type CorrectionDetectionOptions = {
  /** Limit the detector to the invoiced originals skipped by one billing run. */
  attendanceRecordIds?: readonly string[]
}

export interface CorrectionDetector {
  detect(ctx: WriteContext, options?: CorrectionDetectionOptions): Promise<CorrectionDetectionResult>
}

/** T10 — the B-6 correction list and the `client_choice` routing (§2.7). */
export interface CorrectionService {
  list(
    ctx: ScopeContext,
    query: BillingCorrectionsListQuery,
  ): Promise<BillingCorrectionsListResponse>
  choose(
    correctionId: string,
    input: BillingCorrectionChooseRequest,
    ctx: WriteContext,
  ): Promise<BillingCorrectionResponse>
}

/** T10 — credit notes: create, second-approve, issue, void (§2.6, §2.7, §6.6 B-6). */
export interface CreditNoteService {
  create(
    invoiceId: string,
    input: CreditNoteCreateRequest,
    ctx: WriteContext,
  ): Promise<CreditNoteResponse>
  approve(
    creditNoteId: string,
    input: CreditNoteTransitionRequest,
    ctx: WriteContext,
  ): Promise<CreditNoteResponse>
  issue(
    creditNoteId: string,
    input: CreditNoteTransitionRequest,
    ctx: WriteContext,
  ): Promise<CreditNoteResponse>
  void(
    creditNoteId: string,
    input: CreditNoteTransitionRequest,
    ctx: WriteContext,
  ): Promise<CreditNoteResponse>
  list(ctx: ScopeContext, query: CreditNotesListQuery): Promise<CreditNotesListResponse>
}

/* ────────────────────────────────────────── T11 · profitability and coverage */

/** T11 — profitability: the latest snapshot(s) and the recompute job (§2.12). */
export interface ProfitabilityService {
  read(ctx: ScopeContext, query: ProfitabilityReadQuery): Promise<ProfitabilityReadResponse>
  compute(
    input: ProfitabilityComputeRequest,
    ctx: WriteContext,
  ): Promise<ProfitabilityComputeResponse>
}

/** T11 — the coverage-commitment snapshot read (RP-5, §2.10). */
export interface CoverageService {
  read(ctx: ScopeContext, query: CoverageReadQuery): Promise<CoverageReadResponse>
}

/* ────────────────────────────────────────── T12 · reconciliation classifier */

/**
 * T12 — the parallel-statement classifier (FR-BIL-8, §2.13). A READ-only tool: it never
 * writes billing lines. The statement is the parsed rows; the verdict is one of the four
 * and every finding names its row.
 */
export interface ReconciliationClassifier {
  classify(statement: ReconciliationStatement): Promise<ReconciliationClassifyResponse>
}

/* ────────────────────────────────────────────────────────────── the factories */
//
// One factories file per wave-1/2 lane, re-exported here once by the orchestrator before
// the wave starts (`money/payroll/index.ts` is the phase-5 precedent). A controller imports
// its service factory from THIS file; the lane replaces only the body of its own
// `*.factories.ts`. Nothing in a wave has a reason to edit this barrel.

export * from './pricing.factories.js'
export * from './classification.factories.js'
export * from './invoices.factories.js'
export * from './quotations.factories.js'
export * from './run.factories.js'
export * from './corrections.factories.js'
export * from './profitability.factories.js'
export * from './reconciliation.factories.js'

// `owedBy` is re-exported so a lane's own internal seams can throw the same message
// without reaching around the barrel.
export { owedBy } from './not-implemented.js'

// The ONE billing money file's functions are re-exported so a lane prices through the
// barrel and never re-implements a truncation (R-6).
export { grandTotal, lineAmount, taxAmount } from './amounts.js'

/* ───────────────────────────────── attendance approval registry (WFL → BIL) */
export {
  attendanceApprovalHooks,
  assertAttendanceApprovalsComplete,
  readAttendanceApprovals,
  summarizeIncompleteAttendanceApprovals,
} from './invoices/attendance-approval-hooks.js'
export type { AttendanceApprovalEvent, AttendanceApprovalVerdict } from './invoices/attendance-approval-hooks.js'
