import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import {
  billingRunClientApprovalHooks,
  invoiceClientApprovalHooks,
  type BillingRunClientApprovalEvent,
  type InvoiceClientApprovalEvent,
  type InvoiceClientApprovalVerdict,
} from '../../../money/billing/index.js'
import { createChainService } from '../index.js'

/**
 * The invoice issue's client-approval blocker (phase-7 spec §2.6, FR-WFL-4: «delay hits the
 * invoice, never payroll»), registered on `money/billing`'s own `invoiceClientApprovalHooks`
 * — the arrow is `WFL → BIL`, never the reverse (CONVENTIONS §1, `gates/p6/close-hooks.spec.ts`).
 * Moved here from `money/billing/invoices/service.ts` unchanged in behaviour (wave-1 closing run).
 *
 * For every source record: resolve its chain on the day; a `client_rep` station that gates
 * `invoice` must hold an `approved` `client_approval` row for the record, else the record
 * counts as outstanding. A record whose chain does not resolve (`ChainNotResolved`) is not
 * gated — the chain, not billing, decides whether a client station exists.
 */
async function onInvoiceIssue(event: InvoiceClientApprovalEvent): Promise<InvoiceClientApprovalVerdict> {
  const chain = createChainService()
  let outstanding = 0
  const approvedRefs: string[] = []
  for (const record of event.records) {
    try {
      const resolved = await chain.resolve(
        {
          legalEntityId: record.legalEntityId,
          departmentId: record.departmentId,
          siteId: record.siteId,
          clientId: record.clientId,
          workPackageId: record.workPackageId,
          entryDate: record.entryDate,
        },
        event.tx,
      )
      const station = resolved.stations.find(
        (candidate) => candidate.station_kind === 'client_rep' && candidate.gates.includes('invoice'),
      )
      if (!station) continue
      const { rows } = await event.tx.query<{ id: string; state: string }>(
        `SELECT ca.id, ca.state
           FROM client_approval ca
           JOIN attendance_record ar
             ON ar.id = ca.attendance_record_id
            AND ar.legal_entity_id = $3
          WHERE ca.attendance_record_id = $1 AND ca.station_id = $2`,
        [record.attendanceRecordId, station.id, record.legalEntityId],
      )
      const approval = rows[0]
      if (!approval || approval.state !== 'approved') outstanding += 1
      else approvedRefs.push(approval.id)
    } catch (error) {
      if (error instanceof DomainError && error.code === DOMAIN_ERROR_CODES.ChainNotResolved) continue
      throw error
    }
  }
  return { outstanding, approvedRefs }
}

export function registerInvoiceClientApprovalSubscriptions(): void {
  invoiceClientApprovalHooks.register('workflow_invoice_client_approval', onInvoiceIssue)
}

/**
 * Billing-run selection asks the same question as invoice issue, but keeps the blocked
 * record ids so a run can count them without creating a line.  This lives in workflow,
 * beside the invoice subscriber, because only workflow knows how a chain resolves on a day.
 */
async function onBillingRunStart(
  event: BillingRunClientApprovalEvent,
): Promise<{ outstandingAttendanceRecordIds: string[]; approvedRefs: string[] }> {
  const chain = createChainService()
  const outstandingAttendanceRecordIds: string[] = []
  const approvedRefs: string[] = []
  for (const record of event.records) {
    try {
      const resolved = await chain.resolve(
        {
          legalEntityId: record.legalEntityId,
          departmentId: record.departmentId,
          siteId: record.siteId,
          clientId: record.clientId,
          workPackageId: record.workPackageId,
          entryDate: record.entryDate,
        },
        event.tx,
      )
      const station = resolved.stations.find(
        (candidate) => candidate.station_kind === 'client_rep' && candidate.gates.includes('invoice'),
      )
      if (!station) continue
      const { rows } = await event.tx.query<{ id: string; state: string }>(
        `SELECT ca.id, ca.state
           FROM client_approval ca
           JOIN attendance_record ar
             ON ar.id = ca.attendance_record_id
            AND ar.legal_entity_id = $3
          WHERE ca.attendance_record_id = $1 AND ca.station_id = $2`,
        [record.attendanceRecordId, station.id, record.legalEntityId],
      )
      const approval = rows[0]
      if (!approval || approval.state !== 'approved') outstandingAttendanceRecordIds.push(record.attendanceRecordId)
      else approvedRefs.push(approval.id)
    } catch (error) {
      if (error instanceof DomainError && error.code === DOMAIN_ERROR_CODES.ChainNotResolved) continue
      throw error
    }
  }
  return { outstandingAttendanceRecordIds, approvedRefs }
}

export function registerBillingRunClientApprovalSubscriptions(): void {
  billingRunClientApprovalHooks.register('workflow_billing_run_client_approval', onBillingRunStart)
}
