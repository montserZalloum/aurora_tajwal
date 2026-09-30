import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type DeviceAlertRuleListResponse,
  type DeviceAlertRuleRow,
  type PutAlertRulesInput,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { scopedByLegalEntity } from './devices-support.js'
import { resolveAppliedRules } from './health.js'
import type { DeviceWriteContext } from './pull.js'

/**
 * `GET`/`PUT /devices/alert-rules` (PD-330). The GET is scoped through `scopedByLegalEntity`
 * (a real `ScopeContext`); the PUT only ever carries a `WriteContext`, so its own reads and
 * writes bind `ctx.legalEntityId` directly — the same split `travel-matrix.service.ts`'s
 * `get()`/`put()` take for the identical reason.
 */

type RuleDbRow = {
  id: string
  legal_entity_id: string
  site_id: string | null
  site_name_ar: string | null
  silent_hours: number
  escalates_to_role_id: string | null
  escalates_to_role_name_ar: string | null
  enabled: boolean
  created_at: Date
}

/** `id, site_id, silent_hours, escalates_to_role_id, enabled` — the audit's own rule image
 *  (PD-330: `before`/`after` are top-level arrays of exactly these five). */
type RuleImage = {
  id: string
  site_id: string | null
  silent_hours: number
  escalates_to_role_id: string | null
  enabled: boolean
}

const RULE_COLUMNS = `r.id, r.legal_entity_id, r.site_id, s.name_ar AS site_name_ar,
  r.silent_hours, r.escalates_to_role_id, r_role.name_ar AS escalates_to_role_name_ar,
  r.enabled, r.created_at`
const RULE_ORDER = `ORDER BY (r.site_id IS NULL) DESC, s.name_ar, r.id`

function mapRuleRow(row: RuleDbRow, deviceCount: number): DeviceAlertRuleRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    site_id: row.site_id,
    site_name_ar: row.site_name_ar,
    silent_hours: row.silent_hours,
    escalates_to_role_id: row.escalates_to_role_id,
    escalates_to_role_name_ar: row.escalates_to_role_name_ar,
    enabled: row.enabled,
    created_at: row.created_at.toISOString(),
    device_count: deviceCount,
  }
}

function toImage(row: RuleDbRow): RuleImage {
  return {
    id: row.id,
    site_id: row.site_id,
    silent_hours: row.silent_hours,
    escalates_to_role_id: row.escalates_to_role_id,
    enabled: row.enabled,
  }
}

/**
 * `device_count`/`devices_uncovered` (PD-330): resolved over ACTIVE `connection = 'pull'`
 * device ids the caller ALREADY GATHERED — through `health.ts`'s own `resolveAppliedRules`,
 * one rule resolution, every caller. A device absent from the resolved Map covers nobody.
 * Split from the device READ itself so `listAlertRules` (a `ScopeContext`, every legal-entity
 * scope the caller holds) and `putAlertRules` (a bare `legalEntityId` — a `WriteContext` has
 * no `.scopes` array to scope with) can each gather that id set the right way and still share
 * this one counting step.
 */
async function countsFor(
  tx: Tx,
  deviceIds: readonly string[],
): Promise<{ counts: Map<string, number>; uncovered: number }> {
  const applied = await resolveAppliedRules(tx, deviceIds)
  const counts = new Map<string, number>()
  for (const rule of applied.values()) counts.set(rule.id, (counts.get(rule.id) ?? 0) + 1)
  return { counts, uncovered: deviceIds.length - applied.size }
}

function buildResponse(
  rows: readonly RuleDbRow[],
  counts: Map<string, number>,
  uncovered: number,
): DeviceAlertRuleListResponse {
  const mapped = rows.map((row) => mapRuleRow(row, counts.get(row.id) ?? 0))
  return {
    rows: mapped,
    total_row_count: mapped.length,
    totals: { enabled: mapped.filter((row) => row.enabled).length, devices_uncovered: uncovered },
  }
}

export async function listAlertRules(ctx: ScopeContext): Promise<DeviceAlertRuleListResponse> {
  return inTransaction(async (tx) => {
    const base = scopedByLegalEntity(
      {
        text: `SELECT ${RULE_COLUMNS} FROM device_alert_rule r
          LEFT JOIN site s ON s.id = r.site_id
          LEFT JOIN role r_role ON r_role.id = r.escalates_to_role_id`,
        values: [],
      },
      ctx,
      'r.legal_entity_id',
    )
    const { rows } = await tx.query<RuleDbRow>(`${base.text} ${RULE_ORDER}`, base.values)

    // The device set the counts resolve over shares the SAME scope as the rows above —
    // `scopedByLegalEntity(ctx)`, not the principal's own single entity — so a caller whose
    // scope ever admits more than one legal entity sees rows and counts agree.
    let deviceQuery = {
      text: `SELECT id FROM device WHERE connection = 'pull' AND retired_at IS NULL`,
      values: [] as unknown[],
    }
    deviceQuery = scopedByLegalEntity(deviceQuery, ctx, 'legal_entity_id')
    const { rows: deviceRows } = await tx.query<{ id: string }>(deviceQuery.text, deviceQuery.values)

    const { counts, uncovered } = await countsFor(tx, deviceRows.map((row) => row.id))
    return buildResponse(rows, counts, uncovered)
  })
}

/** PD-223's shape: a site outside the entity and a site that does not exist read alike. */
async function assertSitesInEntity(tx: Tx, siteIds: readonly string[], legalEntityId: string): Promise<void> {
  const unique = [...new Set(siteIds)]
  if (unique.length === 0) return
  const { rows } = await tx.query<{ id: string }>('SELECT id FROM site WHERE id = ANY($1::text[]) AND legal_entity_id = $2', [
    unique,
    legalEntityId,
  ])
  const found = new Set(rows.map((row) => row.id))
  const missing = unique.find((id) => !found.has(id))
  if (missing !== undefined) throw new Error(`site ${missing} does not exist`)
}

function unknownRoleError(index: number): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'الدور المحدَّد للتصعيد غير موجود',
    messageEn: `rules[${index}].escalates_to_role_id does not name a role`,
    details: {
      fields: [
        {
          path: `rules.${index}.escalates_to_role_id`,
          code: 'unknown_role',
          message_en: 'this role does not exist',
          message_ar: 'هذا الدور غير موجود',
        },
      ],
    },
  })
}

/**
 * PUT — the body IS the whole rule set (PD-330). Site checks, then role checks, THEN the
 * write: every refusal below runs before a single row moves. The UPSERT keys on
 * `(legal_entity_id, site_id)` (`UNIQUE NULLS NOT DISTINCT`, 0304:149, makes the NULL default
 * a real conflict target); a rule the body omits is DISABLED, never deleted (INV-10; the app
 * role has no DELETE on `device_alert_rule`, 0304:236-240).
 */
export async function putAlertRules(input: PutAlertRulesInput, rawCtx: WriteContext): Promise<DeviceAlertRuleListResponse> {
  const ctx = rawCtx as DeviceWriteContext
  return inTransaction(async (tx) => {
    const siteIds = input.rules
      .map((rule) => rule.site_id)
      .filter((siteId): siteId is string => siteId !== null)
    await assertSitesInEntity(tx, siteIds, ctx.legalEntityId)

    const roleIds = [
      ...new Set(input.rules.map((rule) => rule.escalates_to_role_id).filter((id): id is string => id !== null)),
    ]
    if (roleIds.length > 0) {
      const { rows: roleRows } = await tx.query<{ id: string }>('SELECT id FROM role WHERE id = ANY($1::text[])', [
        roleIds,
      ])
      const knownRoles = new Set(roleRows.map((row) => row.id))
      input.rules.forEach((rule, index) => {
        if (rule.escalates_to_role_id !== null && !knownRoles.has(rule.escalates_to_role_id)) {
          throw unknownRoleError(index)
        }
      })
    }

    // Locked, and already in the GET's own RULE_ORDER (not `ORDER BY id`) so the audit's
    // `before` and `after` (below) share the SAME order without a second sort step.
    const { rows: beforeRows } = await tx.query<RuleImage>(
      `SELECT r.id, r.site_id, r.silent_hours, r.escalates_to_role_id, r.enabled
         FROM device_alert_rule r
         LEFT JOIN site s ON s.id = r.site_id
        WHERE r.legal_entity_id = $1
        ${RULE_ORDER}
          FOR UPDATE OF r`,
      [ctx.legalEntityId],
    )

    for (const rule of input.rules) {
      await tx.query(
        `INSERT INTO device_alert_rule (id, legal_entity_id, site_id, silent_hours, escalates_to_role_id, enabled)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (legal_entity_id, site_id) DO UPDATE
            SET silent_hours = EXCLUDED.silent_hours,
                escalates_to_role_id = EXCLUDED.escalates_to_role_id,
                enabled = EXCLUDED.enabled`,
        [ulid(), ctx.legalEntityId, rule.site_id, rule.silent_hours, rule.escalates_to_role_id, rule.enabled],
      )
    }

    // Every existing rule whose scope was NOT named in this PUT is disabled — never deleted.
    // NULL-SAFE: `site_id = ANY($3)` is itself NULL for a NULL `site_id`, which would make
    // `NOT (… OR NULL)` NULL too whenever `$3` is non-empty — a NULL predicate is neither
    // true nor false, so the default row would never match and never be disabled. The CASE
    // picks the default-flag branch for the NULL row and the array-membership branch for
    // every other one, so the WHERE clause is always a real boolean.
    const namedDefault = input.rules.some((rule) => rule.site_id === null)
    const namedSites = input.rules.filter((rule) => rule.site_id !== null).map((rule) => rule.site_id as string)
    await tx.query(
      `UPDATE device_alert_rule
          SET enabled = false
        WHERE legal_entity_id = $1
          AND NOT (CASE WHEN site_id IS NULL THEN $2::boolean ELSE site_id = ANY($3::text[]) END)`,
      [ctx.legalEntityId, namedDefault, namedSites],
    )

    const { rows } = await tx.query<RuleDbRow>(
      `SELECT ${RULE_COLUMNS} FROM device_alert_rule r
        LEFT JOIN site s ON s.id = r.site_id
        LEFT JOIN role r_role ON r_role.id = r.escalates_to_role_id
        WHERE r.legal_entity_id = $1 ${RULE_ORDER}`,
      [ctx.legalEntityId],
    )

    // `before` and `after` in the SAME order — both `RULE_ORDER` (`beforeRows` above, and
    // `rows` below, which the RESPONSE also renders in) — so a positional diff between the
    // two arrays shows real changes only.
    const afterImages = rows.map(toImage)
    await createAuditWriter().write({
      actorId: ctx.actorId,
      legalEntityId: ctx.legalEntityId,
      actorRole: ctx.actorRole,
      realm: ctx.realm,
      entityType: 'device_alert_rule',
      entityId: null,
      action: 'update',
      before: beforeRows as unknown as Record<string, unknown>,
      after: afterImages as unknown as Record<string, unknown>,
      reason: ctx.reason ?? null,
      reasonCodeId: null,
      ip: ctx.ip ?? null,
      station: ctx.station ?? null,
      requestId: ctx.requestId,
    })

    // A WriteContext carries no `.scopes` array to scope with (unlike listAlertRules' real
    // ScopeContext) — `ctx.legalEntityId` directly is the whole of this write's scope.
    const { rows: deviceRows } = await tx.query<{ id: string }>(
      `SELECT id FROM device WHERE connection = 'pull' AND retired_at IS NULL AND legal_entity_id = $1`,
      [ctx.legalEntityId],
    )
    const { counts, uncovered } = await countsFor(tx, deviceRows.map((row) => row.id))
    return buildResponse(rows, counts, uncovered)
  })
}
