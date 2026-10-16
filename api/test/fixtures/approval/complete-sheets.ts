import type { ActInput, CreateAuthorizationRequest, SignSheetInput } from '@tajwal/contracts'
import { today } from '../../../src/platform/time.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createDailySheetService } from '../../../src/surfaces/sync/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import type { ManualEntryWriteContext } from '../../../src/operations/attendance/grid/manual-entry.service.js'
import type { ActorContext } from '../../../src/surfaces/workflow/index.js'
import { createApprovalService } from '../../../src/surfaces/workflow/index.js'
import {
  createGridService,
  createOvertimeAuthorizationService,
  suggestedSegmentsForDate,
} from '../../../src/operations/attendance/index.js'
import {
  createClassificationRunnerPort,
  createClassificationTriggerDispatcher,
  drainClassificationRequests,
} from '../../../src/operations/classification/index.js'
import { drainClassificationRefresh } from '../../../src/operations/classification/roster-refresh-drain.js'
import { drainRefreshQueue } from '../../../src/operations/rostering/index.js'
import { registerSignSubscriptions } from '../../../src/surfaces/workflow/subscriptions/sign.js'
import { registerAttendanceApprovalSubscriptions } from '../../../src/surfaces/workflow/subscriptions/invoice-client-approval.js'
import {
  clientFinalAttendanceRecordIds,
  isClientFinalAttendanceDay,
  registerAttendanceDayApprovalReader,
} from '../../../src/kernel/approval/index.js'
import { readAttendanceDayApprovals } from '../../../src/surfaces/workflow/attendance-approval-predicate.js'
import { computeDailySheetReadiness } from '../../../src/operations/attendance/daily-sheet-readiness.js'
import { allowedPermissions, type RoleCode } from '../../authz/matrix.js'
import { ownerPool } from '../../setup.js'
import { fixtureId, seedReasonCode, seedUser } from '../p0/index.js'
import { seedAttendanceRuleLayer, seedDailySheetFixture } from '../p3/index.js'
import { seedExternalRepFixture } from '../p1/index.js'
import { seedChainFixture } from '../p6/chains.js'
import { recheckSheets } from '../../../src/surfaces/workflow/sheet-recheck.js'
import { withTransaction } from '../../../src/platform/db/tx.js'

const COMPLETE_SHEETS_CLASSIFICATION_CONTEXT = {
  actorId: 'complete-sheets-readiness-fixture',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'complete-sheets-readiness-fixture',
} as const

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
  // Drive the chain the engine resolves (department → site → client, PD-720), not the client
  // chain alone: a world that seeds a department chain signs through that one.
  const { rows: chainRows } = await ownerPool().query<{ id: string | null }>(
    `SELECT attendance_effective_chain_id($1, $2, $3::date) AS id`,
    [day.legal_entity_id, day.department_id, day.sheet_date],
  )
  const chainId = chainRows[0]?.id
  if (!chainId) throw new Error(`completeDepartmentDaysFixture: no effective chain for ${day.department_id} on ${day.sheet_date}`)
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
  /**
   * Record missing rostered worker-days through T-2 suggestions. Default true means the fixture
   * explicitly asserts those synthetic worker-days were worked; corpus grids pass false because
   * their declared attendance is the source of truth and an empty cell is an absence decision.
   */
  materializeMissingAttendance?: boolean
}): Promise<number> {
  registerApprovalFixtureHooks()
  const actorCache = new Map<string, EngineActor>()
  const initialDays = await ownerPool().query<SheetDay>(
    `SELECT DISTINCT ar.legal_entity_id, ar.department_id, d.site_id, site.client_id,
            ar.entry_date::text AS sheet_date
       FROM attendance_record ar
       JOIN department d ON d.id = ar.department_id AND d.legal_entity_id = ar.legal_entity_id
       JOIN site ON site.id = d.site_id AND site.legal_entity_id = d.legal_entity_id
      WHERE ar.department_id = $1 AND to_char(ar.entry_date, 'YYYY-MM') = $2
      ORDER BY ar.entry_date::text`,
    [options.departmentId, options.yearMonth],
  )

  let rows = initialDays.rows
  if (rows.length > 0) {
    const day = rows[0]!
    const { rows: unacceptedRows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM attendance_record
        WHERE legal_entity_id = $1 AND department_id = $2
          AND to_char(entry_date, 'YYYY-MM') = $3
          AND out_of_roster AND out_of_roster_accepted_by IS NULL
          AND NOT voided_by_reattribution
        ORDER BY entry_date, id`,
      [day.legal_entity_id, options.departmentId, options.yearMonth],
    )
    if (unacceptedRows.length > 0) {
      const finalIds = await withTransaction((tx) =>
        clientFinalAttendanceRecordIds(tx, unacceptedRows.map(({ id }) => id)),
      )
      const mutableRows = unacceptedRows.filter(({ id }) => !finalIds.has(id))
      if (mutableRows.length !== unacceptedRows.length) {
        throw new Error('completeDepartmentDaysFixture: refusing to accept out-of-roster work on a client-final day')
      }
      const reasonCodeId = await seedReasonCode({ domain: 'attendance', code: 'FIXTURE_OUT_OF_ROSTER_ACCEPT' })
      const actor = await seedUser({
        id: fixtureId('CSOUTRO', generatedStaffActors += 1),
        realm: 'staff',
        login: `cs-out-roster-${generatedStaffActors}`,
        roles: [{ code: 'site_supervisor', permissions: [...allowedPermissions('site_supervisor')] }],
        scopes: [
          { kind: 'legal_entity', ref: day.legal_entity_id },
          { kind: 'client', ref: day.client_id },
          { kind: 'site', ref: day.site_id },
          { kind: 'department', ref: day.department_id },
        ],
      })
      const acceptanceScope: ScopeContext = {
        principal: {
          userAccountId: actor.id,
          realm: 'staff',
          roles: ['site_supervisor'],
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
      const acceptanceContext = {
        actorId: actor.id,
        actorRole: 'site_supervisor',
        realm: 'staff' as const,
        requestId: `complete-sheets-out-of-roster-${actor.id}`,
        legalEntityId: day.legal_entity_id,
        scope: acceptanceScope,
      }
      for (const row of mutableRows) {
        await createGridService().acceptOutOfRoster(row.id, {
          reason_code_id: reasonCodeId,
          note: 'قرار قبول نطاق العمل ضمن تجهيزة اعتماد كشف الدوام',
        }, acceptanceContext)
      }
    }

    // Accepting incidental out-of-roster work is a business action. It and any rostering
    // refresh it emits must settle before classification is checked or repaired.
    await withTransaction(async (tx) => {
      await drainRefreshQueue(tx)
      // Static payroll fixtures can call this helper without booting ClassificationModule,
      // so the classification consumer hook may not be registered on drainRefreshQueue.
      await drainClassificationRefresh(tx)
    })
    await drainClassificationRequests()

    // A department sheet also covers rostered workers who do not yet have a record on that
    // date. Make those fixture facts through the ordinary T-2 manual-entry service, accepting
    // only the server's fresh roster suggestion. This is the fixture's explicit assertion that
    // these synthetic worker-days were worked; it never invents clock times when rostering
    // cannot safely suggest them. A completed client approval remains final, including legacy
    // rows whose unresolved state is intentionally preserved for a downstream defence test.
    const missingByDate = new Map<string, Map<string, { person_id: string; contract_id: string }>>()
    if (options.materializeMissingAttendance !== false) {
      for (const sheetDay of rows) {
        const isFinal = await withTransaction((tx) => isClientFinalAttendanceDay(tx, {
          legalEntityId: sheetDay.legal_entity_id,
          departmentId: sheetDay.department_id,
          date: sheetDay.sheet_date,
        }))
        if (isFinal) continue
        const readiness = await withTransaction((tx) => computeDailySheetReadiness(tx, {
          departmentId: sheetDay.department_id,
          siteId: sheetDay.site_id,
          date: sheetDay.sheet_date,
          legalEntityId: sheetDay.legal_entity_id,
        }))
        for (const blocker of readiness.blockers) {
          if (blocker.kind === 'manual_attendance_missing') {
            const byContract = missingByDate.get(sheetDay.sheet_date) ?? new Map()
            byContract.set(blocker.employee.employment_contract_id, {
              person_id: blocker.employee.id,
              contract_id: blocker.employee.employment_contract_id,
            })
            missingByDate.set(sheetDay.sheet_date, byContract)
          }
        }
      }
    }
    if (missingByDate.size > 0) {
      const actor = await seedUser({
        id: fixtureId('CSMANUAL', generatedStaffActors += 1),
        realm: 'staff',
        login: `cs-manual-${generatedStaffActors}`,
        roles: [{ code: 'department_head', permissions: [...allowedPermissions('department_head')] }],
        scopes: [
          { kind: 'legal_entity', ref: day.legal_entity_id },
          { kind: 'client', ref: day.client_id },
          { kind: 'site', ref: day.site_id },
          { kind: 'department', ref: day.department_id },
        ],
      })
      const manualScope: ScopeContext = {
        principal: {
          userAccountId: actor.id,
          realm: 'staff',
          roles: ['department_head'],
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
      for (const [sheetDate, contracts] of missingByDate) {
        const suggestions = await suggestedSegmentsForDate(
          [...contracts.values()].map(({ person_id, contract_id }) => ({
            person_id,
            employment_contract_id: contract_id,
          })),
          sheetDate,
        )
        for (const { contract_id } of contracts.values()) {
          const suggestion = suggestions.get(contract_id)
          if (!suggestion?.segments) {
            throw new Error(
              `completeDepartmentDaysFixture: cannot assert synthetic attendance for ${contract_id}/${sheetDate}: ${suggestion?.reason ?? 'no roster suggestion'}`,
            )
          }
          const manualWriteContext: ManualEntryWriteContext = {
            actorId: actor.id,
            actorRole: 'department_head',
            realm: 'staff',
            requestId: `complete-sheets-manual-${contract_id}-${sheetDate}`,
            legalEntityId: day.legal_entity_id,
            scope: manualScope,
          }
          await createGridService().manualEntry({
            contract_id,
            entry_date: sheetDate,
            segments: suggestion.segments.map(({ in_at, out_at }) => {
              const inDate = in_at.slice(0, 10)
              const outDate = out_at.slice(0, 10)
              const inClock = in_at.slice(11, 16)
              const outClock = out_at.slice(11, 16)
              return {
                in_at: inClock,
                out_at: outClock,
                ...(inDate > sheetDate ? { starts_next_day: true } : {}),
                ...(outDate > inDate && inClock === outClock
                  ? { ends_next_day: true }
                  : {}),
              }
            }),
            accepted_suggestion: true,
            suggested_seconds: null,
            reason_code_id: null,
            note: null,
          }, manualWriteContext)
        }
      }
      await withTransaction(async (tx) => {
        await drainRefreshQueue(tx)
        await drainClassificationRefresh(tx)
      })
      await drainClassificationRequests()
      const materializedDays = await ownerPool().query<SheetDay>(
        `SELECT DISTINCT ar.legal_entity_id, ar.department_id, d.site_id, site.client_id,
                ar.entry_date::text AS sheet_date
           FROM attendance_record ar
           JOIN department d ON d.id = ar.department_id AND d.legal_entity_id = ar.legal_entity_id
           JOIN site ON site.id = d.site_id AND site.legal_entity_id = d.legal_entity_id
          WHERE ar.department_id = $1 AND to_char(ar.entry_date, 'YYYY-MM') = $2
          ORDER BY ar.entry_date::text`,
        [options.departmentId, options.yearMonth],
      )
      rows = materializedDays.rows
    }

    // Repair only missing/stale classification reported by coverage or T-2 readiness. Running
    // a whole-department classifier here overwrote hand-seeded classifications and required a
    // rule set even when every submitted row was already current.
    const { rows: coverageGaps } = await ownerPool().query<{
      attendance_record_id: string
      employment_contract_id: string
      sheet_date: string
    }>(
      `SELECT gap.attendance_record_id, gap.employment_contract_id,
              to_char(gap.entry_date, 'YYYY-MM-DD') AS sheet_date
         FROM classification_coverage_gaps(
           ARRAY(
             SELECT DISTINCT ar.employment_contract_id
               FROM attendance_record ar
              WHERE ar.legal_entity_id = $1 AND ar.department_id = $2
                AND to_char(ar.entry_date, 'YYYY-MM') = $3
           ),
           to_date($3 || '-01', 'YYYY-MM-DD'),
           (to_date($3 || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date
         ) gap
         JOIN attendance_record ar ON ar.id = gap.attendance_record_id
        WHERE ar.legal_entity_id = $1 AND ar.department_id = $2
          AND to_char(ar.entry_date, 'YYYY-MM') = $3
        ORDER BY gap.entry_date, gap.employment_contract_id, gap.attendance_record_id`,
      [day.legal_entity_id, options.departmentId, options.yearMonth],
    )
    const repairByRecordId = new Map(coverageGaps
      .filter((gap) => !options.unsignedDates?.includes(gap.sheet_date))
      .map((gap) => [gap.attendance_record_id, gap]))
    const { rows: monthRecords } = await ownerPool().query<{
      attendance_record_id: string
      employment_contract_id: string
      sheet_date: string
    }>(
      `SELECT id AS attendance_record_id, employment_contract_id,
              to_char(entry_date, 'YYYY-MM-DD') AS sheet_date
         FROM attendance_record
        WHERE legal_entity_id = $1 AND department_id = $2
          AND to_char(entry_date, 'YYYY-MM') = $3
          AND NOT voided_by_reattribution`,
      [day.legal_entity_id, options.departmentId, options.yearMonth],
    )
    const recordByContractAndDate = new Map(
      monthRecords.map((record) => [`${record.employment_contract_id}:${record.sheet_date}`, record]),
    )
    // T-2 readiness is authoritative for the day that will be submitted.
    for (const sheetDay of rows) {
      if (options.unsignedDates?.includes(sheetDay.sheet_date)) continue
      const readiness = await withTransaction((tx) => computeDailySheetReadiness(tx, {
        departmentId: sheetDay.department_id,
        siteId: sheetDay.site_id,
        date: sheetDay.sheet_date,
        legalEntityId: sheetDay.legal_entity_id,
      }))
      for (const blocker of readiness.blockers) {
        if (blocker.kind !== 'classification_missing' && blocker.kind !== 'classification_stale') continue
        const record = recordByContractAndDate.get(
          `${blocker.employee.employment_contract_id}:${blocker.day}`,
        )
        if (record) repairByRecordId.set(record.attendance_record_id, record)
      }
    }
    const gaps = [...repairByRecordId.values()]
    let finalIds = await withTransaction((tx) =>
      clientFinalAttendanceRecordIds(tx, gaps.map(({ attendance_record_id }) => attendance_record_id)),
    )
    let mutableGaps = gaps.filter(({ attendance_record_id }) => !finalIds.has(attendance_record_id))
    if (mutableGaps.length > 0) {
      const { rows: governingRules } = await ownerPool().query<{ entry_date: string }>(
        `SELECT gap.entry_date::text AS entry_date
           FROM classification_coverage_gaps(
             ARRAY(
               SELECT DISTINCT ar.employment_contract_id
                 FROM attendance_record ar
                WHERE ar.legal_entity_id = $1 AND ar.department_id = $2
                  AND to_char(ar.entry_date, 'YYYY-MM') = $3
             ),
             to_date($3 || '-01', 'YYYY-MM-DD'),
             (to_date($3 || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date
           ) gap
           JOIN rule_set rs ON rs.legal_entity_id = $1 AND rs.kind = 'system'
            AND rs.status = 'active' AND rs.effective_from <= gap.entry_date
            AND (rs.effective_to IS NULL OR rs.effective_to > gap.entry_date)
          WHERE gap.attendance_record_id = ANY($4::text[])
          LIMIT 1`,
        [
          day.legal_entity_id,
          options.departmentId,
          options.yearMonth,
          mutableGaps.map(({ attendance_record_id }) => attendance_record_id),
        ],
      )
      if (governingRules.length === 0) {
        const { rows: activeRules } = await ownerPool().query<{ exists: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM rule_set
              WHERE legal_entity_id = $1 AND kind = 'system' AND status = 'active'
           ) AS exists`,
          [day.legal_entity_id],
        )
        if (activeRules[0]?.exists) {
          throw new Error(`completeDepartmentDaysFixture: no active system rule governs ${options.yearMonth} for ${day.legal_entity_id}`)
        }
        // Some downstream worlds seed attendance records without any rule fixture. Give the
        // production classifier its ordinary activated rule layer before repairing the gap.
        await seedAttendanceRuleLayer()
        // Rule activation can enqueue roster and classification refresh work for other rows
        // in this department-month, including hand-seeded rows that were current beforehand.
        await withTransaction(async (tx) => {
          await drainRefreshQueue(tx)
          await drainClassificationRefresh(tx)
        })
        await drainClassificationRequests()
        const refreshed = await withTransaction(async (tx) => {
          const repaired: Array<{ attendance_record_id: string }> = []
          for (const sheetDay of rows) {
            if (options.unsignedDates?.includes(sheetDay.sheet_date)) continue
            const readiness = await computeDailySheetReadiness(tx, {
              departmentId: sheetDay.department_id,
              siteId: sheetDay.site_id,
              date: sheetDay.sheet_date,
              legalEntityId: sheetDay.legal_entity_id,
            })
            for (const blocker of readiness.blockers) {
              if (blocker.kind !== 'classification_missing' && blocker.kind !== 'classification_stale') continue
              const record = recordByContractAndDate.get(
                `${blocker.employee.employment_contract_id}:${blocker.day}`,
              )
              if (record) repaired.push({ attendance_record_id: record.attendance_record_id })
            }
          }
          return repaired
        })
        const recordById = new Map(monthRecords.map((record) => [record.attendance_record_id, record]))
        for (const record of refreshed) {
          const monthRecord = recordById.get(record.attendance_record_id)
          if (monthRecord) repairByRecordId.set(record.attendance_record_id, monthRecord)
        }
        const refreshedGaps = [...repairByRecordId.values()]
        finalIds = await withTransaction((tx) =>
          clientFinalAttendanceRecordIds(tx, refreshedGaps.map(({ attendance_record_id }) => attendance_record_id)),
        )
        mutableGaps = refreshedGaps.filter(({ attendance_record_id }) => !finalIds.has(attendance_record_id))
      }
    }
    const classifier = createClassificationRunnerPort()
    for (const gap of mutableGaps) {
      await classifier.runWithTrigger(
        'manual',
        {
          scopeKind: 'record',
          scopeRef: gap.attendance_record_id,
          period: options.yearMonth,
        },
        { ...COMPLETE_SHEETS_CLASSIFICATION_CONTEXT, legalEntityId: day.legal_entity_id },
      )
    }
    await drainClassificationRequests()

    // Some pre-gate fixture worlds encode worked overtime in their classification rows but
    // never created the required authorization instrument. After attendance/classification is
    // settled, authorize those ordinary synthetic days through T-8 and let the normal
    // authorisation_change trigger reclassify/reconcile them. Client-final legacy days were
    // excluded above and remain untouched for downstream-refusal coverage.
    const overtimeByDate = new Map<string, Map<string, { person_id: string; contract_id: string }>>()
    for (const sheetDay of rows) {
      const isFinal = await withTransaction((tx) => isClientFinalAttendanceDay(tx, {
        legalEntityId: sheetDay.legal_entity_id,
        departmentId: sheetDay.department_id,
        date: sheetDay.sheet_date,
      }))
      if (isFinal || options.unsignedDates?.includes(sheetDay.sheet_date)) continue
      const readiness = await withTransaction((tx) => computeDailySheetReadiness(tx, {
        departmentId: sheetDay.department_id,
        siteId: sheetDay.site_id,
        date: sheetDay.sheet_date,
        legalEntityId: sheetDay.legal_entity_id,
      }))
      for (const blocker of readiness.blockers) {
        if (blocker.kind !== 'unauthorised_overtime') continue
        const byContract = overtimeByDate.get(sheetDay.sheet_date) ?? new Map()
        byContract.set(blocker.employee.employment_contract_id, {
          person_id: blocker.employee.id,
          contract_id: blocker.employee.employment_contract_id,
        })
        overtimeByDate.set(sheetDay.sheet_date, byContract)
      }
    }
    if (overtimeByDate.size > 0) {
      const reasonCodeId = await seedReasonCode({
        domain: 'overtime_authorization',
        code: 'FIXTURE_T2_OVERTIME',
      })
      const requester = await seedUser({
        id: fixtureId('CSOTREQ', generatedStaffActors += 1),
        realm: 'staff',
        login: `cs-ot-requester-${generatedStaffActors}`,
        roles: [{ code: 'site_supervisor', permissions: [...allowedPermissions('site_supervisor')] }],
        scopes: [
          { kind: 'legal_entity', ref: day.legal_entity_id },
          { kind: 'client', ref: day.client_id },
          { kind: 'site', ref: day.site_id },
          { kind: 'department', ref: day.department_id },
        ],
      })
      const authorizer = await seedUser({
        id: fixtureId('CSOTAUTH', generatedStaffActors += 1),
        realm: 'staff',
        login: `cs-ot-authorizer-${generatedStaffActors}`,
        roles: [{ code: 'site_manager', permissions: [...allowedPermissions('site_manager')] }],
        scopes: [
          { kind: 'legal_entity', ref: day.legal_entity_id },
          { kind: 'client', ref: day.client_id },
          { kind: 'site', ref: day.site_id },
          { kind: 'department', ref: day.department_id },
        ],
      })
      const dispatcher = createClassificationTriggerDispatcher()
      for (const [sheetDate, contracts] of overtimeByDate) {
        for (const { person_id, contract_id } of contracts.values()) {
          const documentBytes = Buffer.from('%PDF-1.4 fixture approval')
          const request: CreateAuthorizationRequest & {
            document: CreateAuthorizationRequest['document'] & { bytes: Uint8Array }
          } = {
            body: {
              scope_kind: 'person_day',
              scope_ref: person_id,
              department_id: day.department_id,
              from_date: sheetDate,
              to_date: sheetDate,
              reason_code_id: reasonCodeId,
              requested_by: requester.id,
              note: 'تفويض عمل إضافي لبيانات تجهيزة اعتماد كشف الدوام',
            },
            document: {
              filename: 'fixture-overtime-authorization.pdf',
              content_type: 'application/pdf',
              byte_size: documentBytes.byteLength,
              bytes: documentBytes,
            },
            authorised_by: authorizer.id,
            idempotency_key: `complete-sheets-overtime-${contract_id}-${sheetDate}`,
          }
          const authorization = await createOvertimeAuthorizationService().create(request, {
            actorId: authorizer.id,
            actorRole: 'site_manager',
            realm: 'staff',
            requestId: `complete-sheets-overtime-${contract_id}-${sheetDate}`,
            legalEntityId: day.legal_entity_id,
          })
          await dispatcher.dispatch({
            kind: 'authorisation_change',
            authorisationId: authorization.id,
            scope: { kind: 'person_day', ref: person_id },
            fromDate: sheetDate,
            toDate: sheetDate,
          }, {
            actorId: authorizer.id,
            actorRole: 'site_manager',
            realm: 'staff',
            requestId: `complete-sheets-overtime-${contract_id}-${sheetDate}`,
            legalEntityId: day.legal_entity_id,
          })
        }
      }
      await drainClassificationRequests()
    }
  }

  for (const day of rows) {
    const isFinal = await withTransaction((tx) => isClientFinalAttendanceDay(tx, {
      legalEntityId: day.legal_entity_id,
      departmentId: day.department_id,
      date: day.sheet_date,
    }))
    // Once client approved, this fixture does not recheck, sign, or route the day again.
    if (isFinal) continue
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
