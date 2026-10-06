import type { ActInput, SignSheetInput } from '@tajwal/contracts'
import { today } from '../../../src/platform/time.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createDailySheetService } from '../../../src/surfaces/sync/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import type { ActorContext } from '../../../src/surfaces/workflow/index.js'
import { createApprovalService } from '../../../src/surfaces/workflow/index.js'
import { registerSignSubscriptions } from '../../../src/surfaces/workflow/subscriptions/sign.js'
import { registerAttendanceApprovalSubscriptions } from '../../../src/surfaces/workflow/subscriptions/invoice-client-approval.js'
import { registerAttendanceDayApprovalReader } from '../../../src/kernel/approval/index.js'
import { readAttendanceDayApprovals } from '../../../src/surfaces/workflow/attendance-approval-predicate.js'
import { allowedPermissions, type RoleCode } from '../../authz/matrix.js'
import { ownerPool } from '../../setup.js'
import { seedUser } from '../p0/index.js'
import { seedDailySheetFixture } from '../p3/index.js'
import { seedExternalRepFixture } from '../p1/index.js'
import { seedChainFixture } from '../p6/chains.js'
import { recheckSheets } from '../../../src/surfaces/workflow/sheet-recheck.js'
import { withTransaction } from '../../../src/platform/db/tx.js'

type SheetDay = {
  legal_entity_id: string
  department_id: string
  site_id: string
  client_id: string
  sheet_date: string
}

type Station = {
  id: string
  sequence: number
  role_code: RoleCode
  station_kind: 'preparer' | 'supervisor' | 'client_rep' | 'hr' | 'payroll_intake' | 'custom'
  required: boolean
  allows_dual: boolean
}

type Instance = { id: string; chain_id: string; state: string; current_station_id: string | null }
type EngineActor = { id: string; realm: 'staff' | 'external'; roleCode: RoleCode }

let generatedClientChains = 0
let generatedExternalActors = 0
let generatedStaffActors = 0

async function ensureClientChain(day: SheetDay): Promise<void> {
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM approval_chain
      WHERE legal_entity_id = $1 AND scope_kind = 'client' AND scope_ref = $2
        AND valid_from <= $3::date AND (valid_to IS NULL OR valid_to > $3::date)
      ORDER BY valid_from DESC LIMIT 1`,
    [day.legal_entity_id, day.client_id, day.sheet_date],
  )
  if (rows[0]) return

  generatedClientChains += 1
  await seedChainFixture({
    n: 900_000 + generatedClientChains,
    scopeKind: 'client',
    scopeRef: day.client_id,
    clientApprovalEnabled: false,
    validFrom: '2020-01-01',
    stations: [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
      { sequence: 2, stationKind: 'custom', roleCode: 'department_head' },
    ],
  })
}

async function stationsForSheet(day: SheetDay, chainId: string): Promise<Station[]> {
  const { rows } = await ownerPool().query<Station>(
    `SELECT station.id, station.sequence, role.code AS role_code,
            station.station_kind, station.required, station.allows_dual
       FROM approval_station station JOIN role ON role.id = station.role_id
      WHERE station.chain_id = $1 ORDER BY station.sequence`,
    [chainId],
  )
  if (rows.length === 0) throw new Error(`completeDepartmentDaysFixture: chain ${chainId} has no stations for ${day.sheet_date}`)
  if (rows[0]?.station_kind !== 'preparer' || !rows.at(-1)?.required) {
    throw new Error(`completeDepartmentDaysFixture: chain ${chainId} must start at a preparer and end at a required station`)
  }
  return rows
}

async function actorForStation(
  station: Station,
  day: SheetDay,
  suffix: string,
  cache: Map<string, EngineActor>,
): Promise<EngineActor> {
  const actorSlot = suffix.slice(suffix.lastIndexOf('-') + 1)
  const key = `${station.id}:${actorSlot}`
  const cached = cache.get(key)
  if (cached) return cached

  if (station.station_kind === 'client_rep') {
    generatedExternalActors += 1
    const rep = await seedExternalRepFixture({
      n: 900_000 + generatedExternalActors,
      clientId: day.client_id,
      login: `approval-complete-client-${generatedExternalActors}`,
    })
    const actor = { id: rep.userAccountId, realm: 'external' as const, roleCode: station.role_code }
    cache.set(key, actor)
    return actor
  }

  generatedStaffActors += 1
  const scopes = [
    { kind: 'legal_entity', ref: day.legal_entity_id },
    { kind: 'client', ref: day.client_id },
    { kind: 'site', ref: day.site_id },
    { kind: 'department', ref: day.department_id },
  ]
  const { id } = await seedUser({
    realm: 'staff',
    login: `approval-complete-${generatedStaffActors}-${suffix}`,
    roles: [{ code: station.role_code, permissions: [...allowedPermissions(station.role_code)] }],
    scopes,
  })
  const actor = { id, realm: 'staff' as const, roleCode: station.role_code }
  cache.set(key, actor)
  return actor
}

function scopeContext(actor: EngineActor, station: Station, day: SheetDay): ScopeContext {
  return {
    principal: {
      userAccountId: actor.id,
      realm: actor.realm,
      roles: [station.role_code],
      permissions: ['attendance.attendance_record.manage'],
      legalEntityId: day.legal_entity_id,
    },
    scopes: [
      { kind: 'legal_entity', ref: day.legal_entity_id },
      { kind: 'client', ref: day.client_id },
      { kind: 'site', ref: day.site_id },
      { kind: 'department', ref: day.department_id },
    ],
    asOf: today(),
  }
}

function actorContext(actor: EngineActor, day: SheetDay): ActorContext {
  return {
    actorId: actor.id,
    actingForUserId: null,
    delegationId: null,
    realm: actor.realm,
    legalEntityId: day.legal_entity_id,
  }
}

async function latestInstance(sheetId: string): Promise<Instance | null> {
  const { rows } = await ownerPool().query<Instance>(
    `SELECT id, chain_id, state, current_station_id
       FROM approval_instance
      WHERE daily_sheet_id = $1 AND state <> 'superseded'
      ORDER BY cycle DESC LIMIT 1`,
    [sheetId],
  )
  return rows[0] ?? null
}

async function approveSheet(
  day: SheetDay,
  sheetId: string,
  actorCache: Map<string, EngineActor>,
  options: { stopAtStationKind?: Station['station_kind'] } = {},
): Promise<void> {
  await ensureClientChain(day)
  const { rows: chainRows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM approval_chain
      WHERE legal_entity_id = $1 AND scope_kind = 'client' AND scope_ref = $2
        AND valid_from <= $3::date AND (valid_to IS NULL OR valid_to > $3::date)
      ORDER BY valid_from DESC LIMIT 1`,
    [day.legal_entity_id, day.client_id, day.sheet_date],
  )
  const chainId = chainRows[0]?.id
  if (!chainId) throw new Error(`completeDepartmentDaysFixture: no client chain for ${day.client_id} on ${day.sheet_date}`)
  const stations = await stationsForSheet(day, chainId)
  const approval = createApprovalService()
  let instance = await latestInstance(sheetId)

  if (!instance) {
    const preparer = stations[0]!
    const signer = await actorForStation(preparer, day, `${sheetId.slice(-5)}-sign`, actorCache)
    const next = stations[1]
    const route = next ? [next.id] : []
    const write: WriteContext = {
      actorId: signer.id,
      actorRole: preparer.role_code,
      realm: signer.realm,
      requestId: `approval-complete-${sheetId}`,
      legalEntityId: day.legal_entity_id,
    }
    const input: SignSheetInput = { signed_by: signer.id, note: null, route }
    try {
      await createDailySheetService().sign(sheetId, input, write, scopeContext(signer, preparer, day))
    } catch (error) {
      const details = typeof error === 'object' && error !== null && 'details' in error
        ? JSON.stringify((error as { details: unknown }).details)
        : null
      if (details) {
        throw new Error(
          `completeDepartmentDaysFixture: ${day.department_id}/${day.sheet_date} is not ready: ${details}`,
          { cause: error },
        )
      }
      throw error
    }
    instance = await latestInstance(sheetId)
    if (!instance) throw new Error(`completeDepartmentDaysFixture: signing ${sheetId} created no approval instance`)
  }

  for (let hop = 0; hop < stations.length * 3 && instance.state !== 'completed'; hop += 1) {
    if (!instance.current_station_id) throw new Error(`completeDepartmentDaysFixture: ${sheetId} stopped without a current station`)
    const current = stations.find((station) => station.id === instance!.current_station_id)
    if (!current) throw new Error(`completeDepartmentDaysFixture: station ${instance.current_station_id} is outside chain ${chainId}`)
    if (current.station_kind === options.stopAtStationKind) return
    const stationIndex = stations.findIndex((station) => station.id === current.id)
    const next = stations[stationIndex + 1]
    const { rows: previousApprovals } = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM approval_action
        WHERE instance_id = $1 AND station_id = $2 AND decision = 'approve'`,
      [instance.id, current.id],
    )
    const dualPending = current.allows_dual && (previousApprovals[0]?.count ?? 0) === 0
    const actor = await actorForStation(
      current,
      day,
      `${sheetId.slice(-5)}-${current.sequence}-${previousApprovals[0]?.count ?? 0}`,
      actorCache,
    )
    const input: ActInput = {
      subject_kind: 'daily_sheet',
      subject_ref: sheetId,
      decision: 'approve',
      route: dualPending || !next ? [] : [next.id],
      note: null,
    }
    await approval.act(current.id, input, actorContext(actor, day))
    const updated = await latestInstance(sheetId)
    if (!updated) throw new Error(`completeDepartmentDaysFixture: approval instance ${sheetId} disappeared`)
    instance = updated
  }
  if (options.stopAtStationKind && stations.some((station) => station.station_kind === options.stopAtStationKind)
      && stations.find((station) => station.id === instance.current_station_id)?.station_kind === options.stopAtStationKind) {
    return
  }
  if (instance.state !== 'completed') {
    throw new Error(`completeDepartmentDaysFixture: sheet ${sheetId} stopped at ${instance.state}/${instance.current_station_id}`)
  }
}

/** Unit specs that call billing services directly still need Workflow's read-only predicate port. */
export function registerApprovalFixtureHooks(): void {
  registerSignSubscriptions()
  registerAttendanceDayApprovalReader(readAttendanceDayApprovals)
  registerAttendanceApprovalSubscriptions()
}

/**
 * Complete every attendance sheet in a department-month through sign and approval
 * services. Approval-instance rows and fingerprints are produced by the workflow
 * engine, never written by the fixture. The population is based on each record's
 * own department and date.
 */
export async function completeDepartmentDaysFixture(options: {
  departmentId: string
  yearMonth: string
  /** Leave the sheet in flight when this station becomes current (used for external-final gates). */
  stopAtStationKind?: Station['station_kind']
  /** Materialise these dates as open sheets without signing or creating an approval instance. */
  unsignedDates?: readonly string[]
}): Promise<number> {
  registerApprovalFixtureHooks()
  const actorCache = new Map<string, EngineActor>()
  const { rows } = await ownerPool().query<SheetDay>(
    `SELECT DISTINCT ar.legal_entity_id, ar.department_id, d.site_id, site.client_id,
            ar.entry_date::text AS sheet_date
       FROM attendance_record ar
       JOIN department d ON d.id = ar.department_id AND d.legal_entity_id = ar.legal_entity_id
       JOIN site ON site.id = d.site_id AND site.legal_entity_id = d.legal_entity_id
      WHERE ar.department_id = $1 AND to_char(ar.entry_date, 'YYYY-MM') = $2
      ORDER BY ar.entry_date::text`,
    [options.departmentId, options.yearMonth],
  )

  for (const day of rows) {
    await seedDailySheetFixture({ departmentId: day.department_id, siteId: day.site_id, sheetDate: day.sheet_date })
    const { rows: sheetRows } = await ownerPool().query<{ id: string; status: string }>(
      `SELECT id, status FROM daily_sheet WHERE department_id = $1 AND sheet_date = $2::date`,
      [day.department_id, day.sheet_date],
    )
    const sheet = sheetRows[0]
    if (!sheet) throw new Error(`completeDepartmentDaysFixture: failed to materialise ${day.department_id}/${day.sheet_date}`)
    if (options.unsignedDates?.includes(day.sheet_date)) {
      if (sheet.status !== 'open' || await latestInstance(sheet.id)) {
        throw new Error(`completeDepartmentDaysFixture: requested unsigned sheet ${sheet.id} is not open and unsigned`)
      }
      continue
    }
    if (sheet.status !== 'open' && !(await latestInstance(sheet.id))) {
      throw new Error(`completeDepartmentDaysFixture: signed sheet ${sheet.id} has no engine instance`)
    }
    // Fixtures that mutate attendance through direct SQL must still pass through phase 4's
    // reconciliation service before driving the new approval cycle. This is a no-op when
    // the stored approval already matches the current sheet content.
    await withTransaction((tx) => recheckSheets(tx, [{ departmentId: day.department_id, sheetDate: day.sheet_date }], {
      legalEntityId: day.legal_entity_id,
      actorId: null,
      source: 'job',
    }))
    await approveSheet(day, sheet.id, actorCache, { stopAtStationKind: options.stopAtStationKind })
  }

  const { rows: counts } = await ownerPool().query<{ count: number }>(
    `SELECT count(*)::int AS count FROM attendance_record
      WHERE department_id = $1 AND to_char(entry_date, 'YYYY-MM') = $2`,
    [options.departmentId, options.yearMonth],
  )
  return counts[0]?.count ?? 0
}

/**
 * Reapprove a changed fixture sheet through phase 4 recheck and the workflow engine. This
 * helper deliberately never edits approval_instance or approved_fingerprint directly.
 */
export async function reapproveCompletedSheetFixture(dailySheetId: string): Promise<void> {
  const { rows } = await ownerPool().query<{ department_id: string; sheet_date: string }>(
    `SELECT department_id, sheet_date::text AS sheet_date FROM daily_sheet WHERE id = $1`,
    [dailySheetId],
  )
  const sheet = rows[0]
  if (!sheet) throw new Error(`reapproveCompletedSheetFixture: no daily_sheet ${dailySheetId}`)
  await completeDepartmentDaysFixture({ departmentId: sheet.department_id, yearMonth: sheet.sheet_date.slice(0, 7) })
}
