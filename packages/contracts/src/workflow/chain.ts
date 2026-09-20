import { z } from 'zod'
import { dateString, id, nameAr } from '../common.js'
import { pageQuerySchema } from '../pagination.js'
import { instantString, queueKind } from '../attendance/enums.js'
import { chainScopeKind, stationGate, stationKind } from './enums.js'

/**
 * Approval chains and stations (spec §1.1, A-14). `0601_approval_chains.sql` column for
 * column — `approval_chain`/`approval_station` — plus the resolve/stats reads and the
 * two write shapes §2.1's engine and A-14's editor need.
 */

const nonNegativeInt = z.int().nonnegative()

/** `approval_chain` (0601), column for column. */
export const approvalChainRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  scope_kind: chainScopeKind,
  scope_ref: id,
  name_ar: nameAr,
  client_approval_enabled: z.boolean(),
  valid_from: dateString,
  valid_to: dateString.nullable(),
  created_by: id.nullable(),
  created_at: instantString,
})
export type ApprovalChainRow = z.infer<typeof approvalChainRowSchema>

/** `approval_station` (0601), column for column. */
export const approvalStationRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  chain_id: id,
  sequence: z.int().min(1),
  role_id: id,
  is_external: z.boolean(),
  allows_dual: z.boolean(),
  rotating: z.boolean(),
  turnaround_sla_hours: z.int().positive().nullable(),
  escalates_to_role_id: id.nullable(),
  station_kind: stationKind,
  holds_subject: z.boolean(),
  /** ⊆ `STATION_GATES` — the DB's `gates <@ ARRAY['payroll','invoice']` CHECK. */
  gates: z.array(stationGate),
})
export type ApprovalStationRow = z.infer<typeof approvalStationRowSchema>

/** A resolved chain: `GET /approval-chains` and `.../resolve` (spec §2.1). Stations
 *  ordered by `sequence` — the order §2.1's engine walks them in. */
export const approvalChainWithStationsSchema = z.strictObject({
  ...approvalChainRowSchema.shape,
  stations: z.array(approvalStationRowSchema),
})
export type ApprovalChainWithStations = z.infer<typeof approvalChainWithStationsSchema>

/** `GET /approval-chains` — a list read carries its `total_row_count` (INV-9, CONVENTIONS §4). */
export const approvalChainsResponseSchema = z.strictObject({
  rows: z.array(approvalChainWithStationsSchema),
  total_row_count: z.int().nonnegative(),
  totals: z.strictObject({}),
})
export type ApprovalChainsResponse = z.infer<typeof approvalChainsResponseSchema>

/**
 * One station in a `POST /approval-chains` payload. `is_external`, `holds_subject` and
 * `gates` are DERIVED server-side from `station_kind` (spec §1.1's own rule —
 * `holds_subject = false` only for `client_rep`, `is_external` follows the role's realm,
 * `gates` follows the kind) and are never accepted from the client: a caller that could
 * set them directly could open a `client_rep` station that holds the subject, which
 * `approval_station_client_rep_no_hold` (0601) would then refuse at the database with no
 * field to point the 422 at.
 */
const newStationInputSchema = z.strictObject({
  sequence: z.int().min(1),
  role_id: id,
  station_kind: stationKind,
  allows_dual: z.boolean().default(false),
  rotating: z.boolean().default(false),
  turnaround_sla_hours: z.int().positive().nullable().default(null),
  escalates_to_role_id: id.nullable().default(null),
})

/** `POST /approval-chains` (spec §4). Toggling `client_approval_enabled` on a LIVE
 *  chain forks a new dated chain — that path is `updateApprovalChainSchema`, below. */
export const createApprovalChainSchema = z
  .strictObject({
    scope_kind: chainScopeKind,
    scope_ref: id,
    name_ar: nameAr,
    client_approval_enabled: z.boolean(),
    valid_from: dateString,
    stations: z.array(newStationInputSchema).min(1),
  })
  .superRefine((chain, ctx) => {
    chain.stations.forEach((station, index) => {
      if (station.allows_dual && station.rotating) {
        ctx.addIssue({
          code: 'custom',
          message: 'a station may not both allows_dual and rotate (approval_station_dual_xor_rotating)',
          path: ['stations', index, 'rotating'],
        })
      }
    })
    const sequences = chain.stations.map((s) => s.sequence)
    if (new Set(sequences).size !== sequences.length) {
      ctx.addIssue({ code: 'custom', message: 'station sequences must be unique', path: ['stations'] })
    }
  })
export type CreateApprovalChainInput = z.infer<typeof createApprovalChainSchema>

/**
 * `PUT /approval-chains/{id}` (spec §4). Never an in-place edit — it FORKS a new dated
 * chain starting `valid_from` (`approval_chain.client_approval_enabled`'s own comment,
 * 0601): subjects already in flight finish on the chain they started on. The two fields
 * are exactly what a fork needs to know: what changes, and from when.
 */
export const updateApprovalChainSchema = z.strictObject({
  client_approval_enabled: z.boolean(),
  valid_from: dateString,
})
export type UpdateApprovalChainInput = z.infer<typeof updateApprovalChainSchema>

/** `PUT /approval-chains/{id}/stations/{sid}` (spec §4). `sequence` and `station_kind`
 *  are not here: reshaping either is a chain fork (`updateApprovalChainSchema`), not a
 *  station edit — a station that changed kind mid-flight would strand subjects already
 *  queued at it under the old meaning. */
export const updateStationSchema = z
  .strictObject({
    role_id: id,
    allows_dual: z.boolean(),
    rotating: z.boolean(),
    turnaround_sla_hours: z.int().positive().nullable(),
    escalates_to_role_id: id.nullable(),
  })
  .superRefine((station, ctx) => {
    if (station.allows_dual && station.rotating) {
      ctx.addIssue({
        code: 'custom',
        message: 'a station may not both allows_dual and rotate (approval_station_dual_xor_rotating)',
        path: ['rotating'],
      })
    }
  })
export type UpdateStationInput = z.infer<typeof updateStationSchema>

/** `GET /approval-chains?scope_kind=&scope_ref=` (spec §4). Both optional: an unfiltered
 *  read is A-14's own list. */
export const chainsQuerySchema = z.strictObject({
  scope_kind: chainScopeKind.optional(),
  scope_ref: id.optional(),
  ...pageQuerySchema.shape,
})
export type ChainsQuery = z.infer<typeof chainsQuerySchema>

/** `GET /approval-chains/resolve?department_id=&date=` (spec §2.1, §4). Always resolved
 *  by DEPARTMENT — the most specific scope §2.1 ever needs to answer "which chain covers
 *  this subject", the client/site/legal_entity scopes only ever WIN when no more specific
 *  chain is configured. */
export const resolveChainQuerySchema = z.strictObject({
  department_id: id,
  date: dateString,
})
export type ResolveChainQuery = z.infer<typeof resolveChainQuerySchema>

/** One station's KPI row in `GET /approvals/stats` (A-14's in-flight/stuck counts). */
const stationStatSchema = z.strictObject({
  station_id: id,
  station_kind: stationKind,
  chain_id: id,
  in_flight: nonNegativeInt,
  past_sla: nonNegativeInt,
})

/** One department's KPI row (A-19's "why this department is late", §2.6). */
const departmentStatSchema = z.strictObject({
  department_id: id,
  sla_breaches: nonNegativeInt,
  blocking_queue_items: nonNegativeInt,
})

/** `GET /approvals/stats` (spec §5, A-14). Two aggregates, not a list — nothing here is
 *  paged, so no `total_row_count` (INV-9 is about ROWS a screen scrolls, not a fixed KPI
 *  panel with one row per station/department that already exists). */
export const approvalStatsResponseSchema = z.strictObject({
  stations: z.array(stationStatSchema),
  departments: z.array(departmentStatSchema),
})
export type ApprovalStatsResponse = z.infer<typeof approvalStatsResponseSchema>

/** `GET /approvals/stats?department_id=` (spec §4). Unfiltered = every department/station
 *  the caller's own entity resolves (P6-T09), the same optional-filter shape every other
 *  GET route in this file validates its query through. */
export const approvalStatsQuerySchema = z.strictObject({
  department_id: id.optional(),
})
export type ApprovalStatsQuery = z.infer<typeof approvalStatsQuerySchema>

/**
 * `GET /queue-slas` (spec §4, A-19). NO schema existed for this route before P6-T09 — added
 * here, additively, alongside the sibling KPI schemas this same file already carries. Two
 * arrays: the active `queue_sla` rule's answer for EVERY kind (`resolveQueueSlaForEntity` +
 * the template's own defaults where no rule resolves — `QueueSlaResolver`'s own fallback,
 * `money/payroll/close/support.ts`), and every `approval_station`'s own SLA columns —
 * A-19's combined table (station SLA + queue-kind SLA).
 */
const queueSlaRuleRowSchema = z.strictObject({
  kind: queueKind,
  due_after_hours: nonNegativeInt,
  escalates_to_role: z.string().min(1),
  blocks_close: z.boolean(),
})

const queueSlaStationRowSchema = z.strictObject({
  station_id: id,
  chain_id: id,
  station_kind: stationKind,
  /** The three columns A-19's station edit (`updateStationSchema`) must send back
   *  unchanged beside the SLA fields — served here so the screen never invents them. */
  role_id: id,
  allows_dual: z.boolean(),
  rotating: z.boolean(),
  turnaround_sla_hours: z.int().positive().nullable(),
  escalates_to_role_id: id.nullable(),
})

export const queueSlasResponseSchema = z.strictObject({
  queue_kinds: z.array(queueSlaRuleRowSchema),
  stations: z.array(queueSlaStationRowSchema),
})
export type QueueSlasResponse = z.infer<typeof queueSlasResponseSchema>
