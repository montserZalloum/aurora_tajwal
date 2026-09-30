import { hash } from 'argon2'
import { CLIENTS, SEED_PERIOD, SITES } from '@tajwal/seed-data'
import type { ActorContext } from '../../../src/surfaces/workflow/index.js'
import { createApprovalService } from '../../../src/surfaces/workflow/index.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { createBillingClassificationWriter } from '../../../src/money/billing/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ROLE_ID } from '../access-control.js'
import { seedId } from '../ids.js'
import { ownerPool } from '../owner-pool.js'
import { clientId, siteId as siteIdFromSeedCode, userAccountId } from '../p1/keys.js'
import { departmentChain } from '../p6/chains.js'

const PERIOD = `${SEED_PERIOD.year}-${String(SEED_PERIOD.month).padStart(2, '0')}`
const PERIOD_START = `${PERIOD}-01`
const NEXT_MONTH = `${PERIOD.slice(0, 4)}-${String(Number(PERIOD.slice(5, 7)) + 1).padStart(2, '0')}-01`
const STAFF_SUPERVISOR = userAccountId('U-121')
const HR_ACTOR = userAccountId('U-133')
const PAYROLL_ACTOR = userAccountId('U-104')
const CLIENT_APPROVER = seedId('user_account', 'p7-billing-review-client-approver')

const WRITE_CTX: WriteContext = {
  actorId: 'p7-seed-walk',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p7-seed-walk',
}

type TargetContract = {
  id: string
  site_id: string
  department_id: string
  client_id: string
  attendance_type: string
  attendance_count: number
}

type RecordState = { id: string; status: string; current_station_id: string | null }

async function defaultEntityId(): Promise<string> {
  const { rows } = await ownerPool().query<{ id: string }>(
    'SELECT default_legal_entity_id() AS id',
  )
  const id = rows[0]?.id
  if (!id) throw new Error('p7 walk: default legal entity is missing')
  return id
}

async function ensureClientApprover(clientCode: string): Promise<void> {
  const password = process.env.SEED_DEFAULT_PASSWORD
  if (!password) throw new Error('SEED_DEFAULT_PASSWORD is not set — copy .env.example to .env and set it')
  const pool = ownerPool()
  const { rows: existing } = await pool.query<{ id: string }>(
    'SELECT id FROM user_account WHERE id = $1',
    [CLIENT_APPROVER],
  )
  if (existing.length === 0) {
    await pool.query(
      `INSERT INTO user_account
         (id, legal_entity_id, realm, login, display_name, client_id, status, password_hash, created_by)
       VALUES ($1, default_legal_entity_id(), 'external', 'p7-billing-review-approver',
               'ممثل اعتماد تجريبي', $2, 'active', $3, 'seed')
       ON CONFLICT (id) DO NOTHING`,
      [CLIENT_APPROVER, clientId(clientCode), await hash(password)],
    )
  }
  await pool.query(
    `INSERT INTO user_role (id, user_account_id, role_id, granted_by, valid_from)
     VALUES ($1, $2, $3, 'seed', '2026-01-01') ON CONFLICT (id) DO NOTHING`,
    [seedId('user_role', 'p7-billing-review-approver:external-client-rep'), CLIENT_APPROVER, ROLE_ID('external_client_rep')],
  )
  await pool.query(
    `INSERT INTO data_scope (id, user_account_id, scope_kind, scope_ref, granted_by, valid_from)
     VALUES ($1, $2, 'client', $3, 'seed', '2026-01-01') ON CONFLICT (id) DO NOTHING`,
    [seedId('data_scope', `p7-billing-review-approver:${clientCode}`), CLIENT_APPROVER, clientId(clientCode)],
  )
  await pool.query(
    `INSERT INTO external_user_link
       (user_account_id, client_id, contact_email, sponsor_contact, verified_at,
        reverify_due_at, reverify_interval_days, invited_by, invited_at)
     VALUES ($1, $2, 'billing-review@example.invalid', 'ممثل اعتماد تجريبي',
             '2026-08-01T09:00:00.000Z', '2026-10-30T09:00:00.000Z', 90,
             'seed', '2026-08-01T09:00:00.000Z')
     ON CONFLICT (user_account_id) DO NOTHING`,
    [CLIENT_APPROVER, clientId(clientCode)],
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
    `SELECT id, status, current_station_id
       FROM attendance_record
      WHERE employment_contract_id = $1
        AND entry_date >= $2::date AND entry_date < $3::date
        AND status IN ('captured', 'reopened', 'in_chain', 'approved')
      ORDER BY entry_date, id`,
    [contractId, PERIOD_START, NEXT_MONTH],
  )
  return rows
}

async function stateOf(recordId: string): Promise<RecordState> {
  const { rows } = await ownerPool().query<RecordState>(
    'SELECT id, status, current_station_id FROM attendance_record WHERE id = $1',
    [recordId],
  )
  const state = rows[0]
  if (!state) throw new Error(`p7 walk: attendance record ${recordId} disappeared`)
  return state
}

function actorContext(actorId: string, realm: 'staff' | 'external', legalEntityId: string): ActorContext {
  return { actorId, actingForUserId: null, delegationId: null, realm, legalEntityId }
}

async function actIfAtStation(
  recordId: string,
  stationId: string | undefined,
  actorId: string,
  realm: 'staff' | 'external',
  legalEntityId: string,
): Promise<void> {
  if (!stationId) return
  const state = await stateOf(recordId)
  if (state.current_station_id !== stationId) return
  await createApprovalService().act(
    stationId,
    { subject_kind: 'attendance_record', subject_ref: recordId, decision: 'approve', route: [], note: null },
    actorContext(actorId, realm, legalEntityId),
  )
}

async function approveClientTrack(recordId: string, stationId: string | undefined, legalEntityId: string): Promise<void> {
  if (!stationId) return
  const { rows } = await ownerPool().query<{ state: string }>(
    'SELECT state FROM client_approval WHERE attendance_record_id = $1',
    [recordId],
  )
  if (rows[0]?.state !== 'pending' && rows[0]?.state !== 'reopened') return
  await createApprovalService().act(
    stationId,
    { subject_kind: 'attendance_record', subject_ref: recordId, decision: 'approve', route: [], note: null },
    actorContext(CLIENT_APPROVER, 'external', legalEntityId),
  )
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

async function approveContractWalk(target: TargetContract, legalEntityId: string): Promise<void> {
  const records = await recordsForContract(target.id)
  const pending = records.filter((record) => record.status === 'captured' || record.status === 'reopened')
  if (pending.length > 0) await createApprovalService().submit(pending.map((record) => record.id), WRITE_CTX)

  const { stationIdByKind } = await departmentChain(target.department_id)
  try {
    for (const record of records) {
      await actIfAtStation(record.id, stationIdByKind.supervisor, STAFF_SUPERVISOR, 'staff', legalEntityId)
      await approveClientTrack(record.id, stationIdByKind.client_rep, legalEntityId)
      await actIfAtStation(record.id, stationIdByKind.hr, HR_ACTOR, 'staff', legalEntityId)
      await actIfAtStation(record.id, stationIdByKind.payroll_intake, PAYROLL_ACTOR, 'staff', legalEntityId)
      const finalState = await stateOf(record.id)
      if (finalState.status !== 'approved') {
        throw new Error(`p7 walk: record ${record.id} ended in ${finalState.status} at ${finalState.current_station_id}`)
      }
    }
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'StationRoleMismatch') {
      let ownerMaintainedGrantDrift = false
      try {
        ownerMaintainedGrantDrift = await hasNonSeedStationGrant(error, target, legalEntityId)
      } catch {
        throw error
      }
      if (!ownerMaintainedGrantDrift) throw error
      // P8-T18 found owner-maintained grants can stop covering a historical billing target.
      // Do not widen live access just to finish this fixture walk; leave it at its real station.
      console.warn(`p7 walk: skipped approvals for contract ${target.id}; the assigned seed actor is out of scope`)
      return
    }
    throw error
  }
  await classifyContract(target)
}

export async function loadBillingWalk(): Promise<void> {
  const monthlySite = SITES.find((site) => site.profile === 'شهري ثابت')
  const dailySite = SITES.find((site) => site.profile === 'يوميات' && site.client === 'CL-03')
  if (!monthlySite || !dailySite) throw new Error('p7 walk: monthly and daily-wage source sites are missing')

  const monthlyClient = CLIENTS.find((client) => client.id === monthlySite.client)
  if (!monthlyClient) throw new Error('p7 walk: monthly contract client is missing')
  await ensureClientApprover(monthlyClient.id)

  const monthly = await selectTargetContract(siteIdFromSeedCode(monthlySite.id), 'شهري')
  const daily = await selectTargetContract(siteIdFromSeedCode(dailySite.id), 'يوميات')
  const legalEntityId = await defaultEntityId()
  await approveContractWalk(monthly, legalEntityId)
  await approveContractWalk(daily, legalEntityId)
}
