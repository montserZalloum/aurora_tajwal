import { createRequire } from 'node:module'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { executePsql } from '../../../../../../../tools/e2e/db.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { a15, e3, e4, e7, r5, t1, t5 } from '../../../../../../../tools/e2e/actions/index.js'
import { createTypedDerivedAttendance } from './scopeux-fixture-helpers.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b2') throw new HarnessError('CONFIGURATION', 'G-16/G-03 fixture setup requires tajwal_qa_gx_b2.')
const runDir = config.runDir
const priorResultPath = path.join(runDir, 'data/scopeux-derived-fixture-setup.json')
const priorResult = existsSync(priorResultPath) ? JSON.parse(readFileSync(priorResultPath, 'utf8')) as Record<string, any> : {}
const site = 'الفوسفات — الشيدية'
const department = 'قسم QA مشتق GX-B2'
const date = '2026-07-07'
const deviceSerial = 'GX-B2-QA-D01-DEVICE'
const badge = 'GX-B2-QA-D01'
const deviceName = 'QA GX-B2 Derived Device'
const importFileName = 'scopeux-derived-d01.xlsx'
const pair = JSON.parse(readFileSync(path.join(runDir, 'data/scopeux-source-pair.json'), 'utf8')) as {
  entryDate: string; inAt: string; outAt: string; durationSeconds: number; sourceEventsPresent: boolean
}
if (!pair.sourceEventsPresent || pair.entryDate !== date || pair.inAt !== '06:02:00' || pair.outAt !== '12:18:00' || pair.durationSeconds !== 22_560) {
  throw new HarnessError('CONFIGURATION', 'The selected authentic July control pair is not the verified short 06:02–12:18 pair.')
}

const require = createRequire(path.join(config.worktree, 'api/package.json'))
const xlsx = require('xlsx') as { utils: { book_new(): unknown; aoa_to_sheet(rows: string[][]): unknown; book_append_sheet(book: unknown, sheet: unknown, name: string): void }; write(book: unknown, options: Record<string, unknown>): Buffer }
const browser = await launchBrowser(config)
const contexts: Array<{ user: string; context: Awaited<ReturnType<typeof createContext>> }> = []
const results: Record<string, unknown> = {
  case: 'DERIVED July dual-access attendance fixture setup',
  date,
  site,
  department,
  sourceClockPair: { entryDate: pair.entryDate, inAt: pair.inAt, outAt: pair.outAt, durationSeconds: pair.durationSeconds, sourceEventsPresent: true, copiedWithoutClockChanges: true },
  privacy: { rawPersonIds: false, jobNumbers: false, draftIds: false, nationalIds: false, sourceNames: false },
}
let stepName = 'startup'
let tempDir = ''

function readOnlyRows(sql: string, appName: string): string[][] {
  const output = executePsql(config, `BEGIN READ ONLY;\n${sql.trim().replace(/;\s*$/, '')};\nROLLBACK;`, { applicationName: appName })
  return output.split(/\r?\n/).filter(Boolean).map(line => line.split('\t'))
}

function personRows(alias: 'QA-D01' | 'QA-D02'): string[][] {
  const displayName = `موظف اختبار ${alias}`
  return readOnlyRows(`
    SELECT p.id, COALESCE(p.master_job_number, ''),
      (SELECT count(*) FROM onboarding_draft od WHERE od.person_id=p.id AND od.status='approved'),
      (SELECT count(*) FROM employment_contract ec WHERE ec.person_id=p.id),
      COALESCE((SELECT ec.id FROM employment_contract ec WHERE ec.person_id=p.id ORDER BY ec.created_at LIMIT 1), ''),
      (SELECT count(*) FROM pattern_assignment pa JOIN employment_contract ec ON ec.id=pa.employment_contract_id WHERE ec.person_id=p.id)
    FROM person p
    WHERE p.name_ar='${displayName}'
      AND p.created_by=(SELECT id FROM user_account WHERE login='QA-B2-HR')
    ORDER BY p.created_at`, `scopeux-${alias.toLowerCase()}-fixture-readonly`)
}

function exactJulySliceRows(): string[][] {
  return readOnlyRows(`
    SELECT rp.id, rp.generated_from_cycle_id
    FROM roster_pattern rp
    JOIN site s ON s.id=rp.scope_site_id
    JOIN department d ON d.id=rp.scope_department_id
    WHERE s.name_ar='${site}' AND d.name_ar='${department}'
      AND rp.code='B1' AND rp.period_kind='monthly_slice'
      AND rp.period_start=DATE '2026-07-01' AND rp.period_end=DATE '2026-07-31'
      AND rp.generated_from_cycle_id IS NOT NULL`, 'scopeux-july-slice-id-readonly')
}

function readD01DeviceProof(personId: string): string[] | undefined {
  return readOnlyRows(`
    SELECT
      (SELECT count(*) FROM punch_event pe WHERE pe.device_serial='${deviceSerial}' AND pe.raw_badge='${badge}' AND pe.entry_date_provisional=DATE '${date}'),
      (SELECT count(*) FROM punch_event pe WHERE pe.device_serial='${deviceSerial}' AND pe.raw_badge='${badge}' AND pe.entry_date_provisional=DATE '${date}' AND pe.resolution_status='resolved'),
      (SELECT count(*) FROM person_identifier pi WHERE pi.person_id='${personId}' AND pi.kind='client_badge' AND pi.value='${badge}' AND pi.scope_device_serial='${deviceSerial}' AND pi.valid_from=DATE '${date}'),
      (SELECT count(*) FROM punch_pair pp WHERE pp.person_id='${personId}' AND pp.entry_date=DATE '${date}' AND pp.duration_seconds=22560 AND pp.in_event_id IS NOT NULL AND pp.out_event_id IS NOT NULL),
      (SELECT count(*) FROM attendance_record ar WHERE ar.person_id='${personId}' AND ar.entry_date=DATE '${date}' AND ar.source_flag='آلي' AND ar.device_seconds=22560 AND NOT ar.voided_by_reattribution)`, 'scopeux-d01-device-proof')[0]
}

const outcome = (value: unknown) => {
  const record = value && typeof value === 'object' ? value as { status?: unknown; httpStatus?: unknown } : {}
  const status = typeof record.status === 'number' ? record.status : typeof record.httpStatus === 'number' ? record.httpStatus : null
  return { httpStatus: status, accepted: status !== null && status >= 200 && status < 300 }
}
const errorKind = (error: unknown) => error instanceof ProductError
  ? `product:${error.kind}${error.status ? `:${error.status}` : ''}`
  : error instanceof HarnessError ? `harness:${error.kind}` : error instanceof Error ? `uncertain:${error.name}` : 'uncertain:unknown'
const openAs = async (user: string) => {
  const context = await createContext(browser, { config, userId: user })
  contexts.push({ user, context })
  return loginAs(context, user, config)
}

async function inspectT1Actor(
  page: Awaited<ReturnType<typeof openAs>>,
  input: { alias: string; contractId: string; date: string; siteName: string; departmentName: string },
  siteId: string,
  departmentId: string,
) {
  const auth = await page.evaluate(async (expectedDepartmentId) => {
    const response = await fetch('/api/auth/me', { credentials: 'include' })
    const body = await response.json().catch(() => ({})) as {
      permissions?: unknown; scopes?: Array<{ kind?: string; ref?: string }>
    }
    const permissions = Array.isArray(body.permissions) ? body.permissions.filter((item): item is string => typeof item === 'string') : []
    const scopes = Array.isArray(body.scopes) ? body.scopes : []
    return {
      httpStatus: response.status,
      attendanceRead: permissions.includes('attendance.attendance_record.read'),
      attendanceManage: permissions.includes('attendance.attendance_record.manage'),
      scopeCount: scopes.length,
      departmentScopeCount: scopes.filter((scope) => scope.kind === 'department').length,
      exactDepartmentScope: scopes.some((scope) => scope.kind === 'department' && scope.ref === expectedDepartmentId),
      legalEntityScope: scopes.some((scope) => scope.kind === 'legal_entity'),
    }
  }, departmentId)

  const responseWait = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return response.request().method() === 'GET' && url.pathname.endsWith('/attendance/grid')
      && url.searchParams.get('period') === input.date.slice(0, 7)
      && url.searchParams.get('department') === departmentId
  }, { timeout: 30_000 }).catch(() => null)
  let opened: Awaited<ReturnType<typeof t1.openPersonDay>> | null = null
  let actionErrorKind: string | null = null
  try {
    opened = await t1.openPersonDay(page, input, { config })
  } catch (error) {
    actionErrorKind = error instanceof HarnessError ? error.kind : error instanceof Error ? error.name : 'unknown'
  }
  const response = await responseWait
  let gridObservation: Record<string, unknown> = { captured: false }
  if (response) {
    const grid = await response.json().catch(() => ({})) as { period?: unknown; department_name_ar?: unknown; groups?: Array<Record<string, any>> }
    const groups = Array.isArray(grid.groups) ? grid.groups : []
    const rows = groups.flatMap((group) => Array.isArray(group.rows) ? group.rows : [])
    const matchingGroups = groups.filter((group) => group.name_ar?.includes('QA-D02') || String(group.job_no ?? '') === input.alias)
    gridObservation = {
      captured: true,
      httpStatus: response.status(),
      periodMatches: grid.period === input.date.slice(0, 7),
      departmentNameMatches: grid.department_name_ar === input.departmentName,
      selectedSiteMatches: await page.getByTestId('t1-site').inputValue().then((value) => value === siteId).catch(() => false),
      selectedDepartmentMatches: await page.getByTestId('t1-department').inputValue().then((value) => value === departmentId).catch(() => false),
      groupCount: groups.length,
      targetAliasGroupCount: matchingGroups.length,
      targetContractRowCount: rows.filter((row) => row.employment_contract_id === input.contractId).length,
    }
  }
  return {
    auth,
    grid: gridObservation,
    actionResolved: opened !== null,
    actionErrorKind,
    targetRecordExists: opened?.recordId !== null && opened?.recordId !== undefined,
    opened,
  }
}

try {
  const d01Rows = personRows('QA-D01')
  if (d01Rows.length !== 1) throw new HarnessError('CONFIGURATION', 'Expected exactly one approved D01 person; no duplicate was created.')
  const [d01PersonId, d01JobNumber, d01DraftCountRaw, d01ContractCountRaw, d01ContractId, d01AssignmentCountRaw] = d01Rows[0]!
  const d01DraftCount = Number(d01DraftCountRaw)
  const d01ContractCount = Number(d01ContractCountRaw)
  const d01AssignmentCount = Number(d01AssignmentCountRaw)
  if (!d01PersonId || !d01JobNumber || !d01ContractId || d01DraftCount !== 1 || d01ContractCount !== 1 || d01AssignmentCount !== 1) {
    throw new HarnessError('CONFIGURATION', 'D01 must have exactly one approved draft, contract, and roster assignment before attendance setup.')
  }
  const sliceRows = exactJulySliceRows()
  if (sliceRows.length !== 1 || !sliceRows[0]?.[0] || !sliceRows[0]?.[1]) {
    throw new HarnessError('CONFIGURATION', 'Expected one exact generated July B1 slice in the derived department.')
  }
  const [julySliceId, cycleId] = sliceRows[0]!
  const julySliceScope = readOnlyRows(`SELECT scope_site_id, scope_department_id FROM roster_pattern WHERE id='${julySliceId}'`, 'scopeux-july-slice-scope-readonly')[0]
  const [julySiteId, julyDepartmentId] = julySliceScope ?? []
  if (!julySiteId || !julyDepartmentId) throw new HarnessError('CONFIGURATION', 'The exact July slice has no site/department scope readback.')
  const d01AttendanceBefore = readOnlyRows(`SELECT count(*) FROM attendance_record WHERE person_id='${d01PersonId}' AND entry_date=DATE '${date}' AND NOT voided_by_reattribution`, 'scopeux-d01-attendance-preflight')[0]?.[0]
  if (!['0', '1'].includes(d01AttendanceBefore ?? '')) throw new HarnessError('CONFIGURATION', 'D01 July 7 attendance state is ambiguous; stopped before duplicate import.')
  const d01RosterLink = readOnlyRows(`
    SELECT count(*)
    FROM pattern_assignment pa
    JOIN employment_contract ec ON ec.id=pa.employment_contract_id
    JOIN roster_pattern assigned ON assigned.id=pa.roster_pattern_id
    WHERE ec.person_id='${d01PersonId}' AND pa.valid_from=DATE '${date}'
      AND assigned.period_kind='cycle' AND assigned.generated_from_cycle_id='${cycleId}'`, 'scopeux-d01-cycle-link-readonly')[0]?.[0]
  if (Number(d01RosterLink) !== 1) throw new HarnessError('CONFIGURATION', 'D01 does not have exactly one canonical assignment to the cycle for the verified July slice.')

  const hr = await openAs('QA-B2-HR')
  const project = await openAs('U-140')
  const supervisor = await openAs('QA-B2-HR-SUPERVISOR')
  const defaultSupervisor = await openAs('QA-B2-SUPERVISOR')
  const terms = {
    site,
    department,
    jobTitle: 'حداد',
    jobTitleCode: 'PH-JT-05',
    attendanceType: 'شفتات',
    payRate: '945.6000',
    grade: null,
    rosterPattern: 'B1-2026-07',
  } as const

  stepName = 'E-7/E-3/R-5 QA-D02 derived worker'
  let d02Rows = personRows('QA-D02')
  let d02PersonId = ''
  let d02JobNumber = ''
  let d02ContractId = ''
  let onboardingStatus: number | null = null
  let contractStatus: number | null = null
  let rosterStatus: number | null = null
  let d02WasCreated = false
  let d02RosterReused = false
  if (d02Rows.length === 0) {
    const draft = await e7.createDraft(hr, { alias: 'QA-D02', site, hireDate: date }, { config }) as { id?: string }
    if (!draft.id) throw new HarnessError('AUTOMATION', 'E-7 did not return a QA-D02 draft key.')
    await e7.submit(hr, { draftId: draft.id, alias: 'QA-D02' }, { config })
    const approval = await e7.approve(hr, { draftId: draft.id, alias: 'QA-D02' }, { config }) as { status?: number; json?: { personId?: string; masterJobNumber?: string } }
    onboardingStatus = approval.status ?? null
    d02PersonId = approval.json?.personId ?? ''
    d02JobNumber = approval.json?.masterJobNumber ?? ''
    if (!d02PersonId || !d02JobNumber) throw new HarnessError('AUTOMATION', 'E-7 approval did not return in-memory D02 business keys.')
    const contract = await e3.createContract(hr, {
      person: d02JobNumber, personId: d02PersonId, site, department, jobTitle: terms.jobTitle,
      jobTitleCode: terms.jobTitleCode, attendanceType: terms.attendanceType, payRate: terms.payRate,
      grade: terms.grade, effectiveFrom: date, isPrimary: true,
    }, { config }) as { status?: number; json?: { contract?: { id?: string } } }
    contractStatus = contract.status ?? null
    d02ContractId = contract.json?.contract?.id ?? ''
    if (!d02ContractId) throw new HarnessError('AUTOMATION', 'E-3 did not return the in-memory D02 contract key.')
    d02WasCreated = true
  } else {
    if (d02Rows.length !== 1) throw new HarnessError('CONFIGURATION', 'More than one D02 person exists; stopped before any duplicate onboarding.')
    const [personId, jobNumber, approvedCount, contractCount, contractId, assignmentCount] = d02Rows[0]!
    if (!personId || !jobNumber || approvedCount !== '1' || contractCount !== '1' || !contractId || Number(assignmentCount) > 1) {
      throw new HarnessError('CONFIGURATION', 'Existing D02 state is not one approved person and one contract; stopped before duplicate creation.')
    }
    d02PersonId = personId
    d02JobNumber = jobNumber
    d02ContractId = contractId
  }
  d02Rows = personRows('QA-D02')
  if (d02Rows.length !== 1) throw new HarnessError('CONFIGURATION', 'D02 onboarding did not produce exactly one synthetic person.')
  const [, , d02DraftCountRaw, d02ContractCountRaw, readbackContractId, d02AssignmentCountRaw] = d02Rows[0]!
  if (d02DraftCountRaw !== '1' || d02ContractCountRaw !== '1' || !readbackContractId || readbackContractId !== d02ContractId) {
    throw new HarnessError('CONFIGURATION', 'D02 must have one approved draft and one source-backed contract.')
  }
  if (Number(d02AssignmentCountRaw) === 0) {
    const actualPermissions = await project.evaluate(async () => {
      const response = await fetch('/api/auth/me', { credentials: 'include' })
      const body = await response.json() as { roles?: unknown; permissions?: unknown }
      const roles = Array.isArray(body.roles) ? body.roles.filter((value): value is string => typeof value === 'string') : []
      const permissions = Array.isArray(body.permissions) ? body.permissions.filter((value): value is string => typeof value === 'string') : []
      return { status: response.status, rolePresent: roles.includes('project_manager'), assignmentWrite: permissions.includes('rostering.assignment.write') }
    })
    if (actualPermissions.status !== 200 || !actualPermissions.rolePresent || !actualPermissions.assignmentWrite) {
      throw new HarnessError('CONFIGURATION', 'U-140 auth/me does not match the project-manager R-5 write permission.')
    }
    const roster = await r5.assign(project, { person: d02JobNumber, validFrom: date, contract: d02ContractId, pattern: 'B1-2026-07', patternId: julySliceId }, { config }) as { status?: number }
    rosterStatus = roster.status ?? null
  } else if (Number(d02AssignmentCountRaw) === 1) {
    d02RosterReused = true
  } else throw new HarnessError('CONFIGURATION', 'D02 has more than one roster assignment; stopped before creating another.')
  const assignmentReadback = readOnlyRows(`
    SELECT count(*) FILTER (WHERE assigned.period_kind='cycle' AND assigned.generated_from_cycle_id='${cycleId}'),
      count(*) FILTER (WHERE assigned.period_kind='monthly_slice' AND assigned.id='${julySliceId}')
    FROM pattern_assignment pa
    JOIN employment_contract ec ON ec.id=pa.employment_contract_id
    JOIN roster_pattern assigned ON assigned.id=pa.roster_pattern_id
    WHERE ec.person_id='${d02PersonId}' AND pa.valid_from=DATE '${date}'`, 'scopeux-d02-cycle-link-readonly')[0]
  if (Number(assignmentReadback?.[0]) !== 1 || Number(assignmentReadback?.[1]) !== 0) {
    throw new HarnessError('UI_FEEDBACK_MISMATCH', 'D02 assignment did not resolve through R-5 to the verified July cycle cache.')
  }
  results.workers = {
    'QA-D01': { existingApprovedPersonReused: true, contractReused: true, rosterAssignmentReused: true },
    'QA-D02': {
      onboardingHttpStatus: onboardingStatus,
      contractHttpStatus: contractStatus,
      rosterHttpStatus: rosterStatus,
      onboardingReused: !d02WasCreated,
      contractReused: !d02WasCreated,
      rosterReused: d02RosterReused,
      acceptedByReadback: true,
      approvedDraftCount: 1,
      contractCount: 1,
      rosterAssignmentCount: 1,
      exactJulySliceSuppliedToR5: true,
      assignmentStoredAsCanonicalCycleCache: true,
      sourceContractTerms: { jobTitleCode: terms.jobTitleCode, attendanceType: terms.attendanceType, payRate: terms.payRate, grade: 'none', workPackage: 'none', rosterPatternRequest: terms.rosterPattern, derivedRosterPattern: 'B1' },
    },
  }

  stepName = 'A-15 synthetic device'
  const listedDevices = await a15.readDevices(project, { config, evidence: 'shot', evidenceKey: 'scopeux-a15-device-list-read' })
  const matches = listedDevices.filter(row => Object.values(row).some(value => value.includes(deviceSerial)))
  if (matches.length > 1) throw new HarnessError('CONFIGURATION', 'The synthetic device serial appears more than once.')
  if (matches.length === 1) {
    const rowText = Object.values(matches[0]!).join(' | ')
    if (!rowText.includes(deviceName) || !rowText.includes(site) || !rowText.includes('BioTime')) {
      throw new HarnessError('CONFIGURATION', 'An existing row uses the synthetic serial with different device attributes.')
    }
    results.device = { registered: true, reused: true, source: 'BioTime', syntheticSerial: true }
  } else {
    const deviceResult = await a15.createDevice(project, { serial: deviceSerial, name: deviceName, model: 'BioTime', site, location: 'DERIVED QA fixture', source: 'device' }, { config })
    results.device = { ...outcome(deviceResult), registered: true, reused: false, source: 'BioTime', syntheticSerial: true }
  }

  if (Number(d01AttendanceBefore) === 0) {
    stepName = 'T-5 synthetic BioTime import'
    const existingBatch = await t5.readImportList(project, { sourceFileName: importFileName }, { config })
    if (existingBatch.matchingVisibleRows !== 0) throw new HarnessError('CONFIGURATION', 'The synthetic import file already has a batch; stopped before importing duplicate punches.')
    tempDir = await mkdtemp(path.join(os.tmpdir(), 'scopeux-gx-b2-'))
    const filePath = path.join(tempDir, importFileName)
    const grid = [
      ['Transaction'],
      [`From ${date} 00:00:00 To ${date} 23:59:59`],
      [`Employee: QA-D01 [${badge}] Position: [QA] Department: QA[1]`],
      ['Date', 'Time', 'Punch State', 'Mask', 'Temperature', 'Work Code', 'Work Code Alias', 'Serial Number', 'Device Name', 'Data Sources'],
      [date, pair.inAt, 'Check In', '', '', '', '', deviceSerial, deviceName, 'BioTime'],
      [date, pair.outAt, 'Check Out', '', '', '', '', deviceSerial, deviceName, 'BioTime'],
    ]
    const book = xlsx.utils.book_new()
    xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet(grid), '20260707')
    await writeFile(filePath, xlsx.write(book, { type: 'buffer', bookType: 'xlsx', compression: true }), { mode: 0o600 })
    const preview = await t5.uploadPreview(project, { filePath, deviceSerial }, { config })
    const previewAccepted = preview.httpStatus >= 200 && preview.httpStatus < 300 && preview.summary.rows === 2
      && preview.summary.valid === 2 && preview.summary.invalid === 0 && preview.summary.canConfirm
    if (!previewAccepted) throw new HarnessError('UI_FEEDBACK_MISMATCH', 'T-5 did not preview exactly two valid synthetic punches.')
    const confirmation = await t5.confirmImport(project, { config })
    const importAccepted = confirmation.httpStatus >= 200 && confirmation.httpStatus < 300 && confirmation.rowCount === 2 && confirmation.insertedCount === 2
    if (!importAccepted) throw new HarnessError('UI_FEEDBACK_MISMATCH', 'T-5 did not confirm exactly two synthetic device events.')
    results.deviceImport = {
      previewHttpStatus: preview.httpStatus,
      previewRows: preview.summary.rows,
      previewValid: preview.summary.valid,
      previewInvalid: preview.summary.invalid,
      canConfirm: preview.summary.canConfirm,
      confirmationHttpStatus: confirmation.httpStatus,
      importedRows: confirmation.rowCount,
      insertedRows: confirmation.insertedCount,
      quarantinedRows: confirmation.quarantinedCount,
      sourceWorkbook: 'synthetic QA workbook with two exact source-backed July clocks; no client workbook rows used',
    }

    stepName = 'E-4 exact-device badge mapping'
    const mapping = await e4.mapUnknownBadge(hr, { deviceSerial, punchCount: 2, personAlias: 'QA-D01', validFrom: date, scope: 'device' }, { config })
    results.badgeMapping = { ...outcome(mapping), scope: mapping.scope, punchCount: 2, reprocessReported: mapping.reprocess !== null && mapping.reprocess !== undefined }
  } else {
    const proof = readD01DeviceProof(d01PersonId)
    results.deviceImportReadbackCounts = proof ? {
      rawEvents: Number(proof[0]),
      resolvedEvents: Number(proof[1]),
      deviceScopedBadgeMappings: Number(proof[2]),
      exactPairs: Number(proof[3]),
      automaticAttendanceRows: Number(proof[4]),
    } : null
    if (!proof || Number(proof[0]) !== 2 || Number(proof[1]) !== 2 || Number(proof[2]) !== 1 || Number(proof[3]) !== 1 || Number(proof[4]) !== 1) {
      throw new HarnessError('CONFIGURATION', 'Existing D01 July row is not backed by two resolved device events, one exact scoped badge, one source-exact pair, and one live automatic row with 22,560 device seconds.')
    }
    results.deviceImport = {
      ...(priorResult.deviceImport ?? {}),
      reusedExistingImport: true,
      resolvedDeviceEvents: Number(proof[1]),
      pairDurationSeconds: pair.durationSeconds,
      sourceExactAttendanceRows: Number(proof[4]),
    }
    results.badgeMapping = {
      ...(priorResult.badgeMapping ?? {}),
      scope: 'device',
      deviceScopedMappingReadback: Number(proof[2]) === 1,
      reprocessedResolvedEvents: Number(proof[1]),
    }
  }

  stepName = 'T-1 QA-D02 typed entry'
  const d02ScopeProof = readOnlyRows(`
    SELECT count(*) FILTER (WHERE ec.department_id=rp.scope_department_id),
      count(*) FILTER (WHERE ec.site_id=rp.scope_site_id),
      count(*) FILTER (WHERE ec.effective_from<=DATE '${date}' AND (ec.effective_to IS NULL OR ec.effective_to>DATE '${date}'))
    FROM employment_contract ec CROSS JOIN roster_pattern rp
    WHERE ec.id='${d02ContractId}' AND rp.id='${julySliceId}'`, 'scopeux-d02-contract-scope-readonly')[0]
  results.d02ContractScopeReadback = d02ScopeProof?.map(value => Number(value)) ?? null
  const d02EntityScopeProof = readOnlyRows(`
    SELECT
      (SELECT count(*) FROM user_account ua JOIN department d ON d.id='${julyDepartmentId}' AND d.legal_entity_id=ua.legal_entity_id WHERE ua.login='QA-B2-HR-SUPERVISOR'),
      (SELECT count(*) FROM employment_contract ec JOIN department d ON d.id='${julyDepartmentId}' AND d.legal_entity_id=ec.legal_entity_id WHERE ec.id='${d02ContractId}')`, 'scopeux-d02-entity-scope-readonly')[0]
  results.d02LegalEntityReadback = d02EntityScopeProof?.map(value => Number(value)) ?? null
  const typedInput = {
    alias: d02JobNumber, contractId: d02ContractId, date, siteName: site, departmentName: department,
    clockIn: pair.inAt.slice(0, 5), clockOut: pair.outAt.slice(0, 5),
  }
  const strictRead = await inspectT1Actor(supervisor, typedInput, julySiteId, julyDepartmentId)
  const defaultRead = await inspectT1Actor(defaultSupervisor, typedInput, julySiteId, julyDepartmentId)
  results.t1ScopeComparison = {
    scope: 'same exact July period and derived department; read-only before the typed write',
    'QA-B2-HR-SUPERVISOR': { auth: strictRead.auth, grid: strictRead.grid, actionResolved: strictRead.actionResolved, actionErrorKind: strictRead.actionErrorKind },
    'QA-B2-SUPERVISOR': { auth: defaultRead.auth, grid: defaultRead.grid, actionResolved: defaultRead.actionResolved, actionErrorKind: defaultRead.actionErrorKind },
  }
  if (process.env.SCOPEUX_COMPARE_ONLY === '1') {
    results.fixtureStatus = 'scope-comparison-complete'
  } else {
    if (!defaultRead.opened) throw new HarnessError('SELECTOR_NOT_FOUND', 'Default department supervisor did not resolve the in-scope D02 contract row during the T-1 scope comparison.')
    const typedBefore = defaultRead.opened
    if (typedBefore.recordId) throw new HarnessError('CONFIGURATION', 'The D02 July 7 row already exists; stopped before writing another typed record.')
    const typed = await createTypedDerivedAttendance(defaultSupervisor, typedInput, { config })
    results.typedEntry = { httpStatus: typed.status, accepted: typed.status >= 200 && typed.status < 300, cellTextVisible: Boolean(typed.cellText), origin: 'supervisor_typed', sourceClockPairPreserved: true }

    const readback = readOnlyRows(`
      SELECT p.name_ar,
        count(ar.id) FILTER (WHERE ar.entry_date=DATE '${date}' AND NOT ar.voided_by_reattribution),
        count(ar.id) FILTER (WHERE ar.entry_date=DATE '${date}' AND ar.source_flag='آلي' AND ar.device_seconds=22560 AND NOT ar.voided_by_reattribution),
        count(ar.id) FILTER (WHERE ar.entry_date=DATE '${date}' AND ar.source_flag='يدوي' AND NOT ar.voided_by_reattribution)
      FROM person p LEFT JOIN attendance_record ar ON ar.person_id=p.id
      WHERE p.name_ar IN ('موظف اختبار QA-D01','موظف اختبار QA-D02')
      GROUP BY p.name_ar ORDER BY p.name_ar`, 'scopeux-derived-attendance-readback')
    const readbackByAlias = Object.fromEntries(readback.map(row => {
      const alias = row[0]?.endsWith('QA-D01') ? 'QA-D01' : row[0]?.endsWith('QA-D02') ? 'QA-D02' : 'unknown'
      return [alias, { july7Rows: Number(row[1]), automaticDeviceRows: Number(row[2]), typedRows: Number(row[3]) }]
    }))
    if (readbackByAlias['QA-D01']?.automaticDeviceRows !== 1 || readbackByAlias['QA-D02']?.typedRows !== 1) {
      throw new HarnessError('UI_FEEDBACK_MISMATCH', 'Read-only attendance verification did not find one D01 device row and one D02 typed row.')
    }
    results.attendanceReadback = readbackByAlias
    results.fixtureStatus = 'ready-for-G16-G03'
  }
} catch (error) {
  results.fixtureStatus = 'partial'
  results.lastStep = stepName
  results.failureKind = errorKind(error)
  throw error
} finally {
  if (tempDir) await rm(tempDir, { recursive: true, force: true })
  const output = path.join(runDir, 'data/scopeux-derived-fixture-setup.json')
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify(results, null, 2)}\n`, { mode: 0o600 })
  for (const item of contexts.reverse()) {
    await closeContext(item.context).catch(() => undefined)
    try { unlinkSync(authStatePath(item.user, config)) } catch { /* no persisted session */ }
  }
  await browser.close()
}

process.stdout.write(process.env.SCOPEUX_COMPARE_ONLY === '1'
  ? `T-1 same-scope comparison ${String(results.fixtureStatus)}; no attendance row was written.\n`
  : `Derived G-16/G-03 controls ${String(results.fixtureStatus)}; D01 device row and D02 typed row verified without raw identity keys.\n`)
