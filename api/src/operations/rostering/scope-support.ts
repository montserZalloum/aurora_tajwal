import { DOMAIN_ERROR_CODES, DomainError, type FieldError } from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'

/**
 * PD-503 — the scope a cycle or pattern states: a site, and either one department of that
 * site or none (site-wide, «كل أقسام الموقع»). Shared by `cycle.service.ts` and
 * `pattern.service.ts` so both refuse the same things with the same field error.
 */

export function scopeRefusal(code: string, messageEn: string, messageAr: string): DomainError {
  const fields: FieldError[] = [{ path: 'scope_department_id', code, message_en: messageEn, message_ar: messageAr }]
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr,
    messageEn: `request body failed validation: scope_department_id: ${messageEn}`,
    details: { fields },
  })
}

/**
 * A department scope names a department OF the site — the foreign key alone accepts any
 * department, and a row filed under another site's department is offered by no screen of
 * either site.
 */
export async function assertDepartmentOfSite(siteId: string, departmentId: string | null): Promise<void> {
  if (departmentId === null) return
  const { rows } = await appPool().query('SELECT 1 FROM department WHERE id = $1 AND site_id = $2', [
    departmentId,
    siteId,
  ])
  if (rows.length === 0) {
    throw scopeRefusal(
      'department_not_in_site',
      `department ${departmentId} is not a department of site ${siteId}`,
      'القسم المختار ليس من أقسام هذا الموقع',
    )
  }
}
