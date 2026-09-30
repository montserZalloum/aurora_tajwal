import {
  type ClosePoliciesResponse,
  DOMAIN_ERROR_CODES,
  DomainError,
  type ClosePoliciesQuery,
  type ClosePolicyRow,
  type UpdateClosePolicyInput,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../kernel/audit/index.js'
import { appPool } from '../../platform/db/pool.js'
import { pageOf, pagedList } from '../../platform/http/pagination.js'
import type { WriteContext } from '../../platform/db/repository.js'
import type { Tx } from '../../platform/db/tx.js'
import type { ClosePolicyService } from './index.js'
import { createNotificationRouter } from './notifications.factories.js'

/**
 * P6-T11 — `PgClosePolicyService` (spec §1.3, §2.7; FR-WFL-5; PD-455).
 *
 * `resolveFor` is the THREE-deep fallback the interface's own doc comment names: the
 * department's dated row, then the legal entity's default row (`department_id IS
 * NULL`), then — for either a MISSING row or a landed row whose `target_day_of_month`
 * is NULL — the shipped default (proposer `payroll_accountant`, approver `hr`,
 * `alert_days_before = 2`, target day from `payroll_setting.close_target_day`). A
 * missing `close_policy` row is never an error: the shipped default IS the policy
 * until somebody configures one (0605's own header).
 */

/**
 * The synthetic `id` prefix `shippedDefault` returns — never a real `close_policy`
 * row. `periods.service.ts`'s `requireClosePolicyRole` reads this to decide whether
 * there is anything NEW to enforce: the shipped default names exactly the roles the
 * authz matrix already restricts `propose_close`/`approve_close` to (PD-455's own
 * shape), so an account that already passed the route's coarse permission gate with
 * NO configured `close_policy` row has nothing further this check would catch — only
 * a department that has CONFIGURED a policy (department- or entity-level) narrows
 * who may act beyond the matrix's own restriction.
 */
export const CLOSE_POLICY_SHIPPED_DEFAULT_PREFIX = 'close_policy:default:'

export function isShippedDefaultClosePolicy(policy: ClosePolicyRow): boolean {
  return policy.id.startsWith(CLOSE_POLICY_SHIPPED_DEFAULT_PREFIX)
}

type ClosePolicyDbRow = {
  id: string
  legal_entity_id: string
  department_id: string | null
  proposer_role_id: string
  approver_role_id: string
  target_day_of_month: number | null
  alert_days_before: number
  working_hours_only: boolean
  valid_from: string
  valid_to: string | null
}

const COLUMNS =
  `id, legal_entity_id, department_id, proposer_role_id, approver_role_id, ` +
  `target_day_of_month, alert_days_before, working_hours_only, ` +
  `valid_from::text AS valid_from, valid_to::text AS valid_to`

function mapRow(row: ClosePolicyDbRow): ClosePolicyRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    department_id: row.department_id,
    proposer_role_id: row.proposer_role_id,
    approver_role_id: row.approver_role_id,
    target_day_of_month: row.target_day_of_month,
    alert_days_before: row.alert_days_before,
    working_hours_only: row.working_hours_only,
    valid_from: row.valid_from,
    valid_to: row.valid_to,
  }
}

async function closeTargetDayFor(runner: { query: Tx['query'] }, legalEntityId: string): Promise<number> {
  const { rows } = await runner.query<{ close_target_day: number }>(
    'SELECT close_target_day FROM payroll_setting WHERE legal_entity_id = $1',
    [legalEntityId],
  )
  // 0500's own column DEFAULT — read here rather than assumed, so a legal entity that
  // never had a `payroll_setting` row written (the row is created by T15's settings
  // service on first PUT, spec §1.8) still resolves a usable target day.
  return rows[0]?.close_target_day ?? 5
}

async function roleIdForCode(runner: { query: Tx['query'] }, code: string): Promise<string | null> {
  const { rows } = await runner.query<{ id: string }>('SELECT id FROM role WHERE code = $1', [code])
  return rows[0]?.id ?? null
}

/** The shipped default when no `close_policy` row (department- or entity-level) resolves. */
async function shippedDefault(
  runner: { query: Tx['query'] },
  legalEntityId: string,
  departmentId: string,
  on: string,
): Promise<ClosePolicyRow> {
  const [proposerRoleId, approverRoleId, targetDay] = await Promise.all([
    roleIdForCode(runner, 'payroll_accountant'),
    roleIdForCode(runner, 'hr'),
    closeTargetDayFor(runner, legalEntityId),
  ])
  // The base catalogue (migration 0005) always seeds these two codes in a real
  // environment; a caller that only needs ONE of the two roles this call resolves
  // (`requireClosePolicyRole` checking only `proposer_role_id`, say) must not be
  // refused just because the OTHER role's code has not been granted to anyone yet in
  // THIS environment — a code with no matching `role` row still names a role nobody
  // can hold, so `actorHoldsRoleInDepartment`/`roleCodeById` correctly answer "no
  // holder"/"unknown" for it downstream, never a 500.
  return {
    // Synthetic — this is not a row, so it carries no id another table could reference.
    id: `close_policy:default:${departmentId}`,
    legal_entity_id: legalEntityId,
    department_id: null,
    proposer_role_id: proposerRoleId ?? 'payroll_accountant',
    approver_role_id: approverRoleId ?? 'hr',
    target_day_of_month: targetDay,
    alert_days_before: 2,
    working_hours_only: false,
    valid_from: on,
    valid_to: null,
  }
}

/** `yyyy-MM` → the prior month (`close/support.ts`'s `addMonth`, run backwards). */
function previousMonth(yearMonth: string): string {
  const year = Number(yearMonth.slice(0, 4))
  const month = Number(yearMonth.slice(5, 7))
  if (month === 1) return `${year - 1}-12`
  return `${year}-${String(month - 1).padStart(2, '0')}`
}

async function legalEntityIdForDepartment(
  runner: { query: Tx['query'] },
  departmentId: string,
): Promise<string | null> {
  const { rows } = await runner.query<{ legal_entity_id: string }>(
    `SELECT s.legal_entity_id FROM department d JOIN site s ON s.id = d.site_id WHERE d.id = $1`,
    [departmentId],
  )
  return rows[0]?.legal_entity_id ?? null
}

/** With a resolved row's `target_day_of_month` NULL, substitute `payroll_setting.close_target_day` (0605's own comment). */
async function withTargetDayFallback(
  runner: { query: Tx['query'] },
  row: ClosePolicyRow,
): Promise<ClosePolicyRow> {
  if (row.target_day_of_month !== null) return row
  return { ...row, target_day_of_month: await closeTargetDayFor(runner, row.legal_entity_id) }
}

/** Shared by `resolveFor` (the public method) and `runCloseTargetAlerts` (which needs it per period, without going through `this`). */
async function resolveForImpl(departmentId: string, on: string): Promise<ClosePolicyRow> {
  const pool = appPool()
  const { rows: deptRows } = await pool.query<ClosePolicyDbRow>(
    `SELECT ${COLUMNS} FROM close_policy
      WHERE department_id = $1
        AND valid_from <= $2::date AND (valid_to IS NULL OR $2::date < valid_to)
      ORDER BY valid_from DESC LIMIT 1`,
    [departmentId, on],
  )
  const deptRow = deptRows[0]
  if (deptRow) return withTargetDayFallback(pool, mapRow(deptRow))

  const legalEntityId = await legalEntityIdForDepartment(pool, departmentId)
  if (legalEntityId) {
    const { rows: entityRows } = await pool.query<ClosePolicyDbRow>(
      `SELECT ${COLUMNS} FROM close_policy
        WHERE legal_entity_id = $1 AND department_id IS NULL
          AND valid_from <= $2::date AND (valid_to IS NULL OR $2::date < valid_to)
        ORDER BY valid_from DESC LIMIT 1`,
      [legalEntityId, on],
    )
    const entityRow = entityRows[0]
    if (entityRow) return withTargetDayFallback(pool, mapRow(entityRow))
  }

  return shippedDefault(pool, legalEntityId ?? '', departmentId, on)
}

export function createPgClosePolicyService(): ClosePolicyService {
  return {
    async list(query: ClosePoliciesQuery): Promise<ClosePoliciesResponse> {
      const pool = appPool()
      const values: unknown[] = []
      let where = ''
      if (query.department_id !== undefined) {
        values.push(query.department_id)
        where = [
          'cp.valid_from <= CURRENT_DATE',
          'AND (cp.valid_to IS NULL OR CURRENT_DATE < cp.valid_to)',
          'AND (',
          '  (cp.department_id = $1 AND NOT EXISTS (',
          '    SELECT 1 FROM close_policy own_newer',
          '     WHERE own_newer.department_id = $1',
          '       AND own_newer.valid_from <= CURRENT_DATE',
          '       AND (own_newer.valid_to IS NULL OR CURRENT_DATE < own_newer.valid_to)',
          '       AND own_newer.valid_from > cp.valid_from',
          '  ))',
          '  OR (cp.department_id IS NULL AND NOT EXISTS (',
          '    SELECT 1 FROM close_policy own',
          '     WHERE own.department_id = $1',
          '       AND own.valid_from <= CURRENT_DATE',
          '       AND (own.valid_to IS NULL OR CURRENT_DATE < own.valid_to)',
          '  ) AND NOT EXISTS (',
          '    SELECT 1 FROM close_policy entity_newer',
          '     WHERE entity_newer.department_id IS NULL',
          '       AND entity_newer.valid_from <= CURRENT_DATE',
          '       AND (entity_newer.valid_to IS NULL OR CURRENT_DATE < entity_newer.valid_to)',
          '       AND entity_newer.valid_from > cp.valid_from',
          '  ))',
          ')',
        ].join(' ')
      }
      return pagedList<ClosePolicyRow, Record<string, never>>(pool, {
        select: COLUMNS,
        from: 'close_policy cp',
        where,
        values,
        orderBy: ['department_id ASC', 'valid_from DESC', 'id ASC'],
        mapRow: (raw) => mapRow(raw as unknown as ClosePolicyDbRow),
        mapTotals: () => ({}),
        page: pageOf(query),
      })
    },

    async update(id: string, input: UpdateClosePolicyInput, by: WriteContext): Promise<ClosePolicyRow> {
      // Mirrors `close_policy_proposer_ne_approver` (0605) at the service, in addition
      // to `updateClosePolicySchema`'s own edge `superRefine` — PD-455's segregation is
      // asserted twice on purpose (CONVENTIONS §4's belt-and-braces for a sensitive
      // action the DB CHECK alone would only report as a bare 23514).
      if (input.proposer_role_id === input.approver_role_id) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.ValidationFailed,
          status: 422,
          messageAr: 'يجب أن يختلف دور المقترح عن دور المعتمد',
          messageEn: 'the proposer and the approver must be different roles (close_policy_proposer_ne_approver)',
          details: { fields: [{ path: 'approver_role_id', code: 'same_as_proposer' }] },
        })
      }
      const pool = appPool()
      const { rows } = await pool.query<ClosePolicyDbRow>(
        `UPDATE close_policy
            SET proposer_role_id = $2, approver_role_id = $3,
                target_day_of_month = $4, alert_days_before = $5
          WHERE id = $1
        RETURNING ${COLUMNS}`,
        [id, input.proposer_role_id, input.approver_role_id, input.target_day_of_month, input.alert_days_before],
      )
      const row = rows[0]
      if (!row) throw new Error(`close_policy ${id} does not exist`)
      await createAuditWriter().write({
        actorId: by.actorId,
        legalEntityId: row.legal_entity_id,
        actorRole: by.actorRole,
        realm: by.realm,
        entityType: 'close_policy',
        entityId: id,
        action: 'update',
        before: null,
        after: {
          proposer_role_id: input.proposer_role_id,
          approver_role_id: input.approver_role_id,
          target_day_of_month: input.target_day_of_month,
          alert_days_before: input.alert_days_before,
        },
        reason: by.reason ?? null,
        reasonCodeId: null,
        ip: by.ip ?? null,
        station: by.station ?? null,
        requestId: by.requestId,
      })
      return mapRow(row)
    },

    async resolveFor(departmentId: string, on: string): Promise<ClosePolicyRow> {
      return resolveForImpl(departmentId, on)
    },

    async runCloseTargetAlerts(tx: Tx, asOf: string): Promise<number> {
      // `close/support.ts`'s `daysLate` doc comment: the target day is a day of the
      // FOLLOWING month by which the PRIOR month closes ("for 2026-05 with target 5
      // the deadline is 2026-06-05"). So `asOf`'s relevant period is the month BEFORE
      // `asOf`'s own month, never `asOf`'s own month.
      const yearMonth = previousMonth(asOf.slice(0, 7))
      const day = Number(asOf.slice(8, 10))
      const { rows: periods } = await tx.query<{ id: string; department_id: string }>(
        `SELECT id, department_id FROM accounting_period
          WHERE year_month = $1 AND status NOT IN ('proposed', 'closed')`,
        [yearMonth],
      )
      const router = createNotificationRouter()
      let count = 0
      for (const period of periods) {
        const policy = await resolveForImpl(period.department_id, asOf)
        const target = policy.target_day_of_month
        if (target === null) continue
        const isAlertDay = day === target - policy.alert_days_before
        const isTargetDay = day === target
        if (!isAlertDay && !isTargetDay) continue

        const { rows: roleRows } = await tx.query<{ code: string }>(
          'SELECT code FROM role WHERE id = $1',
          [policy.proposer_role_id],
        )
        const proposerRoleCode = roleRows[0]?.code
        if (!proposerRoleCode) continue

        const { inserted } = await router.notify(
          {
            kind: 'close_target_alert',
            severity: 'warning',
            entity: { type: 'accounting_period', id: period.id },
            recipients: {
              roleCode: proposerRoleCode,
              scope: { kind: 'department', ref: period.department_id },
            },
            titleAr: 'تنبيه اقتراب موعد إقفال الفترة',
            bodyAr: `الفترة ${yearMonth} تقترب من موعد الإقفال المستهدف — لم تُقترح بعد.`,
            link: null,
            // spec §1.4: kind + entity + recipient + day. `notify()` appends the
            // recipient itself (this file's own header does not repeat that reasoning
            // — see `notifications/router.ts`), so this key names the period and the
            // dedupe DAY only; `asOf`, never `today()`, is the day this fires FOR.
            dedupeKey: `close_target_alert:${period.id}:${asOf}`,
          },
          tx,
        )
        count += inserted
      }
      return count
    },
  }
}
