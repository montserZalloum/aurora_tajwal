import { appPool } from '../../../src/platform/db/pool.js'
import { reasonCodeId } from '../p1/keys.js'

const MIGRATION_REASONS = [
  { code: 'MIG-PERSONAL-RATE', nameAr: 'سعر شخصي قائم مثبت من المصدر', requiresApproval: true },
  { code: 'MIG-SS-POT', nameAr: 'وعاء ضمان اجتماعي يدوي قائم', requiresApproval: true },
  { code: 'MIG-HOLD', nameAr: 'تعليق صرف قائم وقت القطع', requiresApproval: true },
  { code: 'MIG-EXEMPT', nameAr: 'إعفاء قائم وقت القطع', requiresApproval: true },
  { code: 'MIG-INFLIGHT', nameAr: 'تحويل داخلي قائم عند تاريخ القطع', requiresApproval: true },
  { code: 'MIG-UNEXPLAINED', nameAr: 'تجاوز قائم بلا تفسير موثق', requiresApproval: true },
  { code: 'MIG-CONTROL-EXPLAINED', nameAr: 'فرق إجمالي تمت مراجعته وتفسيره', requiresApproval: false },
  { code: 'MIG-OPENING-POST', nameAr: 'ترحيل الأرصدة الافتتاحية بعد المطابقة', requiresApproval: false },
] as const

export async function loadMigrationReasonCodes(): Promise<void> {
  const pool = appPool()
  for (const reason of MIGRATION_REASONS) {
    await pool.query(
      `INSERT INTO reason_code (id,legal_entity_id,domain,code,name_ar,requires_note,requires_approval)
       VALUES ($1,default_legal_entity_id(),'migration',$2,$3,true,$4)
       ON CONFLICT (legal_entity_id,domain,code) DO NOTHING`,
      [reasonCodeId(reason.code), reason.code, reason.nameAr, reason.requiresApproval],
    )
  }
}
