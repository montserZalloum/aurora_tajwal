import type {
  ActInput,
  ApprovalChainsResponse,
  ClientChainCoverageQuery,
  ClientChainCoverageResponse,
  ClosePoliciesResponse,
  ActResponse,
  ApprovalChainWithStations,
  ApprovalChainRow,
  ApprovalQueueQuery,
  ApprovalQueueResponse,
  ApprovalStationRow,
  ApprovalStatsResponse,
  ApprovalSubjectKind,
  BatchInput,
  BatchResponse,
  ChainsQuery,
  ClientPendingQuery,
  ClientPendingResponse,
  ClosePoliciesQuery,
  ClosePolicyRow,
  CloseBlockersResponse,
  CreateApprovalChainInput,
  HistoryResponse,
  HistoryQuery,
  NotificationKind,
  NotificationSeverity,
  NotificationsQuery,
  NotificationsResponse,
  RejectInput,
  RejectResponse,
  SubjectFlag,
  SubmitResponse,
  DailySheetApprovalResponse,
  ApprovalInboxQuery,
  ApprovalInboxResponse,
  UpdateApprovalChainInput,
  UpdateClosePolicyInput,
  UpdateStationInput,
} from '@tajwal/contracts'
import type { Realm, ScopeContext } from '../../kernel/iam/index.js'
import type { WriteContext } from '../../platform/db/repository.js'
import type { Tx } from '../../platform/db/tx.js'

/**
 * surfaces/workflow — approval chains, stations, the subject state machine, bulk
 * approval, the parallel client track, delegation-aware actions, notifications,
 * escalation and close policy (PRD §2.3, phase-6 spec §1–§2, CONVENTIONS §1).
 *
 * THIS FILE IS THE MODULE'S PUBLIC API, landed by the orchestrator (P6-T02a,
 * ORCHESTRATION §2.3) BEFORE the wave-1/2 lanes start: every interface below is
 * the seam a lane's spec reaches the unit under test through, and every factory
 * at the foot of the file THROWS `owedBy(...)` naming the task that owes it
 * (`not-implemented.ts`, the classification/attendance idiom) until that lane
 * replaces the body. A stub that returned a plausible empty object would be a
 * control that is present, green and dead — the reason `createTestApp()` must
 * keep compiling with every factory still throwing (ORCHESTRATION §2.5 A "red
 * for the right reason"): NO controller is registered by this task
 * (`workflow.module.ts` is `@Module({})`), so every phase-6 route still answers
 * 404 in the real error envelope, never a 500 from a stub that pretended to run.
 *
 * Doc comments cite `docs/phases/phase-6-workflow-portals/spec.md` line ranges
 * and `docs/phases/DECISIONS.md` PDs the way `operations/attendance/index.ts`
 * and `operations/classification/index.ts` do — the signature is the test API
 * and does not change when the owning lane fills it in.
 *
 * Eight of this phase's refusal codes (`CountMismatch`, `ExceptionsNotViewed`,
 * `SameApproverTwice`, `DelegationOutOfScope`, `DelegationCrossesRealm`,
 * `NotAtStation`, `ChainNotResolved`, `StationRoleMismatch`) carry NO typed
 * `DomainError` subclass — `packages/contracts/src/errors.ts`'s own comment at
 * that block says why: each carries a small, self-describing detail object a
 * route builds inline, the house pattern phase 2's `AssignmentOverlap` onward
 * reserves for a detail payload complex enough to be worth a dedicated
 * constructor. A doc comment below that says a method "throws `ChainNotResolved`"
 * means the owning lane raises `new DomainError({code: DOMAIN_ERROR_CODES
 * .ChainNotResolved, ...})` inline, not that this file declares a class.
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
}

/* ──────────────────────────────────────── T03 · chain resolution and stations */

/**
 * Chain CRUD, resolution and the subject's position (spec §1.1, §2.1, §2.3,
 * §4). `resolve` is the engine §2.1 describes: candidates valid on
 * `subject.entryDate`, picked by specificity department > work_package > site >
 * client > legal_entity; two chains at the same specificity valid on the same
 * date is a configuration error the `approval_chain_no_overlap` EXCLUDE (0601)
 * refuses at save time, never at resolve time. Throws a `DomainError` coded
 * `ChainNotResolved` (409) when nothing covers the subject — see this file's
 * header for why that is not a typed subclass here.
 */
export interface ChainService {
  resolve(
    subject: {
      legalEntityId: string
      departmentId: string | null
      siteId: string
      clientId: string
      workPackageId?: string | null
      entryDate: string
    },
    tx?: Tx,
    attendanceOnly?: boolean,
  ): Promise<{ chain: ApprovalChainRow; stations: ApprovalStationRow[] }>

  /** `GET /approval-chains?scope_kind=&scope_ref=` (spec §4), scoped by the trusted caller entity. */
  list(query: ChainsQuery, legalEntityId: string): Promise<ApprovalChainsResponse>

  /** A-14 configuration blocker panel: clients with a missing or near-expiry chain. */
  clientCoverage(query: ClientChainCoverageQuery, legalEntityId: string): Promise<ClientChainCoverageResponse>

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
   * `PUT /approval-chains/{id}` (spec §4). NEVER an in-place edit — FORKS a new
   * dated chain starting `input.valid_from` (0601's own comment on
   * `client_approval_enabled`): subjects already in flight finish on the chain
   * they started on.
   */
  fork(id: string, input: UpdateApprovalChainInput, by: WriteContext): Promise<ApprovalChainWithStations>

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
 * The one-subject act/reject path, the station queue and the history read
 * (spec §2.2, §2.4, §2.8, §4). `submit` and `reopen` are the two methods that
 * cross the module boundary (CONVENTIONS §1): phase 3's record creators call
 * `submit` (captured → in_chain @ the first station, resolved via
 * `ChainService.resolve`), and phase 2's flip service / a phase-3 adjustment
 * call `reopen` (FR-ROS-6).
 */
export interface ApprovalService {
  /**
   * captured/reopened → in_chain @ the first station (spec §2.2). Two producers, both
   * cross the module boundary the same way: the daily-sheet SIGN path (`sync`'s
   * `dailySheetSignedHooks`, `surfaces/workflow/subscriptions/sign.ts`) and the
   * creator's own `POST /approvals/submit` (`approval.controller.ts`) — P6-FIX-03,
   * requirements.md §6 ("the supervisor's signature of the daily sheet IS the sheet's
   * submission to the chain").
   *
   * NEVER THROWS FOR AN ORDINARY BUSINESS REASON. A record not `captured`/`reopened`
   * (already `in_chain`/`approved`, left untouched) or `captured`/`reopened` but
   * covered by NO `approval_chain` is SKIPPED, not thrown — `ChainNotResolved` (409)
   * stays `ChainService.resolve`'s own code, for a caller (a route, `subscriptions/
   * close.ts`'s fallback) that can act on the refusal directly; a bulk submission
   * (every record of a signed sheet, or a creator's whole day) must not roll back
   * every OTHER record's move over one record's missing chain configuration. The
   * returned `{submitted, skipped}` — ADDITIVE (this method used to return `void`) —
   * is what `POST /approvals/submit` reports back; the sign path and the seed/specs
   * that call this directly ignore it.
   */
  submit(recordIds: string[], by: WriteContext, tx?: Tx): Promise<SubmitResponse>

  /** PD-631…PD-638: daily-sheet sign is the origin submit, in the sign transaction. */
  startDailySheet(dailySheetId: string, route: string[], legalEntityId: string, by: WriteContext, tx?: Tx): Promise<void>

  /** Sheet approval read model used by T-2, C-1/C-2 and the approval inbox. */
  dailySheetApproval(dailySheetId: string, actor: ActorContext): Promise<DailySheetApprovalResponse>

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
   * `POST /approvals/{subject_kind}/{subject_ref}/reject` (spec §2.2, §2.4,
   * §4). One worker, one day, ONE station back (`to_station_id = sequence −
   * 1`, or `captured` when the rejected station was the first);
   * `payable_seconds`/`device_seconds` untouched and `subject_hours_snapshot`
   * proves it (FR-WFL-3). With client approval ON, a reject at HR steps back
   * to the previous HOLDING station (supervisor) and re-opens the client item
   * if it was `approved` (§2.4) via `ClientApprovalService.reopenOnEdit`-shaped
   * behaviour, recording `to_station_id = ` the client station on the action.
   */
  reject(
    subjectKind: ApprovalSubjectKind,
    subjectRef: string,
    input: RejectInput,
    actor: ActorContext,
  ): Promise<RejectResponse>

  /** `GET /approvals/{subject_kind}/{subject_ref}/history` (spec §2.8, §4). «نيابةً عن» — C-1's history drawer, A-14/RP-4's timeline. */
  history(subjectKind: ApprovalSubjectKind, subjectRef: string, query: HistoryQuery): Promise<HistoryResponse>

  /** `GET /approvals/{station}/queue?...` (spec §2.5, §4). `?with_receipt=true` writes a `station_view_receipt` for this actor/scope. */
  queue(stationId: string, query: ApprovalQueueQuery, actor: ActorContext): Promise<ApprovalQueueResponse>

  /**
   * FR-ROS-6: re-opens the touched APPROVED days only — phase 2's flip service
   * and a phase-3 post-approval adjustment both call this. The client item, if
   * any, re-opens too (`client_approval.reopened_count + 1`) through
   * `ClientApprovalService.reopenOnEdit`.
   */
  reopen(recordIds: string[], reason: string, tx?: Tx): Promise<void>
}

/* ──────────────────────────────────────── T04 · the parallel client gate */

/**
 * The parallel client-track item (spec §2.4, FR-WFL-4). `pending` is §2.6's
 * client-side aging read; `reopenOnEdit` is the EDIT path (a phase-3
 * adjustment, or `ApprovalService.reopen`'s roster flip) touching a record
 * whose client item was `approved` — distinct from `ApprovalService.reject`'s
 * own client-reopen, which is the REJECTION path (§2.4's second bullet).
 */
export interface ClientApprovalService {
  /**
   * `GET /approvals/client/pending?client_id=&period=` (spec §2.6, §4). Takes the
   * caller's `ScopeContext` — P6-T04 ADDITIVE on this interface (the route itself calls
   * `approval.service.ts`'s `clientPendingRead` directly, per that function's own doc
   * comment; this method delegates to the SAME function so the interface is whole, never
   * a second, divergent read).
   */
  pending(query: ClientPendingQuery, ctx: ScopeContext): Promise<ClientPendingResponse>

  /**
   * Re-opens an `approved` client item with the given reason; `reasonCodeId`
   * is `null` for the roster-flip caller (FR-ROS-6 names no reason code on
   * that path) and set for a phase-3 reasoned adjustment.
   */
  reopenOnEdit(recordId: string, reasonCodeId: string | null, tx?: Tx): Promise<void>
}

/* ─────────────────────────────────── T05 · bulk approval and view receipts */

/**
 * Approve-all-except-flagged (spec §2.5, PRD "Approval at scale"). `batch`
 * server-recomputes the full set (never the client's page, CONVENTIONS §4);
 * disagreement with `input.expected_count` throws a `DomainError` coded
 * `CountMismatch` (409), and a set over `workflow_setting.batch_view_threshold`
 * with no recent `station_view_receipt` throws `ExceptionsNotViewed` (409).
 */
export interface BatchService {
  /** `POST /approvals/{station}/batch` (spec §2.5, §4). One `approval_action` per unflagged subject, one transaction. */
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
 * Station SLAs, queue-kind SLAs, client-side aging and the close blockers
 * read (spec §2.6, PD-450). The pg-boss job runs every 15 minutes; both
 * escalation methods are idempotent on `escalated_at IS NULL`, so a re-run
 * after a partial failure never double-notifies.
 */
export interface EscalationJob {
  /** §2.6: subjects past `station.turnaround_sla_hours` with `escalated_at IS NULL` — notifies `escalates_to_role_id` within scope, sets `escalated_at`. Returns the count escalated. */
  runStationEscalation(tx: Tx, asOf: string): Promise<number>

  /** §2.6 "client-side aging": `client_approval.pending` past the client station's SLA — notifies the commercial owner, sets `escalated_at`. Returns the count escalated. */
  runClientAging(tx: Tx, asOf: string): Promise<number>

  /**
   * PD-450: `workflow.closeBlockers()` IS phase 5's `collectBlockers()` — this
   * DELEGATES to it (open `blocks_close` queue items with their owner role and
   * the run's halts), it does not re-implement the query.
   */
  closeBlockers(periodId: string, tx?: Tx): Promise<CloseBlockersResponse>

  /** `GET /approvals/stats` (spec §4, A-14/A-19's in-flight/stuck/breach counts). */
  stats(query: { department_id?: string }): Promise<ApprovalStatsResponse>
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
export { createClientApprovalService } from './client-approval.factories.js'
export { createBatchService } from './batch.factories.js'
export { createNotificationRouter, createNotificationService } from './notifications.factories.js'
export { createEscalationJob } from './escalation.factories.js'
export { createClosePolicyService } from './close-policy.factories.js'
