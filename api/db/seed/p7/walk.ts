import { hash } from 'argon2'
import { CLIENTS, SEED_PERIOD, SITES } from '@tajwal/seed-data'
import type { ActorContext } from '../../../src/surfaces/workflow/index.js'
import { createApprovalService } from '../../../src/surfaces/workflow/index.js'
import { registerSignSubscriptions } from '../../../src/surfaces/workflow/subscriptions/sign.js'
import { createDailySheetService } from '../../../src/surfaces/sync/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { createBillingClassificationWriter } from '../../../src/money/billing/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ROLE_ID } from '../access-control.js'
import { seedId } from '../ids.js'
import { ownerPool } from '../owner-pool.js'
import { clientId, siteId as siteIdFromSeedCode, userAccountId } from '../p1/keys.js'
import { today } from '../../../src/platform/time.js'
import type { SignSheetInput } from '@tajwal/contracts'
import { ulid } from 'ulid'
import { registerAttendanceDayApprovalReader } from '../../../src/kernel/approval/index.js'
import { readAttendanceDayApprovals } from '../../../src/surfaces/workflow/attendance-approval-predicate.js'

const PERIOD = `${SEED_PERIOD.year}-${String(SEED_PERIOD.month).padStart(2, '0')}`
const PERIOD_START = `${PERIOD}-01`
const NEXT_MONTH = `${PERIOD.slice(0, 4)}-${String(Number(PERIOD.slice(5, 7)) + 1).padStart(2, '0')}-01`
const PAYROLL_ACTOR = userAccountId('U-104')

type TargetContract = {
  id: string
  site_id: string
  department_id: string
  client_id: string
  attendance_type: string
  attendance_count: number
}

type SheetTarget = {
  id: string
  sheet_date: string
  legal_entity_id: string
  site_id: string
  department_id: string
  client_id: string
}
type StationTarget = {
  id: string
  sequence: number
  role_id: string
  role_code: string
  station_kind: 'preparer' | 'supervisor' | 'client_rep' | 'hr' | 'payroll_intake' | 'custom'
  required: boolean
  allows_dual: boolean
}
type SeedActor = { id: string; realm: 'staff' | 'external' }
type RecordState = { id: string; status: string }

async function defaultEntityId(): Promise<string> {
  const { rows } = await ownerPool().query<{ id: string }>(
    'SELECT default_legal_entity_id() AS id',
  )
  const id = rows[0]?.id
  if (!id) throw new Error('p7 walk: default legal entity is missing')
  return id
}

async function ensureClientApprover(clientCode: string): Promise<void> {
  const approverId = seedId('user_account', `p7-billing-review-client-approver:${clientCode}`)
  const password = process.env.SEED_DEFAULT_PASSWORD
  if (!password) throw new Error('SEED_DEFAULT_PASSWORD is not set — copy .env.example to .env and set it')
  const pool = ownerPool()
  const { rows: existing } = await pool.query<{ id: string }>(
    'SELECT id FROM user_account WHERE id = $1',
    [approverId],
  )
  if (existing.length === 0) {
    await pool.query(
      `INSERT INTO user_account
         (id, legal_entity_id, realm, login, display_name, client_id, status, password_hash, created_by)
       VALUES ($1, default_legal_entity_id(), 'external', $4,
               'ممثل اعتماد تجريبي', $2, 'active', $3, 'seed')
       ON CONFLICT (id) DO NOTHING`,
      [approverId, clientId(clientCode), await hash(password), `p7-billing-review-${clientCode.toLowerCase()}`],
    )
  }
  await pool.query(
    `INSERT INTO user_role (id, user_account_id, role_id, granted_by, valid_from)
     VALUES ($1, $2, $3, 'seed', '2026-01-01') ON CONFLICT (id) DO NOTHING`,
    [seedId('user_role', `p7-billing-review-approver:${clientCode}:external-client-rep`), approverId, ROLE_ID('external_client_rep')],
  )
  await pool.query(
    `INSERT INTO data_scope (id, user_account_id, scope_kind, scope_ref, granted_by, valid_from)
     VALUES ($1, $2, 'client', $3, 'seed', '2026-01-01') ON CONFLICT (id) DO NOTHING`,
    [seedId('data_scope', `p7-billing-review-approver:${clientCode}`), approverId, clientId(clientCode)],
  )
  await pool.query(
    `INSERT INTO external_user_link
       (user_account_id, client_id, contact_email, sponsor_contact, verified_at,
        reverify_due_at, reverify_interval_days, invited_by, invited_at)
     VALUES ($1, $2, 'billing-review@example.invalid', 'ممثل اعتماد تجريبي',
             '2026-08-01T09:00:00.000Z', '2026-10-30T09:00:00.000Z', 90,
             'seed', '2026-08-01T09:00:00.000Z')
     ON CONFLICT (user_account_id) DO NOTHING`,
    [approverId, clientId(clientCode)],
  )
}

async function selectTargetContract(siteId: string, attendanceType: string): Promise<TargetContract> {
  const { rows } = await ownerPool().query<TargetContract>(
    `SELECT ec.id, ec.site_id, ec.department_id, s.client_id, ec.attendance_type,
            count(ar.id)::int AS attendance_count
       FROM employment_contract ec
       JOIN site s ON s.id = ec.site_id
       JOIN job_title jt ON jt.id = ec.billing_title_id AND jt.is_billing_title
       JOIN attendance_record ar ON ar.employment_contract_id = ec.id
      WHERE ec.site_id = $1 AND ec.status = 'active' AND ec.attendance_type = $2
        AND ar.entry_date >= $3::date AND ar.entry_date < $4::date
        AND ar.status IN ('captured', 'reopened', 'in_chain', 'approved')
      GROUP BY ec.id, ec.site_id, ec.department_id, s.client_id, ec.attendance_type
      ORDER BY count(ar.id) DESC, ec.id
      LIMIT 1`,
    [siteId, attendanceType, PERIOD_START, NEXT_MONTH],
  )
  const target = rows[0]
  if (!target?.department_id || target.attendance_count === 0) {
    throw new Error(`p7 walk: no attendance-backed ${attendanceType} contract for site ${siteId}`)
  }
  return target
}

async function recordsForContract(contractId: string): Promise<RecordState[]> {
  const { rows } = await ownerPool().query<RecordState>(
    `SELECT id, status
       FROM attendance_record
      WHERE employment_contract_id = $1
        AND entry_date >= $2::date AND entry_date < $3::date
        AND status IN ('captured', 'reopened', 'in_chain', 'approved')
      ORDER BY entry_date, id`,
    [contractId, PERIOD_START, NEXT_MONTH],
  )
  return rows
}

async function sheetsForContract(target: TargetContract): Promise<SheetTarget[]> {
  const { rows: days } = await ownerPool().query<{
    legal_entity_id: string
    site_id: string
    department_id: string
    sheet_date: string
  }>(
    `SELECT DISTINCT ar.legal_entity_id, d.site_id, ar.department_id, ar.entry_date::text AS sheet_date
       FROM attendance_record ar JOIN department d ON d.id = ar.department_id
      WHERE ar.employment_contract_id = $1
        AND ar.entry_date >= $2::date AND ar.entry_date < $3::date
      ORDER BY ar.entry_date::text`,
    [target.id, PERIOD_START, NEXT_MONTH],
  )
  for (const row of days) {
    await ownerPool().query(
      `INSERT INTO daily_sheet (id, legal_entity_id, site_id, department_id, sheet_date, status)
       VALUES ($1, $2, $3, $4, $5::date, 'open') ON CONFLICT (department_id, sheet_date) DO NOTHING`,
      [ulid(), row.legal_entity_id, row.site_id, row.department_id, row.sheet_date],
    )
  }
  const { rows } = await ownerPool().query<SheetTarget>(
    `SELECT DISTINCT ds.id, ds.sheet_date::text AS sheet_date, ds.legal_entity_id,
                    ds.site_id, ds.department_id, s.client_id
       FROM daily_sheet ds
       JOIN site s ON s.id = ds.site_id AND s.legal_entity_id = ds.legal_entity_id
       JOIN attendance_record ar
         ON ar.legal_entity_id = ds.legal_entity_id
        AND ar.department_id = ds.department_id AND ar.entry_date = ds.sheet_date
      WHERE ar.employment_contract_id = $1
        AND ar.entry_date >= $2::date AND ar.entry_date < $3::date
      ORDER BY ds.sheet_date::text, ds.id`,
    [target.id, PERIOD_START, NEXT_MONTH],
  )
  return rows
}

async function stationsForChain(chainId: string): Promise<StationTarget[]> {
  const { rows } = await ownerPool().query<StationTarget>(
    `SELECT station.id, station.sequence, station.role_id, role.code AS role_code,
            station.station_kind, station.required, station.allows_dual
       FROM approval_station station JOIN role ON role.id = station.role_id
      WHERE station.chain_id = $1 ORDER BY station.sequence`,
    [chainId],
  )
  return rows
}

async function actorForStation(station: StationTarget, sheet: SheetTarget): Promise<SeedActor | null> {
  const { rows } = await ownerPool().query<SeedActor>(
    `SELECT ua.id, ua.realm
       FROM user_account ua
       JOIN user_role ur ON ur.user_account_id = ua.id AND ur.role_id = $1
       JOIN data_scope ds ON ds.user_account_id = ua.id
      WHERE ua.status = 'active'
        AND ua.legal_entity_id = $2
        AND ua.realm = CASE WHEN $3 = 'client_rep' THEN 'external' ELSE 'staff' END
        AND ur.withdrawn_at IS NULL AND ur.valid_from <= CURRENT_DATE
        AND (ur.valid_to IS NULL OR CURRENT_DATE < ur.valid_to)
        AND ds.withdrawn_at IS NULL AND ds.valid_from <= CURRENT_DATE
        AND (ds.valid_to IS NULL OR CURRENT_DATE < ds.valid_to)
        AND (
          (ds.scope_kind = 'department' AND ds.scope_ref = $4)
          OR (ds.scope_kind = 'site' AND ds.scope_ref = $5)
          OR (ds.scope_kind = 'client' AND ds.scope_ref = $6)
          OR (ds.scope_kind = 'legal_entity' AND ds.scope_ref = $2)
        )
        AND (ua.realm <> 'external' OR EXISTS (
          SELECT 1 FROM external_user_link link
           WHERE link.user_account_id = ua.id AND link.client_id = $6
             AND link.offboarded_at IS NULL
             AND (link.reverify_due_at IS NULL OR link.reverify_due_at >= now())
        ))
      ORDER BY ua.id LIMIT 1`,
    [station.role_id, sheet.legal_entity_id, station.station_kind, sheet.department_id, sheet.site_id, sheet.client_id],
  )
  if (rows[0]) return rows[0]
  if (station.station_kind === 'client_rep') return null

  // A seeded client chain must have an in-scope station pool even when the named
  // production example holder is suspended or scoped to another site. Create a
  // client-scoped seed holder for this role; never reactivate or broaden another grant.
  const password = process.env.SEED_DEFAULT_PASSWORD
  if (!password) throw new Error('SEED_DEFAULT_PASSWORD is not set — copy .env.example to .env and set it')
  const actorId = seedId('user_account', `p7-walk:${sheet.client_id}:${station.role_code}`)
  const login = `p7-walk-${sheet.client_id}-${station.role_code}`.toLowerCase()
  const { rows: existing } = await ownerPool().query<{ id: string; realm: string }>(
    `SELECT id, realm FROM user_account WHERE id = $1`, [actorId],
  )
  if (existing.length === 0) {
    await ownerPool().query(
      `INSERT INTO user_account
         (id, legal_entity_id, realm, login, display_name, status, password_hash, created_by)
       VALUES ($1, $2, 'staff', $3, 'معتمد سلسلة تجريبية', 'active', $4, 'seed')
       ON CONFLICT (id) DO NOTHING`,
      [actorId, sheet.legal_entity_id, login, await hash(password)],
    )
  }
  if (existing[0] && existing[0].realm !== 'staff') {
    throw new Error(`p7 walk: seed actor ${actorId} has the wrong realm`)
  }
  await ownerPool().query(
    `INSERT INTO user_role (id, user_account_id, role_id, granted_by, valid_from)
     VALUES ($1, $2, $3, 'seed', DATE '2020-01-01') ON CONFLICT (id) DO NOTHING`,
    [seedId('user_role', `p7-walk:${sheet.client_id}:${station.role_code}`), actorId, station.role_id],
  )
  await ownerPool().query(
    `INSERT INTO data_scope (id, user_account_id, scope_kind, scope_ref, granted_by, valid_from)
     VALUES ($1, $2, 'client', $3, 'seed', DATE '2020-01-01') ON CONFLICT (id) DO NOTHING`,
    [seedId('data_scope', `p7-walk:${sheet.client_id}:${station.role_code}`), actorId, sheet.client_id],
  )
  return { id: actorId, realm: 'staff' }
}

async function actorEligibleAt(actor: SeedActor, station: StationTarget, sheet: SheetTarget): Promise<boolean> {
  const { rows } = await ownerPool().query<{ eligible: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM user_role ur
       JOIN data_scope ds ON ds.user_account_id = ur.user_account_id
        WHERE ur.user_account_id = $1 AND ur.role_id = $2
          AND ur.withdrawn_at IS NULL AND ur.valid_from <= CURRENT_DATE
          AND (ur.valid_to IS NULL OR CURRENT_DATE < ur.valid_to)
          AND ds.withdrawn_at IS NULL AND ds.valid_from <= CURRENT_DATE
          AND (ds.valid_to IS NULL OR CURRENT_DATE < ds.valid_to)
          AND (
            (ds.scope_kind = 'department' AND ds.scope_ref = $3)
            OR (ds.scope_kind = 'site' AND ds.scope_ref = $4)
            OR (ds.scope_kind = 'client' AND ds.scope_ref = $5)
            OR (ds.scope_kind = 'legal_entity' AND ds.scope_ref = $6)
          )
     ) AS eligible`,
    [actor.id, station.role_id, sheet.department_id, sheet.site_id, sheet.client_id, sheet.legal_entity_id],
  )
  return rows[0]?.eligible === true
}

function allowedNextStations(stations: readonly StationTarget[], current: StationTarget): StationTarget[] {
  const next: StationTarget[] = []
  for (const station of stations.toSorted((a, b) => a.sequence - b.sequence)) {
    if (station.sequence <= current.sequence) continue
    next.push(station)
    if (station.required) break
  }
  return next
}

async function routeForActor(
  stations: readonly StationTarget[],
  current: StationTarget,
  actor: SeedActor,
  sheet: SheetTarget,
): Promise<string[]> {
  const final = stations.toSorted((a, b) => a.sequence - b.sequence).at(-1)
  if (!final) throw new Error('p7 walk: approval chain has no stations')
  const route: string[] = []
  let from = current
  while (from.id !== final.id) {
    const destination = allowedNextStations(stations, from)[0]
    if (!destination) throw new Error(`p7 walk: no allowed next station after ${from.id}`)
    route.push(destination.id)
    if (destination.id === final.id || destination.allows_dual) return route
    if (!(await actorEligibleAt(actor, destination, sheet))) return route
    from = destination
  }
  return route
}

function actorContext(actor: SeedActor, legalEntityId: string): ActorContext {
  return { actorId: actor.id, actingForUserId: null, delegationId: null, realm: actor.realm, legalEntityId }
}

function sheetScope(actor: SeedActor, sheet: SheetTarget): ScopeContext {
  return {
    principal: {
      userAccountId: actor.id,
      realm: actor.realm,
      roles: [],
      permissions: ['attendance.attendance_record.manage'],
      legalEntityId: sheet.legal_entity_id,
    },
    scopes: [
      { kind: 'legal_entity', ref: sheet.legal_entity_id },
      { kind: 'client', ref: sheet.client_id },
      { kind: 'site', ref: sheet.site_id },
      { kind: 'department', ref: sheet.department_id },
    ],
    asOf: today(),
  }
}

async function chainIdForSheet(sheet: SheetTarget): Promise<string> {
  const { rows } = await ownerPool().query<{ chain_id: string }>(
    `SELECT chain.id AS chain_id
       FROM approval_chain chain
      WHERE chain.scope_kind = 'client' AND chain.scope_ref = $1
        AND chain.legal_entity_id = $2
        AND chain.valid_from <= $3::date AND (chain.valid_to IS NULL OR chain.valid_to > $3::date)
      ORDER BY chain.valid_from DESC LIMIT 1`,
    [sheet.client_id, sheet.legal_entity_id, sheet.sheet_date],
  )
  const chainId = rows[0]?.chain_id
  if (!chainId) throw new Error(`p7 walk: no client approval chain for ${sheet.client_id} on ${sheet.sheet_date}`)
  return chainId
}

async function instanceForSheet(dailySheetId: string): Promise<{
  id: string; chain_id: string; state: string; current_station_id: string | null
} | null> {
  const { rows } = await ownerPool().query<{
    id: string; chain_id: string; state: string; current_station_id: string | null
  }>(
    `SELECT id, chain_id, state, current_station_id FROM approval_instance
      WHERE daily_sheet_id = $1 AND state <> 'superseded' ORDER BY cycle DESC LIMIT 1`,
    [dailySheetId],
  )
  return rows[0] ?? null
}

async function approveSheet(sheet: SheetTarget): Promise<void> {
  const approval = createApprovalService()
  let instance = await instanceForSheet(sheet.id)
  if (!instance) {
    const chainId = await chainIdForSheet(sheet)
    const stations = await stationsForChain(chainId)
    const preparer = stations[0]
    if (!preparer || preparer.station_kind !== 'preparer') {
      throw new Error(`p7 walk: client chain ${chainId} does not start with a preparer`)
    }
    const signer = await actorForStation(preparer, sheet)
    if (!signer || signer.realm !== 'staff') throw new Error(`p7 walk: no eligible staff preparer for ${sheet.id}`)
    const route = await routeForActor(stations, preparer, signer, sheet)
    const write: WriteContext = {
      actorId: signer.id,
      actorRole: 'site_supervisor',
      realm: 'staff',
      requestId: 'p7-seed-sheet-sign',
      legalEntityId: sheet.legal_entity_id,
    }
    await createDailySheetService().sign(
      sheet.id,
      { signed_by: signer.id, note: null, route } satisfies SignSheetInput,
      write,
      sheetScope(signer, sheet),
    )
    instance = await instanceForSheet(sheet.id)
  }
  if (!instance) throw new Error(`p7 walk: signing sheet ${sheet.id} did not create an approval instance`)

  for (let hop = 0; hop < 24 && instance.state !== 'completed'; hop += 1) {
    if (!instance.current_station_id) throw new Error(`p7 walk: instance ${instance.id} has no current station`)
    const stations = await stationsForChain(instance.chain_id)
    const current = stations.find((station) => station.id === instance!.current_station_id)
    if (!current) throw new Error(`p7 walk: current station ${instance.current_station_id} is not in its pinned chain`)
    const actor = await actorForStation(current, sheet)
    if (!actor) throw new Error(`p7 walk: no eligible approver at ${current.id} for ${sheet.id}`)
    const route = await routeForActor(stations, current, actor, sheet)
    await approval.act(current.id, {
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route, note: null,
    }, actorContext(actor, sheet.legal_entity_id))
    instance = await instanceForSheet(sheet.id)
    if (!instance) throw new Error(`p7 walk: approval instance ${sheet.id} disappeared`)
  }
  if (instance.state !== 'completed') {
    throw new Error(`p7 walk: sheet ${sheet.id} stopped at ${instance.state}/${instance.current_station_id}`)
  }
}

/**
 * Complete every attendance sheet in one department-month through the workflow services.
 * Payroll's seed uses the same walk as the billing seed so the approval fingerprint is
 * produced by the real sign/approve path, including a client's external final station.
 */
export async function approveDepartmentMonthForPayroll(departmentId: string, period: string): Promise<void> {
  registerSignSubscriptions()
  registerAttendanceDayApprovalReader(readAttendanceDayApprovals)
  const [year, month] = period.split('-').map(Number)
  if (!year || !month || month < 1 || month > 12) throw new Error(`p7 walk: invalid period ${period}`)
  const start = `${period}-01`
  const next = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`
  const { rows: days } = await ownerPool().query<{
    legal_entity_id: string
    site_id: string
    department_id: string
    sheet_date: string
  }>(
    `SELECT DISTINCT ar.legal_entity_id, d.site_id, ar.department_id, ar.entry_date::text AS sheet_date
       FROM attendance_record ar JOIN department d ON d.id = ar.department_id
      WHERE ar.department_id = $1 AND ar.entry_date >= $2::date AND ar.entry_date < $3::date
      ORDER BY ar.entry_date::text`,
    [departmentId, start, next],
  )
  for (const day of days) {
    await ownerPool().query(
      `INSERT INTO daily_sheet (id, legal_entity_id, site_id, department_id, sheet_date, status)
       VALUES ($1, $2, $3, $4, $5::date, 'open')
       ON CONFLICT (department_id, sheet_date) DO NOTHING`,
      [ulid(), day.legal_entity_id, day.site_id, day.department_id, day.sheet_date],
    )
  }
  const { rows: sheets } = await ownerPool().query<SheetTarget>(
    `SELECT ds.id, ds.sheet_date::text AS sheet_date, ds.legal_entity_id,
            ds.site_id, ds.department_id, s.client_id
       FROM daily_sheet ds
       JOIN site s ON s.id = ds.site_id AND s.legal_entity_id = ds.legal_entity_id
      WHERE ds.department_id = $1 AND ds.sheet_date >= $2::date AND ds.sheet_date < $3::date
        AND EXISTS (
          SELECT 1 FROM attendance_record ar
           WHERE ar.legal_entity_id = ds.legal_entity_id
             AND ar.department_id = ds.department_id AND ar.entry_date = ds.sheet_date
        )
      ORDER BY ds.sheet_date::text, ds.id`,
    [departmentId, start, next],
  )
  for (const sheet of sheets) {
    const chainId = await chainIdForSheet(sheet)
    const stations = await stationsForChain(chainId)
    if (stations.some((station) => station.station_kind === 'client_rep')) {
      const client = CLIENTS.find((candidate) => clientId(candidate.id) === sheet.client_id)
      if (!client) throw new Error(`p7 walk: no seeded client metadata for ${sheet.client_id}`)
      await ensureClientApprover(client.id)
    }
    await approveSheet(sheet)
  }
}

async function classifyContract(target: TargetContract): Promise<void> {
  const { rows } = await ownerPool().query<{ count: string }>(
    `SELECT count(DISTINCT attendance_record_id)::text AS count
       FROM billing_classification
      WHERE employment_contract_id = $1
        AND entry_date >= $2::date AND entry_date < $3::date
        AND superseded_at IS NULL`,
    [target.id, PERIOD_START, NEXT_MONTH],
  )
  const targetRecords = await recordsForContract(target.id)
  if (Number(rows[0]?.count ?? '0') >= targetRecords.length) return

  const context = {
    actorId: PAYROLL_ACTOR,
    actorRole: 'payroll_accountant',
    realm: 'staff' as const,
    requestId: 'p7-seed-classification',
    legalEntityId: await defaultEntityId(),
  }
  await createClassificationRunner().run(
    { scope: 'contract', ref: target.id, period: PERIOD },
    context as WriteContext & { legalEntityId: string },
  )
  await createBillingClassificationWriter().writeFor(
    targetRecords.map((record) => record.id),
    {
      actorId: PAYROLL_ACTOR,
      actorRole: 'payroll_accountant',
      realm: 'staff',
      requestId: 'p7-seed-billing-classification',
    },
  )
}

async function hasNonSeedStationGrant(
  error: unknown,
  target: TargetContract,
  legalEntityId: string,
): Promise<boolean> {
  if (typeof error !== 'object' || error === null || !('code' in error) || error.code !== 'StationRoleMismatch') return false
  if (!('details' in error) || typeof error.details !== 'object' || error.details === null) return false
  const details = error.details as Record<string, unknown>
  if (typeof details.actor_id !== 'string' || typeof details.role_id !== 'string') return false
  const { rows } = await ownerPool().query<{ owner_maintained: boolean }>(
    `SELECT (
       EXISTS (
         SELECT 1 FROM user_role ur
          WHERE ur.user_account_id = $1 AND ur.role_id = $2 AND ur.granted_by <> 'seed'
            AND ur.withdrawn_at IS NULL AND ur.valid_from <= CURRENT_DATE
            AND (ur.valid_to IS NULL OR CURRENT_DATE < ur.valid_to)
       ) OR (
         EXISTS (
           SELECT 1 FROM user_role ur
            WHERE ur.user_account_id = $1 AND ur.role_id = $2
              AND ur.withdrawn_at IS NULL AND ur.valid_from <= CURRENT_DATE
              AND (ur.valid_to IS NULL OR CURRENT_DATE < ur.valid_to)
         ) AND EXISTS (
           SELECT 1 FROM data_scope ds
            WHERE ds.user_account_id = $1 AND ds.granted_by <> 'seed'
              AND ds.withdrawn_at IS NULL AND ds.valid_from <= CURRENT_DATE
              AND (ds.valid_to IS NULL OR CURRENT_DATE < ds.valid_to)
              AND (
                (ds.scope_kind = 'legal_entity' AND ds.scope_ref = $6)
                OR (ds.scope_kind = 'client' AND EXISTS (
                  SELECT 1 FROM client c WHERE c.id = ds.scope_ref AND c.legal_entity_id = $6
                ))
                OR (ds.scope_kind = 'site' AND EXISTS (
                  SELECT 1 FROM site s WHERE s.id = ds.scope_ref AND s.legal_entity_id = $6
                ))
                OR (ds.scope_kind = 'department' AND EXISTS (
                  SELECT 1 FROM department d WHERE d.id = ds.scope_ref AND d.legal_entity_id = $6
                ))
              )
         ) AND NOT EXISTS (
           SELECT 1 FROM data_scope ds
            WHERE ds.user_account_id = $1 AND ds.withdrawn_at IS NULL
              AND ds.valid_from <= CURRENT_DATE
              AND (ds.valid_to IS NULL OR CURRENT_DATE < ds.valid_to)
              AND (
                (ds.scope_kind = 'department' AND ds.scope_ref = $3)
                OR (ds.scope_kind = 'site' AND ds.scope_ref = $4)
                OR (ds.scope_kind = 'client' AND ds.scope_ref = $5)
                OR (ds.scope_kind = 'legal_entity' AND ds.scope_ref = $6)
              )
         )
       )
     ) AS owner_maintained`,
    [details.actor_id, details.role_id, target.department_id, target.site_id, target.client_id, legalEntityId],
  )
  return rows[0]?.owner_maintained === true
}

async function approveContractWalk(target: TargetContract): Promise<void> {
  const sheets = await sheetsForContract(target)
  try {
    for (const sheet of sheets) {
      await approveSheet(sheet)
    }
  } catch (error) {
    const ownerMaintainedGrantDrift = await hasNonSeedStationGrant(error, target, await defaultEntityId())
    if (!ownerMaintainedGrantDrift) throw error
    // P8-T18 found owner-maintained grants can stop covering a historical billing target.
    // Do not widen live access just to finish this fixture walk; leave it at its real station.
    console.warn(`p7 walk: skipped approvals for contract ${target.id}; the assigned seed actor is out of scope`)
    return
  }
  await classifyContract(target)
}

export async function loadBillingWalk(): Promise<void> {
  // The standalone seed process does not boot Nest's WorkflowModule lifecycle hook.
  // Install the same sign subscriber before driving the phase-1 engine below.
  registerSignSubscriptions()
  const monthlySite = SITES.find((site) => site.profile === 'شهري ثابت')
  const dailySite = SITES.find((site) => site.profile === 'يوميات' && site.client === 'CL-03')
  if (!monthlySite || !dailySite) throw new Error('p7 walk: monthly and daily-wage source sites are missing')

  const monthlyClient = CLIENTS.find((client) => client.id === monthlySite.client)
  if (!monthlyClient) throw new Error('p7 walk: monthly contract client is missing')
  const dailyClient = CLIENTS.find((client) => client.id === dailySite.client)
  if (!dailyClient) throw new Error('p7 walk: daily contract client is missing')
  await ensureClientApprover(monthlyClient.id)
  if (dailyClient.id !== monthlyClient.id) await ensureClientApprover(dailyClient.id)

  const monthly = await selectTargetContract(siteIdFromSeedCode(monthlySite.id), 'شهري')
  const daily = await selectTargetContract(siteIdFromSeedCode(dailySite.id), 'يوميات')
  await approveContractWalk(monthly)
  await approveContractWalk(daily)
}
