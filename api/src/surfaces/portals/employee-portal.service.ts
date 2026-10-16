import { ulid } from 'ulid'
import type {
  AdvanceRow,
  AssembledPayslipResponse,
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
import type { ScopeContext } from '../../kernel/iam/index.js'
import { readAttendanceDayApprovalPredicate } from '../../kernel/approval/index.js'
import { appPool } from '../../platform/db/pool.js'
import { withTransaction } from '../../platform/db/tx.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { today } from '../../platform/time.js'
import {
  createAdvanceService,
  createLeaveBalanceService,
  createLeaveRequestService,
} from '../../money/payroll/index.js'
// `createPayrollSlipReadService` is NOT re-exported by `money/payroll/index.ts`'s own
// barrel (`run.factories.ts` re-exports only `createPayrollRunService`/
// `createPayrollComputeJobHandler`/`createPayrollInputSnapshotWriter`/
// `createPayrollDiffService` — checked) — `payroll-run.controller.ts` itself imports it
// straight from `./run/reads.js`. M12 case 3 needs the assembled slip to be reachable at
// all, so this file does the same; reported under "deviations" (the brief's own
// instruction: "find `assembledPayslip` in the payroll barrel" — no such barrel export
// exists under any name, checked).
import { createPayrollSlipReadService } from '../../money/payroll/run/reads.js'
import { createNotificationRouter, type ActorContext } from '../workflow/index.js'
import { attendanceDayFacts } from '../../operations/attendance/facts/day-facts.js'
import { loadEffectiveSegmentsForLegalEntity, segmentKey } from '../../operations/attendance/segments/effective-segments.js'
import type { EmployeePortalService } from './index.js'
import { employeePersonOf, monthEnd } from './portal-scope.js'

/**
 * `PgEmployeePortalService` — S-1's own surface (spec §2.10, §4, FR-EMP-12; PD-463).
 * Every read/write is scoped to `employeePersonOf(actor)` — `user_account.person_id`,
 * NEVER the session's `data_scope` (M12 case 1's own point, restated in
 * `portal-scope.ts`'s header).
 */

/**
 * `scoped()` (kernel/iam) demands at least one `data_scope` row of the kind an
 * entity's columns name, and refuses (fail-closed `FALSE`) when the context carries
 * none for that kind — but `seedEmployeeActor` (fixtures/p6/actors.ts) deliberately
 * gives the account an EMPTY `scopes` array (that file's own doc comment names this
 * exact question as OPEN). Every `money/payroll` read this file calls through
 * (`payslip`/`advances`/`leaveBalances`) is scoped ONLY by `legal_entity_id`
 * (`run/reads.ts`'s `loadSlipScoped`/`assembled`, `advances/service.ts`'s `list`,
 * `leave/leave-support.ts`'s `LEAVE_SCOPE_COLUMNS` — checked, all three) — so a
 * hand-built `ScopeContext` carrying exactly one `legal_entity` scope satisfies that
 * technical requirement without widening anything: the actual restriction is the
 * `person_id = me` predicate each of those reads/queries applies on top, hardcoded,
 * never derived from this scope.
 */
function legalEntityScopeContext(actor: ActorContext): ScopeContext {
  return {
    principal: {
      userAccountId: actor.actorId,
      realm: actor.realm,
      roles: [],
      permissions: [],
      legalEntityId: actor.legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: actor.legalEntityId }],
    asOf: today(),
  }
}

/** `EmployeePortalService`'s two write methods take only `input`/`actor` — no
 *  `HttpRequest`, so there is no real `request_id` to thread through. A fresh one is
 *  as good as any other for the audit row's own informational column. */
function writeContextFor(actor: ActorContext): WriteContext & { legalEntityId: string } {
  return {
    actorId: actor.actorId,
    actorRole: 'employee_self_service',
    realm: actor.realm,
    requestId: ulid(),
    legalEntityId: actor.legalEntityId,
  }
}

type ContractScope = { kind: 'department'; ref: string } | { kind: 'site'; ref: string }

/** The scope a leave request's OWN contract names — spec §2.11's "role within
 *  scope", department when the contract has one, its site otherwise. */
async function scopeOfContract(contractId: string): Promise<ContractScope> {
  const { rows } = await appPool().query<{ department_id: string | null; site_id: string }>(
    'SELECT department_id, site_id FROM employment_contract WHERE id = $1',
    [contractId],
  )
  const row = rows[0]
  if (!row) throw new Error(`employment_contract ${contractId} does not exist`)
  return row.department_id ? { kind: 'department', ref: row.department_id } : { kind: 'site', ref: row.site_id }
}

/** `advance` carries no `employment_contract_id` (0507) — the person's own live
 *  primary contract stands in for "the request's own scope" the way `scopeOfContract`
 *  reads it for a leave request. */
async function scopeOfPerson(personId: string): Promise<ContractScope> {
  const { rows } = await appPool().query<{ department_id: string | null; site_id: string }>(
    `SELECT department_id, site_id
       FROM employment_contract
      WHERE person_id = $1 AND status = 'active'
      ORDER BY is_primary DESC, effective_from DESC
      LIMIT 1`,
    [personId],
  )
  const row = rows[0]
  if (!row) throw new Error(`employment_contract for person ${personId} does not exist`)
  return row.department_id ? { kind: 'department', ref: row.department_id } : { kind: 'site', ref: row.site_id }
}

/**
 * The `NOTIFICATION_KINDS` producer list (spec §2.11) has no dedicated "a leave/
 * advance request was submitted" kind — `assignment` ("a subject entering a
 * station -> the station's pool") is the closest fit and M12 case 4 pins it by name
 * (`kind = 'assignment'`).
 */
async function notifyLeaveDecider(request: LeaveRequestRow): Promise<void> {
  const scope = await scopeOfContract(request.employment_contract_id)
  await createNotificationRouter().notify({
    kind: 'assignment',
    severity: 'info',
    entity: { type: 'leave_request', id: request.id },
    // matrix.ts: `payroll.leave.decide` is held by super_admin/project_manager/hr —
    // `hr` is the role every seeded world actually has a department/legal-entity-
    // scoped holder for (M12 case 4's own header pins `world.actors.hr`).
    recipients: { roleCode: 'hr', scope },
    titleAr: 'طلب إجازة جديد بانتظار القرار',
    bodyAr: `طلب إجازة من ${request.from_date} إلى ${request.to_date} بانتظار قرار الموارد البشرية`,
    dedupeKey: `assignment:leave_request:${request.id}`,
  })
}

/** Same reasoning as `notifyLeaveDecider`; the advance lifecycle's own next step
 *  after `request` is `review` (matrix.ts's own comment: "Review adjusts the
 *  amount"), held by `payroll_accountant` alone. Not pinned by any M12 case — a
 *  design choice, reported under "deviations". */
async function notifyAdvanceReviewer(advance: AdvanceRow, personId: string): Promise<void> {
  const scope = await scopeOfPerson(personId)
  await createNotificationRouter().notify({
    kind: 'assignment',
    severity: 'info',
    entity: { type: 'advance', id: advance.id },
    recipients: { roleCode: 'payroll_accountant', scope },
    titleAr: 'طلب سلفة جديد بانتظار المراجعة',
    bodyAr: `طلب سلفة بقيمة ${advance.requested_amount} بانتظار مراجعة المحاسب`,
    dedupeKey: `assignment:advance:${advance.id}`,
  })
}

export function createPgEmployeePortalService(): EmployeePortalService {
  return {
    async me(actor: ActorContext): Promise<MeResponse> {
      const { rows: accountRows } = await appPool().query<{
        person_id: string | null
        display_name: string
      }>('SELECT person_id, display_name FROM user_account WHERE id = $1', [actor.actorId])
      const account = accountRows[0]
      if (!account) throw new Error(`user_account ${actor.actorId} does not exist`)

      if (!account.person_id) {
        // PD-472: the employee portal is a PERSON's view of their own data; a staff
        // account bound to no person has nothing to show and is refused, `/portal/me`
        // included (M12 case 6 binds its accounts to a person).
        await employeePersonOf(actor.actorId, appPool())
        throw new Error('unreachable: employeePersonOf refuses a person-less account')
      }
      const personId = account.person_id

      const { rows: personRows } = await appPool().query<{
        id: string
        name_ar: string
        master_job_number: string | null
      }>('SELECT id, name_ar, master_job_number FROM person WHERE id = $1', [personId])
      const person = personRows[0]
      if (!person) throw new Error(`person ${personId} does not exist`)

      const { rows: contractRows } = await appPool().query<{
        id: string
        site_id: string
        department_id: string | null
        attendance_type: MeResponse['contracts'][number]['attendance_type']
        effective_from: string
        effective_to: string | null
      }>(
        `SELECT id, site_id, department_id, attendance_type,
                effective_from::text AS effective_from, effective_to::text AS effective_to
           FROM employment_contract
          WHERE person_id = $1
          ORDER BY effective_from DESC`,
        [personId],
      )

      return {
        person_id: person.id,
        display_name: person.name_ar,
        job_no: person.master_job_number,
        contracts: contractRows.map((c) => ({
          id: c.id,
          site_id: c.site_id,
          department_id: c.department_id,
          attendance_type: c.attendance_type,
          valid_from: c.effective_from,
          valid_to: c.effective_to,
        })),
      }
    },

    async attendance(period: string, actor: ActorContext): Promise<MyAttendanceResponse> {
      const personId = await employeePersonOf(actor.actorId, appPool())
      const from = `${period}-01`
      const to = monthEnd(period)
      const records = await withTransaction(async (tx) => {
        const rows = await tx.query<{
          attendance_record_id: string
          employment_contract_id: string
          entry_date: string
          payable_seconds: number
        }>(
          `SELECT id AS attendance_record_id, employment_contract_id,
                  entry_date::text AS entry_date, payable_seconds
             FROM attendance_record
            WHERE person_id = $1
              AND legal_entity_id = $2
              AND entry_date >= $3::date
              AND entry_date <= $4::date
            ORDER BY entry_date, id`,
          [personId, actor.legalEntityId, from, to],
        )
        const approvals = await readAttendanceDayApprovalPredicate(tx, {
          legalEntityId: actor.legalEntityId,
          attendanceRecordIds: rows.rows.map((row) => row.attendance_record_id),
        })
        const reasonById = new Map(approvals.map((row) => [row.attendance_record_id, row.reason]))
        return rows.rows.map((row) => {
          const approvalReason = reasonById.get(row.attendance_record_id)
          if (!approvalReason) throw new Error(`approval predicate omitted attendance_record ${row.attendance_record_id}`)
          return { ...row, approval_reason: approvalReason }
        })
      })

      // PD-673 R1/D2 — the employee's own row is the same story as the approver's: the
      // hours are a number, the segments are the fact. `loadEffectiveSegmentsForLegalEntity`
      // is THE reader (one «effective» definition, `effectiveSegmentPredicateForDay` +
      // `groupSegments`), so an open, superseded or held pair stays evidence here exactly
      // as it does on T-1 and T-4, and an accepted roster suggestion keeps its `origin`
      // instead of arriving as an anonymous total.
      const contractIds = [...new Set(records.map((row) => row.employment_contract_id))]
      const [segmentsByCell, facts] = await Promise.all([
        loadEffectiveSegmentsForLegalEntity(actor.legalEntityId, contractIds, from, to),
        // R9/OD-6: the day state is the day-facts verdict, in `day-facts.ts`'s own order —
        // resolved by the server, never re-derived here. Without it an exempt day renders
        // as a zero the employee reads as «my day is missing», which is the opposite of
        // what «معفى من البصمة» means.
        attendanceDayFacts(legalEntityScopeContext(actor), {
          employmentContractIds: contractIds,
          from,
          to,
        }),
      ])
      const statusByCell = new Map(facts.map((fact) => [segmentKey(fact.employment_contract_id, fact.date), fact.status]))

      const rows = records.map((row) => {
        const cell = segmentKey(row.employment_contract_id, row.entry_date)
        const dayStatus = statusByCell.get(cell)
        if (!dayStatus) throw new Error(`day facts omitted ${row.employment_contract_id} on ${row.entry_date}`)
        return {
          attendance_record_id: row.attendance_record_id,
          entry_date: row.entry_date,
          payable_seconds: row.payable_seconds,
          day_status: dayStatus,
          segments: segmentsByCell.get(cell) ?? [],
          approval_reason: row.approval_reason,
        }
      })
      return { rows, total_row_count: rows.length }
    },

    async payslip(period: string, actor: ActorContext): Promise<AssembledPayslipResponse> {
      const personId = await employeePersonOf(actor.actorId, appPool())
      return createPayrollSlipReadService().assembled(legalEntityScopeContext(actor), personId, period)
    },

    async advances(actor: ActorContext, query: MyAdvancesQuery): Promise<MyAdvancesResponse> {
      const personId = await employeePersonOf(actor.actorId, appPool())
      const result = await createAdvanceService().list(legalEntityScopeContext(actor), {
        person: personId,
        page: query.page,
        limit: query.limit,
      })
      return { rows: result.rows, total_row_count: result.total_row_count, totals: {} }
    },

    async leaveBalances(actor: ActorContext, query: MyLeaveBalancesQuery): Promise<MyLeaveBalancesResponse> {
      const personId = await employeePersonOf(actor.actorId, appPool())
      const result = await createLeaveBalanceService().list(legalEntityScopeContext(actor), {
        person: personId,
        as_of: today(),
        page: query.page,
        limit: query.limit,
      })
      const typeIds = [...new Set(result.rows.map((row) => row.leave_type_id))]
      const names = typeIds.length === 0
        ? []
        : (await appPool().query<{ id: string; name_ar: string }>(
            `SELECT id, name_ar FROM leave_type
              WHERE legal_entity_id = $1 AND id = ANY($2::text[]) AND archived_at IS NULL`,
            [actor.legalEntityId, typeIds],
          )).rows
      const namesById = new Map(names.map((row) => [row.id, row.name_ar]))
      return {
        ...result,
        rows: result.rows.map((row) => {
          const leaveTypeName = namesById.get(row.leave_type_id)
          if (!leaveTypeName) throw new Error(`leave type name unavailable for employee balance ${row.id}`)
          return { ...row, leave_type_name_ar: leaveTypeName }
        }),
      }
    },

    async submitLeaveRequest(input: SubmitLeaveRequestInput, actor: ActorContext): Promise<LeaveRequestRow> {
      const personId = await employeePersonOf(actor.actorId, appPool())
      const response = await createLeaveRequestService().create(
        { ...input, person_id: personId },
        writeContextFor(actor),
      )
      await notifyLeaveDecider(response.request)
      return response.request
    },

    async submitAdvanceRequest(input: SubmitAdvanceRequestInput, actor: ActorContext): Promise<AdvanceRow> {
      const personId = await employeePersonOf(actor.actorId, appPool())
      const response = await createAdvanceService().request(
        { ...input, person_id: personId },
        writeContextFor(actor),
      )
      await notifyAdvanceReviewer(response.advance, personId)
      return response.advance
    },
  }
}
