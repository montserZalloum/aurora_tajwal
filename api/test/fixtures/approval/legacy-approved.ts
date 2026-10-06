import { loadDailySheetSnapshot } from '../../../src/surfaces/workflow/sheet-fingerprint.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { ownerPool } from '../../setup.js'

/** Align a pre-gate completed approval to owner-seeded historical sheet content. */
export async function alignLegacyApprovalFingerprint(dailySheetId: string): Promise<void> {
  const { rows: instances } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM approval_instance
      WHERE daily_sheet_id = $1 AND state = 'completed'
      ORDER BY cycle DESC LIMIT 1`,
    [dailySheetId],
  )
  const instanceId = instances[0]?.id
  if (!instanceId) throw new Error(`alignLegacyApprovalFingerprint: no completed approval for ${dailySheetId}`)
  const snapshot = await withTransaction((tx) => loadDailySheetSnapshot(tx, dailySheetId))
  const updated = await ownerPool().query(
    `UPDATE approval_instance SET approved_fingerprint = $2 WHERE id = $1 AND state = 'completed'`,
    [instanceId, snapshot.fingerprint],
  )
  if (updated.rowCount !== 1) throw new Error(`alignLegacyApprovalFingerprint: could not align ${instanceId}`)
}

/**
 * Owner-seed a completed pre-gate approval for a sheet that readiness now refuses. Call only
 * from a downstream-defence fixture, with a comment naming the legacy blocker being modelled.
 */
export async function seedLegacyCompletedApproval(dailySheetId: string): Promise<void> {
  const { rows: existing } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM approval_instance
      WHERE daily_sheet_id = $1 AND state = 'completed'
      ORDER BY cycle DESC LIMIT 1`,
    [dailySheetId],
  )
  if (existing[0]) {
    await alignLegacyApprovalFingerprint(dailySheetId)
    return
  }
  const { rows: sheets } = await ownerPool().query<{
    legal_entity_id: string
    department_id: string
    sheet_date: string
    client_id: string
  }>(
    `SELECT ds.legal_entity_id, ds.department_id, ds.sheet_date::text AS sheet_date, site.client_id
       FROM daily_sheet ds
       JOIN site ON site.id = ds.site_id AND site.legal_entity_id = ds.legal_entity_id
      WHERE ds.id = $1`,
    [dailySheetId],
  )
  const sheet = sheets[0]
  if (!sheet) throw new Error(`seedLegacyCompletedApproval: no daily sheet ${dailySheetId}`)
  const { rows: chains } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM approval_chain
      WHERE legal_entity_id = $1 AND scope_kind = 'client' AND scope_ref = $2
        AND valid_from <= $3::date AND (valid_to IS NULL OR valid_to > $3::date)
      ORDER BY valid_from DESC LIMIT 1`,
    [sheet.legal_entity_id, sheet.client_id, sheet.sheet_date],
  )
  const chainId = chains[0]?.id
  if (!chainId) throw new Error(`seedLegacyCompletedApproval: no client chain for ${dailySheetId}`)
  const { rows: actors } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM user_account WHERE legal_entity_id = $1 AND status = 'active' ORDER BY id LIMIT 1`,
    [sheet.legal_entity_id],
  )
  const actorId = actors[0]?.id
  if (!actorId) throw new Error(`seedLegacyCompletedApproval: no legacy approval actor for ${dailySheetId}`)
  const snapshot = await withTransaction((tx) => loadDailySheetSnapshot(tx, dailySheetId))
  await ownerPool().query(
    `INSERT INTO approval_instance
       (id, legal_entity_id, daily_sheet_id, chain_id, cycle, state, submitted_fingerprint,
        approved_fingerprint, started_by, completed_at)
     SELECT $1, $2, $3, $4, COALESCE(max(cycle), 0) + 1, 'completed', $5, $5, $6, now()
       FROM approval_instance WHERE daily_sheet_id = $3`,
    [`LEGACY-APPROVAL-${dailySheetId}`, sheet.legal_entity_id, dailySheetId, chainId, snapshot.fingerprint, actorId],
  )
}

/**
 * Seed the pre-readiness-gate state used only by downstream-defence specs: an already
 * completed approval whose classification row is absent. The live workflow cannot create
 * this state now, so the fixture deletes the selected row through ownerPool and aligns the
 * historical approval fingerprint to the resulting legacy snapshot.
 */
export async function seedLegacyApprovedMissingClassification(recordIds: readonly string[]): Promise<void> {
  const ids = [...new Set(recordIds)]
  if (ids.length === 0) return

  const { rows: sheets } = await ownerPool().query<{ daily_sheet_id: string; approval_instance_id: string }>(
    `SELECT DISTINCT ON (ds.id) ds.id AS daily_sheet_id, ai.id AS approval_instance_id
       FROM attendance_record ar
       JOIN daily_sheet ds ON ds.legal_entity_id = ar.legal_entity_id
        AND ds.department_id = ar.department_id AND ds.sheet_date = ar.entry_date
       JOIN approval_instance ai ON ai.daily_sheet_id = ds.id AND ai.state = 'completed'
      WHERE ar.id = ANY($1::text[])
      ORDER BY ds.id, ai.cycle DESC`,
    [ids],
  )
  if (sheets.length === 0) {
    throw new Error('seedLegacyApprovedMissingClassification: expected an existing completed approval')
  }

  await ownerPool().query(
    'DELETE FROM day_classification WHERE attendance_record_id = ANY($1::text[])',
    [ids],
  )
  for (const sheet of sheets) {
    await alignLegacyApprovalFingerprint(sheet.daily_sheet_id)
  }
}
