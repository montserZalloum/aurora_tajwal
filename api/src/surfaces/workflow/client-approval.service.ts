import type { ClientPendingQuery, ClientPendingResponse } from '@tajwal/contracts'
import type { ScopeContext } from '../../kernel/iam/index.js'
import { withTransaction, type Tx } from '../../platform/db/tx.js'
import { today } from '../../platform/time.js'
import { loadStationById } from './chain.service.js'
import type { ClientApprovalService } from './index.js'
import { clientPendingRead, recipientsForRoleWithinScope } from './approval.service.js'
import { createNotificationRouter } from './notifications.factories.js'

/**
 * `PgClientApprovalService` — P6-T04 (spec §2.4, FR-WFL-4). `reopenOnEdit` is the EDIT
 * path (a phase-3 adjustment, or the roster-flip subscription calling through
 * `ApprovalService.reopen`) touching a record whose client item was `approved`/
 * `rejected` — distinct from `ApprovalService.reject`'s own client-reopen (the REJECTION
 * path, spec §2.4's second bullet, landed by T03 in `approval.service.ts`'s
 * `rejectAtHoldingStation`).
 */

type RecordScopeRow = {
  department_id: string | null
  department_name_ar: string | null
  site_id: string
  client_id: string
  legal_entity_id: string
  entry_date: string
  person_name_ar: string
}

function recordSubject(scope: Pick<RecordScopeRow, 'person_name_ar' | 'entry_date' | 'department_name_ar'>): string {
  return [scope.person_name_ar, scope.entry_date, scope.department_name_ar]
    .filter((part): part is string => Boolean(part))
    .join(' · ') || 'سجل الحضور'
}

async function loadRecordScope(tx: Tx, recordId: string): Promise<RecordScopeRow | undefined> {
  const { rows } = await tx.query<RecordScopeRow>(
    `SELECT ar.department_id, department.name_ar AS department_name_ar,
            ar.site_id, s.client_id, ar.legal_entity_id,
            ar.entry_date::text AS entry_date, person.name_ar AS person_name_ar
       FROM attendance_record ar
       JOIN site s ON s.id = ar.site_id
       JOIN person ON person.id = ar.person_id
       LEFT JOIN department ON department.id = ar.department_id
      WHERE ar.id = $1`,
    [recordId],
  )
  return rows[0]
}

/** Spec §2.4 ¶4: the client's approvers are notified when their own item re-opens under
 *  them — the SAME `client_approval_pending` kind T03's HR-reject path already raises
 *  (`approval.service.ts`'s `notifyClientApprovalPending`), reusing its exact recipient
 *  query (`recipientsForRoleWithinScope`, exported for this file) rather than a second,
 *  possibly-diverging copy of "who holds the client station's role in this scope". */
async function notifyClientApprovalPendingOnReopen(
  tx: Tx,
  recordId: string,
  scope: RecordScopeRow,
  clientStationId: string,
): Promise<void> {
  const station = await loadStationById(tx, clientStationId, scope.legal_entity_id)
  if (!station) return

  const recipients = await recipientsForRoleWithinScope(tx, station.role_id, {
    departmentId: scope.department_id,
    siteId: scope.site_id,
    clientId: scope.client_id,
    legalEntityId: scope.legal_entity_id,
  })
  for (const recipientUserId of recipients) {
    await createNotificationRouter().notify(
      {
        kind: 'client_approval_pending',
        severity: 'warning',
        entity: { type: 'attendance_record', id: recordId },
        recipients: { userIds: [recipientUserId] },
        titleAr: 'إعادة فتح بند موافقة العميل',
        bodyAr: `أعاد تعديل لاحق على السجل ${recordSubject(scope)} فتح بند موافقة العميل`,
        dedupeKey: `client_approval_pending:${recordId}:${recipientUserId}:${today()}`,
      },
      tx,
    )
  }
}

/**
 * `reopenOnEdit(recordId, reasonCodeId, tx)` (`index.ts`'s own doc comment). An
 * `approved`/`rejected` client item becomes `reopened`, `reopened_count + 1`,
 * `last_reason_code_id` set to `reasonCodeId`, `completed_at = NULL` — AD-3: the item's
 * earlier `approve` `approval_action` row is NEVER touched, only the `client_approval`
 * row itself. A `pending` item (or no item at all — a chain with no client station, or a
 * record whose client item never opened) is left exactly as it is.
 *
 * The UPDATE's own `WHERE state IN ('approved', 'rejected')` is both the read and the
 * lock in one round trip (no separate `SELECT … FOR UPDATE`): a row this predicate does
 * not match is provably not this function's business, so there is nothing to lock.
 */
async function reopenOnEdit(recordId: string, reasonCodeId: string | null, tx?: Tx): Promise<void> {
  const run = async (t: Tx): Promise<void> => {
    const { rows } = await t.query<{ id: string; station_id: string }>(
      `UPDATE client_approval
          SET state = 'reopened', reopened_count = reopened_count + 1,
              last_reason_code_id = $2, completed_at = NULL
        WHERE attendance_record_id = $1 AND state IN ('approved', 'rejected')
        RETURNING id, station_id`,
      [recordId, reasonCodeId],
    )
    const updated = rows[0]
    if (!updated) return // pending, not_required, already-reopened, or no item — untouched

    const scope = await loadRecordScope(t, recordId)
    if (!scope) return
    await notifyClientApprovalPendingOnReopen(t, recordId, scope, updated.station_id)
  }
  if (tx) await run(tx)
  else await withTransaction(run)
}

export function createPgClientApprovalService(): ClientApprovalService {
  return {
    pending(query: ClientPendingQuery, ctx: ScopeContext): Promise<ClientPendingResponse> {
      return clientPendingRead(query, ctx)
    },
    reopenOnEdit,
  }
}
