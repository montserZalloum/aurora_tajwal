import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { e3, t4, t7 } from '../../../../../../tools/e2e/actions/index.js'

type ContractFixture = {
  person: string
  personId: string
  contractId: string
  primary: boolean
  previousCode: string | null
}
type JsonRecord = Record<string, any>

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gfvc_code'
const reason = 'تصحيح رمز العمل على الجهاز وفق توزيع شفتات سمنترا'
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const jsonQuery = (sql: string, name: string) => JSON.parse(readonlyQuery(sql, { name, config }).result.trim()) as JsonRecord
const save = (name: string, value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data', name), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}

if (config.expectedDb !== database || config.apiPort !== 3743 || config.appPort !== 4943) {
  throw new HarnessError('CONFIGURATION', 'G-62 E-3 correction requires the guarded July CEMO raw world on ports 3743/4943.')
}

const fixtureRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
    'person',p.master_job_number,'personId',p.id,'contractId',ec.id,
    'primary',ec.is_primary,'previousCode',ec.device_work_code
  ) ORDER BY p.master_job_number,ec.is_primary DESC,ec.id),'[]'::json)::text
    FROM employment_contract ec
    JOIN person p ON p.id=ec.person_id
   WHERE ec.effective_from <= DATE '2026-07-03'
     AND (ec.effective_to IS NULL OR ec.effective_to > DATE '2026-07-03')
     AND p.master_job_number IS NOT NULL
`, { name: 'g62-e3-uncoded-contract-fixtures', config }).result.trim()
const contracts = JSON.parse(fixtureRaw) as ContractFixture[]
if (contracts.length !== 19 || contracts.some(row => row.previousCode !== null && row.previousCode !== (row.primary ? 'CEMO-P' : 'CEMO-S'))) {
  throw new HarnessError('DATABASE', `G-62 expected 19 same-row July contracts with null or decision-matching work codes, found ${contracts.length}.`)
}
const target = contracts.filter(row => row.person === '90006')
const primary = target.find(row => row.primary)
const secondary = target.find(row => !row.primary)
if (target.length !== 2 || !primary || !secondary) {
  throw new HarnessError('CONFIGURATION', 'G-62 C07 does not resolve to one primary and one secondary uncoded contract.')
}
const contractIdsSql = contracts.map(row => quote(row.contractId)).join(',')

const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: 'U-133' })
let correctionRows: Array<{ person: string; contractId: string; primary: boolean; code: string; status: number }> = []
let history: { visibleText: string; oldCodeVisible: boolean; newCodeVisible: boolean; reasonVisible: boolean; actorVisible: boolean } | null = null
let duplicateRefusal: JsonRecord | null = null
let t4Readback: JsonRecord | null = null
let t7Readback: JsonRecord | null = null

try {
  const page = await loginAs(hrContext, 'U-133', config)
  for (const row of contracts) {
    const code = row.primary ? 'CEMO-P' : 'CEMO-S'
    if (row.previousCode === code) {
      correctionRows.push({ person: row.person, contractId: row.contractId, primary: row.primary, code, status: 200 })
      continue
    }
    const evidence = row.contractId === primary.contractId || row.contractId === secondary.contractId
      ? { evidence: 'shot' as const, evidenceKey: row.contractId === primary.contractId ? 'g62-e3-c07-primary-correction' : 'g62-e3-c07-secondary-correction' }
      : correctionRows.length === 2
        ? { evidence: 'shot' as const, evidenceKey: 'g62-e3-other-person-shared-code' }
        : {}
    const response = await e3.correctDeviceWorkCode(page, {
      person: row.person,
      personId: row.personId,
      contract: row.contractId,
      deviceWorkCode: code,
      reason,
      asOf: '2026-07-03',
    }, { config, ...evidence })
    if (response.status < 200 || response.status >= 300) {
      throw new ProductError('API_NON_2XX', `E-3 work-code correction returned HTTP ${response.status}.`, { status: response.status })
    }
    correctionRows.push({ person: row.person, contractId: row.contractId, primary: row.primary, code, status: response.status })
  }

  await e3.readContracts(page, { person: primary.person, personId: primary.personId, asOf: '2026-07-03' }, { config })
  const row = page.locator(`[data-row-key="${primary.contractId}"]`)
  const historyResponsePromise = page.waitForResponse(response => {
    const url = new URL(response.url())
    return response.request().method() === 'GET' && url.pathname.endsWith(`/contracts/${primary.contractId}/device-work-code-history`)
  }, { timeout: 30_000 })
  await row.getByTestId('e3-device-work-code-history').click()
  const historyResponse = await historyResponsePromise
  if (historyResponse.status() !== 200) throw new ProductError('API_NON_2XX', `E-3 history read returned HTTP ${historyResponse.status()}.`, { status: historyResponse.status() })
  const historyPayload = await historyResponse.json() as { rows: Array<JsonRecord> }
  const historyEntry = historyPayload.rows.find(entry => entry.reason === reason && entry.new_code === 'CEMO-P')
  if (!historyEntry || historyEntry.previous_code !== null) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', `E-3 API history omitted the expected old/new/actor/reason values: ${JSON.stringify(historyEntry ?? null)}`)
  }
  const historyActor = jsonQuery(`SELECT json_build_object('id',id,'login',login,'displayName',display_name)::text
    FROM user_account WHERE id=${quote(String(historyEntry.actor_id))}`, 'g62-e3-history-actor')
  if (historyActor.login !== 'U-133' || historyActor.displayName !== historyEntry.actor_display_name) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', `E-3 history actor did not resolve to the HR account: ${JSON.stringify({ historyEntry, historyActor })}`)
  }
  const historyDialog = page.getByTestId('dialog-device-work-code-history')
  await historyDialog.waitFor({ state: 'visible' })
  await historyDialog.getByText('CEMO-P', { exact: true }).waitFor({ state: 'visible' })
  await historyDialog.getByText(reason, { exact: true }).waitFor({ state: 'visible' })
  const historyText = (await historyDialog.innerText()).replace(/\s+/g, ' ').trim()
  const historyRow = historyDialog.locator('li').filter({ hasText: reason }).first()
  const historyRowText = (await historyRow.innerText()).replace(/\s+/g, ' ').trim()
  const oldCodeVisible = /الرمز السابق:\s*—/.test(historyRowText)
  const newCodeVisible = historyRowText.includes('الرمز الجديد:') && historyRowText.includes('CEMO-P')
  const reasonVisible = historyRowText.includes(reason)
  const actorVisible = historyRowText.includes(String(historyEntry.actor_display_name ?? historyEntry.actor_id))
  history = { visibleText: historyRowText, oldCodeVisible, newCodeVisible, reasonVisible, actorVisible }
  await page.screenshot({ path: path.join(config.runDir, 'screenshots/g62-e3-c07-history.png'), fullPage: true })
  if (!oldCodeVisible || !newCodeVisible || !reasonVisible || !actorVisible) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', `E-3 correction history missed a required field: ${JSON.stringify(history)}`)
  }

  // This is an expected UI refusal: C07's two simultaneously valid contracts cannot
  // share a code on the same person, even though another person may share that code.
  try {
    await e3.correctDeviceWorkCode(page, {
      person: primary.person,
      personId: primary.personId,
      contract: primary.contractId,
      deviceWorkCode: 'CEMO-S',
      reason: 'اختبار رفض تكرار رمز الشخص نفسه',
      asOf: '2026-07-03',
    }, { config })
    throw new HarnessError('AUTOMATION', 'E-3 accepted a same-person overlapping device-code duplicate.')
  } catch (error) {
    if (!(error instanceof ProductError) || error.kind !== 'API_NON_2XX' || error.status !== 422) throw error
    const payload = error.payload as Record<string, any> | undefined
    const payloadText = JSON.stringify(payload ?? null)
    if (!payloadText.includes('مستخدم في عقد آخر ساري لنفس الشخص')) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', `Duplicate-code refusal did not include the Arabic same-person reason: ${payloadText}`)
    }
    duplicateRefusal = { status: error.status, payload }
    const correctionDialog = page.getByTestId('dialog-correct-device-work-code')
    if (await correctionDialog.count() && await correctionDialog.isVisible().catch(() => false)) {
      await correctionDialog.getByTestId('dialog-cancel').last().click()
    }
  }

  const attendance = await t4.readEmployeeMonth(page, { alias: '90006', month: '2026-07' }, { config, evidence: 'shot', evidenceKey: 'g62-t4-c07-after-code-correction' })
  t4Readback = {
    alias: attendance.alias,
    month: attendance.month,
    totalRows: attendance.rows.length,
    totals: attendance.totals,
    visibleTotals: attendance.visibleTotals,
  }
} finally {
  await closeContext(hrContext)
}

const payrollContext = await createContext(browser, { config, userId: 'U-104' })
let permission: JsonRecord
try {
  const page = await loginAs(payrollContext, 'U-104', config)
  await e3.readContracts(page, { person: primary.person, personId: primary.personId, asOf: '2026-07-03' }, { config })
  const row = page.locator(`[data-row-key="${primary.contractId}"]`)
  const correctionButton = row.getByTestId('e3-correct-device-work-code')
  const correctionControlVisible = await correctionButton.count() > 0 && await correctionButton.isVisible().catch(() => false)
  const direct = await page.request.post(`http://localhost:${config.apiPort}/api/contracts/${primary.contractId}/device-work-code/correct`, {
    data: { device_work_code: 'CEMO-QA-UNAUTHORIZED-20261016', reason: 'اختبار صلاحية محاسب الرواتب' },
    headers: { 'content-type': 'application/json' },
  })
  const bodyText = await direct.text()
  const body = bodyText ? JSON.parse(bodyText) as JsonRecord : {}
  permission = { correctionControlVisible, directHttpStatus: direct.status(), directResponse: body }
  await page.screenshot({ path: path.join(config.runDir, 'screenshots/g62-e3-payroll-no-correction-control.png'), fullPage: true })
  if (correctionControlVisible || direct.status() !== 403) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', `E-3 payroll-role correction access differed from the decision: ${JSON.stringify(permission)}`)
  }
} finally {
  await closeContext(payrollContext)
}

const pmContext = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(pmContext, 'U-140', config)
  const queueOverview = await t7.readQueueOverview(page, { siteName: 'سمنترا — الأقسام الأخرى' }, {
    config, evidence: 'shot', evidenceKey: 'g62-t7-attribution-queue-after-code-correction',
  })
  const ambiguous = queueOverview.kinds.find(kind => kind.kind === 'attribution_ambiguous')
  const uiHasAmbiguousKind = queueOverview.uiKinds.some(kind => kind.kind === 'attribution_ambiguous')
  const openAmbiguousCount = Number(ambiguous?.open_count ?? 0)
  let ambiguousRows: unknown[] = []
  if (uiHasAmbiguousKind) {
    const list = await t7.listQueueByKind(page, { kind: 'attribution_ambiguous', siteName: 'سمنترا — الأقسام الأخرى' }, { config })
    ambiguousRows = list.rows
  }
  if (openAmbiguousCount > 0 && !uiHasAmbiguousKind) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', `T-7 API reported open attribution ambiguities without a visible kind rail: ${JSON.stringify({ ambiguous, uiKinds: queueOverview.uiKinds })}`)
  }
  t7Readback = {
    kind: 'attribution_ambiguous',
    openCount: openAmbiguousCount,
    uiRailVisible: uiHasAmbiguousKind,
    selectedRows: ambiguousRows.length,
    overviewRows: queueOverview.rows.length,
    selectedKind: queueOverview.selectedKind,
  }
} finally {
  await closeContext(pmContext)
  await browser.close()
}

const batchInfo = JSON.parse(readFileSync(path.join(config.runDir, 'data/g62-july-two-person-import.json'), 'utf8')) as {
  confirmation: { batchId: string }
}
const batchId = batchInfo.confirmation.batchId
const readback = jsonQuery(`
  WITH segments AS (
    SELECT pp.id pair_id, pp.person_id, pp.entry_date, pp.in_at, pp.out_at, pp.duration_seconds,
      pp.employment_contract_id, pp.held_by_item_id, pe.work_code,
      ec.device_work_code contract_work_code, ec.effective_from, ec.effective_to,
      (SELECT count(*) FROM employment_contract match
        WHERE match.person_id=pp.person_id AND match.legal_entity_id=pp.legal_entity_id
          AND match.device_work_code=pe.work_code AND match.effective_from<=pp.entry_date
          AND (match.effective_to IS NULL OR pp.entry_date<match.effective_to)) matching_work_code_contracts,
      (SELECT json_build_object('id',ar.id,'contractId',ar.employment_contract_id,
        'deviceSeconds',ar.device_seconds,'payableSeconds',ar.payable_seconds,'outOfRoster',ar.out_of_roster)
       FROM attendance_record ar WHERE ar.person_id=pp.person_id AND ar.employment_contract_id=pp.employment_contract_id
        AND ar.entry_date=pp.entry_date AND ar.voided_by_reattribution=false LIMIT 1) attendance
    FROM punch_pair pp JOIN punch_event pe ON pe.id=pp.in_event_id AND pe.punched_at=pp.in_event_punched_at
    LEFT JOIN employment_contract ec ON ec.id=pp.employment_contract_id
    WHERE pp.import_batch_id=${quote(batchId)} AND pp.superseded_by_pair_id IS NULL
      AND pp.person_id=${quote(primary.personId)}
  ), correction_audit AS (
    SELECT count(*) correction_count, count(*) FILTER (WHERE actor_id=(SELECT id FROM user_account WHERE login='U-133') AND reason=${quote(`تصحيح رمز العمل على الجهاز: ${reason}`)}) hr_audit_count
    FROM audit_event WHERE entity_type='employment_contract' AND action='update'
      AND entity_id IN (${contractIdsSql})
      AND reason=${quote(`تصحيح رمز العمل على الجهاز: ${reason}`)}
  )
  SELECT json_build_object(
    'database',current_database(),
    'correctedContracts',(SELECT count(*) FROM employment_contract WHERE device_work_code IN ('CEMO-P','CEMO-S') AND effective_from<=DATE '2026-07-03' AND (effective_to IS NULL OR effective_to>DATE '2026-07-03')),
    'contractsStillMissingCode',(SELECT count(*) FROM employment_contract WHERE device_work_code IS NULL AND effective_from<=DATE '2026-07-03' AND (effective_to IS NULL OR effective_to>DATE '2026-07-03')),
    'c07Segments',(SELECT count(*) FROM segments),
    'c07Unattributed',(SELECT count(*) FROM segments WHERE employment_contract_id IS NULL),
    'c07WrongOrAmbiguousMatch',(SELECT count(*) FROM segments WHERE matching_work_code_contracts<>1 OR contract_work_code IS DISTINCT FROM work_code),
    'c07Held',(SELECT count(*) FROM segments WHERE held_by_item_id IS NOT NULL),
    'c07MissingAttendance',(SELECT count(*) FROM segments WHERE attendance IS NULL),
    'c07ByWorkCode',(SELECT json_object_agg(work_code,segments) FROM (SELECT work_code,count(*) segments FROM segments GROUP BY work_code) codes),
    'audit',(SELECT json_build_object('correctionCount',correction_count,'hrAuditCount',hr_audit_count) FROM correction_audit),
    'openAmbiguousQueue',(SELECT count(*) FROM review_queue_item qi WHERE qi.person_id=${quote(primary.personId)} AND qi.period='2026-07' AND qi.kind='attribution_ambiguous' AND qi.status<>'resolved')
  )::text
`, 'g62-e3-work-code-attribution-readback')
const finalCodes = jsonQuery(`SELECT json_build_object(
  'rows',COALESCE(json_agg(json_build_object('contractId',ec.id,'person',p.master_job_number,'primary',ec.is_primary,'code',ec.device_work_code,'effectiveFrom',ec.effective_from::text,'effectiveTo',ec.effective_to::text) ORDER BY p.master_job_number,ec.is_primary DESC),'[]'::json)
)::text FROM employment_contract ec JOIN person p ON p.id=ec.person_id
 WHERE p.id IN (SELECT DISTINCT person_id FROM punch_pair WHERE import_batch_id=${quote(batchId)})`, 'g62-e3-final-codes')
const mutationState = jsonQuery(`SELECT json_build_object(
  'primaryCode',(SELECT device_work_code FROM employment_contract WHERE id=${quote(primary.contractId)}),
  'secondaryCode',(SELECT device_work_code FROM employment_contract WHERE id=${quote(secondary.contractId)}),
  'hrActor', (SELECT ua.login FROM audit_event ae JOIN user_account ua ON ua.id=ae.actor_id WHERE ae.entity_type='employment_contract' AND ae.entity_id=${quote(primary.contractId)} AND ae.reason=${quote(`تصحيح رمز العمل على الجهاز: ${reason}`)} ORDER BY ae.at DESC LIMIT 1)
)::text`, 'g62-e3-final-mutation-state')

const result = {
  database,
  batchId,
  action: 'e3.correctDeviceWorkCode',
  actor: 'U-133 / HR',
  reason,
  correctedContracts: correctionRows,
  crewCodeSharedAcrossPeople: true,
  history,
  duplicateRefusal,
  permission,
  t4Readback,
  t7Readback,
  readback,
  finalCodes,
  mutationState,
}
save('g62-e3-work-code-correction.json', result)

if (correctionRows.length !== 19 || readback.database !== database || Number(readback.correctedContracts) !== 19
  || Number(readback.contractsStillMissingCode) !== 0 || Number(readback.c07Segments) !== 62
  || Number(readback.c07Unattributed) !== 0 || Number(readback.c07WrongOrAmbiguousMatch) !== 0
  || Number(readback.c07Held) !== 0 || Number(readback.c07MissingAttendance) !== 0
  || Number(readback.openAmbiguousQueue) !== 0 || Number(readback.audit.hrAuditCount) !== 19
  || mutationState.primaryCode !== 'CEMO-P' || mutationState.secondaryCode !== 'CEMO-S'
  || mutationState.hrActor !== 'U-133'
  || duplicateRefusal?.status !== 422 || permission?.directHttpStatus !== 403 || permission?.correctionControlVisible !== false) {
  throw new ProductError('UI_FEEDBACK_MISMATCH', `G-62 correction attribution, audit, refusal, or permission readback differed: ${JSON.stringify({ readback, duplicateRefusal, permission, mutationState })}`)
}
process.stdout.write(`PASS G-62 E-3 correction ${JSON.stringify({ correctedContracts: correctionRows.length,
  c07Segments: readback.c07Segments, unattributed: readback.c07Unattributed, duplicateStatus: duplicateRefusal.status,
  unauthorizedStatus: permission.directHttpStatus, t4Rows: t4Readback?.totalRows, t7AmbiguousRows: t7Readback?.rowCount })}\n`)
