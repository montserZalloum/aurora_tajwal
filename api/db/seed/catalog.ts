import { REASON_CODES, TAGS, type ReasonCode, type Tag } from '@tajwal/seed-data'
import { appPool } from '../../src/platform/db/pool.js'
import { seedId } from './ids.js'
import { ensureReservedReasonsForExistingEntities } from '../../src/kernel/audit/reserved-reasons.js'

/**
 * `tag` and `reason_code` (spec §6 items 6–7): seed-data `TAGS` and `REASON_CODES`,
 * moved verbatim (PD-7) — the same deterministic dataset the client recognises.
 */

/** `Tag.appliesTo` (Arabic, from the prototype) onto `tag.applies_to`'s closed set
 *  (migration 0006: `person | contract | record | department`). Third meeting §5.4 /
 *  PD-10: a contract is a first-class target in its own right, not folded into
 *  «موظف» — the two contract-scoped tags below are exactly the ones that answer
 *  «مؤهل للإضافي» / «وردية ليلية» per-contract rather than per-person. */
const APPLIES_TO: Record<Tag['appliesTo'], string> = {
  'موظف': 'person',
  'عقد': 'contract',
  'قسم': 'department',
}

export async function seedTags(): Promise<void> {
  const pool = appPool()
  for (const [index, tag] of TAGS.entries()) {
    const code = `TAG-${String(index + 1).padStart(2, '0')}`
    const appliesTo = APPLIES_TO[tag.appliesTo]
    if (!appliesTo) throw new Error(`seed-data TAGS: unmapped appliesTo ${tag.appliesTo}`)
    await pool.query(
      `INSERT INTO tag (id, legal_entity_id, code, name_ar, description, applies_to)
       VALUES ($1, default_legal_entity_id(), $2, $3, $4, $5)
       ON CONFLICT (id) DO NOTHING`,
      [seedId('tag', code), code, tag.name, tag.note, [appliesTo]],
    )
  }
}

/** `ReasonCode.applies` (Arabic) onto a short English `domain` slug. */
const DOMAIN: Record<ReasonCode['applies'], string> = {
  'تعديل دوام': 'attendance_correction',
  'تسوية': 'settlement',
  'استقطاع': 'deduction',
  'إقفال': 'closure',
  'فوترة': 'billing',
}

export async function seedReasonCodes(): Promise<void> {
  const pool = appPool()
  await ensureReservedReasonsForExistingEntities(pool)
  for (const reason of REASON_CODES) {
    const domain = DOMAIN[reason.applies]
    if (!domain) throw new Error(`seed-data REASON_CODES: unmapped domain ${reason.applies}`)
    await pool.query(
      `INSERT INTO reason_code
         (id, legal_entity_id, domain, name_ar, requires_note, requires_approval)
       VALUES ($1, default_legal_entity_id(), $2, $3, $4, $5)
       ON CONFLICT (id) DO NOTHING`,
      [
        seedId('reason_code', reason.code),
        domain,
        reason.label,
        reason.requiresDoc,
        reason.requiresDoc && (reason.applies === 'استقطاع' || reason.applies === 'إقفال'),
      ],
    )
  }
}
