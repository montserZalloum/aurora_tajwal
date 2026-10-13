import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs, authStatePath } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { a2, a14, c1, t2, t16 } from '../../../../../../../tools/e2e/actions/index.js'
import type { ChainStationDraft } from '../../../../../../../tools/e2e/actions/a14.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b2') throw new HarnessError('CONFIGURATION', 'G57/G25/G30 chain run refuses a non-b2 database.')

const CLIENT = 'شركة مناجم الفوسفات الأردنية'
const SITE = 'الفوسفات — الشيدية'
const DEPARTMENT = 'قسم QA مشتق GX-B2'
const DEPARTMENT_EN = 'GX-B2 DERIVED July zero-attendance department'
const CLIENT_REP = 'gx-a-u171a3'
const DATES = ['2026-07-01', '2026-07-02', '2026-07-03', '2026-07-04', '2026-07-05'] as const
const JULY_06 = '2026-07-06'
const outputFile = path.join(config.runDir, 'data/gx-b2-chain-g57-g25-g30.json')
mkdirSync(path.dirname(outputFile), { recursive: true, mode: 0o700 })
let priorTimings: unknown[] = []
try {
  const prior = JSON.parse(readFileSync(outputFile, 'utf8')) as { timings?: unknown[] }
  if (Array.isArray(prior.timings)) priorTimings = prior.timings
} catch { /* this is the first run */ }

type Station = { code: string; label: string; kind: ChainStationDraft['kind']; required: boolean; mode: ChainStationDraft['mode']; sla: number | null; sequence: number }
type ChainRow = { id: string; idHash: string; scopeKind: string; validFrom: string; validTo: string | null; createdBy: string | null; stations: Station[] }
type PinRow = { instanceHash: string; chainHash: string; chainValidFrom: string; state: string; cycle: number; currentStation: string | null; currentStationSince: string | null; startedBy: string }

const report: Record<string, unknown> = {
  database: config.expectedDb,
  caseKeys: ['G57', 'G25', 'G30'],
  fixture: { label: 'DERIVED July zero-attendance department', client: 'CL-02', site: SITE, department: DEPARTMENT, dates: [...DATES] },
  startedAt: new Date().toISOString(),
  timings: priorTimings,
  g57: { saves: [], pinning: [], missingReason: null },
  g30: { clientApproval: null, freshReads: null },
}

function digest(value: string): string { return createHash('sha256').update(value).digest('hex').slice(0, 16) }
function writeReport(): void { writeFileSync(outputFile, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 }) }
function sql(name: string, text: string): string { return readonlyQuery(text, { name, config }).result.trim() }
function jsonResult<T>(name: string, text: string): T {
  const value = sql(name, text)
  if (!value) throw new HarnessError('CONFIGURATION', `Read-only SQL did not return ${name}.`)
  return JSON.parse(value) as T
}
function sqlText(value: string): string { return `'${value.replaceAll("'", "''")}'` }
function statusOf(value: unknown): number { return Number((value as { status?: number } | null)?.status ?? 0) }
function require2xx(value: unknown, label: string): number {
  const status = statusOf(value)
  if (status < 200 || status >= 300) throw new ProductError('API_NON_2XX', `${label} returned HTTP ${status}.`, { status })
  return status
}
function sqlDate(value: string): string { return `DATE '${value}'` }

function departmentInventory() {
  return jsonResult<{ exists: boolean; departments: number; activeContracts: number; attendanceRecords: number }>('gx-b2-derived-department-zero-attendance', `
    SELECT json_build_object(
      'exists', count(DISTINCT d.id) = 1,
      'departments', count(DISTINCT d.id),
      'activeContracts', count(DISTINCT ec.id) FILTER (WHERE ec.id IS NOT NULL AND ec.effective_from <= DATE '2026-07-31' AND (ec.effective_to IS NULL OR ec.effective_to >= DATE '2026-07-01')),
      'attendanceRecords', count(DISTINCT ar.id)
    )::text
    FROM site s JOIN client c ON c.id=s.client_id
    LEFT JOIN department d ON d.site_id=s.id AND d.name_ar=${sqlText(DEPARTMENT)}
    LEFT JOIN employment_contract ec ON ec.department_id=d.id
    LEFT JOIN attendance_record ar ON ar.department_id=d.id AND ar.entry_date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31'
    WHERE c.name_ar=${sqlText(CLIENT)} AND s.name_ar=${sqlText(SITE)}
  `)
}

function findChain(scopeKind: 'client' | 'department', validFrom: string): ChainRow {
  const scopePredicate = scopeKind === 'client'
    ? `ac.scope_ref=(SELECT id FROM client WHERE name_ar=${sqlText(CLIENT)})`
    : `ac.scope_ref=(SELECT d.id FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id WHERE c.name_ar=${sqlText(CLIENT)} AND s.name_ar=${sqlText(SITE)} AND d.name_ar=${sqlText(DEPARTMENT)})`
  return jsonResult<ChainRow>(`gx-b2-chain-${scopeKind}-${validFrom}`, `
    SELECT json_build_object(
      'id', ac.id,
      'idHash', substr(md5(ac.id),1,16),
      'scopeKind', ac.scope_kind,
      'validFrom', to_char(ac.valid_from,'YYYY-MM-DD'),
      'validTo', to_char(ac.valid_to,'YYYY-MM-DD'),
      'createdBy', creator.login,
      'stations', (SELECT json_agg(json_build_object(
          'code', r.code, 'label', r.name_ar, 'kind', st.station_kind, 'required', st.required,
          'mode', CASE WHEN st.allows_dual THEN 'dual' WHEN st.rotating THEN 'rotating' ELSE 'single' END,
          'sla', st.turnaround_sla_hours, 'sequence', st.sequence
        ) ORDER BY st.sequence)
        FROM approval_station st JOIN role r ON r.id=st.role_id WHERE st.chain_id=ac.id)
    )::text
    FROM approval_chain ac LEFT JOIN user_account creator ON creator.id=ac.created_by
    WHERE ac.scope_kind=${sqlText(scopeKind)} AND ${scopePredicate} AND ac.valid_from=${sqlDate(validFrom)}
    ORDER BY ac.created_at DESC, ac.id LIMIT 1
  `)
}

function effectiveClientChain(date: string): ChainRow {
  return jsonResult<ChainRow>(`gx-b2-client-chain-effective-${date}`, `
    SELECT json_build_object(
      'id', ac.id, 'idHash', substr(md5(ac.id),1,16), 'scopeKind', ac.scope_kind,
      'validFrom', to_char(ac.valid_from,'YYYY-MM-DD'), 'validTo', to_char(ac.valid_to,'YYYY-MM-DD'),
      'createdBy', creator.login,
      'stations', (SELECT json_agg(json_build_object('code',r.code,'label',r.name_ar,'kind',st.station_kind,'required',st.required,
        'mode',CASE WHEN st.allows_dual THEN 'dual' WHEN st.rotating THEN 'rotating' ELSE 'single' END,
        'sla',st.turnaround_sla_hours,'sequence',st.sequence) ORDER BY st.sequence)
        FROM approval_station st JOIN role r ON r.id=st.role_id WHERE st.chain_id=ac.id)
    )::text
    FROM approval_chain ac LEFT JOIN user_account creator ON creator.id=ac.created_by
    WHERE ac.scope_kind='client' AND ac.scope_ref=(SELECT id FROM client WHERE name_ar=${sqlText(CLIENT)})
      AND ac.valid_from<=${sqlDate(date)} AND (ac.valid_to IS NULL OR ac.valid_to>=${sqlDate(date)})
    ORDER BY ac.valid_from DESC, ac.created_at DESC LIMIT 1
  `)
}

function pinSnapshot(date: string): PinRow {
  return jsonResult<PinRow>(`gx-b2-instance-pin-${date}`, `
    SELECT json_build_object(
      'instanceHash', substr(md5(ai.id),1,16), 'chainHash', substr(md5(ai.chain_id),1,16),
      'chainValidFrom', to_char(ac.valid_from,'YYYY-MM-DD'), 'state', ai.state, 'cycle', ai.cycle,
      'currentStation', station_role.code, 'currentStationSince', ai.current_station_since,
      'startedBy', starter.login
    )::text
    FROM department d JOIN site s ON s.id=d.site_id JOIN daily_sheet ds ON ds.department_id=d.id
      JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
      JOIN approval_chain ac ON ac.id=ai.chain_id
      LEFT JOIN approval_station current_station ON current_station.id=ai.current_station_id
      LEFT JOIN role station_role ON station_role.id=current_station.role_id
      JOIN user_account starter ON starter.id=ai.started_by
    WHERE s.name_ar=${sqlText(SITE)} AND d.name_ar=${sqlText(DEPARTMENT)} AND ds.sheet_date=${sqlDate(date)}
    ORDER BY ai.cycle DESC LIMIT 1
  `)
}

function forkAudit(newId: string) {
  return jsonResult<{ count: number; events: Array<{ at: string; actor: string | null; action: string; reason: string | null; before: unknown; after: unknown; entityHash: string }> }>(
    'gx-b2-fork-audit-readback', `
      SELECT json_build_object(
        'count', count(*),
        'events', coalesce(json_agg(json_build_object(
          'at', e.at, 'actor', ua.login, 'action', e.action, 'reason', e.reason,
          'before', e.before, 'after', e.after, 'entityHash', substr(md5(e.entity_id),1,16)
        ) ORDER BY e.at), '[]'::json)
      )::text
      FROM audit_event e LEFT JOIN user_account ua ON ua.id=e.actor_id
      WHERE e.entity_type='approval_chain' AND e.action='create'
        AND e.entity_id=${sqlText(newId)}
    `,
  )
}

function chainDiff(before: Station[], after: Station[]) {
  const beforeByCode = new Map(before.map(station => [station.code, station]))
  const afterByCode = new Map(after.map(station => [station.code, station]))
  const codes = [...new Set([...before.map(station => station.code), ...after.map(station => station.code)])]
  return {
    orderChanged: before.map(station => station.code).join(',') !== after.map(station => station.code).join(','),
    requiredChanges: codes.flatMap(code => {
      const left = beforeByCode.get(code)
      const right = afterByCode.get(code)
      return left && right && left.required !== right.required
        ? [{ code, before: left.required, after: right.required }]
        : []
    }),
    added: codes.filter(code => !beforeByCode.has(code)),
    removed: codes.filter(code => !afterByCode.has(code)),
  }
}

function verifyForkReadback(chain: ChainRow, audit: ReturnType<typeof forkAudit>, label: string): void {
  if (chain.createdBy !== 'U-140') {
    throw new ProductError('UI_FEEDBACK_MISMATCH', `${label} was not created by the owning project manager.`)
  }
  if (audit.count !== 1 || audit.events.length !== 1 || audit.events[0]?.actor !== 'U-140' || !audit.events[0]?.reason?.trim()) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', `${label} did not produce exactly one attributed audit event with a reason.`)
  }
}

function hasClientChain(validFrom: string): boolean {
  return sql(`gx-b2-client-chain-exists-${validFrom}`, `SELECT count(*) FROM approval_chain ac WHERE ac.scope_kind='client' AND ac.scope_ref=(SELECT id FROM client WHERE name_ar=${sqlText(CLIENT)}) AND ac.valid_from=${sqlDate(validFrom)}`) === '1'
}

function pinForDate(date: string): boolean {
  return sql(`gx-b2-instance-exists-${date}`, `SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id JOIN department d ON d.id=ds.department_id JOIN site s ON s.id=d.site_id WHERE s.name_ar=${sqlText(SITE)} AND d.name_ar=${sqlText(DEPARTMENT)} AND ds.sheet_date=${sqlDate(date)} AND ai.cycle=1`) === '1'
}

function trimError(error: unknown) {
  if (error instanceof ProductError) return { class: 'product', kind: error.kind, status: error.status ?? null }
  if (error instanceof HarnessError) return { class: 'harness', kind: error.kind }
  return { class: 'uncertain', kind: error instanceof Error ? error.name : 'unknown' }
}

async function main(): Promise<void> {
  const browser = await launchBrowser(config)
  const contexts: Array<{ user: string; context: Awaited<ReturnType<typeof createContext>> }> = []
  const openAs = async (user: string, realm: 'staff' | 'external' = 'staff') => {
    const context = await createContext(browser, { config, userId: user })
    contexts.push({ user, context })
    return loginAs(context, user, config, realm)
  }
  try {
    const departmentBefore = departmentInventory()
    if (departmentBefore.departments === 0) {
      const ownerPage = await openAs('U-140')
      const created = await a2.createDepartment(ownerPage, {
        site: SITE, nameAr: DEPARTMENT, nameEn: DEPARTMENT_EN, openedOn: DATES[0],
      }, { config, evidence: 'shot', evidenceKey: 'gx-b2-derived-july-department-created' })
      require2xx(created, 'A-2 derived department creation')
      ;(report.fixture as Record<string, unknown>).createdBy = 'U-140/project_manager'
      ;(report.fixture as Record<string, unknown>).createStatus = statusOf(created)
    } else if (departmentBefore.departments !== 1) {
      throw new HarnessError('CONFIGURATION', 'The derived July department label is not unique in the b2 clone.')
    }
    const departmentAfter = departmentInventory()
    if (!departmentAfter.exists || departmentAfter.activeContracts !== 0 || departmentAfter.attendanceRecords !== 0) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'The derived department must remain a legitimate zero-contract, zero-attendance July fixture.')
    }
    ;(report.fixture as Record<string, unknown>).initialReadback = departmentAfter
    writeReport()

    const originalChain = effectiveClientChain(DATES[0])
    if (originalChain.stations.map(station => station.code).join(',') !== 'site_supervisor,department_head,hr,external_client_rep') {
      throw new HarnessError('CONFIGURATION', 'The original CL-02 July routing does not match the verified source order.')
    }
    const departmentHead = originalChain.stations.find(station => station.code === 'department_head')!
    const siteSupervisor = originalChain.stations.find(station => station.code === 'site_supervisor')!
    const hr = originalChain.stations.find(station => station.code === 'hr')!
    const clientRep = originalChain.stations.find(station => station.code === 'external_client_rep')!

    const preparerPage = await openAs('U-121')
    const d1: t2.DailySheetScope = { date: DATES[0], site: SITE, department: DEPARTMENT }
    let ready1Ms: number | null = null
    let ready1At: string | null = null
    let sign1Ms: number | null = null
    let sign1At: string | null = null
    if (!pinForDate(DATES[0])) {
      ready1At = new Date().toISOString()
      const r1start = performance.now()
      const ready1 = await t2.readDailySheetReadiness(preparerPage, { ...d1, allowEmpty: true }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g25-july01-readiness' })
      ready1Ms = performance.now() - r1start
      if (!ready1.ready || ready1.blockers.length || ready1.panelBlockerCount) {
        throw new ProductError('UI_FEEDBACK_MISMATCH', 'The zero-attendance July 1 derived sheet was not ready to sign.')
      }
      sign1At = new Date().toISOString()
      const signStart = performance.now()
      const sent1 = await t2.signAndSend(preparerPage, { ...d1, route: [departmentHead.label], allowEmpty: true }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g25-july01-signed-original-chain' })
      sign1Ms = performance.now() - signStart
      require2xx(sent1, 'T-2 July 1 sign/send')
    }
    const pinnedInitial = pinSnapshot(DATES[0])
    if (pinnedInitial.state !== 'at_station' || pinnedInitial.currentStation !== 'department_head' || pinnedInitial.chainHash !== originalChain.idHash) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'July 1 did not enter the original chain at department_head before the dated forks.')
    }
    ;(report.g57 as Record<string, unknown>).pinning = [{ checkpoint: 'before-forks', date: DATES[0], ...pinnedInitial, signTimingRecovered: sign1Ms === null ? 'already-signed-before-resume' : { startedAt: sign1At, wallMs: Number(sign1Ms.toFixed(2)) } }]
    ;(report.g57 as Record<string, unknown>).day1Readiness = ready1Ms === null ? 'existing in-flight sheet' : { startedAt: ready1At, wallMs: Number(ready1Ms.toFixed(2)) }
    writeReport()

    const ownerPage = contexts.find(entry => entry.user === 'U-140')
      ? contexts.find(entry => entry.user === 'U-140')!.context.pages()[0]!
      : await openAs('U-140')
    const topo = originalChain.stations
    const fork1 = hasClientChain(DATES[1]) ? null : await a14.forkWithChange(ownerPage, {
      client: CLIENT, sourceValidFrom: DATES[0], station: departmentHead.label, valid_from: DATES[1],
      reason: 'تحقق GX-B2: جعل محطة مدير القسم اختيارية بتاريخ سريان 02/07/2026', change: { required: false },
    }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g57-fork-optional-department-head' })
    if (fork1) require2xx(fork1, 'A-14 optional-station fork')
    const fork1Chain = findChain('client', DATES[1])
    const fork1Audit = forkAudit(fork1Chain.id)
    verifyForkReadback(fork1Chain, fork1Audit, 'July 2 optional-station fork')
    const pinnedAfterFork1 = pinSnapshot(DATES[0])
    const fork1Result = {
      actionStatus: fork1 ? statusOf(fork1) : 200, actionPerformedThisRun: Boolean(fork1), validFrom: DATES[1],
      before: topo.map(({ code, kind, required, sequence }) => ({ code, kind, required, sequence })),
      after: fork1Chain.stations.map(({ code, kind, required, sequence }) => ({ code, kind, required, sequence })),
      beforeOrder: topo.map(({ code }) => code), afterOrder: fork1Chain.stations.map(({ code }) => code),
      diff: chainDiff(topo, fork1Chain.stations),
      audit: fork1Audit, createdBy: fork1Chain.createdBy,
      inFlightPinned: pinnedAfterFork1.chainHash === pinnedInitial.chainHash && pinnedAfterFork1.currentStation === pinnedInitial.currentStation && pinnedAfterFork1.currentStationSince === pinnedInitial.currentStationSince,
    }
    ;(report.g57 as Record<string, unknown>).saves = [fork1Result]
    ;(report.g57 as Record<string, unknown>).pinning = [{ checkpoint: 'before-forks', date: DATES[0], ...pinnedInitial }, { checkpoint: 'after-fork-1', date: DATES[0], ...pinnedAfterFork1 }]
    writeReport()

    const d2: t2.DailySheetScope = { date: DATES[1], site: SITE, department: DEPARTMENT }
    if (!pinForDate(DATES[1])) {
      const r2startAt = new Date().toISOString()
      const r2start = performance.now()
      const ready2 = await t2.readDailySheetReadiness(preparerPage, { ...d2, allowEmpty: true }, { config })
      const ready2Ms = performance.now() - r2start
      if (!ready2.ready || ready2.blockers.length || ready2.panelBlockerCount) throw new ProductError('UI_FEEDBACK_MISMATCH', 'The zero-attendance July 2 sheet was not ready to sign.')
      const sign2startAt = new Date().toISOString()
      const sign2start = performance.now()
      const sent2 = await t2.signAndSend(preparerPage, { ...d2, route: [hr.label], allowEmpty: true }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g57-july02-new-optional-chain' })
      const sign2Ms = performance.now() - sign2start
      require2xx(sent2, 'T-2 July 2 sign/send')
      ;(report.timings as unknown[]).push({ date: DATES[1], departmentAlias: 'DERIVED-GX-B2', readiness: { startedAt: r2startAt, wallMs: Number(ready2Ms.toFixed(2)), ready: ready2.ready, blockers: ready2.blockers.length }, sign: { startedAt: sign2startAt, wallMs: Number(sign2Ms.toFixed(2)), status: statusOf(sent2) } })
    }
    const pin2 = pinSnapshot(DATES[1])
    if (pin2.chainHash !== fork1Chain.idHash) throw new ProductError('UI_FEEDBACK_MISMATCH', 'The fresh July 2 sheet did not resolve to the optional-station chain version.')
    ;(report.g57 as Record<string, unknown>).freshSheetAfterFork1 = { date: DATES[1], ...pin2 }
    writeReport()

    const beforeHr = pinSnapshot(DATES[1])
    let hrApprove: unknown = null
    if (beforeHr.currentStation === 'hr') {
      const hrPage = await openAs('U-133')
      hrApprove = await t16.approve(hrPage, { date: DATES[1], site: SITE, department: DEPARTMENT, client: CLIENT, route: 'final' }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g30-hr-approval-july02' })
      require2xx(hrApprove, 'T-16 July 2 HR approval')
    } else if (beforeHr.currentStation !== 'external_client_rep') {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'The July 2 derived sheet was not waiting at HR or the linked client station for G30.')
    }
    const afterHr = pinSnapshot(DATES[1])
    if (afterHr.currentStation !== 'external_client_rep') throw new ProductError('UI_FEEDBACK_MISMATCH', 'The July 2 HR approval did not route the derived sheet to the client representative.')
    ;(report.g30 as Record<string, unknown>).hrApproval = { status: hrApprove === null ? 'already-routed-on-resume' : statusOf(hrApprove), before: beforeHr, after: afterHr }
    writeReport()

    const invitedPassword = process.env.INVITED_USER_PASSWORD ?? ''
    if (invitedPassword.length < 12) throw new HarnessError('CONFIGURATION', 'The invited client representative password was not supplied through the private QA environment helper.')
    const priorPassword = process.env.SEED_DEFAULT_PASSWORD
    process.env.SEED_DEFAULT_PASSWORD = invitedPassword
    let clientPage
    try { clientPage = await openAs(CLIENT_REP, 'external') }
    finally { if (priorPassword === undefined) delete process.env.SEED_DEFAULT_PASSWORD; else process.env.SEED_DEFAULT_PASSWORD = priorPassword }

    const c1ListBefore = await c1.readClientSheets(clientPage, { date: DATES[1], department: DEPARTMENT }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g30-client-pending-july02' })
    const july2Label = DATES[1].split('-').reverse().join('/')
    const pendingRow = c1ListBefore.rows.find(row => row.text.includes(july2Label))
    ;(report.g30 as Record<string, unknown>).pendingBeforeApproval = {
      count: c1ListBefore.count,
      expectedDateLabel: july2Label,
      matchingRows: c1ListBefore.rows.filter(row => row.text.includes(july2Label)).map(row => ({ keyHash: digest(row.key), hasApprove: row.hasApprove, hasReject: row.hasReject })),
    }
    writeReport()
    if (!pendingRow || !pendingRow.hasApprove) throw new ProductError('UI_FEEDBACK_MISMATCH', 'The linked client representative did not see the July 2 pending sheet with its approve action.')
    const approvalStartedAt = new Date().toISOString()
    const approvalStart = performance.now()
    const clientApproval = await c1.approveSheet(clientPage, { date: DATES[1], department: DEPARTMENT, route: 'final' }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g30-client-approve-july02' })
    const clientApprovalMs = performance.now() - approvalStart
    require2xx(clientApproval, 'C-1 external client approval')
    const inPlace = await c1.assertCompletedInPlace(clientPage, {
      date: DATES[1], department: DEPARTMENT,
      expectedPageUrl: clientApproval.pageUrlBeforeMutation,
      expectedDocumentTimeOrigin: clientApproval.documentTimeOriginBeforeMutation,
    }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g30-completed-in-place-no-controls' })
    const c1CapturedAt = new Date().toISOString()
    const c1Fresh = await c1.readClientSheets(clientPage, { date: DATES[1], department: DEPARTMENT }, { config })
    const c1FreshAt = new Date().toISOString()
    const c2Fresh = await c1.readClientSheets(clientPage, { month: '2026-07', department: DEPARTMENT }, { config })
    const c2FreshAt = new Date().toISOString()
    const c1Completed = c1Fresh.rows.find(row => row.text.includes(july2Label))
    const c2Completed = c2Fresh.rows.find(row => row.text.includes(july2Label))
    const isCompleted = (row: typeof c1Completed) => Boolean(row?.text.includes('مكتمل') && !row.hasApprove && !row.hasReject)
    if (!isCompleted(c1Completed) || !isCompleted(c2Completed)) throw new ProductError('UI_FEEDBACK_MISMATCH', 'C-1/C-2 did not show the just-approved July 2 sheet as completed without decision controls.')
    const clientEvidence = {
      response: { status: statusOf(clientApproval), startedAt: approvalStartedAt, wallMs: Number(clientApprovalMs.toFixed(2)) },
      inPlace: { ...inPlace, sheetKey: `sha256:${digest(inPlace.sheetKey)}`, capturedAt: c1CapturedAt },
      c1Fresh: { capturedAt: c1FreshAt, count: c1Fresh.count, sheetKey: `sha256:${digest(c1Completed!.key)}`, completed: true, hasApprove: c1Completed!.hasApprove, hasReject: c1Completed!.hasReject },
      c2Fresh: { capturedAt: c2FreshAt, count: c2Fresh.count, sheetKey: `sha256:${digest(c2Completed!.key)}`, completed: true, hasApprove: c2Completed!.hasApprove, hasReject: c2Completed!.hasReject },
    }
    ;(report.g30 as Record<string, unknown>).clientApproval = clientEvidence
    ;(report.g30 as Record<string, unknown>).freshReads = { c1Date: DATES[1], c2Month: '2026-07', c1CapturedAt: c1FreshAt, c2CapturedAt: c2FreshAt, c1Completed: true, c1HasApprove: c1Completed!.hasApprove, c1HasReject: c1Completed!.hasReject, c2Completed: true, c2HasApprove: c2Completed!.hasApprove, c2HasReject: c2Completed!.hasReject }
    writeReport()

    const order = [siteSupervisor.label, hr.label, departmentHead.label, clientRep.label]
    const fork2 = hasClientChain(DATES[2]) ? null : await a14.forkWithChange(ownerPage, {
      client: CLIENT, sourceValidFrom: DATES[1], valid_from: DATES[2], stationOrder: order,
      reason: 'تحقق GX-B2: تقديم الموارد البشرية وإعادة ترتيب المحطات بتاريخ 03/07/2026',
    }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g57-fork-reorder-intermediate-stations' })
    if (fork2) require2xx(fork2, 'A-14 station-reorder fork')
    const fork2Chain = findChain('client', DATES[2])
    const fork2Audit = forkAudit(fork2Chain.id)
    verifyForkReadback(fork2Chain, fork2Audit, 'July 3 station-reorder fork')
    const pinnedAfterFork2 = pinSnapshot(DATES[0])
    const fork2Result = {
      actionStatus: fork2 ? statusOf(fork2) : 200, actionPerformedThisRun: Boolean(fork2), validFrom: DATES[2],
      before: fork1Chain.stations.map(({ code, kind, required, sequence }) => ({ code, kind, required, sequence })),
      after: fork2Chain.stations.map(({ code, kind, required, sequence }) => ({ code, kind, required, sequence })),
      beforeOrder: fork1Chain.stations.map(({ code }) => code), afterOrder: fork2Chain.stations.map(({ code }) => code),
      diff: chainDiff(fork1Chain.stations, fork2Chain.stations),
      audit: fork2Audit, createdBy: fork2Chain.createdBy,
      inFlightPinned: pinnedAfterFork2.chainHash === pinnedInitial.chainHash && pinnedAfterFork2.currentStation === pinnedInitial.currentStation && pinnedAfterFork2.currentStationSince === pinnedInitial.currentStationSince,
    }
    ;(report.g57 as Record<string, unknown>).saves = [fork1Result, fork2Result]
    ;(report.g57 as Record<string, unknown>).pinning = [{ checkpoint: 'before-forks', date: DATES[0], ...pinnedInitial }, { checkpoint: 'after-fork-1', date: DATES[0], ...pinnedAfterFork1 }, { checkpoint: 'after-fork-2', date: DATES[0], ...pinnedAfterFork2 }]
    writeReport()

    const noReason = await a14.probeForkWithoutReason(ownerPage, { client: CLIENT, sourceValidFrom: DATES[2], valid_from: '2027-01-01' }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g57-missing-reason-ui-and-api-refusal' })
    ;(report.g57 as Record<string, unknown>).missingReason = { uiSaveDisabled: noReason.uiSaveDisabled, apiStatus: noReason.directStatus, apiCode: noReason.directCode, reasonField: noReason.directField, refused: noReason.directStatus === 422 && noReason.directCode === 'ValidationFailed' && noReason.directField.includes('reason') }
    writeReport()

    const restore = hasClientChain(DATES[3]) ? null : await a14.forkWithChange(ownerPage, {
      client: CLIENT, sourceValidFrom: DATES[2], valid_from: DATES[3], stationOrder: topo.map(station => station.label),
      reason: 'تحقق GX-B2: استعادة ترتيب الموارد البشرية الإلزامي بتاريخ 04/07/2026',
    }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g57-restore-original-required-hr-route' })
    if (restore) require2xx(restore, 'A-14 original-order restoration fork')
    const restoreChain = findChain('client', DATES[3])
    const restoreAudit = forkAudit(restoreChain.id)
    verifyForkReadback(restoreChain, restoreAudit, 'July 4 original-order control fork')
    const restoredTopo = restoreChain.stations.map(({ code, required }, index) => ({ code, required, sequence: index + 1 }))
    const expectedTopo = topo.map(({ code, required }, index) => ({ code, required, sequence: index + 1 }))
    const restoreResult = { actionStatus: restore ? statusOf(restore) : 200, actionPerformedThisRun: Boolean(restore), validFrom: DATES[3], before: fork2Chain.stations.map(({ code, kind, required, sequence }) => ({ code, kind, required, sequence })), after: restoreChain.stations.map(({ code, kind, required, sequence }) => ({ code, kind, required, sequence })), beforeOrder: fork2Chain.stations.map(({ code }) => code), afterOrder: restoreChain.stations.map(({ code }) => code), diff: chainDiff(fork2Chain.stations, restoreChain.stations), audit: restoreAudit, createdBy: restoreChain.createdBy, restoredOriginalOrder: JSON.stringify(restoredTopo.map(item => item.code)) === JSON.stringify(expectedTopo.map(item => item.code)), requiredHr: Boolean(restoreChain.stations.find(item => item.code === 'hr')?.required), intermediateDepartmentHeadOptional: !Boolean(restoreChain.stations.find(item => item.code === 'department_head')?.required) }
    ;(report.g57 as Record<string, unknown>).saves = [fork1Result, fork2Result, restoreResult]
    writeReport()

    const d3: t2.DailySheetScope = { date: DATES[2], site: SITE, department: DEPARTMENT }
    if (!pinForDate(DATES[2])) {
      const r3startAt = new Date().toISOString()
      const r3start = performance.now()
      const ready3 = await t2.readDailySheetReadiness(preparerPage, { ...d3, allowEmpty: true }, { config })
      const ready3Ms = performance.now() - r3start
      if (!ready3.ready || ready3.blockers.length || ready3.panelBlockerCount) throw new ProductError('UI_FEEDBACK_MISMATCH', 'The zero-attendance July 3 sheet was not ready to sign.')
      const sign3startAt = new Date().toISOString()
      const sign3start = performance.now()
      const sent3 = await t2.signAndSend(preparerPage, { ...d3, route: [hr.label], allowEmpty: true }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g57-july03-reordered-chain' })
      const sign3Ms = performance.now() - sign3start
      require2xx(sent3, 'T-2 July 3 sign/send')
      ;(report.timings as unknown[]).push({ date: DATES[2], departmentAlias: 'DERIVED-GX-B2', readiness: { startedAt: r3startAt, wallMs: Number(ready3Ms.toFixed(2)), ready: ready3.ready, blockers: ready3.blockers.length }, sign: { startedAt: sign3startAt, wallMs: Number(sign3Ms.toFixed(2)), status: statusOf(sent3) } })
    }
    const pin3 = pinSnapshot(DATES[2])
    if (pin3.chainHash !== fork2Chain.idHash) throw new ProductError('UI_FEEDBACK_MISMATCH', 'The fresh July 3 sheet did not resolve to the reordered chain version.')
    ;(report.g57 as Record<string, unknown>).freshSheetAfterFork2 = { date: DATES[2], ...pin3 }
    writeReport()

    const d4: t2.DailySheetScope = { date: DATES[3], site: SITE, department: DEPARTMENT }
    if (!pinForDate(DATES[3])) {
      const r4startAt = new Date().toISOString()
      const r4start = performance.now()
      const ready4 = await t2.readDailySheetReadiness(preparerPage, { ...d4, allowEmpty: true }, { config })
      const ready4Ms = performance.now() - r4start
      if (!ready4.ready || ready4.blockers.length || ready4.panelBlockerCount) throw new ProductError('UI_FEEDBACK_MISMATCH', 'The zero-attendance July 4 sheet was not ready to sign.')
      const sign4startAt = new Date().toISOString()
      const sign4start = performance.now()
      const sent4 = await t2.signAndSend(preparerPage, { ...d4, route: [departmentHead.label], allowEmpty: true }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g25-july04-required-hr-restored' })
      const sign4Ms = performance.now() - sign4start
      require2xx(sent4, 'T-2 July 4 sign/send')
      ;(report.timings as unknown[]).push({ date: DATES[3], departmentAlias: 'DERIVED-GX-B2', readiness: { startedAt: r4startAt, wallMs: Number(ready4Ms.toFixed(2)), ready: ready4.ready, blockers: ready4.blockers.length }, sign: { startedAt: sign4startAt, wallMs: Number(sign4Ms.toFixed(2)), status: statusOf(sent4) } })
    }
    const pin4 = pinSnapshot(DATES[3])
    if (pin4.chainHash !== restoreChain.idHash) throw new ProductError('UI_FEEDBACK_MISMATCH', 'The fresh July 4 sheet did not resolve to the restored required-HR chain version.')
    writeReport()

    const finalRestore = hasClientChain(DATES[4]) ? null : await a14.forkWithChange(ownerPage, {
      client: CLIENT, sourceValidFrom: DATES[3], valid_from: DATES[4], station: departmentHead.label,
      stationOrder: topo.map(station => station.label),
      reason: 'تحقق GX-B2: استعادة ترتيب المحطات واشتراط مدير القسم اعتباراً من 05/07/2026',
      change: { required: true },
    }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g57-final-required-route-restoration' })
    if (finalRestore) require2xx(finalRestore, 'A-14 required original-route restoration')
    const finalRestoreChain = findChain('client', DATES[4])
    const finalRestoreAudit = forkAudit(finalRestoreChain.id)
    verifyForkReadback(finalRestoreChain, finalRestoreAudit, 'July 5 required-route restoration')
    const finalRestoreResult = {
      actionStatus: finalRestore ? statusOf(finalRestore) : 200, actionPerformedThisRun: Boolean(finalRestore), validFrom: DATES[4],
      before: restoreChain.stations.map(({ code, kind, required, sequence }) => ({ code, kind, required, sequence })),
      after: finalRestoreChain.stations.map(({ code, kind, required, sequence }) => ({ code, kind, required, sequence })),
      beforeOrder: restoreChain.stations.map(({ code }) => code), afterOrder: finalRestoreChain.stations.map(({ code }) => code),
      diff: chainDiff(restoreChain.stations, finalRestoreChain.stations), audit: finalRestoreAudit,
      createdBy: finalRestoreChain.createdBy,
      restoredRequiredOriginalRoute: JSON.stringify(finalRestoreChain.stations.map(item => item.code)) === JSON.stringify(topo.map(item => item.code))
        && finalRestoreChain.stations.every(item => item.required),
    }
    ;(report.g57 as Record<string, unknown>).saves = [fork1Result, fork2Result, restoreResult, finalRestoreResult]
    ;(report.g57 as Record<string, unknown>).finalRoutingRestore = { date: DATES[4], chainHash: finalRestoreChain.idHash, stationCodes: finalRestoreChain.stations.map(({ code, required }) => ({ code, required })) }
    writeReport()

    const d5: t2.DailySheetScope = { date: DATES[4], site: SITE, department: DEPARTMENT }
    if (!pinForDate(DATES[4])) {
      const r5startAt = new Date().toISOString()
      const r5start = performance.now()
      const ready5 = await t2.readDailySheetReadiness(preparerPage, { ...d5, allowEmpty: true }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g25-july05-readiness' })
      const ready5Ms = performance.now() - r5start
      if (!ready5.ready || ready5.blockers.length || ready5.panelBlockerCount) throw new ProductError('UI_FEEDBACK_MISMATCH', 'The zero-attendance July 5 sheet was not ready to sign.')
      const sign5startAt = new Date().toISOString()
      const sign5start = performance.now()
      const sent5 = await t2.signAndSend(preparerPage, { ...d5, route: [departmentHead.label], allowEmpty: true }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g25-july05-readiness-and-sign' })
      const sign5Ms = performance.now() - sign5start
      require2xx(sent5, 'T-2 July 5 sign/send')
      ;(report.timings as unknown[]).push({ date: DATES[4], departmentAlias: 'DERIVED-GX-B2', readiness: { startedAt: r5startAt, wallMs: Number(ready5Ms.toFixed(2)), ready: ready5.ready, blockers: ready5.blockers.length }, sign: { startedAt: sign5startAt, wallMs: Number(sign5Ms.toFixed(2)), status: statusOf(sent5) } })
    }
    const pin5 = pinSnapshot(DATES[4])
    if (pin5.chainHash !== finalRestoreChain.idHash || pin5.currentStation !== 'department_head') throw new ProductError('UI_FEEDBACK_MISMATCH', 'The fresh July 5 sheet did not follow the restored original required routing.')
    writeReport()

    const d6: t2.DailySheetScope = { date: JULY_06, site: SITE, department: DEPARTMENT }
    const r6startAt = new Date().toISOString()
    const r6start = performance.now()
      const ready6 = await t2.readDailySheetReadiness(preparerPage, { ...d6, allowEmpty: true }, { config })
    const ready6Ms = performance.now() - r6start
    if (!ready6.ready || ready6.blockers.length || ready6.panelBlockerCount) throw new ProductError('UI_FEEDBACK_MISMATCH', 'The zero-attendance July 6 sheet was not ready to sign.')
    const sign6startAt = new Date().toISOString()
    const sign6start = performance.now()
    const sent6 = await t2.signAndSend(preparerPage, { ...d6, route: [departmentHead.label], allowEmpty: true }, { config, evidence: 'shot', evidenceKey: 'gx-b2-g25-july06-readiness-and-sign' })
    const sign6Ms = performance.now() - sign6start
    require2xx(sent6, 'T-2 July 6 sign/send')
    const pin6 = pinSnapshot(JULY_06)
    if (pin6.chainHash !== finalRestoreChain.idHash || pin6.currentStation !== 'department_head') throw new ProductError('UI_FEEDBACK_MISMATCH', 'The fresh July 6 sheet did not resolve to the restored required chain at department-head routing.')
    ;(report.timings as unknown[]).push({ date: JULY_06, departmentAlias: 'DERIVED-GX-B2', readiness: { startedAt: r6startAt, wallMs: Number(ready6Ms.toFixed(2)), ready: ready6.ready, blockers: ready6.blockers.length }, sign: { startedAt: sign6startAt, wallMs: Number(sign6Ms.toFixed(2)), status: statusOf(sent6) } })
    writeReport()

    const final = {
      g57: {
        saves: (report.g57 as Record<string, unknown>).saves,
        missingReason: (report.g57 as Record<string, unknown>).missingReason,
        pinning: (report.g57 as Record<string, unknown>).pinning,
      },
      g25: report.timings,
      g30: report.g30,
    }
    ;(report as Record<string, unknown>).final = final
    ;(report as Record<string, unknown>).finishedAt = new Date().toISOString()
    writeReport()
    process.stdout.write(`${JSON.stringify(final, null, 2)}\n`)
  } finally {
    for (const item of contexts.reverse()) {
      await closeContext(item.context).catch(() => undefined)
      try { unlinkSync(authStatePath(item.user, config)) } catch { /* private auth state may not have been created */ }
    }
    await browser.close()
  }
}

try {
  await main()
} catch (error) {
  ;(report as Record<string, unknown>).failure = trimError(error)
  ;(report as Record<string, unknown>).failedAt = new Date().toISOString()
  writeReport()
  process.stderr.write(`${JSON.stringify(trimError(error))}\n`)
  process.exitCode = 1
}
