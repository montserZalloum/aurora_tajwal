import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a15, r1, r2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_shut0405_202605'
const clientName = 'شركة العطارات للتشغيل والصيانة (OMCO)'
const siteName = 'العطارات — شت داون 2026'
const departmentName = 'Shutdown'
const startDate = '2026-04-13'
const endDate = '2026-05-17'
const shiftName = 'shut-day-12h'
const cycleCode = 'SHUT-12D-CYCLE'
const patternCode = 'SHUT-12D'
const shiftLogin = 'QA-SHUT0405-PM'
const deviceLogin = 'QA-SHUT0405-PM'
const deviceSerial = 'SHUT0405-BIO-01'
const deviceName = 'Shutdown 2026 Synthetic Punch Device'
if (config.expectedDb !== database || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 R-1/R-2/A-15 requires the guarded 3650/4823 stack.')
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `shut0405-roster-${name}`, config }).result.trim()
const save = (name: string, value: unknown) => {
  const outputPath = path.join(config.runDir, 'data', name)
  mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
  writeFileSync(outputPath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}

const scopeRaw = query(`SELECT json_build_object('legalEntityId',s.legal_entity_id,'clientId',c.id,'siteId',s.id,'departmentId',d.id)::text
  FROM site s JOIN client c ON c.id=s.client_id JOIN department d ON d.site_id=s.id
  WHERE c.name_ar=${quote(clientName)} AND s.name_ar=${quote(siteName)} AND d.name_ar=${quote(departmentName)} AND d.closed_on IS NULL`, 'scope')
if (!scopeRaw) throw new HarnessError('DATABASE', 'SHUT0405 client/site/department scope is missing before R-1/R-2/A-15 setup.')
const scope = JSON.parse(scopeRaw) as { legalEntityId: string; clientId: string; siteId: string; departmentId: string }

const shiftRead = () => JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'name',name_ar,'start',window_start::text,'end',window_end::text,
  'crossesMidnight',crosses_midnight,'nominalSeconds',nominal_seconds,'handover',handover_moment::text,'siteId',site_id,'createdBy',created_by) ORDER BY created_at),'[]'::json)::text
  FROM shift_type WHERE name_ar=${quote(shiftName)} AND site_id=${quote(scope.siteId)} AND retired_at IS NULL`, 'shift-readback')) as Array<Record<string, unknown>>
let shifts = shiftRead()
if (shifts.length > 1) throw new HarnessError('DATABASE', `Duplicate active SHUT0405 site shift ${shiftName}.`)

const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: shiftLogin })
const pmContext = await createContext(browser, { config, userId: deviceLogin })
let shiftCreated = false
let cycleCreated = false
let patternGenerated = false
let deviceCreated = false
let cycleOutput: Record<string, unknown> | null = null
let deviceRows: Awaited<ReturnType<typeof a15.readDevices>> = []
let cycleResult: unknown = null
let patternResult: unknown = null
try {
  const hr = await loginAs(hrContext, shiftLogin, config)
  const projectManager = await loginAs(pmContext, deviceLogin, config)

  if (!shifts.length) {
    const created = await r1.createShiftType(hr, { name: shiftName, start: '07:00', end: '19:00', handover: null, site: siteName },
      { config, evidence: 'shot', evidenceKey: 'stage1a-r1-shut0405-shift' })
    if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `R-1 ${shiftName} returned HTTP ${created.status}.`, { status: created.status, payload: created.json })
    shiftCreated = true
    shifts = shiftRead()
  }
  const shift = shifts[0]
  if (!shift || String(shift.start).slice(0, 5) !== '07:00' || String(shift.end).slice(0, 5) !== '19:00'
    || shift.crossesMidnight !== false || Number(shift.nominalSeconds) !== 43200 || shift.handover !== null || shift.siteId !== scope.siteId) {
    throw new HarnessError('DATABASE', `R-1 SHUT0405 shift is not a 07:00–19:00 12-hour no-handover site shift: ${JSON.stringify(shifts)}.`)
  }

  const cycleRead = () => JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'code',code,'name',name_ar,'cycleLengthDays',cycle_length_days,
      'anchorDate',anchor_date::text,'shiftSequence',shift_sequence,'siteId',scope_site_id,'departmentId',scope_department_id,'createdBy',created_by)
    ORDER BY created_at),'[]'::json)::text FROM cycle_definition WHERE code=${quote(cycleCode)} AND scope_site_id=${quote(scope.siteId)}
      AND scope_department_id=${quote(scope.departmentId)} AND retired_at IS NULL`, 'cycle-readback')) as Array<Record<string, unknown>>
  let cycles = cycleRead()
  if (cycles.length > 1) throw new HarnessError('DATABASE', `Duplicate active SHUT0405 cycle ${cycleCode}.`)
  if (!cycles.length) {
    cycleResult = await r2.createCycle(hr, { code: cycleCode, name: 'Shutdown 12 h every day', site: siteName, department: departmentName,
      lengthDays: 1, anchorDate: startDate, segments: [{ shift: shiftName, days: 1 }] },
    { config, evidence: 'shot', evidenceKey: 'stage1a-r2-shut0405-cycle' })
    const created = cycleResult as { status?: number; json?: unknown }
    if (created.status === undefined || created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `R-2 ${cycleCode} returned HTTP ${created.status}.`, { status: created.status, payload: created.json })
    cycleCreated = true
    cycles = cycleRead()
  }
  const cycle = cycles[0]
  const sequence = cycle && Array.isArray(cycle.shiftSequence) ? cycle.shiftSequence as Array<{ shift_type_id?: string; days?: number }> : []
  if (!cycle || cycle.code !== cycleCode || Number(cycle.cycleLengthDays) !== 1 || cycle.anchorDate !== startDate
    || cycle.siteId !== scope.siteId || cycle.departmentId !== scope.departmentId
    || sequence.length !== 1 || sequence[0]?.shift_type_id !== shift.id || Number(sequence[0]?.days) !== 1) {
    throw new HarnessError('DATABASE', `R-2 SHUT0405 cycle differs from one all-work day: ${JSON.stringify(cycles)}.`)
  }
  cycleOutput = cycle

  const patternRead = () => JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',rp.id,'code',rp.code,'name',rp.name_ar,'periodKind',rp.period_kind,
      'periodStart',rp.period_start::text,'periodEnd',rp.period_end::text,'generatedFromCycleId',rp.generated_from_cycle_id,'siteId',rp.scope_site_id,
      'departmentId',rp.scope_department_id,'dayCount',pd.day_count,'workDays',pd.work_days,'restDays',pd.rest_days,'holidayDays',pd.holiday_days,
      'minSeconds',pd.min_seconds,'maxSeconds',pd.max_seconds,'minShiftId',pd.min_shift_id,'maxShiftId',pd.max_shift_id)
    ORDER BY rp.created_at),'[]'::json)::text FROM roster_pattern rp
    LEFT JOIN LATERAL (SELECT count(*)::int AS day_count,count(*) FILTER (WHERE day_kind='work')::int AS work_days,
      count(*) FILTER (WHERE day_kind='rest')::int AS rest_days,count(*) FILTER (WHERE day_kind='public_holiday')::int AS holiday_days,
      min(seconds)::int AS min_seconds,max(seconds)::int AS max_seconds,min(shift_type_id) AS min_shift_id,max(shift_type_id) AS max_shift_id
      FROM pattern_day WHERE roster_pattern_id=rp.id AND date BETWEEN DATE '${startDate}' AND DATE '${endDate}') pd ON true
    WHERE rp.code=${quote(patternCode)} AND rp.scope_site_id=${quote(scope.siteId)} AND rp.scope_department_id=${quote(scope.departmentId)}
      AND rp.period_kind='date_range' AND rp.period_start=DATE '${startDate}' AND rp.period_end=DATE '${endDate}' AND rp.retired_at IS NULL`, 'pattern-readback')) as Array<Record<string, unknown>>
  let patterns = patternRead()
  if (patterns.length > 1) throw new HarnessError('DATABASE', `Duplicate SHUT0405 date-range pattern ${patternCode}.`)
  if (!patterns.length) {
    patternResult = await r2.generatePatterns(hr, { cycle: cycleCode, from: startDate, to: endDate, periodKind: 'date_range', patternCode },
      { config, evidence: 'shot', evidenceKey: 'stage1a-r2-shut0405-pattern' })
    const generated = patternResult as { status?: number; json?: unknown }
    if (generated.status === undefined || generated.status < 200 || generated.status >= 300) throw new ProductError('API_NON_2XX', `R-2 generate ${patternCode} returned HTTP ${generated.status}.`, { status: generated.status, payload: generated.json })
    patternGenerated = true
    patterns = patternRead()
  }
  const pattern = patterns[0]
  if (!pattern || pattern.generatedFromCycleId !== cycle.id || pattern.siteId !== scope.siteId || pattern.departmentId !== scope.departmentId
    || Number(pattern.dayCount) !== 35 || Number(pattern.workDays) !== 35 || Number(pattern.restDays) !== 0 || Number(pattern.holidayDays) !== 0
    || Number(pattern.minSeconds) !== 43200 || Number(pattern.maxSeconds) !== 43200 || pattern.minShiftId !== shift.id || pattern.maxShiftId !== shift.id) {
    throw new HarnessError('DATABASE', `R-2 SHUT0405 generated pattern is not 35 consecutive 12-hour workdays: ${JSON.stringify(patterns)}.`)
  }

  const deviceBefore = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',dv.id,'serial',dv.serial,'name',dv.name,'model',dv.model,'siteId',dv.site_id,
      'siteName',s.name_ar,'clientName',c.name_ar,'badgeSource',dv.badge_source,'connection',dv.connection,'retired',dv.retired_at IS NOT NULL,'createdBy',dv.created_by)
    ORDER BY dv.created_at),'[]'::json)::text FROM device dv JOIN site s ON s.id=dv.site_id JOIN client c ON c.id=s.client_id
    WHERE dv.serial=${quote(deviceSerial)} AND dv.retired_at IS NULL`, 'device-before')) as Array<Record<string, unknown>>
  if (deviceBefore.length > 1) throw new HarnessError('DATABASE', `More than one active device has serial ${deviceSerial}.`)
  if (deviceBefore.length === 1 && (deviceBefore[0]?.name !== deviceName || deviceBefore[0]?.siteId !== scope.siteId)) {
    throw new HarnessError('DATABASE', `Existing device serial ${deviceSerial} has a different name or site: ${JSON.stringify(deviceBefore[0])}.`)
  }
  if (!deviceBefore.length) {
    const created = await a15.createDevice(projectManager, { serial: deviceSerial, name: deviceName, model: 'BioTime', site: siteName,
      location: 'بوابة موقع العطارات — شت داون 2026' }, { config, evidence: 'shot', evidenceKey: 'stage1a-a15-shut0405-device' })
    if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `A-15 SHUT0405 device returned HTTP ${created.status}.`, { status: created.status, payload: created.json })
    deviceCreated = true
  }
  deviceRows = await a15.readDevices(projectManager, { config })
  if (!deviceRows.some((row) => Object.values(row).some((value) => value.includes(deviceSerial)))) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', `A-15 UI read-back did not show ${deviceSerial}.`)
  }
} finally {
  await closeContext(hrContext)
  await closeContext(pmContext)
  await browser.close()
}

const patternRaw = query(`SELECT json_build_object('id',rp.id,'code',rp.code,'name',rp.name_ar,'periodKind',rp.period_kind,
  'periodStart',rp.period_start::text,'periodEnd',rp.period_end::text,'generatedFromCycleId',rp.generated_from_cycle_id,'siteId',rp.scope_site_id,
  'departmentId',rp.scope_department_id,'days',count(pd.date),'workDays',count(*) FILTER (WHERE pd.day_kind='work'),
  'restDays',count(*) FILTER (WHERE pd.day_kind='rest'),'holidayDays',count(*) FILTER (WHERE pd.day_kind='public_holiday'),
  'secondsPerDay',min(pd.seconds),'shiftIds',array_agg(DISTINCT pd.shift_type_id))::text
  FROM roster_pattern rp JOIN pattern_day pd ON pd.roster_pattern_id=rp.id
  WHERE rp.code=${quote(patternCode)} AND rp.scope_site_id=${quote(scope.siteId)} AND rp.scope_department_id=${quote(scope.departmentId)}
    AND rp.period_kind='date_range' AND rp.period_start=DATE '${startDate}' AND rp.period_end=DATE '${endDate}' AND rp.retired_at IS NULL
  GROUP BY rp.id ORDER BY rp.created_at DESC LIMIT 1`, 'final-pattern')
if (!patternRaw) throw new HarnessError('DATABASE', `R-2 pattern ${patternCode} was not persisted.`)
const pattern = JSON.parse(patternRaw) as Record<string, unknown>
const deviceRaw = query(`SELECT json_build_object('id',dv.id,'serial',dv.serial,'name',dv.name,'model',dv.model,'siteId',dv.site_id,
  'siteName',s.name_ar,'clientName',c.name_ar,'badgeSource',dv.badge_source,'connection',dv.connection,'retired',dv.retired_at IS NOT NULL,
  'createdByLogin',ua.login)::text FROM device dv JOIN site s ON s.id=dv.site_id JOIN client c ON c.id=s.client_id
  LEFT JOIN user_account ua ON ua.id=dv.created_by WHERE dv.serial=${quote(deviceSerial)} AND dv.retired_at IS NULL ORDER BY dv.created_at DESC LIMIT 1`, 'final-device')
if (!deviceRaw) throw new HarnessError('DATABASE', `A-15 device ${deviceSerial} was not persisted.`)
const device = JSON.parse(deviceRaw) as Record<string, unknown>
if (device.name !== deviceName || device.model !== 'BioTime' || device.siteId !== scope.siteId || device.clientName !== clientName || device.retired !== false) {
  throw new HarnessError('DATABASE', `A-15 SHUT0405 device read-back differs: ${JSON.stringify(device)}.`)
}

const output = {
  database,
  scope: { clientName, ...scope, departmentName },
  shift: { actor: `${shiftLogin} / entity-scoped project manager`, created: shiftCreated, ...shifts[0] },
  cycle: { actor: `${shiftLogin} / entity-scoped project manager`, created: cycleCreated, row: cycleOutput },
  cycleAction: cycleResult,
  pattern: { actor: `${shiftLogin} / entity-scoped project manager`, generated: patternGenerated, row: pattern },
  patternAction: patternResult,
  patternDays: { expected: 35, work: 35, rest: 0, publicHoliday: 0, hoursEach: 12, assignments: 0 },
  device: { actor: `${deviceLogin} / entity-scoped project manager`, created: deviceCreated, row: device, uiRows: deviceRows.length, badgesCreated: 0 },
}
save('stage1a-roster-device.json', output)
process.stdout.write(`PASS SHUT0405 R-1/R-2/A-15 ${JSON.stringify({ shiftCreated, cycleCreated, patternGenerated, deviceCreated, patternCode, workDays: 35, restDays: 0, deviceSerial, output: 'data/stage1a-roster-device.json' })}\n`)
