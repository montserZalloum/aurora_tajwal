import { hash } from 'argon2'
import type { ActorContext } from '../../../src/surfaces/workflow/index.js'
import { createApprovalService } from '../../../src/surfaces/workflow/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { payrollQueueSlaFor } from '../../../src/money/payroll/queue-sla.js'
import { ROLE_ID } from '../access-control.js'
import { seedId } from '../ids.js'
import { ownerPool } from '../owner-pool.js'
import { personId, reasonCodeId, userAccountId } from '../p1/keys.js'
import { departmentIdFor } from '../p1/org.js'
import { departmentChain } from './chains.js'
import { ensureJpmcSupervisorRole } from './delegations.js'
import { ESS_DEMO_LOGIN, p6Id } from './keys.js'

/**
 * The walk layer (spec §6, PD-418's shape; gate.md §3 items 2, 3, 6, 9). Runs LAST,
 * after chains/external/delegations/close-policies/notifications, because it needs the
 * JPMC chain and the supervisor role grant those modules create.
 *
 * For JPMC / «التعدين — شفت A» on the date in the current attendance month
 * (`p3/month.ts`'s `CURRENT_PERIOD`, آب 2026) with the most attendance records: submit
 * the day's records into the chain (`ApprovalService.submit`), then approve MOST of
 * them at the supervisor station as the seeded supervisor account (U-112 — see
 * `delegations.ts`), which — because JPMC's chain has `client_approval_enabled` — opens
 * a `pending` `client_approval` item and moves each on to HR in the same call. Three of
 * them carry an INPUT flag from `approval_subject_flag` (0607, PD-457) before being
 * approved: `out_of_roster` (the record's own column), an open `review_queue_item`
 * (`stale_reference_disagreement`, the one kind the view joins on
 * `subject_ref->>'attendance_record_id'`), and a prior rejection (a real
 * approve→reject→approve round trip through the service, HR acting as U-133). A FEW
 * more are left `in_chain` at the supervisor, untouched — C-1 always renders the whole
 * sheet (PD-472 (1)), so both populations show up there together.
 *
 * A Golden department (client approval OFF) gets the same submit with NO approvals —
 * gate item 6's "leave records at the supervisor station".
 *
 * Every step is idempotency-guarded by reading the record's OWN `status`/
 * `current_station_id` first: `submit()` already no-ops on a record that is not
 * `captured`/`reopened`, and `act()`/`reject()` would otherwise throw `NotAtStation` on
 * a record a first run already moved past the station being asked to act.
 */

const APPROVAL_SERVICE = createApprovalService()

const JPMC_SUPERVISOR = userAccountId('U-112')
const HR_ACTOR = userAccountId('U-133')

const WRITE_CTX: WriteContext = {
  actorId: 'p6-seed',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p6-seed-walk',
}

async function defaultEntityId(): Promise<string> {
  const { rows } = await ownerPool().query<{ id: string }>(`SELECT default_legal_entity_id() AS id`)
  const id = rows[0]?.id
  if (!id) throw new Error('walk: no default legal entity')
  return id
}

function actorCtx(actorId: string, legalEntityId: string): ActorContext {
  return { actorId, actingForUserId: null, delegationId: null, realm: 'staff', legalEntityId }
}

type RecordRow = {
  id: string
  person_id: string
  site_id: string
  department_id: string
  entry_date: string
  employment_contract_id: string
}

async function bestDateFor(departmentId: string): Promise<string> {
  const { rows } = await ownerPool().query<{ entry_date: string }>(
    `SELECT entry_date::text AS entry_date
       FROM attendance_record
      WHERE department_id = $1
      GROUP BY entry_date
      ORDER BY count(*) DESC, entry_date ASC
      LIMIT 1`,
    [departmentId],
  )
  const date = rows[0]?.entry_date
  if (!date) throw new Error(`bestDateFor: no attendance_record rows for department ${departmentId} — did phase 3 run?`)
  return date
}

async function recordsForDepartmentDate(departmentId: string, date: string): Promise<RecordRow[]> {
  const { rows } = await ownerPool().query<RecordRow>(
    `SELECT id, person_id, site_id, department_id, entry_date::text, employment_contract_id
       FROM attendance_record
      WHERE department_id = $1 AND entry_date = $2::date
      ORDER BY id`,
    [departmentId, date],
  )
  return rows
}

async function recordPosition(id: string): Promise<{ status: string; currentStationId: string | null }> {
  const { rows } = await ownerPool().query<{ status: string; current_station_id: string | null }>(
    `SELECT status, current_station_id FROM attendance_record WHERE id = $1`,
    [id],
  )
  const row = rows[0]
  if (!row) throw new Error(`recordPosition: attendance_record ${id} does not exist`)
  return { status: row.status, currentStationId: row.current_station_id }
}

async function hasPriorRejection(id: string): Promise<boolean> {
  const { rowCount } = await ownerPool().query(
    `SELECT 1 FROM approval_action WHERE subject_kind = 'attendance_record' AND subject_ref = $1 AND decision = 'reject' LIMIT 1`,
    [id],
  )
  return (rowCount ?? 0) > 0
}

async function approveIfAtSupervisor(
  recordId: string,
  supervisorStationId: string,
  legalEntityId: string,
): Promise<void> {
  const position = await recordPosition(recordId)
  if (position.currentStationId !== supervisorStationId) return
  await APPROVAL_SERVICE.act(
    supervisorStationId,
    { subject_kind: 'attendance_record', subject_ref: recordId, decision: 'approve', note: null },
    actorCtx(JPMC_SUPERVISOR, legalEntityId),
  )
}

/** Flag 1: `out_of_roster` (a plain column, spec §2.5's actor-independent flag). */
async function markOutOfRoster(recordId: string): Promise<void> {
  await ownerPool().query(`UPDATE attendance_record SET out_of_roster = true WHERE id = $1`, [recordId])
}

/** Flag 2: an open `review_queue_item` referencing the record — `stale_reference_
 *  disagreement` is the one kind 0607's view joins by `attendance_record_id` directly
 *  (`p3/queue.ts`'s own `staleReferenceDisagreement()` uses the identical subject_ref
 *  shape). The SLA columns are resolved from the active `queue_sla` rule, never a
 *  literal (PD-122/PD-426) — `payrollQueueSlaFor` is money-domain in NAME only; its
 *  body (`resolveQueueSlaForEntity`) is the one generic resolver every kind uses. */
async function ensureOpenQueueItem(record: RecordRow, legalEntityId: string): Promise<void> {
  const id = p6Id('queue_item', record.id)
  const { rowCount } = await ownerPool().query(`SELECT 1 FROM review_queue_item WHERE id = $1`, [id])
  if ((rowCount ?? 0) > 0) return
  const sla = await payrollQueueSlaFor(ownerPool(), legalEntityId, 'stale_reference_disagreement', false)
  await ownerPool().query(
    `INSERT INTO review_queue_item
       (id, kind, severity, subject_ref, evidence, site_id, department_id, person_id, period,
        detected_at, aged_since, blocks_close, status, due_at, escalates_to_role_id, queue_sla_rule_id)
     VALUES ($1, 'stale_reference_disagreement', 'normal', $2::jsonb, $3::jsonb,
             $4, $5, $6, $7,
             now(), now(), $8, 'open',
             CASE WHEN $9::int IS NULL THEN NULL ELSE now() + make_interval(hours => $9::int) END,
             $10, $11)
     ON CONFLICT (id) DO NOTHING`,
    [
      id,
      JSON.stringify({ attendance_record_id: record.id }),
      JSON.stringify({ reason: 'بند تحت التحقق — بوابة العميل' }),
      record.site_id,
      record.department_id,
      record.person_id,
      record.entry_date.slice(0, 7),
      sla.blocksClose,
      sla.dueAfterHours,
      sla.escalatesToRoleId,
      sla.queueSlaRuleId,
    ],
  )
}

/** Flag 3: a real approve → reject → approve round trip, so `prior_rejection` is a fact
 *  `approval_action` actually carries — never a hand-written row. */
async function ensurePriorRejectionFlow(
  recordId: string,
  supervisorStationId: string,
  hrStationId: string,
  legalEntityId: string,
): Promise<void> {
  if (!(await hasPriorRejection(recordId))) {
    await approveIfAtSupervisor(recordId, supervisorStationId, legalEntityId)
    const afterFirstApprove = await recordPosition(recordId)
    if (afterFirstApprove.currentStationId === hrStationId) {
      await APPROVAL_SERVICE.reject(
        'attendance_record',
        recordId,
        { station_id: hrStationId, reason_code_id: reasonCodeId('RC-01'), note: 'اختبار إعادة فتح — بوابة العميل' },
        actorCtx(HR_ACTOR, legalEntityId),
      )
    }
  }
  // Re-approve so the record ends up pending at the client track again — a record can
  // be both "flagged" (a prior rejection is permanent, 0607) and "at the client
  // station" (pending) at once; that is exactly what makes it count toward C-1's
  // «M مؤشَّرة» rather than sit invisibly upstream.
  await approveIfAtSupervisor(recordId, supervisorStationId, legalEntityId)
}

async function loadJpmcShiftA(legalEntityId: string): Promise<void> {
  await ensureJpmcSupervisorRole()
  const departmentId = departmentIdFor('JPMC', 'التعدين — شفت A')
  const { stationIdByKind } = await departmentChain(departmentId)
  const supervisorStationId = stationIdByKind.supervisor
  const hrStationId = stationIdByKind.hr
  if (!supervisorStationId || !hrStationId) {
    throw new Error('loadJpmcShiftA: JPMC-D01 chain is missing a supervisor or hr station')
  }

  const date = await bestDateFor(departmentId)
  const records = await recordsForDepartmentDate(departmentId, date)
  if (records.length === 0) throw new Error(`loadJpmcShiftA: no records on ${date} for ${departmentId}`)

  await APPROVAL_SERVICE.submit(
    records.map((r) => r.id),
    WRITE_CTX,
  )

  const flagged = records.slice(0, Math.min(3, records.length))
  const remaining = records.slice(flagged.length)
  // Leave at least one behind at the supervisor, unflagged, when the day's population
  // allows it — "approve most … leaving a few in_chain at the supervisor" (spec §6).
  const leftAtSupervisorCount = remaining.length > 0 ? 1 : 0
  const leftAtSupervisor = remaining.slice(0, leftAtSupervisorCount)
  const approveNormally = remaining.slice(leftAtSupervisorCount)

  if (flagged[0]) {
    await markOutOfRoster(flagged[0].id)
    await approveIfAtSupervisor(flagged[0].id, supervisorStationId, legalEntityId)
  }
  if (flagged[1]) {
    await ensureOpenQueueItem(flagged[1], legalEntityId)
    await approveIfAtSupervisor(flagged[1].id, supervisorStationId, legalEntityId)
  }
  if (flagged[2]) {
    await ensurePriorRejectionFlow(flagged[2].id, supervisorStationId, hrStationId, legalEntityId)
  }
  for (const record of approveNormally) {
    await approveIfAtSupervisor(record.id, supervisorStationId, legalEntityId)
  }
  // `leftAtSupervisor` — deliberately no action: they stay `in_chain` at the
  // supervisor, unapproved, on every run.
  void leftAtSupervisor
}

/** Gate item 6: a Golden department (client approval OFF) with records left `in_chain`
 *  at the supervisor — no `client_rep` station exists on this chain, so there is
 *  nothing further to advance them to without a human approving at the supervisor. */
async function loadGoldenDepartment(): Promise<void> {
  const departmentId = departmentIdFor('GLD', 'المستودعات')
  const date = await bestDateFor(departmentId)
  const records = await recordsForDepartmentDate(departmentId, date)
  if (records.length === 0) throw new Error(`loadGoldenDepartment: no records on ${date} for ${departmentId}`)
  await APPROVAL_SERVICE.submit(
    records.map((r) => r.id),
    WRITE_CTX,
  )
}

/** S-1 (spec §6, §2.10; gate item 9): a dedicated `employee_self_service` account bound
 *  (`user_account.person_id`) to job number 80228 — the same person p5/walk's own
 *  comments name («إبراهيم علي السعودي», CEM-D03 primary / GAS-D02 sibling), who
 *  already carries phase-3 attendance records and a computed phase-5 payslip. */
async function ensureEssAccount(): Promise<void> {
  const { rowCount } = await ownerPool().query(`SELECT 1 FROM user_account WHERE login = $1`, [ESS_DEMO_LOGIN])
  if ((rowCount ?? 0) > 0) return
  const password = process.env.SEED_DEFAULT_PASSWORD
  if (!password) {
    throw new Error('SEED_DEFAULT_PASSWORD is not set — copy .env.example to .env and set it')
  }
  const passwordHash = await hash(password)
  const id = p6Id('user_account', ESS_DEMO_LOGIN)
  await ownerPool().query(
    `INSERT INTO user_account
       (id, legal_entity_id, realm, login, display_name, status, password_hash, person_id, created_by)
     VALUES ($1, default_legal_entity_id(), 'staff', $2, $3, 'active', $4, $5, 'seed')
     ON CONFLICT (id) DO NOTHING`,
    [id, ESS_DEMO_LOGIN, 'إبراهيم علي السعودي', passwordHash, personId('80228')],
  )
  await ownerPool().query(
    `INSERT INTO user_role (id, user_account_id, role_id, granted_by, valid_from)
     VALUES ($1, $2, $3, 'seed', '2026-01-01')
     ON CONFLICT (id) DO NOTHING`,
    [seedId('user_role', `${ESS_DEMO_LOGIN}:employee_self_service`), id, ROLE_ID('employee_self_service')],
  )
}

export async function loadWalk(): Promise<void> {
  const legalEntityId = await defaultEntityId()
  await loadJpmcShiftA(legalEntityId)
  await loadGoldenDepartment()
  await ensureEssAccount()
}
