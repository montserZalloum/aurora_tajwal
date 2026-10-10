import { appPool } from '../../../src/platform/db/pool.js'
import { reasonCodeId } from '../p1/keys.js'
import { ensureReservedReasonsForExistingEntities } from '../../../src/kernel/audit/reserved-reasons.js'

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
  // RC-W1 already covers «ساعات غير صحيحة» and RC-W4 already covers «أخرى»;
  // keep those stable codes rather than creating duplicate choices for the same reasons.
  { code: 'RC-W1', nameAr: 'الساعات لا تطابق كشف الموقع', requiresNote: false },
  { code: 'RC-W2', nameAr: 'العامل لم يحضر في هذا اليوم', requiresNote: false },
  { code: 'RC-W3', nameAr: 'تصنيف الاستثناء أو الإضافي غير صحيح', requiresNote: false },
  { code: 'RC-W4', nameAr: 'سبب آخر — يلزم بيان', requiresNote: true },
  { code: 'RC-W5', nameAr: 'عمال غير صحيحين', requiresNote: false },
  { code: 'RC-W6', nameAr: 'موقع/قسم غير صحيح', requiresNote: false },
  { code: 'RC-W7', nameAr: 'بيانات ناقصة', requiresNote: false },
]

export async function loadWorkflowReasonCodes(): Promise<void> {
  const pool = appPool()
  await ensureReservedReasonsForExistingEntities(pool)
  const { rows: entities } = await pool.query<{ id: string; is_default: boolean }>(
    'SELECT id, is_default FROM legal_entity ORDER BY id',
  )
  for (const entity of entities) {
    for (const reason of PHASE_6_WORKFLOW_REASON_CODES) {
      const existingByName = await pool.query<{ id: string }>(
        `SELECT id FROM reason_code WHERE legal_entity_id = $1 AND domain = 'workflow'
          AND retired_at IS NULL AND lower(btrim(name_ar)) = lower(btrim($2)) LIMIT 1`,
        [entity.id, reason.nameAr],
      )
      if (existingByName.rows[0]) continue
      // Preserve the original default-entity IDs referenced by existing seed readers.
      const id = reasonCodeId(entity.is_default ? reason.code : `${entity.id}:${reason.code}`)
      await pool.query(
      `INSERT INTO reason_code
         (id, legal_entity_id, domain, name_ar, requires_note, requires_approval, created_by)
       VALUES ($1, $2, 'workflow', $3, $4, false, 'seed:p6')
       ON CONFLICT DO NOTHING`,
        [id, entity.id, reason.nameAr, reason.requiresNote],
      )
    }
  }
}

/**
 * The `domain = 'close'` reason-code vocabulary the close OVERRIDE requires (phase-6
 * spec §3: «Close override reasons use `reason_code(domain = close)`»; P6-FIX-08) and
 * which no seed shipped before: the close-override path resolved its own default under
 * `domain = 'payroll'` (`money/payroll/close/periods.service.ts`) and P-11's override
 * modal reused the reopen read for the same reason — the PD-190 workaround, now gone.
 *
 * ADDED here, not in `packages/seed-data`, for the same reason as the workflow codes
 * above: these are not the customer's own list but the vocabulary phase 6's own close
 * path requires, and the customer will replace them with their own words the first time
 * somebody uses the screen.
 */
const PHASE_6_CLOSE_REASON_CODES: ReadonlyArray<{
  code: string
  nameAr: string
  requiresNote: boolean
  requiresApproval: boolean
}> = [
  // `requires_approval` is TRUE on all three, and that is not a copy of the workflow
  // loader's `false`: these are the codes that replace payroll's RC-P07 («تجاوز بند حاجب
  // للإقفال», `db/seed/p5/reason-codes.ts:53`) and RC-P02 («إعادة فتح شهر مقفل», :38), BOTH
  // seeded `requiresApproval: true` because §2.17 calls waving a blocker through a close and
  // reopening a closed month sensitive acts. Moving the vocabulary to its own domain must not
  // quietly downgrade what the vocabulary SAYS about the act — the flag is the row's record
  // that this reason needs a second signature, whether or not a screen reads it yet.
  { code: 'RC-CL1', nameAr: 'إقفال الشهر رغم وجود بنود معلّقة', requiresNote: true, requiresApproval: true },
  { code: 'RC-CL2', nameAr: 'إعادة فتح شهر مقفل', requiresNote: true, requiresApproval: true },
  // «Other» stands in for either of the two above, so it inherits the stricter of them.
  { code: 'RC-CL3', nameAr: 'سبب آخر — يلزم بيان', requiresNote: true, requiresApproval: true },
]

export async function loadCloseReasonCodes(): Promise<void> {
  const pool = appPool()
  await ensureReservedReasonsForExistingEntities(pool)
  const { rows: entities } = await pool.query<{ id: string; is_default: boolean }>(
    'SELECT id, is_default FROM legal_entity ORDER BY id',
  )
  for (const entity of entities) {
    for (const reason of PHASE_6_CLOSE_REASON_CODES) {
      if (reason.code === 'RC-CL1') continue
      const existingByName = await pool.query<{ id: string }>(
        `SELECT id FROM reason_code WHERE legal_entity_id = $1 AND domain = 'close'
          AND retired_at IS NULL AND lower(btrim(name_ar)) = lower(btrim($2)) LIMIT 1`,
        [entity.id, reason.nameAr],
      )
      if (existingByName.rows[0]) continue
      const id = reasonCodeId(entity.is_default ? reason.code : `${entity.id}:${reason.code}`)
      await pool.query(
      `INSERT INTO reason_code
         (id, legal_entity_id, domain, name_ar, requires_note, requires_approval, created_by)
       VALUES ($1, $2, 'close', $3, $4, $5, 'seed:p6')
       ON CONFLICT DO NOTHING`,
        [id, entity.id, reason.nameAr, reason.requiresNote, reason.requiresApproval],
      )
    }
  }
}
