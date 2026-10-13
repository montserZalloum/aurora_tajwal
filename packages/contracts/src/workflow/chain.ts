import { z } from 'zod'
import { dateString, id, nameAr, reasonText } from '../common.js'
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
  required: z.boolean(),
  holds_subject: z.boolean(),
  /** ⊆ `STATION_GATES` — the DB's `gates <@ ARRAY['payroll','invoice']` CHECK. */
  gates: z.array(stationGate),
})
export type ApprovalStationRow = z.infer<typeof approvalStationRowSchema>

/** A resolved chain: `GET /approval-chains` and `.../resolve` (spec §2.1). Stations
 *  ordered by `sequence` — the order §2.1's engine walks them in. */
export const approvalChainWithStationsSchema = z.strictObject({
  ...approvalChainRowSchema.shape,
  /** The client, site or department the chain is set on (PD-720 §5). */
  scope_name_ar: nameAr,
  /** The owning client at any level. */
  client_id: id,
  client_name_ar: nameAr,
  /** The chain's site; null for a client chain. */
  site_id: id.nullable(),
  site_name_ar: nameAr.nullable(),
  /** Departments open today whose effective chain today is this chain. */
  governed_department_count: nonNegativeInt,
  stations: z.array(approvalStationRowSchema),
  warnings: z.array(z.enum(['single_person_chain'])),
  /** Configured client-rep stations with no active linked external holder for the departments
   *  this chain governs today. */
  unstaffed_client_station_ids: z.array(id).optional(),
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
 * `gates` are derived server-side and are never accepted from the client. For attendance,
 * all stations hold the daily sheet, including `client_rep` (PD-650/653); the role realm
 * determines `is_external`, while `gates` remains a legacy downstream projection.
 */
const newStationInputSchema = z.strictObject({
  sequence: z.int().min(1),
  role_id: id,
  station_kind: stationKind,
  required: z.boolean().default(true),
  allows_dual: z.boolean().default(false),
  rotating: z.boolean().default(false),
  turnaround_sla_hours: z.int().positive().nullable().default(null),
  escalates_to_role_id: id.nullable().default(null),
})

/** `POST /approval-chains` (spec §4). Attendance chains are configured by their stations. */
export const createApprovalChainSchema = z
  .strictObject({
    scope_kind: chainScopeKind,
    scope_ref: id,
    name_ar: nameAr,
    valid_from: dateString,
    stations: z.array(newStationInputSchema).min(2),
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
    const ordered = [...chain.stations].sort((a, b) => a.sequence - b.sequence)
    if (ordered[0]?.station_kind !== 'preparer') {
      ctx.addIssue({ code: 'custom', message: 'the first station must be the required preparer', path: ['stations', 0, 'station_kind'] })
    }
    if (ordered[0] && !ordered[0].required) {
      ctx.addIssue({ code: 'custom', message: 'the preparer station must be required', path: ['stations', 0, 'required'] })
    }
    const lastIndex = chain.stations.findIndex((station) => station.sequence === Math.max(...sequences))
    if (lastIndex >= 0 && !chain.stations[lastIndex]?.required) {
      ctx.addIssue({ code: 'custom', message: 'the final station must be required', path: ['stations', lastIndex, 'required'] })
    }
    ordered.forEach((station, index) => {
      if (station.sequence !== index + 1) {
        ctx.addIssue({ code: 'custom', message: 'station sequences must be contiguous from 1', path: ['stations', chain.stations.indexOf(station), 'sequence'] })
      }
      if (station.station_kind === 'preparer' && index !== 0) {
        ctx.addIssue({ code: 'custom', message: 'preparer is only valid as the first station', path: ['stations', chain.stations.indexOf(station), 'station_kind'] })
      }
    })
  })
export type CreateApprovalChainInput = z.infer<typeof createApprovalChainSchema>

/**
 * `POST /approval-chains/{id}/end` (PD-720 §3). Ends a site or department chain from a date:
 * the scope falls back to the next level from `valid_to`. Client chains cannot be ended.
 */
export const endApprovalChainSchema = z.strictObject({
  valid_to: dateString,
})
export type EndApprovalChainInput = z.infer<typeof endApprovalChainSchema>

/**
 * `PUT /approval-chains/{id}` (spec §4). Never an in-place edit — it FORKS a new dated
 * chain starting `valid_from`; subject kind stays pinned to the predecessor version.
 * The payload supplies the successor's complete station sequence and start date.
 */
export const updateApprovalChainSchema = z.strictObject({
  valid_from: dateString,
  reason: z.string().trim().pipe(reasonText),
  stations: z.array(newStationInputSchema.extend({
    /** Optional predecessor identity for an exact audit diff, never reused as the new row id. */
    source_station_id: id.optional(),
  })).min(2),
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

/** `GET /approval-chains?scope_kind=&scope_ref=&client_id=` (spec §4). All optional: an unfiltered
 *  read is A-14's own list. `client_id` returns the client's chains at all three levels (PD-720). */
export const chainsQuerySchema = z.strictObject({
  scope_kind: chainScopeKind.optional(),
  scope_ref: id.optional(),
  client_id: id.optional(),
  ...pageQuerySchema.shape,
})
export type ChainsQuery = z.infer<typeof chainsQuerySchema>

/** `GET /approval-chains/resolve?department_id=&date=` (spec §2.1, §4). Always resolved
 *  by DEPARTMENT: the department chain wins over its site's, which wins over its client's
 *  (PD-720). */
export const resolveChainQuerySchema = z.strictObject({
  department_id: id,
  date: dateString,
})
export type ResolveChainQuery = z.infer<typeof resolveChainQuerySchema>

/** `GET /approval-chains/coverage` (PD-720 §5). Departments whose effective chain today is missing,
 *  invalid, or ends within N days with nothing valid resolving on its end date. */
export const chainCoverageQuerySchema = z.strictObject({
  ending_within_days: z.preprocess((value) => value === undefined ? 30 : Number(value), z.int().min(0).max(365)),
})
export type ChainCoverageQuery = z.infer<typeof chainCoverageQuerySchema>

export const chainCoverageRowSchema = z.strictObject({
  department_id: id,
  department_name_ar: nameAr,
  site_id: id,
  site_name_ar: nameAr,
  client_id: id,
  client_name_ar: nameAr,
  reason: z.enum(['missing', 'invalid', 'ending_soon']),
  chain_id: id.nullable(),
  chain_scope_kind: chainScopeKind.nullable(),
  valid_to: dateString.nullable(),
})
export type ChainCoverageRow = z.infer<typeof chainCoverageRowSchema>
export const chainCoverageResponseSchema = z.strictObject({ rows: z.array(chainCoverageRowSchema) })
export type ChainCoverageResponse = z.infer<typeof chainCoverageResponseSchema>

/** `GET /approval-chains/tree?client_id=&date=` (PD-720 §5). The client's inheritance tree on one
 *  day: each level's own chain, and each department's effective chain and what it replaces. */
export const approvalChainTreeQuerySchema = z.strictObject({
  client_id: id,
  date: dateString.optional(),
})
export type ApprovalChainTreeQuery = z.infer<typeof approvalChainTreeQuerySchema>

export const approvalChainRefSchema = z.strictObject({
  id,
  name_ar: nameAr,
  scope_kind: chainScopeKind,
  valid_from: dateString,
  valid_to: dateString.nullable(),
  station_count: nonNegativeInt,
})
export type ApprovalChainRef = z.infer<typeof approvalChainRefSchema>

export const approvalChainTreeDepartmentSchema = z.strictObject({
  id,
  name_ar: nameAr,
  own_chain: approvalChainRefSchema.nullable(),
  effective: z.strictObject({
    chain: approvalChainRefSchema.nullable(),
    source: z.enum(['department', 'site', 'client', 'none']),
    valid: z.boolean(),
  }),
  /** Set only when the department has its own chain: the less specific level it replaces ('site' when
   *  the site has a chain, else 'client' when the client has one). An inheriting department is null. */
  overrides: z.enum(['site', 'client']).nullable(),
})

export const approvalChainTreeSiteSchema = z.strictObject({
  id,
  name_ar: nameAr,
  own_chain: approvalChainRefSchema.nullable(),
  /** 'client' when the site has its own chain and the client has one on the date: the site replaces it. */
  overrides: z.enum(['client']).nullable(),
  departments: z.array(approvalChainTreeDepartmentSchema),
})

export const approvalChainTreeResponseSchema = z.strictObject({
  client: z.strictObject({ id, name_ar: nameAr, chain: approvalChainRefSchema.nullable() }),
  sites: z.array(approvalChainTreeSiteSchema),
})
export type ApprovalChainTreeResponse = z.infer<typeof approvalChainTreeResponseSchema>

/** Server-owned A-14 pickers; the chain editor need not request broad IAM/org catalogues. */
export const approvalChainEditorOptionsSchema = z.strictObject({
  clients: z.array(z.strictObject({ id, name_ar: z.string().min(1) })),
  roles: z.array(z.strictObject({ id, name_ar: z.string().min(1), realm: z.enum(['staff', 'external']) })),
})
export type ApprovalChainEditorOptions = z.infer<typeof approvalChainEditorOptionsSchema>

/** Read-only A-14 preview of the one-person completion warning for a draft at one scope. Warns
 *  over the departments the draft would govern from `valid_from` (default today). */
export const approvalChainPreviewSchema = z.strictObject({
  scope_kind: chainScopeKind,
  scope_ref: id,
  valid_from: dateString.optional(),
  stations: z.array(z.strictObject({ role_id: id, station_kind: stationKind, required: z.boolean() })).min(2),
})
export type ApprovalChainPreviewInput = z.infer<typeof approvalChainPreviewSchema>

export const approvalChainPreviewResponseSchema = z.strictObject({
  warnings: z.array(z.literal('single_person_chain')),
})
export type ApprovalChainPreviewResponse = z.infer<typeof approvalChainPreviewResponseSchema>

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
