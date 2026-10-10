import { appPool } from '../../../src/platform/db/pool.js'
import { reasonCodeId } from './keys.js'
import { ensureReservedReasonsForExistingEntities } from '../../../src/kernel/audit/reserved-reasons.js'

/**
 * The reason codes phase 1's own sensitive actions need, and which phase 0's catalogue
 * does not contain (P1-FIX-21).
 *
 * `packages/seed-data`'s `REASON_CODES` is the customer's own list and covers the five
 * domains they gave us — «تعديل دوام», «تسوية», «استقطاع», «إقفال», «فوترة». None of them
 * is a merge, and `person_merge.reason_code_id` is NOT NULL: E-5's execute cannot be
 * completed without a code, so the screen was wired to a picker that would have had
 * nothing in it. Closing an employment contract (E-3) and closing a department (A-2) have
 * the same problem from the other end — «إقفال» exists but its one row is about reopening
 * a locked sheet, not about a man leaving.
 *
 * These are ADDED here rather than in `packages/seed-data` because they are not the
 * customer's data: they are the vocabulary phase 1's own refusals require, and the
 * customer will replace them with their own words the first time somebody uses the screen.
 * Every one requires a note, because «why were these two files one man?» is a question
 * whose answer a code cannot carry on its own.
 */
const PHASE_1_REASON_CODES: ReadonlyArray<{
  code: string
  domain: string
  nameAr: string
  requiresNote: boolean
}> = [
  // E-5. FR-EMP-5's merge is irreversible and moves a man's whole history; the reason is
  // the only part of it a human writes.
  { code: 'RC-M1', domain: 'identity_merge', nameAr: 'ملفان لشخص واحد — نفس الرقم الوطني', requiresNote: true },
  { code: 'RC-M2', domain: 'identity_merge', nameAr: 'ملفان لشخص واحد — نفس جواز السفر', requiresNote: true },
  { code: 'RC-M3', domain: 'identity_merge', nameAr: 'تكرار من كشف مباشرة — اختلاف إملائي', requiresNote: true },
  // E-3 and A-2: closing something dated. «إقفال» in the customer's list is about
  // reopening a closed sheet, which is a different act.
  { code: 'RC-C1', domain: 'closure', nameAr: 'انتهاء العقد', requiresNote: false },
  { code: 'RC-C2', domain: 'closure', nameAr: 'استقالة', requiresNote: true },
  { code: 'RC-C3', domain: 'closure', nameAr: 'إنهاء خدمات', requiresNote: true },
  { code: 'RC-C4', domain: 'closure', nameAr: 'نقل إلى موقع آخر', requiresNote: true },
  { code: 'RC-C5', domain: 'closure', nameAr: 'إغلاق قسم', requiresNote: true },
]

export async function loadPhase1ReasonCodes(): Promise<void> {
  const pool = appPool()
  await ensureReservedReasonsForExistingEntities(pool)
  for (const reason of PHASE_1_REASON_CODES) {
    await pool.query(
      `INSERT INTO reason_code
         (id, legal_entity_id, domain, name_ar, requires_note, requires_approval)
       VALUES ($1, (SELECT id FROM legal_entity WHERE is_default), $2, $3, $4, false)
       ON CONFLICT (id) DO NOTHING`,
      [reasonCodeId(reason.code), reason.domain, reason.nameAr, reason.requiresNote],
    )
  }
}
