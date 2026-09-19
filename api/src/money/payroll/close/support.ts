import {
  queueSlaParameters,
  resolveQueueSla,
  type QueueKind,
  type ResolvedQueueSla,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import type { Tx } from '../../../platform/db/tx.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { today } from '../../../platform/time.js'
import { resolveQueueSlaForEntity } from '../../../operations/attendance/index.js'

/**
 * P5-T15 — the shared machinery of the close (`accounting_period` is T15's; spec §1.1,
 * §2.17, §3; PD-122, PD-353).
 *
 * The blocking answer comes from `resolveQueueSlaForEntity` + `resolveQueueSla()` — PD-122's
 * one place — never from a local constant and never from a bare `blocks_close` column read
 * without the rule behind it. A kind the active `queue_sla` rule does not name falls back to
 * the template schema's own defaults through the SAME function, exactly as `queue.service.ts`'s
 * kind rail and the phase-3 fixture do.
 */

/** A `WriteContext` that carries the caller's legal entity (the controllers hand it in). */
export type ActorCtx = WriteContext & { legalEntityId?: string }

/** The reserved default «الشركة» — the same fallback `run/service.ts`'s own helper uses. */
const DEFAULT_LEGAL_ENTITY = '00000000000000000000000000'

/** A `ScopeContext` for an in-process write (the service specs call without a session). */
export function scopeFromWrite(ctx: ActorCtx): ScopeContext {
  const ref = ctx.legalEntityId ?? DEFAULT_LEGAL_ENTITY
  return {
    principal: {
      userAccountId: ctx.actorId,
      realm: ctx.realm,
      roles: [ctx.actorRole],
      permissions: [],
      legalEntityId: ref,
    },
    scopes: [{ kind: 'legal_entity', ref }],
    asOf: today(),
  }
}

export type PeriodRow = {
  id: string
  legal_entity_id: string
  department_id: string
  year_month: string
  status: string
  proposed_by: string | null
  approved_by: string | null
  target_day_of_month: number | null
  snapshot_run_id: string | null
}

export type BlockingItem = {
  kind: QueueKind
  owner_role: string
  queue_item_id: string
}

const PERIOD_COLUMNS = `id, legal_entity_id, department_id, year_month, status, proposed_by,
       approved_by, target_day_of_month, snapshot_run_id`

/**
 * Loads the period in the CALLER's entity. A row in another entity is the same
 * does-not-exist a missing id is (404, never 403; PD-191): the scoped predicate is what
 * makes a foreign instance's id indistinguishable from an unknown one.
 */
export async function loadPeriodScoped(
  ctx: ScopeContext,
  periodId: string,
): Promise<PeriodRow> {
  const query = scoped(
    { text: `SELECT ${PERIOD_COLUMNS} FROM accounting_period WHERE id = $1`, values: [periodId] },
    ctx,
    { legal_entity: 'legal_entity_id' },
  )
  const { rows } = await appPool().query<PeriodRow>(query.text, query.values)
  const row = rows[0]
  if (!row) throw new Error(`accounting period ${periodId} does not exist`)
  return row
}

/** The same load, inside a transaction, locked against a concurrent close. */
export async function lockPeriodScoped(
  tx: Tx,
  ctx: ScopeContext,
  periodId: string,
): Promise<PeriodRow> {
  const query = scoped(
    { text: `SELECT ${PERIOD_COLUMNS} FROM accounting_period WHERE id = $1`, values: [periodId] },
    ctx,
    { legal_entity: 'legal_entity_id' },
  )
  const { rows } = await tx.query<PeriodRow>(`${query.text} FOR UPDATE`, query.values)
  const row = rows[0]
  if (!row) throw new Error(`accounting period ${periodId} does not exist`)
  return row
}

async function legalEntityCode(tx: Tx, legalEntityId: string): Promise<string> {
  const { rows } = await tx.query<{ code: string }>(
    'SELECT code FROM legal_entity WHERE id = $1',
    [legalEntityId],
  )
  const row = rows[0]
  if (!row) throw new Error(`no legal_entity ${legalEntityId}`)
  return row.code
}

/**
 * A per-call memo so the matrix does not resolve the same `queue_sla` rule once per row.
 * The resolver itself is not cached across calls: a rule activation between two requests
 * must move the answer (0302:10-12).
 */
export class QueueSlaResolver {
  private readonly cache = new Map<string, ResolvedQueueSla>()

  constructor(private readonly code: string) {}

  async for(kind: QueueKind, site: string | null): Promise<ResolvedQueueSla> {
    const key = `${kind}|${site ?? ''}`
    const held = this.cache.get(key)
    if (held) return held
    const resolved = await resolveQueueSlaForEntity(this.code, kind, site ?? undefined)
    const sla = resolved?.sla ?? resolveQueueSla(queueSlaParameters.parse({}), kind)
    this.cache.set(key, sla)
    return sla
  }
}

/** A halted slip's reason is not always a queue kind; name the ones that are (spec §3). */
const HALT_QUEUE_KIND: Record<string, QueueKind> = {
  negative_net: 'negative_net',
  tax_brackets_empty: 'tax_brackets_missing',
  roster_exceeds_nominal: 'roster_exceeds_nominal',
}

/**
 * P6-T11 / PD-460: the `queue_item_id`s the close-blocker override route has waved
 * through for this period — an open item whose id is in this set is not a blocker.
 * `subject_ref` is free-form JSONB (0004); this file's own convention (M8's own pin,
 * matched here) is `{kind: 'accounting_period', accounting_period_id, queue_item_id}`,
 * and `accounting_period_ref` (0004) is ALSO set so the lookup does not depend on the
 * JSONB shape alone. Only `approved`/`applied` counts — a `proposed` override has not
 * taken effect yet (0004's state machine), and `rejected`/`void` never did.
 */
async function overriddenQueueItemIds(tx: Tx, periodId: string): Promise<Set<string>> {
  const { rows } = await tx.query<{ queue_item_id: string | null }>(
    `SELECT subject_ref->>'queue_item_id' AS queue_item_id
       FROM "override"
      WHERE accounting_period_ref = $1
        AND status IN ('approved', 'applied')`,
    [periodId],
  )
  return new Set(rows.map((row) => row.queue_item_id).filter((id): id is string => id !== null))
}

/**
 * The blocking list of `spec.md:600-607` §2.17:
 *
 *  (a) open `review_queue_item`s of the department × month whose resolved `blocks_close` is
 *      true (the five default kinds; a site profile may add or remove kinds) — listed BY
 *      KIND WITH OWNER (A-19);
 *  (b) halted slips in the period's latest run. Their halt reason maps to a queue kind where
 *      one exists; `roster_exceeds_nominal` is the halt that raises no queue item, so its
 *      entry is named from the slip itself. Deduplicated by `queue_item_id` against (a).
 *
 * P6-T11 / PD-460: an item in `overriddenQueueItemIds` (an approved/applied `override`
 * row naming it) is skipped in BOTH lists — `POST .../override-blocker` waves a single
 * item through, never a whole kind.
 */
export async function collectBlockers(
  tx: Tx,
  period: PeriodRow,
): Promise<BlockingItem[]> {
  const code = await legalEntityCode(tx, period.legal_entity_id)
  const sla = new QueueSlaResolver(code)
  const overridden = await overriddenQueueItemIds(tx, period.id)
  const items: BlockingItem[] = []
  const seen = new Set<string>()

  const { rows: openItems } = await tx.query<{
    id: string
    kind: QueueKind
    site_id: string | null
    owner_role_code: string | null
  }>(
    `SELECT rqi.id, rqi.kind, rqi.site_id, r.code AS owner_role_code
       FROM review_queue_item rqi
       LEFT JOIN role r ON r.id = rqi.escalates_to_role_id
      WHERE rqi.status <> 'resolved'
        AND rqi.legal_entity_id = $1
        AND rqi.department_id = $2
        AND rqi.period = $3`,
    [period.legal_entity_id, period.department_id, period.year_month],
  )
  for (const item of openItems) {
    if (overridden.has(item.id)) continue
    const resolved = await sla.for(item.kind, item.site_id)
    if (!resolved.blocks_close) continue
    // PD-470: the item's OWN escalation role — written at detection from the rule that
    // applied then (P3-FIX-05) — is its owner; the active rule set is the fallback for an
    // item detected before that column was written.
    items.push({
      kind: item.kind,
      owner_role: item.owner_role_code ?? resolved.escalates_to_role,
      queue_item_id: item.id,
    })
    seen.add(item.id)
  }

  const { rows: runs } = await tx.query<{ id: string; halt_reasons: unknown }>(
    `SELECT id, halt_reasons FROM payroll_run
      WHERE accounting_period_id = $1
      ORDER BY sequence DESC, started_at DESC LIMIT 1`,
    [period.id],
  )
  const latest = runs[0]
  if (latest) {
    const { rows: halted } = await tx.query<{
      id: string
      person_id: string
      halt_reason: string
      site_id: string | null
    }>(
      `SELECT p.id, p.person_id, p.halt_reason, ec.site_id
         FROM payslip p
         JOIN employment_contract ec ON ec.id = p.employment_contract_id
        WHERE p.payroll_run_id = $1 AND p.status = 'halted'`,
      [latest.id],
    )
    const haltByPerson = new Map<string, { queue_item_id?: string | null }>(
      (Array.isArray(latest.halt_reasons) ? (latest.halt_reasons as Array<Record<string, unknown>>) : [])
        .filter((entry) => typeof entry['person_id'] === 'string')
        .map((entry) => [String(entry['person_id']), entry as { queue_item_id?: string | null }]),
    )
    for (const slip of halted) {
      const kind = HALT_QUEUE_KIND[slip.halt_reason] ?? 'negative_net'
      const resolved = await sla.for(kind, slip.site_id)
      const queueItemId = haltByPerson.get(slip.person_id)?.queue_item_id ?? slip.id
      if (seen.has(queueItemId) || overridden.has(queueItemId)) continue
      items.push({
        kind,
        owner_role: resolved.escalates_to_role,
        queue_item_id: queueItemId,
      })
      seen.add(queueItemId)
    }
  }

  return items
}

/** The latest `payment` run of the period that may be frozen — completed or already frozen. */
export async function latestPaymentRun(
  tx: Tx,
  accountingPeriodId: string,
): Promise<{ id: string } | null> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM payroll_run
      WHERE accounting_period_id = $1 AND version_kind = 'payment'
        AND status IN ('completed', 'frozen')
      ORDER BY sequence DESC LIMIT 1`,
    [accountingPeriodId],
  )
  return rows[0] ?? null
}

/* ──────────────────────── P6-T11 · close-policy role checks and notifications */

/**
 * `department` → its `site_id`/`client_id`/`legal_entity_id`, the ancestor chain
 * `data_scope` coverage and `ChainService.resolve()`'s `subject` both need. `null`
 * when the department itself does not exist (never a caller's fault to fold into a
 * blank ancestor chain).
 */
export async function departmentLocation(
  tx: Tx,
  departmentId: string,
): Promise<{ siteId: string; clientId: string; legalEntityId: string } | null> {
  const { rows } = await tx.query<{ site_id: string; client_id: string; legal_entity_id: string }>(
    `SELECT d.site_id, s.client_id, s.legal_entity_id
       FROM department d JOIN site s ON s.id = d.site_id
      WHERE d.id = $1`,
    [departmentId],
  )
  const row = rows[0]
  return row ? { siteId: row.site_id, clientId: row.client_id, legalEntityId: row.legal_entity_id } : null
}

/**
 * Whether `actorId` holds `roleId` (a `close_policy.proposer_role_id`/`approver_role_id`
 * value) with a LIVE `data_scope` covering `departmentId` — the same ancestor walk
 * `NotificationRouter`'s `coveringScopesFor` uses (department ⊆ site ⊆ client ⊆
 * legal_entity), duplicated here rather than imported: `money/payroll` does not reach
 * into `surfaces/workflow/notifications` for a single EXISTS check (CONVENTIONS §1 —
 * this module IS reached FROM that one for the chain/notification calls the brief
 * names, not the other way for this one).
 */
export async function actorHoldsRoleInDepartment(
  tx: Tx,
  actorId: string,
  roleId: string,
  departmentId: string,
  asOfDate: string,
): Promise<boolean> {
  const { rows } = await tx.query<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1
         FROM department d
         JOIN site s ON s.id = d.site_id
         JOIN user_role ur
           ON ur.user_account_id = $1 AND ur.role_id = $2
          AND ur.withdrawn_at IS NULL
          AND ur.valid_from <= $4::date AND (ur.valid_to IS NULL OR $4::date < ur.valid_to)
         JOIN data_scope ds
           ON ds.user_account_id = $1
          AND ds.withdrawn_at IS NULL
          AND ds.valid_from <= $4::date AND (ds.valid_to IS NULL OR $4::date < ds.valid_to)
          AND (
            (ds.scope_kind = 'department' AND ds.scope_ref = d.id)
            OR (ds.scope_kind = 'site' AND ds.scope_ref = d.site_id)
            OR (ds.scope_kind = 'client' AND ds.scope_ref = s.client_id)
            OR (ds.scope_kind = 'legal_entity' AND ds.scope_ref = s.legal_entity_id)
          )
        WHERE d.id = $3
     ) AS ok`,
    [actorId, roleId, departmentId, asOfDate],
  )
  return rows[0]?.ok ?? false
}


/** `role.id` → `role.code`, the shape `NotificationRouter`'s role-within-scope branch needs. */
export async function roleCodeById(tx: Tx, roleId: string): Promise<string | null> {
  const { rows } = await tx.query<{ code: string }>('SELECT code FROM role WHERE id = $1', [roleId])
  return rows[0]?.code ?? null
}

export async function writePeriodAudit(args: {
  ctx: ActorCtx
  entityId: string
  action: 'update' | 'approve'
  before: Record<string, unknown>
  after: Record<string, unknown>
  reasonCodeId: string | null
}): Promise<void> {
  await createAuditWriter().write({
    actorId: args.ctx.actorId,
    actorRole: args.ctx.actorRole,
    realm: args.ctx.realm,
    entityType: 'accounting_period',
    entityId: args.entityId,
    action: args.action,
    before: args.before,
    after: args.after,
    reason: args.ctx.reason ?? null,
    reasonCodeId: args.reasonCodeId,
    ip: args.ctx.ip ?? null,
    station: args.ctx.station ?? null,
    requestId: args.ctx.requestId,
  })
}

/** The months `[from, to]` inclusive, both `yyyy-MM`; either absent means «this month». */
export function monthRange(from: string | undefined, to: string | undefined): string[] {
  const thisMonth = today().slice(0, 7)
  const start = from ?? thisMonth
  const end = to ?? start
  const months: string[] = []
  let cursor = start
  // A bounded walk: a malformed range cannot spin (the schema already guarantees the shape).
  for (let i = 0; i < 600; i++) {
    months.push(cursor)
    if (cursor >= end) break
    cursor = addMonth(cursor)
  }
  return months
}

/** `yyyy-MM` → the next month. */
export function addMonth(yearMonth: string): string {
  const year = Number(yearMonth.slice(0, 4))
  const month = Number(yearMonth.slice(5, 7))
  if (month === 12) return `${year + 1}-01`
  return `${year}-${String(month + 1).padStart(2, '0')}`
}

/**
 * `days_late` — the target day is the day of the FOLLOWING month by which the month closes
 * (§1.1/§5.5.9: «the target is the day of the next month by which the month closes», the
 * corpus's own reading). For `2026-05` with target 5 the deadline is `2026-06-05`; a month
 * with no target day is never late (the alert is only raised when there is one).
 */
export function daysLate(yearMonth: string, targetDay: number | null, now = today()): number {
  if (targetDay === null) return 0
  const deadline = `${addMonth(yearMonth)}-${String(targetDay).padStart(2, '0')}`
  return Math.max(0, diffDays(now, deadline))
}

function diffDays(later: string, earlier: string): number {
  const a = Date.UTC(
    Number(later.slice(0, 4)),
    Number(later.slice(5, 7)) - 1,
    Number(later.slice(8, 10)),
  )
  const b = Date.UTC(
    Number(earlier.slice(0, 4)),
    Number(earlier.slice(5, 7)) - 1,
    Number(earlier.slice(8, 10)),
  )
  // Two UTC midnights differ by a whole number of days: an exact integer division, no
  // rounding of any kind touches this module (INV-6's grep is the gate).
  return (a - b) / 86_400_000
}
