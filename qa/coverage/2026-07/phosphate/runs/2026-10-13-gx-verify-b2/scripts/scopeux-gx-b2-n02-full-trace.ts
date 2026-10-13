import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { executePsql } from '../../../../../../../tools/e2e/db.js'
import { sanitizeTraceArchive } from '../../../../../../../tools/e2e/evidence.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { c1, t2, t16, type ActionPage } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b2') throw new HarnessError('CONFIGURATION', 'N-02 trace capture requires tajwal_qa_gx_b2.')

const RUN_DIR = config.runDir
const DATE = '2026-07-07'
const DATE_LABEL = '07/07/2026'
const MONTH = '2026-07'
const CLIENT = 'شركة مناجم الفوسفات الأردنية'
const SITE = 'الفوسفات — الشيدية'
const DEPARTMENT = 'قسم QA مشتق GX-B2'
const D01_NAME = 'موظف اختبار QA-D01'
const D02_NAME = 'موظف اختبار QA-D02'
const CLIENT_ACTOR = 'gx-a-u171a3'
const HR_ACTOR = 'QA-B2-HR-SUPERVISOR'
const REJECTION_REASON = 'الساعات لا تطابق كشف الموقع'
const OUTPUT = path.join(RUN_DIR, 'data/scopeux-gx-b2-n02-full-trace.json')
const SCREENSHOT = path.join(RUN_DIR, 'screenshots/scopeux-gx-b2-n02-t2-locked-returned.png')
const CLIENT_TRACE = path.join(RUN_DIR, 'traces/scopeux-gx-b2-n02-client-return.zip')
const HR_TRACE = path.join(RUN_DIR, 'traces/scopeux-gx-b2-n02-hr-t2-lock.zip')
const SCRATCH = mkdtempSync(path.join(os.tmpdir(), 'scopeux-gx-b2-n02-'))
chmodSync(SCRATCH, 0o700)

const actorIds = [CLIENT_ACTOR, HR_ACTOR]
for (const actor of actorIds) {
  if (existsSync(authStatePath(actor, config))) {
    throw new HarnessError('CONFIGURATION', 'N-02 trace capture refuses to overwrite an existing private auth-state file.')
  }
}
if (existsSync(CLIENT_TRACE) || existsSync(HR_TRACE)) {
  throw new HarnessError('CONFIGURATION', 'N-02 sanitized trace output already exists; refusing to overwrite prior evidence.')
}

type WorkerIds = { personId: string; contractId: string; jobNumber: string }
type Workflow = { state: string | null; station: string | null }

function quote(value: string): string { return `'${value.replaceAll("'", "''")}'` }

function readRows(sql: string, applicationName: string): string[][] {
  const output = executePsql(config, `BEGIN READ ONLY;\n${sql.trim().replace(/;\s*$/, '')};\nROLLBACK;`, { applicationName })
  return output.split(/\r?\n/).filter(Boolean).map((line) => line.split('\t'))
}

function privateWorker(alias: 'QA-D01' | 'QA-D02'): WorkerIds {
  const displayName = `موظف اختبار ${alias}`
  const rows = readRows(`
    SELECT p.id, ec.id, COALESCE(p.master_job_number,'')
      FROM person p
      JOIN employment_contract ec ON ec.person_id=p.id
     WHERE p.name_ar=${quote(displayName)}
       AND p.created_by=(SELECT id FROM user_account WHERE login='QA-B2-HR')
       AND ec.department_id=(SELECT id FROM department WHERE name_ar=${quote(DEPARTMENT)} LIMIT 1)
       AND ec.effective_from<=DATE '${DATE}' AND (ec.effective_to IS NULL OR ec.effective_to>=DATE '${DATE}')
     ORDER BY ec.created_at LIMIT 2`, `scopeux-n02-${alias.toLowerCase()}-private-lookup`)
  if (rows.length !== 1 || !rows[0]?.[0] || !rows[0]?.[1] || !rows[0]?.[2]) {
    throw new HarnessError('DATABASE', `The private ${alias} fixture lookup did not resolve exactly one worker contract.`)
  }
  return { personId: rows[0][0], contractId: rows[0][1], jobNumber: rows[0][2] }
}

function readWorkflow(): Workflow {
  const row = readRows(`
    SELECT COALESCE((SELECT ai.state
      FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id
     WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=${quote(DEPARTMENT)} LIMIT 1)
       AND ds.sheet_date=DATE '${DATE}' ORDER BY ai.cycle DESC LIMIT 1),''),
      COALESCE((SELECT r.code
      FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id
      LEFT JOIN approval_station st ON st.id=ai.current_station_id LEFT JOIN role r ON r.id=st.role_id
     WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=${quote(DEPARTMENT)} LIMIT 1)
       AND ds.sheet_date=DATE '${DATE}' ORDER BY ai.cycle DESC LIMIT 1),'')`,
    'scopeux-n02-current-workflow-readonly')[0]
  if (!row || row.length !== 2) throw new HarnessError('DATABASE', 'The private N-02 workflow readback was incomplete.')
  return { state: row[0] || null, station: row[1] || null }
}

function d01DeviceDigest(worker: WorkerIds): Record<string, number | string> {
  const row = readRows(`
    SELECT
      (SELECT count(*) FROM punch_event WHERE device_serial='GX-B2-QA-D01-DEVICE' AND raw_badge='GX-B2-QA-D01' AND entry_date_provisional=DATE '${DATE}'),
      COALESCE((SELECT md5(string_agg(id||':'||punched_at::text,'|' ORDER BY id)) FROM punch_event WHERE device_serial='GX-B2-QA-D01-DEVICE' AND raw_badge='GX-B2-QA-D01' AND entry_date_provisional=DATE '${DATE}'),''),
      (SELECT count(*) FROM punch_pair WHERE person_id=${quote(worker.personId)} AND entry_date=DATE '${DATE}'),
      COALESCE((SELECT md5(string_agg(id||':'||in_at::text||':'||out_at::text||':'||duration_seconds::text,'|' ORDER BY id)) FROM punch_pair WHERE person_id=${quote(worker.personId)} AND entry_date=DATE '${DATE}'),''),
      (SELECT count(*) FROM attendance_record WHERE person_id=${quote(worker.personId)} AND entry_date=DATE '${DATE}' AND source_flag='آلي' AND NOT voided_by_reattribution)
  `, 'scopeux-n02-d01-device-digest')[0]
  if (!row || row.length !== 5) throw new HarnessError('DATABASE', 'The private D-01 device digest was incomplete.')
  return { rawEventCount: Number(row[0]), rawEventClockDigest: row[1]!, pairCount: Number(row[2]), pairClockDigest: row[3]!, automaticAttendanceRows: Number(row[4]) }
}

function privateOrgIds(): string[] {
  const file = path.join(RUN_DIR, 'data/scopeux-qa-org.json')
  const data = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
  const ids: string[] = []
  for (const [key, value] of Object.entries(data)) {
    if (key.endsWith('Id') && typeof value === 'string' && value.length >= 4) ids.push(value)
  }
  return ids
}

function privateTraceIdList(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.filter((value): value is string => typeof value === 'string' && value.length >= 4))]
}

const VALIDATE_TRACE = String.raw`
import json,re,sys,zipfile
archive=sys.argv[1]
identifiers=json.loads(sys.stdin.buffer.read() or b'[]')
opaque=re.compile(r'(?i)(?<![a-z0-9])(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32}|[0-9a-f]{24}|[0-7][0-9a-hjkmnp-tv-z]{25})(?![a-z0-9])')
long_number=re.compile(r'(?<![0-9])[0-9]{5,20}(?![0-9])')
secrets=re.compile(r'(?i)\b(?:bearer\s+[a-z0-9._~+/-]+=*|(?:access|refresh)[_-]?token\s*[:=]\s*[^\s,"\']+|authorization\s*[:=]\s*[^\s,"\']+)')
idkeys={'id','rowkey','recordkey','sheetkey','personid','employeeid','employeenumber','jobnumber','nationalid','contractid','draftid','recordid','sheetid','approvalid','approvalinstanceid','userid','clientid','departmentid','siteid','legalentityid','organizationid','tenantid'}
def strings(value):
  if isinstance(value,str): return [value]
  if isinstance(value,list): return sum((strings(item) for item in value),[])
  if isinstance(value,dict):
    out=[]
    for key,item in value.items():
      normalized=re.sub(r'[^a-z0-9]+','',str(key).lower())
      if item is not None and (normalized in idkeys or any(normalized.startswith(prefix) and normalized.endswith(suffix) for prefix in ('person','employee','job','national','contract','draft','record','row','sheet','approval','user','client','department','site','legalentity','organization','tenant') for suffix in ('id','key','number'))):
        if item not in ('[REDACTED_ID]','[REDACTED_NUMBER]'): yield_marker.append('unsafe_id_field')
      if item is not None and re.sub(r'[^a-z0-9]+','',str(key).lower()) in {'authorization','cookie','setcookie','password','accesstoken','refreshtoken','sessiontoken','sessionid','csrftoken','secret'}:
        if item != '[REDACTED_SECRET]': yield_marker.append('unsafe_secret_field')
      out.extend(strings(item))
    return out
  return []
result={'privateMatches':0,'opaqueIds':0,'longNumericStrings':0,'secretPatterns':0,'unsafeIdFields':0,'unsafeSecretFields':0,'traceEntries':0,'imageEntries':0,'networkEntries':0,'resourceEntries':0}
yield_marker=[]
with zipfile.ZipFile(archive) as z:
  for name in z.namelist():
    if name=='trace.network': result['networkEntries']+=1
    if name.startswith('resources/'): result['resourceEntries']+=1
    if name.lower().endswith(('.png','.jpg','.jpeg','.webp')): result['imageEntries']+=1
    if name=='trace.trace': result['traceEntries']+=1
    content=z.read(name)
    try: text=content.decode('utf-8')
    except Exception: continue
    for identifier in identifiers:
      if identifier and identifier in text: result['privateMatches']+=1
    if name=='trace.trace':
      for line in text.splitlines():
        try: values=strings(json.loads(line))
        except Exception: values=[line]
        for value in values:
          result['opaqueIds']+=len(opaque.findall(value))
          result['longNumericStrings']+=len(long_number.findall(value))
          result['secretPatterns']+=len(secrets.findall(value))
    else:
      result['opaqueIds']+=len(opaque.findall(text))
      result['longNumericStrings']+=len(long_number.findall(text))
      result['secretPatterns']+=len(secrets.findall(text))
  result['unsafeIdFields']=yield_marker.count('unsafe_id_field')
  result['unsafeSecretFields']=yield_marker.count('unsafe_secret_field')
print(json.dumps(result))
`

function validateSanitizedTrace(filePath: string, identifiers: string[]): Record<string, number> {
  const output = execFileSync('python3', ['-c', VALIDATE_TRACE, filePath], {
    encoding: 'utf8',
    input: JSON.stringify(identifiers),
  })
  const result = JSON.parse(output) as Record<string, number>
  const safe = result.privateMatches === 0 && result.opaqueIds === 0 && result.longNumericStrings === 0 && result.secretPatterns === 0
    && result.unsafeIdFields === 0 && result.unsafeSecretFields === 0 && result.imageEntries === 0
    && result.networkEntries === 0 && result.resourceEntries === 0 && result.traceEntries === 1
  if (!safe) throw new HarnessError('EVIDENCE', 'The opt-in trace privacy validation found unredacted data; the capture was discarded.')
  return result
}

async function publishSanitizedChunk(context: Awaited<ReturnType<typeof createContext>>, fileName: string, outputPath: string, identifiers: string[]): Promise<{ file: string; bytes: number; validation: Record<string, number> }> {
  const rawPath = path.join(SCRATCH, fileName)
  await context.tracing.stopChunk({ path: rawPath })
  sanitizeTraceArchive(rawPath, { identifiers })
  const validation = validateSanitizedTrace(rawPath, identifiers)
  chmodSync(rawPath, 0o600)
  mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
  renameSync(rawPath, outputPath)
  chmodSync(outputPath, 0o600)
  return { file: path.relative(RUN_DIR, outputPath).split(path.sep).join('/'), bytes: statSync(outputPath).size, validation }
}

function safeError(error: unknown): Record<string, string | number | null> {
  if (error instanceof ProductError) return { classification: 'product', kind: error.kind, status: error.status ?? null }
  if (error instanceof HarnessError) return { classification: 'harness', kind: error.kind, status: null }
  return { classification: 'uncertain', kind: error instanceof Error ? error.name : 'unknown', status: null }
}

const clientAuthFile = authStatePath(CLIENT_ACTOR, config)
const hrAuthFile = authStatePath(HR_ACTOR, config)
const browser = await launchBrowser(config)
let clientContext: Awaited<ReturnType<typeof createContext>> | undefined
let hrContext: Awaited<ReturnType<typeof createContext>> | undefined
let clientChunkStarted = false
let hrChunkStarted = false
let clientChunkClosed = false
let hrChunkClosed = false
let clientTrace: Record<string, unknown> | null = null
let hrTrace: Record<string, unknown> | null = null
let clientIdentifiers: string[] = []
let hrIdentifiers: string[] = []

const result: Record<string, unknown> = {
  caseId: 'GX-B2-N02',
  scenario: 'DERIVED July 7 returned HR holder; T-2 typed segment editor availability',
  database: 'tajwal_qa_gx_b2',
  productChanged: false,
  aliases: ['QA-D01', 'QA-D02'],
  date: DATE,
  privacy: { rawPersonIds: false, jobNumbers: false, nationalIds: false, authValues: false, privateIdListSaved: false },
}

async function main(): Promise<void> {
  const workers = { d01: privateWorker('QA-D01'), d02: privateWorker('QA-D02') }
  const orgIds = privateOrgIds()
  clientIdentifiers = privateTraceIdList([
    ...orgIds,
    workers.d01.personId, workers.d01.contractId, workers.d01.jobNumber,
    workers.d02.personId, workers.d02.contractId, workers.d02.jobNumber,
  ])
  hrIdentifiers = [...clientIdentifiers]
  const deviceBefore = d01DeviceDigest(workers.d01)
  const initialWorkflow = readWorkflow()
  result.initialWorkflow = initialWorkflow

  if (!['at_station', 'returned'].includes(initialWorkflow.state ?? '')) {
    throw new HarnessError('CONFIGURATION', 'The current derived July 7 sheet is not waiting at the client or returned to its internal HR holder.')
  }
  if (initialWorkflow.state === 'at_station' && initialWorkflow.station !== 'external_client_rep') {
    throw new HarnessError('CONFIGURATION', 'The current derived July 7 sheet is at an unexpected client-chain station.')
  }
  if (initialWorkflow.state === 'returned' && initialWorkflow.station !== 'hr') {
    throw new HarnessError('CONFIGURATION', 'The current derived July 7 sheet is already returned to an unexpected holder.')
  }

  let returnWitness: Record<string, unknown>
  if (initialWorkflow.state === 'returned') {
    returnWitness = { reusedExistingReturn: true, httpStatus: null, state: 'returned', holder: 'hr' }
  } else {
    clientContext = await createContext(browser, { config, userId: CLIENT_ACTOR })
    const invitedPassword = process.env.INVITED_USER_PASSWORD ?? ''
    if (invitedPassword.length < 12) throw new HarnessError('CONFIGURATION', 'The private external client credential is unavailable.')
    const priorPassword = process.env.SEED_DEFAULT_PASSWORD
    let clientPage: ActionPage
    try {
      process.env.SEED_DEFAULT_PASSWORD = invitedPassword
      clientPage = await loginAs(clientContext, CLIENT_ACTOR, config, 'external')
    } finally {
      if (priorPassword === undefined) delete process.env.SEED_DEFAULT_PASSWORD
      else process.env.SEED_DEFAULT_PASSWORD = priorPassword
    }

    await clientContext.tracing.startChunk({ title: 'GX-B2-N02 current derived sheet client return to HR' })
    clientChunkStarted = true
    const pending = await c1.readClientSheets(clientPage, { date: DATE, department: DEPARTMENT }, { config })
    const matches = pending.rows.filter((row) => row.text.includes(DATE_LABEL))
    if (pending.count !== 1 || matches.length !== 1 || !matches[0]?.hasReject) {
      throw new HarnessError('SELECTOR_NOT_FOUND', 'The current client view did not expose exactly one rejectable July 7 derived sheet.')
    }
    const sheetKey = matches[0]!.key
    const rejection = await c1.rejectSheet(clientPage, {
      date: DATE,
      month: MONTH,
      department: DEPARTMENT,
      reason: { label: REJECTION_REASON },
      note: 'DERIVED QA trace reproduction: return the current July 7 sheet to its HR holder.',
    }, { config })
    const returnStatus = rejection.response.status
    const afterReturn = readWorkflow()
    clientIdentifiers = privateTraceIdList([
      ...orgIds,
      sheetKey,
      workers.d01.personId, workers.d01.contractId, workers.d01.jobNumber,
      workers.d02.personId, workers.d02.contractId, workers.d02.jobNumber,
    ])
    clientTrace = await publishSanitizedChunk(clientContext, 'client-return.zip', CLIENT_TRACE, clientIdentifiers)
    clientChunkClosed = true
    clientChunkStarted = false
    returnWitness = {
      reusedExistingReturn: false,
      pendingSheetCount: pending.count,
      matchingDateRows: matches.length,
      rejectControlPresent: matches[0]!.hasReject,
      rejectionReasonSelected: true,
      httpStatus: returnStatus,
      returnsToHr: afterReturn.state === 'returned' && afterReturn.station === 'hr',
      actual: afterReturn,
    }
    if (returnStatus !== 200 || afterReturn.state !== 'returned' || afterReturn.station !== 'hr') {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'The client return did not place the sheet at the expected HR holder.', { status: returnStatus })
    }
  }
  result.clientReturn = returnWitness

  hrContext = await createContext(browser, { config, userId: HR_ACTOR })
  const hrPage = await loginAs(hrContext, HR_ACTOR, config, 'staff')
  const org = JSON.parse(readFileSync(path.join(RUN_DIR, 'data/scopeux-qa-org.json'), 'utf8')) as { legalEntityId: string; departmentId: string }
  const auth = await hrPage.evaluate(async ({ legalEntityId, departmentId }) => {
    const response = await fetch('/api/auth/me', { credentials: 'include' })
    const body = await response.json().catch(() => ({})) as { roles?: unknown; permissions?: unknown; scopes?: Array<{ kind?: string; ref?: string }> }
    const roles = new Set(Array.isArray(body.roles) ? body.roles.filter((value): value is string => typeof value === 'string') : [])
    const permissions = new Set(Array.isArray(body.permissions) ? body.permissions.filter((value): value is string => typeof value === 'string') : [])
    const scopes = Array.isArray(body.scopes) ? body.scopes : []
    return {
      httpStatus: response.status,
      hrRole: roles.has('hr'),
      siteSupervisorRole: roles.has('site_supervisor'),
      t2Manage: permissions.has('attendance.attendance_record.manage'),
      t6Manage: permissions.has('attendance.punch.manage'),
      exactDepartmentScope: scopes.some((scope) => scope.kind === 'department' && scope.ref === departmentId),
      exactEntityScope: scopes.some((scope) => scope.kind === 'legal_entity' && scope.ref === legalEntityId),
    }
  }, org)
  result.actor = { alias: HR_ACTOR, ...auth }
  if (auth.httpStatus !== 200 || !auth.hrRole || !auth.siteSupervisorRole || !auth.t2Manage || !auth.t6Manage || !auth.exactDepartmentScope || !auth.exactEntityScope) {
    throw new HarnessError('CONFIGURATION', 'The live HR holder no longer has the expected dual-access roles, permissions, and scopes.')
  }

  await hrContext.tracing.startChunk({ title: 'GX-B2-N02 returned HR holder T-2 typed-cell lock' })
  hrChunkStarted = true
  const typedBefore = await t16.readReturnedSegments(hrPage, { client: CLIENT, site: SITE, department: DEPARTMENT, date: DATE, worker: 'QA-D02' }, { config })
  const t2Rows = await t2.readDailySheet(hrPage, { date: DATE, site: SITE, department: DEPARTMENT }, { config })
  const d02Cell = await t2.readDailySheetGridCell(hrPage, { date: DATE, site: SITE, department: DEPARTMENT, worker: D02_NAME }, { config })
  const d01Cell = await t2.readDailySheetGridCell(hrPage, { date: DATE, site: SITE, department: DEPARTMENT, worker: D01_NAME }, { config })
  const d02Row = hrPage.getByTestId('t2-row').filter({ hasText: 'QA-D02' })
  const d02RowCount = await d02Row.count()
  const segmentEditorCount = d02RowCount === 1 ? await d02Row.getByTestId('t2-segment-edit').count() : 0
  const genericEdit = d02RowCount === 1 ? d02Row.getByTestId('t2-edit') : null
  const genericEditCount = genericEdit ? await genericEdit.count() : 0
  const genericEditDisabled = genericEditCount === 1 ? await genericEdit!.isDisabled() : null
  const screenStatus = (await hrPage.getByTestId('t2-status').innerText()).trim()
  const currentWorkflow = readWorkflow()
  const typedClockMatch = typedBefore.segments.length === 1
    && typedBefore.segments[0]?.in_at === '06:03'
    && typedBefore.segments[0]?.out_at === '12:17'
  const t2Locked = currentWorkflow.state === 'returned' && currentWorkflow.station === 'hr'
    && d02RowCount === 1 && d02Cell.recordPresent && d02Cell.segmentCount === 1
    && d02Cell.segments[0]?.origin === 'supervisor_typed'
    && segmentEditorCount === 0 && genericEditCount === 1 && genericEditDisabled === true && screenStatus === 'مقفل'

  await hrPage.addStyleTag({ content: '[data-testid="t2-row"] td:nth-child(2){visibility:hidden!important}' })
  mkdirSync(path.dirname(SCREENSHOT), { recursive: true, mode: 0o700 })
  await hrPage.screenshot({ path: SCREENSHOT, fullPage: true, animations: 'disabled', timeout: 15_000 })
  chmodSync(SCREENSHOT, 0o600)
  const uiRowKeys = await hrPage.getByTestId('t2-row').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-row-key') ?? ''))

  const typedAfter = await t16.readReturnedSegments(hrPage, { client: CLIENT, site: SITE, department: DEPARTMENT, date: DATE, worker: 'QA-D02' }, { config })
  const typedAfterClockMatch = typedAfter.segments.length === 1
    && typedAfter.segments[0]?.in_at === '06:03'
    && typedAfter.segments[0]?.out_at === '12:17'
  const workflowAfter = readWorkflow()
  const deviceAfter = d01DeviceDigest(workers.d01)
  const deviceUnchanged = JSON.stringify(deviceBefore) === JSON.stringify(deviceAfter)
  const visibleAliases = t2Rows.rows.some((row) => Object.values(row).some((value) => value.includes('QA-D01')))
    && t2Rows.rows.some((row) => Object.values(row).some((value) => value.includes('QA-D02')))
  hrIdentifiers = privateTraceIdList([
    ...orgIds,
    ...uiRowKeys,
    typedBefore.recordKey,
    typedAfter.recordKey,
    workers.d01.personId, workers.d01.contractId, workers.d01.jobNumber,
    workers.d02.personId, workers.d02.contractId, workers.d02.jobNumber,
  ])
  hrTrace = await publishSanitizedChunk(hrContext, 'hr-t2-lock.zip', HR_TRACE, hrIdentifiers)
  hrChunkClosed = true
  hrChunkStarted = false

  result.g03 = {
    expected: 'The internal returned HR holder with attendance.manage can edit the permitted pure-typed D02 cell in T-2.',
    oracle: { decision: 'PD-684', source: 'docs/phases/DECISIONS.md:952', productSource: 'app/src/pages/attendance/T02DailySheet.tsx:248-251,939' },
    classification: t2Locked ? 'product' : 'uncertain',
    severity: t2Locked ? 'Medium' : null,
    workflow: currentWorkflow,
    permissions: auth,
    rowState: {
      d01AliasVisible: visibleAliases,
      d02AliasVisible: visibleAliases,
      d01: { recordPresent: d01Cell.recordPresent, origin: d01Cell.segments[0]?.origin ?? null, segmentCount: d01Cell.segmentCount },
      d02: { recordPresent: d02Cell.recordPresent, origin: d02Cell.segments[0]?.origin ?? null, cellLocked: d02Cell.locked, segmentCount: d02Cell.segmentCount },
      returnedSegmentEditorCount: segmentEditorCount,
      genericEditControlCount: genericEditCount,
      genericEditDisabled,
      screenStatus,
      typedBeforeClockMatch: typedClockMatch,
      typedAfterClockMatch,
      actualTypedClocks: typedAfter.segments.map(({ in_at, out_at, ends_next_day, starts_next_day }) => ({ in_at, out_at, ends_next_day, starts_next_day })),
    },
    t2Edit: { verdict: t2Locked ? 'FAIL' : 'INCONCLUSIVE', observation: 'The expected T-2 returned segment editor was absent; no write was attempted.' },
    downstream: { t16TypedClocksUnchanged: typedClockMatch && typedAfterClockMatch, deviceClockDigestsUnchanged: deviceUnchanged, deviceBefore, deviceAfter, workflowAfter },
    verdict: t2Locked && typedClockMatch && typedAfterClockMatch && deviceUnchanged ? 'FAIL_PRODUCT_N02' : 'INCONCLUSIVE',
  }
  result.traces = { clientReturn: clientTrace, hrT2Lock: hrTrace }
  result.screenshot = path.relative(RUN_DIR, SCREENSHOT).split(path.sep).join('/')
  result.privacyValidation = {
    client: clientTrace ? (clientTrace.validation as Record<string, number>) : null,
    hr: hrTrace ? (hrTrace.validation as Record<string, number>) : null,
    privateIdListsSaved: false,
    aliasesAreSynthetic: true,
  }
  result.completedAt = new Date().toISOString()
  mkdirSync(path.dirname(OUTPUT), { recursive: true, mode: 0o700 })
  writeFileSync(OUTPUT, `${JSON.stringify(result, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  process.stdout.write(`GX-B2-N02 trace capture complete: client return ${String(returnWitness.httpStatus ?? 'reused')}; T-2 editor count ${segmentEditorCount}; typed clocks ${typedAfterClockMatch ? 'unchanged' : 'mismatch'}; device digests ${deviceUnchanged ? 'unchanged' : 'changed'}.\n`)
}

try {
  await main()
} catch (error) {
  result.failure = safeError(error)
  result.completedAt = new Date().toISOString()
  try {
    mkdirSync(path.dirname(OUTPUT), { recursive: true, mode: 0o700 })
    writeFileSync(OUTPUT, `${JSON.stringify(result, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  } catch { /* preserve only the sanitized error classification */ }
  process.stderr.write(`GX-B2-N02 trace capture stopped (${String((result.failure as Record<string, unknown>).classification)}:${String((result.failure as Record<string, unknown>).kind)}).\n`)
  process.exitCode = 1
} finally {
  for (const [context, traceStarted, traceClosed] of [
    [hrContext, hrChunkStarted, hrChunkClosed] as const,
    [clientContext, clientChunkStarted, clientChunkClosed] as const,
  ]) {
    if (context && traceStarted && !traceClosed) {
      try {
        const isHr = context === hrContext
        const ids = isHr ? hrIdentifiers : clientIdentifiers
        const target = isHr ? HR_TRACE : CLIENT_TRACE
        const name = isHr ? 'hr-t2-lock.zip' : 'client-return.zip'
        const trace = await publishSanitizedChunk(context, name, target, ids)
        if (isHr) hrTrace = trace
        else clientTrace = trace
      } catch { /* failed raw captures are discarded with the private scratch directory */ }
    }
    if (context) await closeContext(context).catch(() => undefined)
  }
  await browser.close().catch(() => undefined)
  for (const file of [clientAuthFile, hrAuthFile]) {
    try { unlinkSync(file) } catch { /* no newly-created auth state remains */ }
  }
  rmSync(SCRATCH, { recursive: true, force: true })
}
