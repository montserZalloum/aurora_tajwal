import { createHash } from 'node:crypto'
import type { Tx } from '../../platform/db/tx.js'

/** Keys for reasons whose identity carries behaviour in the application. */
export const RESERVED_REASON_DEFINITIONS = [
  { key: 'close.override_blocker', domain: 'close', code: 'RC-CL1', nameAr: 'إقفال الشهر رغم وجود بنود معلّقة', requiresNote: true, requiresApproval: true },
  { key: 'payroll.classification_override', domain: 'payroll', code: 'RC-P12', nameAr: 'احتساب الرواتب رغم نقص تصنيف أيام الدوام', requiresNote: true, requiresApproval: true },
  { key: 'payroll.negative_net.carry_forward', domain: 'payroll', code: 'RC-P08', nameAr: 'صافي سالب — ترحيل', requiresNote: true, requiresApproval: true },
  { key: 'payroll.negative_net.employer_absorbs', domain: 'payroll', code: 'RC-P09', nameAr: 'صافي سالب — تتحمله الشركة', requiresNote: true, requiresApproval: true },
  { key: 'payroll.negative_net.documented_suspension', domain: 'payroll', code: 'RC-P10', nameAr: 'صافي سالب — تعليق موثّق', requiresNote: true, requiresApproval: true },
  { key: 'billing.correction_detected', domain: 'billing', code: 'CORRECTION_DETECTED', nameAr: 'اكتشاف تصحيح بعد الإصدار', requiresNote: false, requiresApproval: false },
  { key: 'migration.personal_rate', domain: 'migration', code: 'MIG-PERSONAL-RATE', nameAr: 'سعر شخصي قائم مثبت من المصدر', requiresNote: true, requiresApproval: true },
  { key: 'migration.ss_pot', domain: 'migration', code: 'MIG-SS-POT', nameAr: 'وعاء ضمان اجتماعي يدوي قائم', requiresNote: true, requiresApproval: true },
  { key: 'migration.hold', domain: 'migration', code: 'MIG-HOLD', nameAr: 'تعليق صرف قائم وقت القطع', requiresNote: true, requiresApproval: true },
  { key: 'migration.exempt', domain: 'migration', code: 'MIG-EXEMPT', nameAr: 'إعفاء قائم وقت القطع', requiresNote: true, requiresApproval: true },
  { key: 'migration.inflight', domain: 'migration', code: 'MIG-INFLIGHT', nameAr: 'تحويل داخلي قائم عند تاريخ القطع', requiresNote: true, requiresApproval: true },
  { key: 'migration.unexplained', domain: 'migration', code: 'MIG-UNEXPLAINED', nameAr: 'تجاوز قائم بلا تفسير موثق', requiresNote: true, requiresApproval: true },
  { key: 'migration.control_explained', domain: 'migration', code: 'MIG-CONTROL-EXPLAINED', nameAr: 'فرق إجمالي تمت مراجعته وتفسيره', requiresNote: true, requiresApproval: false },
  { key: 'migration.opening_post', domain: 'migration', code: 'MIG-OPENING-POST', nameAr: 'ترحيل الأرصدة الافتتاحية بعد المطابقة', requiresNote: true, requiresApproval: false },
] as const

export function reservedReasonIdFor(legalEntityId: string, systemKey: string): string {
  return createHash('sha256')
    .update(`tajwal-seed:reason_code:reserved:${legalEntityId}:${systemKey}`)
    .digest('hex').slice(0, 26)
}

/** Ensure reserved reasons exist and are active for this entity; never create from a read path. */
export async function ensureReservedReasons(tx: Pick<Tx, 'query'>, legalEntityId: string): Promise<void> {
  for (const reason of RESERVED_REASON_DEFINITIONS) {
    const existing = await tx.query<{ id: string }>(
      'SELECT id FROM reason_code WHERE legal_entity_id = $1 AND system_key = $2',
      [legalEntityId, reason.key],
    )
    if (existing.rows[0]) continue
    const id = reservedReasonIdFor(legalEntityId, reason.key)
    try {
      await tx.query(
        `INSERT INTO reason_code (id, legal_entity_id, domain, system_key, name_ar, requires_note, requires_approval)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT DO NOTHING`,
        [id, legalEntityId, reason.domain, reason.key, reason.nameAr, reason.requiresNote, reason.requiresApproval],
      )
      const inserted = await tx.query<{ id: string }>(
        'SELECT id FROM reason_code WHERE legal_entity_id = $1 AND system_key = $2',
        [legalEntityId, reason.key],
      )
      if (!inserted.rows[0]) {
        const nameConflict = await tx.query<{ id: string; name_ar: string }>(
          `SELECT id, name_ar FROM reason_code
            WHERE legal_entity_id = $1 AND domain = $2 AND retired_at IS NULL
              AND lower(btrim(name_ar)) = lower(btrim($3)) LIMIT 1`,
          [legalEntityId, reason.domain, reason.nameAr],
        )
        if (nameConflict.rows[0]) {
          throw new Error(
            `cannot ensure reserved reason ${reason.key}: active reason "${nameConflict.rows[0].name_ar}" ` +
              `already uses its name in ${reason.domain} for legal entity ${legalEntityId}`,
          )
        }
        throw new Error(`could not ensure reserved reason ${reason.key} for legal entity ${legalEntityId}`)
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('cannot ensure reserved reason')) throw error
      throw new Error(`could not ensure reserved reason ${reason.key} (${id}) for legal entity ${legalEntityId}`, { cause: error })
    }
  }
}

export async function ensureReservedReasonsForExistingEntities(tx: Pick<Tx, 'query'>): Promise<void> {
  const { rows } = await tx.query<{ id: string }>('SELECT id FROM legal_entity ORDER BY id')
  for (const entity of rows) await ensureReservedReasons(tx, entity.id)
}

export async function reservedReasonId(
  tx: Pick<Tx, 'query'>,
  legalEntityId: string,
  systemKey: string,
): Promise<string> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM reason_code
      WHERE legal_entity_id = $1 AND system_key = $2 AND retired_at IS NULL`,
    [legalEntityId, systemKey],
  )
  if (!rows[0]) throw new Error(`reserved reason ${systemKey} is unavailable for legal entity ${legalEntityId}`)
  return rows[0].id
}
