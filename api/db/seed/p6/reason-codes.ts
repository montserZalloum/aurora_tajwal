import { appPool } from '../../../src/platform/db/pool.js'
import { reasonCodeId } from '../p1/keys.js'

/**
 * The `domain = 'workflow'` reason-code vocabulary the C-1/C-2 reject modal needs
 * (`useReasonCodes('workflow')`, `app/src/pages/portal/C01ClientDaily.tsx:104`,
 * `C02ClientMonthly.tsx:119`) and which no seed shipped before P6-FIX-04: every spec
 * seeded its own via `seedReasonCode({domain: 'workflow', …})`
 * (`api/test/cases/m/m1-rejection-one-station.spec.ts:213`), so production carried
 * FR-WFL-3's "rejection is reasoned" with an empty picker — the walk found «اختر
 * السبب…» alone.
 *
 * The same pattern as `p1/reason-codes.ts` (P1-FIX-21): ADDED here, not in
 * `packages/seed-data`, because these are not the customer's own list — they are the
 * vocabulary phase 6's own reject path requires, and the customer will replace them
 * with their own words the first time somebody uses the screen.
 */
const PHASE_6_WORKFLOW_REASON_CODES: ReadonlyArray<{
  code: string
  nameAr: string
  requiresNote: boolean
}> = [
  { code: 'RC-W1', nameAr: 'الساعات لا تطابق كشف الموقع', requiresNote: false },
  { code: 'RC-W2', nameAr: 'العامل لم يحضر في هذا اليوم', requiresNote: false },
  { code: 'RC-W3', nameAr: 'تصنيف الاستثناء أو الإضافي غير صحيح', requiresNote: false },
  { code: 'RC-W4', nameAr: 'سبب آخر — يلزم بيان', requiresNote: true },
]

export async function loadWorkflowReasonCodes(): Promise<void> {
  const pool = appPool()
  for (const reason of PHASE_6_WORKFLOW_REASON_CODES) {
    await pool.query(
      `INSERT INTO reason_code
         (id, legal_entity_id, domain, code, name_ar, requires_note, requires_approval)
       VALUES ($1, (SELECT id FROM legal_entity WHERE is_default), 'workflow', $2, $3, $4, false)
       ON CONFLICT (domain, code) DO NOTHING`,
      [reasonCodeId(reason.code), reason.code, reason.nameAr, reason.requiresNote],
    )
  }
}
