import { NotFoundException } from '@nestjs/common'
import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import type { UnsignedSheetDaysQuery, UnsignedSheetDaysResponse } from '@tajwal/contracts'
import type { ScopeContext } from '../../kernel/iam/index.js'
import { appPool } from '../../platform/db/pool.js'
import { today } from '../../platform/time.js'

export async function readUnsignedSheetDays(
  scope: ScopeContext,
  query: UnsignedSheetDaysQuery,
): Promise<UnsignedSheetDaysResponse> {
  const asOf = today()
  const dateFrom = new Date(`${query.through_date}T00:00:00Z`)
  dateFrom.setUTCDate(dateFrom.getUTCDate() - query.days + 1)
  const from = dateFrom.toISOString().slice(0, 10)
  const pool = appPool()
  const { rows: departmentRows } = await pool.query<{ legal_entity_id: string; site_id: string; client_id: string }>(
    `SELECT d.legal_entity_id, d.site_id, s.client_id
       FROM department d JOIN site s ON s.id = d.site_id
      WHERE d.id = $1`,
    [query.department_id],
  )
  const department = departmentRows[0]
  if (!department || department.legal_entity_id !== scope.principal.legalEntityId) {
    throw new NotFoundException(`department ${query.department_id} does not exist`)
  }
  const inScope = scope.scopes.some((granted) =>
    (granted.kind === 'legal_entity' && granted.ref === department.legal_entity_id)
      || (granted.kind === 'client' && granted.ref === department.client_id)
      || (granted.kind === 'site' && granted.ref === department.site_id)
      || (granted.kind === 'department' && granted.ref === query.department_id),
  )
  if (!inScope) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.PermissionDenied,
      status: 403,
      messageAr: 'ليست لديك صلاحية لهذا القسم',
      messageEn: `department ${query.department_id} is outside the caller's active data scopes`,
      details: { department_id: query.department_id },
    })
  }
  const { rows } = await pool.query<{ count: number }>(
    `SELECT count(*)::int AS count
       FROM generate_series($3::date, $4::date, interval '1 day') day(day_date)
       JOIN department d ON d.id = $1 AND d.legal_entity_id = $2
        AND d.opened_on <= day.day_date::date
        AND (d.closed_on IS NULL OR day.day_date::date < d.closed_on)
      WHERE EXISTS (
        SELECT 1 FROM data_scope ds
         WHERE ds.user_account_id = $5 AND ds.withdrawn_at IS NULL
           AND ds.valid_from <= $6::date AND (ds.valid_to IS NULL OR $6::date < ds.valid_to)
           AND ((ds.scope_kind = 'legal_entity' AND ds.scope_ref = d.legal_entity_id)
             OR (ds.scope_kind = 'client' AND ds.scope_ref = (SELECT s.client_id FROM site s WHERE s.id = d.site_id))
             OR (ds.scope_kind = 'site' AND ds.scope_ref = d.site_id)
             OR (ds.scope_kind = 'department' AND ds.scope_ref = d.id))
      )
      AND (
        EXISTS (SELECT 1 FROM attendance_record ar
                 WHERE ar.legal_entity_id = d.legal_entity_id AND ar.department_id = d.id
                   AND ar.entry_date = day.day_date::date)
        OR EXISTS (SELECT 1 FROM daily_sheet ds
                    WHERE ds.legal_entity_id = d.legal_entity_id AND ds.department_id = d.id
                      AND ds.sheet_date = day.day_date::date)
      )
      AND NOT EXISTS (SELECT 1 FROM daily_sheet ds
                       WHERE ds.legal_entity_id = d.legal_entity_id AND ds.department_id = d.id
                         AND ds.sheet_date = day.day_date::date AND ds.status <> 'open')`,
    [query.department_id, scope.principal.legalEntityId, from, query.through_date, scope.principal.userAccountId, asOf],
  )
  return {
    department_id: query.department_id,
    date_from: from,
    date_to: query.through_date,
    count: rows[0]?.count ?? 0,
  }
}
