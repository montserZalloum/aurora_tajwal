import type pg from 'pg'
import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'

/**
 * surfaces/portals/portal-scope.ts — P6-T10. The two HARD predicates spec §2.9's
 * last paragraph and §2.10 restate for the portals — narrower than an ordinary
 * `kernel/iam` `ScopeContext`, and deliberately never consulting `data_scope` at
 * all:
 *
 *   - the external rep's `client_id` — `external_user_link.client_id`, never a
 *     `data_scope` row. A misconfigured `data_scope` row naming a department of a
 *     DIFFERENT client must still lose (M5 §2/§3, gates/p6/portal-scope-predicate).
 *   - the employee's own `person_id` — `user_account.person_id`, never a
 *     `data_scope` row either (M12 case 1: a department scope given to the account
 *     on purpose must not widen `/portal/me/*`).
 *
 * Both refuse with the SAME 403 `PermissionDenied` — never a 404, so a rep
 * fishing for another client's department id (or a station probing another
 * person's id) learns nothing about whether the row even exists.
 */

type Queryable = Pick<pg.Pool | pg.PoolClient, 'query'>

function permissionDenied(messageEn: string, details: Record<string, unknown>): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.PermissionDenied,
    status: 403,
    messageAr: 'ليست لديك صلاحية لهذا الإجراء',
    messageEn,
    details,
  })
}

/**
 * The rep's OWN client (spec §2.9's last paragraph: the external `ScopeContext`
 * always carries `client_id = external_user_link.client_id` as a hard predicate
 * on top of `data_scope`). An external session with no link — never produced by
 * the real invite path (spec §2.9), only by a misconfiguration or a stray test
 * account — is refused the same way a missing scope is refused everywhere else.
 */
export async function externalClientOf(userAccountId: string, tx: Queryable): Promise<string> {
  const { rows } = await tx.query<{ client_id: string }>(
    'SELECT client_id FROM external_user_link WHERE user_account_id = $1',
    [userAccountId],
  )
  const clientId = rows[0]?.client_id
  if (!clientId) {
    throw permissionDenied(
      `external session ${userAccountId} carries no external_user_link — no client to scope the portal to`,
      { user_account_id: userAccountId },
    )
  }
  return clientId
}

/**
 * 403, never 404 (M5 §3; gates/p6/portal-scope-predicate) — a department whose
 * site's client is not `clientId`, even when a `data_scope` row names the
 * department directly (the misconfiguration `kernel/iam`'s `scoped()` would
 * otherwise honour). This predicate outranks that row, spec §2.9's own words.
 */
export async function assertDepartmentInClient(
  departmentId: string,
  clientId: string,
  tx: Queryable,
): Promise<void> {
  const { rows } = await tx.query<{ client_id: string }>(
    `SELECT s.client_id
       FROM department d
       JOIN site s ON s.id = d.site_id
      WHERE d.id = $1`,
    [departmentId],
  )
  const row = rows[0]
  if (!row || row.client_id !== clientId) {
    throw permissionDenied(`department ${departmentId} is not within client ${clientId}'s scope`, {
      department_id: departmentId,
      client_id: clientId,
    })
  }
}

/**
 * The employee's own person (`user_account.person_id`, 0105's `user_account_person_fk`)
 * — never the session's `data_scope` (M12 case 1). A staff session holding
 * `employee_self_service` with no person bound — a misconfiguration, or the
 * gate's own probe — is refused the same 403 `assertDepartmentInClient` uses.
 */
export async function employeePersonOf(userAccountId: string, tx: Queryable): Promise<string> {
  const { rows } = await tx.query<{ person_id: string | null }>(
    'SELECT person_id FROM user_account WHERE id = $1',
    [userAccountId],
  )
  const personId = rows[0]?.person_id
  if (!personId) {
    throw permissionDenied(
      `staff session ${userAccountId} carries no person_id — /portal/me/* has nothing to scope to`,
      { user_account_id: userAccountId },
    )
  }
  return personId
}

/** `period` ('YYYY-MM') → its last calendar day ('YYYY-MM-DD'), UTC — shared by the
 *  daily/monthly sheet and the employee's own attendance/leave reads, both of which
 *  filter `entry_date` by a `[from, to]` inclusive range rather than a text prefix. */
export function monthEnd(period: string): string {
  const [yearStr, monthStr] = period.split('-')
  const year = Number(yearStr)
  const month = Number(monthStr)
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return `${period}-${String(lastDay).padStart(2, '0')}`
}
