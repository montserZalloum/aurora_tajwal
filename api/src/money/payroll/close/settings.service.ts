import type {
  PayrollSettingRow,
  PayrollSettings,
  UpdatePayrollSettingsInput,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import type { Tx } from '../../../platform/db/tx.js'
import { withTransaction } from '../../../platform/db/tx.js'
import type { PayrollSettingsService } from '../index.js'
import { scopeFromWrite, type ActorCtx } from './support.js'

/**
 * P5-T15 — `PayrollSettingsService` (spec §1.8, §4; PD-353; third meeting §5.1).
 *
 * The gate date is NOT a `payroll_setting` column: 0303 put `ot_authorization_gate_from` on
 * `legal_entity` (PD-13) and phase 4's gate reads it there. This service is the one place
 * that reads and writes BOTH objects, so `GET/PUT /payroll/settings` presents one payload
 * while the columns never duplicate (PD-353). A NULL gate = the gate is always on; a period
 * ending before the date is exempt (third meeting §5.1).
 */

type SettingRow = {
  legal_entity_id: string
  advance_recovery_detect_after_periods: number
  close_target_day: number
  negative_net_policy: PayrollSettings['negative_net_policy']
  created_at: Date | string
  updated_at: Date | string
}

function instant(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : String(value)
}

/** The 0500 row, created on first read so a truncated test database still answers. */
async function ensureRow(tx: Tx, legalEntityId: string): Promise<SettingRow> {
  await tx.query(
    `INSERT INTO payroll_setting (legal_entity_id) VALUES ($1)
     ON CONFLICT (legal_entity_id) DO NOTHING`,
    [legalEntityId],
  )
  const { rows } = await tx.query<SettingRow>(
    `SELECT legal_entity_id, advance_recovery_detect_after_periods, close_target_day,
            negative_net_policy, created_at, updated_at
       FROM payroll_setting WHERE legal_entity_id = $1`,
    [legalEntityId],
  )
  const row = rows[0]
  if (!row) throw new Error(`payroll_setting row for ${legalEntityId} is missing after upsert`)
  return row
}

async function readSettings(tx: Tx, legalEntityId: string): Promise<PayrollSettings> {
  const row = await ensureRow(tx, legalEntityId)
  const { rows } = await tx.query<{ gate: string | null }>(
    `SELECT ot_authorization_gate_from::text AS gate FROM legal_entity WHERE id = $1`,
    [legalEntityId],
  )
  return {
    legal_entity_id: legalEntityId,
    ot_authorization_gate_from: rows[0]?.gate ?? null,
    advance_recovery_detect_after_periods: row.advance_recovery_detect_after_periods,
    close_target_day: row.close_target_day,
    negative_net_policy: row.negative_net_policy,
  }
}

export function createPayrollSettingsService(): PayrollSettingsService {
  return {
    async get(ctx: ScopeContext): Promise<PayrollSettings> {
      const legalEntityId = ctx.principal.legalEntityId
      return withTransaction((tx) => readSettings(tx, legalEntityId))
    },

    async row(ctx: ScopeContext): Promise<PayrollSettingRow> {
      const legalEntityId = ctx.principal.legalEntityId
      return withTransaction(async (tx) => {
        const row = await ensureRow(tx, legalEntityId)
        return {
          legal_entity_id: row.legal_entity_id,
          advance_recovery_detect_after_periods: row.advance_recovery_detect_after_periods,
          close_target_day: row.close_target_day,
          negative_net_policy: row.negative_net_policy,
          created_at: instant(row.created_at),
          updated_at: instant(row.updated_at),
        }
      })
    },

    async update(input: UpdatePayrollSettingsInput, ctx): Promise<PayrollSettings> {
      const actorCtx = ctx as ActorCtx
      const scope = scopeFromWrite(actorCtx)
      const legalEntityId = scope.principal.legalEntityId
      return withTransaction(async (tx) => {
        const before = await readSettings(tx, legalEntityId)
        await tx.query(
          `UPDATE payroll_setting
              SET advance_recovery_detect_after_periods =
                    COALESCE($2::int, advance_recovery_detect_after_periods),
                  close_target_day = COALESCE($3::int, close_target_day),
                  negative_net_policy = COALESCE($4, negative_net_policy),
                  updated_at = now()
            WHERE legal_entity_id = $1`,
          [
            legalEntityId,
            input.advance_recovery_detect_after_periods ?? null,
            input.close_target_day ?? null,
            input.negative_net_policy ?? null,
          ],
        )
        if (input.ot_authorization_gate_from !== undefined) {
          await tx.query(
            `UPDATE legal_entity SET ot_authorization_gate_from = $2::date WHERE id = $1`,
            [legalEntityId, input.ot_authorization_gate_from],
          )
        }
        const after = await readSettings(tx, legalEntityId)
        await createAuditWriter().write({
          actorId: actorCtx.actorId,
          legalEntityId,
          actorRole: actorCtx.actorRole,
          realm: actorCtx.realm,
          entityType: 'payroll_setting',
          entityId: legalEntityId,
          action: 'update',
          before: before as unknown as Record<string, unknown>,
          after: after as unknown as Record<string, unknown>,
          reason: actorCtx.reason ?? null,
          reasonCodeId: null,
          ip: actorCtx.ip ?? null,
          station: actorCtx.station ?? null,
          requestId: actorCtx.requestId,
        })
        return after
      })
    },
  }
}
