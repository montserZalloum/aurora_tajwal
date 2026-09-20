import type {
  AdvanceRow,
  AssembledPayslipResponse,
  ClientSheetDailyQuery,
  ClientSheetMonthlyQuery,
  ClientDepartmentsResponse,
  ClientDepartmentsQuery,
  ClientSheetResponse,
  LeaveRequestRow,
  MeResponse,
  MyAdvancesResponse,
  MyAdvancesQuery,
  MyAttendanceResponse,
  MyLeaveBalancesResponse,
  MyLeaveBalancesQuery,
  SubmitAdvanceRequestInput,
  SubmitLeaveRequestInput,
} from '@tajwal/contracts'
import type { ActorContext } from '../workflow/index.js'

/**
 * surfaces/portals — the client portal (C-1, C-2) and the employee portal
 * (S-1), spec §2.10, CONVENTIONS §1.
 *
 * Landed by the orchestrator (P6-T02a) before wave 2 starts, same reasoning as
 * `surfaces/workflow/index.ts`'s own header: every factory below throws
 * `owedBy(...)` naming P6-T10 until that lane lands, and `portals.module.ts`
 * is `@Module({})` — no controller, so every portal route still answers 404
 * (ORCHESTRATION §2.5 A).
 *
 * THIS MODULE DEPENDS ON `surfaces/workflow` (imports `ActorContext` through
 * its barrel), never the reverse: spec §2.10 — "actions go through
 * `/api/approvals/{station}/act|batch|reject` with the client station id" —
 * the portal controllers are a thin, scope-checked front onto
 * `ApprovalService`/`BatchService`, not a second implementation of the state
 * machine. Every read here is SCOPED (the external `ScopeContext` carries
 * `client_id` as a hard predicate on top of `data_scope`, spec §2.9; the
 * employee portal's `person_id = session.user.person_id`, spec §2.10) and
 * AUDITED (one `audit_event(action = read)` per sheet VIEW, not per cell,
 * spec §2.10) — both api/src's to write, not this barrel's to declare.
 */

/**
 * C-1/C-2's read/act surface (spec §2.10, §4). Rows never carry
 * `national_id`/`pay_rate`/`ss_registered_wage`/a bank field at any
 * visibility, not even masked (`clientSheetRowSchema`'s own `.strictObject()`
 * comment) — the external realm gets none of PRD §7.3's sensitive fields.
 */
export interface ClientPortalService {
  /** `GET /portal/client/sheets/daily?department_id=&date=`. A department outside the session's scope is `403`, audited. */
  dailySheet(query: ClientSheetDailyQuery, actor: ActorContext): Promise<ClientSheetResponse>

  /** `GET /portal/client/sheets/monthly?department_id=&period=`. Same scope/audit rule as `dailySheet`. */
  monthlySheet(query: ClientSheetMonthlyQuery, actor: ActorContext): Promise<ClientSheetResponse>

  /** `GET /portal/client/departments` (PD-473): the departments this session may open a sheet for. */
  departments(actor: ActorContext, query: ClientDepartmentsQuery): Promise<ClientDepartmentsResponse>
}

/**
 * S-1's own surface (spec §2.10, §4, FR-EMP-12). Read-only except the two
 * request methods, which create phase 5's `leave_request`/`advance` rows in
 * their pending state and notify the approver role
 * (`NotificationRouter.notify`, `surfaces/workflow`). Scope is
 * `person_id = session.user.person_id` — hard, the same way the external
 * realm's `client_id` predicate is hard (spec §2.9's reasoning, restated for
 * the staff-realm employee portal).
 */
export interface EmployeePortalService {
  /** `GET /portal/me`. */
  me(actor: ActorContext): Promise<MeResponse>

  /** `GET /portal/me/attendance?period=`. Read-only T-1 grid, own records only. */
  attendance(period: string, actor: ActorContext): Promise<MyAttendanceResponse>

  /** `GET /portal/me/payslip?period=`. Phase 5's assembled payslip (both `ss_employee`/`ss_employer_display` shares, spec §2.10). */
  payslip(period: string, actor: ActorContext): Promise<AssembledPayslipResponse>

  /** `GET /portal/me/advances`. Reuses phase 5's `advanceRowSchema` unchanged. */
  advances(actor: ActorContext, query: MyAdvancesQuery): Promise<MyAdvancesResponse>

  /** `GET /portal/me/leave-balances`. Reuses phase 5's `leaveBalanceRowSchema` unchanged. */
  leaveBalances(actor: ActorContext, query: MyLeaveBalancesQuery): Promise<MyLeaveBalancesResponse>

  /** `POST /portal/me/leave-requests`. `person_id` is set from `actor`, never accepted in `input` (`submitLeaveRequestSchema` omits it). */
  submitLeaveRequest(input: SubmitLeaveRequestInput, actor: ActorContext): Promise<LeaveRequestRow>

  /** `POST /portal/me/advance-requests`. Same `person_id`-from-session rule as `submitLeaveRequest`. */
  submitAdvanceRequest(input: SubmitAdvanceRequestInput, actor: ActorContext): Promise<AdvanceRow>
}

/* ─────────────────────────────────────────────────────────── the factories */
//
// One factory per service, throwing `owedBy` until P6-T10 lands. See this
// file's header for why an empty `portals.module.ts` registers safely in the
// meantime.

export { createClientPortalService, createEmployeePortalService } from './portal.factories.js'
