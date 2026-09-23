import type { Tx } from '../../../platform/db/tx.js'
import { createHookRegistry } from '../../../platform/hooks.js'

/**
 * Billing's OWN registry for the issue's client-approval blocker (spec §2.6, FR-WFL-4:
 * «delay hits the invoice, never payroll»). CONVENTIONS §1: the arrow is `WFL → BIL`, never
 * the reverse — `invoices/service.ts` used to import `createChainService` from
 * `surfaces/workflow` directly, which `gates/p6/close-hooks.spec.ts` refuses (wave-1 closing
 * run). The chain resolution and the `client_approval` read now live in
 * `surfaces/workflow/subscriptions/invoice-client-approval.ts`, which registers here at boot —
 * the same shape as payroll's `closeHooks` (`money/payroll/close/close-hooks.ts`, P6-T11b).
 *
 * With no subscriber registered (a spec that calls the service without booting `AppModule`)
 * the blocker reports nothing outstanding — exactly as payroll's close runs without its
 * policy check there. The HTTP route always has it: `WorkflowModule.onModuleInit` registers it.
 */
export type InvoiceClientApprovalRecord = {
  attendanceRecordId: string
  legalEntityId: string
  departmentId: string
  siteId: string
  clientId: string
  workPackageId: string | null
  entryDate: string
}

export type InvoiceClientApprovalEvent = {
  /** The issue's own transaction — the hook joins it, never opens one. */
  tx: Tx
  records: readonly InvoiceClientApprovalRecord[]
}

export type InvoiceClientApprovalVerdict = {
  /** Source records whose client station gates `invoice` and has not approved. */
  outstanding: number
  /** The `client_approval` ids that did approve — the invoice's `client_approval_ref`. */
  approvedRefs: string[]
}

export const invoiceClientApprovalHooks = createHookRegistry<
  InvoiceClientApprovalEvent,
  InvoiceClientApprovalVerdict
>('billing_invoice_client_approval')

/**
 * The run's sibling hook.  It intentionally uses the same record value and the same
 * workflow-owned registration point as invoice issue: billing learns the verdict without
 * importing the workflow surface (W2-4 / CONVENTIONS §1).  A run needs the ids rather than
 * only a count so it can exclude held-back records while still counting them.
 */
export type BillingRunClientApprovalVerdict = {
  outstandingAttendanceRecordIds: string[]
  approvedRefs: string[]
}

export type BillingRunClientApprovalEvent = InvoiceClientApprovalEvent

export const billingRunClientApprovalHooks = createHookRegistry<
  BillingRunClientApprovalEvent,
  BillingRunClientApprovalVerdict
>('billing_run_client_approval')
