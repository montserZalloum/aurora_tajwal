import type {
  ActInput,
  ApprovalChainsResponse,
  ChainCoverageQuery,
  ChainCoverageResponse,
  ApprovalChainTreeQuery,
  ApprovalChainTreeResponse,
  ClosePoliciesResponse,
  ActResponse,
  ApprovalChainWithStations,
  ApprovalChainRow,
  ApprovalChainPreviewInput,
  ApprovalChainPreviewResponse,
  ApprovalStationRow,
  ApprovalStatsResponse,
  ApprovalSubjectKind,
  BatchInput,
  BatchResponse,
  ChainsQuery,
  ClosePoliciesQuery,
  ClosePolicyRow,
  CloseBlockersResponse,
  CreateApprovalChainInput,
  EndApprovalChainInput,
  HistoryResponse,
  HistoryQuery,
  NotificationKind,
  NotificationSeverity,
  NotificationsQuery,
  NotificationsResponse,
  RejectInput,
  RejectResponse,
  SubjectFlag,
  DailySheetApprovalResponse,
  DailySheetReadinessResponse,
  ApprovalDayPathQuery,
  ApprovalDayPathResponse,
  ApprovalInboxQuery,
  ApprovalInboxResponse,
  UpdateApprovalChainInput,
  UpdateClosePolicyInput,
  UpdateStationInput,
} from '@tajwal/contracts'
import type { Realm } from '../../kernel/iam/index.js'
import type { WriteContext } from '../../platform/db/repository.js'
import type { Tx } from '../../platform/db/tx.js'

/**
 * Public API for approval chains, sheet-level attendance routing, batch actions,
 * notifications, escalation, and close policy. Attendance station actions run
 * through one daily-sheet instance; accounting-period, leave, and advance actions
 * retain their existing station-less paths. Decisions are recorded in PD-650…PD-660.
 */

/**
 * The thing `PermissionGuard`/`SessionGuard` hand the services once P6-T06 wires
 * delegation resolution into the guard (spec §2.8): who is acting, who they are
 * acting FOR (null unless the action runs under a delegation), the delegation
 * itself, the realm and the legal entity. Distinct from `kernel/iam/index.ts`'s
 * `ScopeContext` — that carries the caller's `data_scope` rows for read
 * filtering; this carries the "on whose behalf" fact `approval_action.acting_
 * for_user_id`/`delegation_id` (0601) and every `coalesce(acting_for_user_id,
 * actor_id)` distinctness/segregation check (spec §2.8) needs.
 */
export type ActorContext = {
  actorId: string
  actingForUserId: string | null
  delegationId: string | null
  realm: Realm
  legalEntityId: string
  /** Request permissions are carried only for read projections that expose an edit affordance. */
  permissions?: readonly string[]
}

/* ──────────────────────────────────────── T03 · chain resolution and stations */

/**
 * Chain CRUD and resolution (PD-720). Every chain is an attendance chain, scoped to a client,
 * a site or a department. A department's sheet follows the most specific chain valid on its
 * date: department, else site, else client.
 */
export interface ChainService {
  /** The effective chain of a department on a date, validated. Throws `ChainNotResolved`:
   *  `reason: 'missing'` when no level has a chain, `reason: 'invalid'` when the effective
   *  chain fails the §6.3 rules. An invalid chain never falls back to a less specific one. */
  resolve(
    subject: { legalEntityId: string; departmentId: string; entryDate: string },
    tx?: Tx,
  ): Promise<{ chain: ApprovalChainRow; stations: ApprovalStationRow[] }>

  /** `GET /approval-chains?scope_kind=&scope_ref=` (spec §4), scoped by the trusted caller entity. */
  list(query: ChainsQuery, legalEntityId: string): Promise<ApprovalChainsResponse>

  /** A-14 configuration blocker panel (PD-720 §5): departments whose effective chain today is
   *  missing or invalid, or ends soon with nothing valid to fall back to. */
  chainCoverage(query: ChainCoverageQuery, legalEntityId: string): Promise<ChainCoverageResponse>

  /** The client's inheritance tree on a day (PD-720 §5); null when the client is not in the entity. */
  tree(query: ApprovalChainTreeQuery, legalEntityId: string): Promise<ApprovalChainTreeResponse | null>

  /** A-14's read-only, draft-based single-person warning preview over the departments a draft at
   *  one scope would govern (PD-720 §5). Null when the scope is not a live one in the entity. */
  preview(input: ApprovalChainPreviewInput, legalEntityId: string): Promise<ApprovalChainPreviewResponse | null>

  /** One chain with its stations, ordered by `sequence` — the order §2.1's engine walks. */
  get(id: string): Promise<ApprovalChainWithStations>

  /**
   * `POST /approval-chains` (spec §4). `is_external`/`holds_subject`/`gates`
   * are DERIVED server-side from each station's `station_kind`
   * (`newStationInputSchema`'s own doc comment, `chain.ts`) — never accepted
   * from `input`.
   */
  create(input: CreateApprovalChainInput, by: WriteContext): Promise<ApprovalChainWithStations>

  /**
   * `PUT /approval-chains/{id}`. Structural attendance edits fork a dated version;
   * an in-flight instance remains pinned to the chain id it started on (PD-652/658).
   */
  fork(id: string, input: UpdateApprovalChainInput, by: WriteContext): Promise<ApprovalChainWithStations>

  /**
   * `POST /approval-chains/{id}/end` (PD-720 §3). Ends a site or department chain from
   * `valid_to`, so its scope falls back to the next level. Client chains cannot be ended.
   */
  end(id: string, input: EndApprovalChainInput, by: WriteContext): Promise<ApprovalChainWithStations>

  /**
   * `DELETE /approval-chains/{id}` (PD-720 §3). Archives a site or department chain: it stops
   * resolving and its dates are free, but the row stays (no hard delete). Refused while an
   * approval instance (or delegation or view receipt) names it, and for a client chain.
   */
  remove(id: string, by: WriteContext): Promise<void>

  /**
   * `PUT /approval-chains/{id}/stations/{sid}` (spec §4). An IN-PLACE station
   * edit — `sequence`/`station_kind` are not in `UpdateStationInput`
   * (`updateStationSchema`'s own doc comment): reshaping either is a fork,
   * never this.
   */
  updateStation(
    chainId: string,
    stationId: string,
    input: UpdateStationInput,
    by: WriteContext,
  ): Promise<ApprovalStationRow>
}

/* ───────────────────────────────── T03 · single act/reject, queue, history */

/**
 * The sheet-level act/reject path, station queue, history, and sign hook entry
 * point. Attendance edits are a phase-4 reconciliation seam (PD-658); they do not
 * reopen per-record state.
 */
export interface ApprovalService {
  /** PD-650…PD-657: daily-sheet sign is the origin submit, in the sign transaction. */
  startDailySheet(
    dailySheetId: string,
    route: string[],
    legalEntityId: string,
    by: WriteContext,
    tx?: Tx,
    readiness?: DailySheetReadinessResponse,
  ): Promise<void>

  /** Sheet approval read model used by T-2, C-1/C-2 and the approval inbox. */
  dailySheetApproval(dailySheetId: string, actor: ActorContext): Promise<DailySheetApprovalResponse>

  /** T-4 day drawer projection: path and change events for one dated department sheet. */
  dayPath(query: ApprovalDayPathQuery, actor: ActorContext): Promise<ApprovalDayPathResponse>

  /** Phase-5 inbox data, with queue visibility constrained by station eligibility. */
  inbox(query: ApprovalInboxQuery, actor: ActorContext): Promise<ApprovalInboxResponse>

  /**
   * `POST /approvals/{station}/act` (spec §2.2, §4). One subject; `decision`
   * is pinned to `'approve'` (`actSchema`) — rejection is the separate,
   * mandatory-reason route below. Dual/rotating completion (§2.2: two DISTINCT
   * persons for `allows_dual`, either one for `rotating`) is resolved
   * server-side, counting delegations by `coalesce(acting_for_user_id,
   * actor_id)`; a second approval resolving to the same person throws a
   * `DomainError` coded `SameApproverTwice` (409).
   */
  act(stationId: string, input: ActInput, actor: ActorContext): Promise<ActResponse>

  /**
   * `POST /approvals/{subject_kind}/{subject_ref}/reject` (PD-653). Pops the
   * active path group and returns the sheet to the preceding group's last station;
   * the preparer origin cannot reject. The worker-day payable projection is unchanged.
   */
  reject(
    subjectKind: ApprovalSubjectKind,
    subjectRef: string,
    input: RejectInput,
    actor: ActorContext,
  ): Promise<RejectResponse>

  /** `GET /approvals/{subject_kind}/{subject_ref}/history` (spec §2.8, §4). «نيابةً عن» — C-1's history drawer, A-14/RP-4's timeline. */
  history(subjectKind: ApprovalSubjectKind, subjectRef: string, query: HistoryQuery, actor: ActorContext): Promise<HistoryResponse>


}

/* ──────────────────────────────────────── retired per-record client gate */
/** Attendance client actions now run through the daily-sheet instance engine. */

/* ─────────────────────────────────── T05 · bulk approval and view receipts */

/**
 * Approve-all-except-flagged (spec §2.5, PRD "Approval at scale"). `batch`
 * server-recomputes the full set (never the client's page, CONVENTIONS §4);
 * disagreement with `input.expected_count` throws a `DomainError` coded
 * `CountMismatch` (409), and a set over `workflow_setting.batch_view_threshold`
 * with no recent `station_view_receipt` throws `ExceptionsNotViewed` (409).
 */
export interface BatchService {
  /** `POST /approvals/{station}/batch` (PD-652/655). One `approval_action` per unflagged sheet, one transaction. */
  batch(stationId: string, input: BatchInput, actor: ActorContext): Promise<BatchResponse>

  /**
   * PD-457: the five actor-INDEPENDENT flags the `approval_subject_flag` view
   * (0607) carries, plus the sixth — `edited_since_last_view`, an
   * `audit_event` on the record after `actorId`'s latest `station_view_receipt`
   * for `scope` — ANDed in here, never in the view. Keyed by
   * `attendance_record_id`; a record with no flags is absent from the map, not
   * present with an empty array.
   */
  flagsFor(
    recordIds: string[],
    actorId: string,
    scope: { departmentId: string; dateFrom: string; dateTo: string },
    tx?: Tx,
  ): Promise<Record<string, Array<{ flag: SubjectFlag; reason_ar: string }>>>
}

/* ──────────────────────────────────────────────────── T08 · notifications */

/**
 * The only channel (spec §1.4, §2.11 — no mail transport dependency in
 * `api/package.json`, M10 greps for one). `notify` expands a role-within-scope
 * to its active users, inserts `notification_dedupe` FIRST and skips the whole
 * write on conflict (PD-456 — Postgres cannot put a bare `UNIQUE(dedupe_key)`
 * on a table partitioned by `created_at`), then pushes `{id, kind, title}` over
 * SSE (`/api/events`) to connected recipients — `< 2 s` from insert (spec §7).
 */
export interface NotificationRouter {
  notify(
    input: {
      kind: NotificationKind
      severity: NotificationSeverity
      entity: { type: string; id: string }
      recipients: { userIds: string[] } | { roleCode: string; scope: { kind: string; ref: string } }
      titleAr: string
      bodyAr: string
      link?: string | null
      dedupeKey: string
      sourceRef?: Record<string, unknown>
    },
    tx?: Tx,
  ): Promise<{ inserted: number; skipped: number }>
}

/** N-1's read/mark-read surface (spec §4). */
export interface NotificationService {
  /** `GET /notifications?unread=&kind=` (spec §4). `unread_count` is over the WHOLE set, never the page (INV-9). */
  list(query: NotificationsQuery, recipientUserId: string): Promise<NotificationsResponse>

  /** `POST /notifications/{id}/read` (spec §4). `read_at` is the only column the app role may UPDATE (PD-456, column-level GRANT). */
  markRead(id: string, recipientUserId: string): Promise<void>

  /** `POST /notifications/read-all` (spec §4). */
  markAllRead(recipientUserId: string): Promise<void>
}

/* ──────────────────────────────────────────── T09 · escalation and stats */

/**
 * Instance station SLAs, queue-kind SLAs, and close blockers read (spec §2.6, PD-659).
 * The pg-boss job runs every 15 minutes; both
 * escalation methods are idempotent on `escalated_at IS NULL`, so a re-run
 * after a partial failure never double-notifies.
 */
export interface EscalationJob {
  /** §2.6: subjects past `station.turnaround_sla_hours` with `escalated_at IS NULL` — notifies `escalates_to_role_id` within scope, sets `escalated_at`. Returns the count escalated. */
  runStationEscalation(tx: Tx, asOf: string): Promise<number>

  /**
   * PD-450: `workflow.closeBlockers()` IS phase 5's `collectBlockers()` — this
   * DELEGATES to it (open `blocks_close` queue items with their owner role and
   * the run's halts), it does not re-implement the query.
   */
  closeBlockers(periodId: string, tx?: Tx): Promise<CloseBlockersResponse>

  /** `GET /approvals/stats` (spec §4, A-14/A-19's in-flight/stuck/breach counts). */
  stats(query: { department_id?: string }, legalEntityId: string): Promise<ApprovalStatsResponse>
}

/* ──────────────────────────────────────── T11 · close policy (needs phase 5) */

/**
 * Owner and timing are configured, never hard-coded (spec §1.3, FR-WFL-5,
 * PD-455). `close_policy` (0605) column for column; the segregation the CHECK
 * enforces at the row (`proposer_role_id <> approver_role_id`) is mirrored at
 * the edge by `updateClosePolicySchema`'s own `superRefine`.
 */
export interface ClosePolicyService {
  /** `GET /close-policies?department_id=` (spec §4). */
  list(query: ClosePoliciesQuery): Promise<ClosePoliciesResponse>

  /** `PUT /close-policies/{id}` (spec §4, sensitive). */
  update(id: string, input: UpdateClosePolicyInput, by: WriteContext): Promise<ClosePolicyRow>

  /**
   * The department's live policy on date `on`, falling back to the legal
   * entity's default row (`department_id IS NULL`) and, past that, to
   * `payroll_setting.close_target_day` (0605's own comment on
   * `target_day_of_month`).
   */
  resolveFor(departmentId: string, on: string): Promise<ClosePolicyRow>

  /** §2.7: `alert_days_before` before, and on, the target day — an ALERT, never a lock — per department not yet proposed. Returns the count notified. */
  runCloseTargetAlerts(tx: Tx, asOf: string): Promise<number>
}

/* ─────────────────────────────────────────────────────────── the factories */
//
// One factory per owning task, throwing `owedBy` until the lane lands — the
// phase-3/phase-4 barrel's pattern (ORCHESTRATION §2.3). A controller (the
// same lane) or another module imports its service factory from THIS file;
// the lane replaces only the factory's body. Nothing in a wave has a reason to
// edit anything above this line.

export { createChainService } from './chain.factories.js'
export { createApprovalService } from './approval.factories.js'
export { createBatchService } from './batch.factories.js'
export { createNotificationRouter, createNotificationService } from './notifications.factories.js'
export { createEscalationJob } from './escalation.factories.js'
export { createClosePolicyService } from './close-policy.factories.js'
