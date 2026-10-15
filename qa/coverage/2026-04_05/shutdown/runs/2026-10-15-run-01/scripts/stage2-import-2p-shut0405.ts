import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t5 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'

type World = {
  people: Array<{ alias: string; personId: string }>
  contractVersions: Array<{ alias: string; contract: { id: string; effective_from: string; effective_to: string | null; pay_rate: number } }>
  cycle: { id: string; period_start: string; period_end: string }
  stage1aSetupReadback: { device: { serial: string; siteName: string } }
  rosterPatterns: Array<{ pattern: { code: string }; patternDays: Array<{ day_kind: string; shift_type_id: string }> }>
}
type Manifest = { outputs: Record<string, { event_count: number; self_test: { passed: boolean; employees_checked: number; nonzero_days_with_pair: number } }>; alias_to_synthetic_badge: Record<string, string> }
type Segment = {
  pairId: string
  personId: string
  entryDate: string
  contractId: string | null
  heldByItemId: string | null
  durationSeconds: number
  dayClass: string | null
  patternCode: string | null
  requiredSeconds: number | null
  rosterSeconds: number | null
  shiftTypeId: string | null
  shiftName: string | null
  attendanceId: string | null
  attendanceContractId: string | null
  attendanceDate: string | null
  deviceSeconds: number | null
  payableSeconds: number | null
  half: string
}

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 two-person T-5 import requires the guarded _snap_world working DB and ports 3650/4823.')
}
const runDir = config.runDir
const punchesDir = path.resolve(runDir, '../../punches')
const fileName = 'SHUT-2026-04_05-SYNTHETIC-2p.xlsx'
const fullFileName = 'SHUT-2026-04_05-SYNTHETIC.xlsx'
const filePath = path.join(punchesDir, fileName)
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as World
const device = world.stage1aSetupReadback.device
const manifest = JSON.parse(readFileSync(path.join(punchesDir, 'manifest.json'), 'utf8')) as Manifest
const expectedEvents = manifest.outputs[fileName]?.event_count
const cohort = ['S027', 'S002']
const artifactPath = path.join(runDir, 'data/stage2-shut0405-import-2p.json')
const aliasesById = new Map(world.people.map((person) => [person.personId, person.alias]))
const expectedContract = (alias: string, date: string) => world.contractVersions
  .filter((entry) => entry.alias === alias && entry.contract.effective_from <= date
    && (!entry.contract.effective_to || date < entry.contract.effective_to))
  .sort((a, b) => b.contract.effective_from.localeCompare(a.contract.effective_from))[0]?.contract.id ?? null
const sourceSelfTest = manifest.outputs[fileName]?.self_test
if (expectedEvents !== 46 || sourceSelfTest?.passed !== true || sourceSelfTest.employees_checked !== 2
  || sourceSelfTest.nonzero_days_with_pair !== 23 || cohort.some((alias) => !manifest.alias_to_synthetic_badge[alias])) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 two-person source fixture must be the 46-event S027/S002 subset with 23 source pairs.')
}
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const prior = JSON.parse(readonlyQuery(`
  SELECT json_build_object(
    'database',current_database(),
    'site',(SELECT s.name_ar FROM device d JOIN site s ON s.id=d.site_id WHERE d.serial=${q(device.serial)} AND d.retired_at IS NULL),
    'activeDevices',(SELECT count(*)::int FROM device WHERE serial=${q(device.serial)} AND retired_at IS NULL),
    'priorBatches',(SELECT count(*)::int FROM import_batch ib JOIN device d ON d.id=ib.device_id
      WHERE d.serial=${q(device.serial)} AND ib.source_file_name IN (${q(fileName)},${q(fullFileName)})),
    'priorBatchId',(SELECT ib.id FROM import_batch ib JOIN device d ON d.id=ib.device_id
      WHERE d.serial=${q(device.serial)} AND ib.source_file_name=${q(fileName)} ORDER BY ib.imported_at DESC LIMIT 1),
    'priorBatchStatus',(SELECT ib.status FROM import_batch ib JOIN device d ON d.id=ib.device_id
      WHERE d.serial=${q(device.serial)} AND ib.source_file_name=${q(fileName)} ORDER BY ib.imported_at DESC LIMIT 1),
    'deviceEvents',(SELECT count(*)::int FROM punch_event WHERE device_serial=${q(device.serial)}),
    'activePairs',(SELECT count(*)::int FROM punch_pair pp JOIN import_batch ib ON ib.id=pp.import_batch_id
      JOIN device d ON d.id=ib.device_id WHERE d.serial=${q(device.serial)} AND pp.superseded_by_pair_id IS NULL)
  )::text
`, { name: 'stage2-shut0405-t5-two-person-preflight', config }).result.trim()) as Record<string, unknown>
const freshBoundary = prior.priorBatches === 0 && prior.deviceEvents === 0 && prior.activePairs === 0
const reusableImportedBoundary = prior.priorBatches === 1 && prior.priorBatchId && prior.priorBatchStatus === 'completed'
  && prior.deviceEvents === expectedEvents && prior.activePairs === 23
if (prior.database !== config.expectedDb || prior.site !== device.siteName || prior.activeDevices !== 1
  || (!freshBoundary && !reusableImportedBoundary)) {
  throw new HarnessError('CONFIGURATION', `T-5 two-person import refused: DB is not at _snap_world boundary: ${JSON.stringify(prior)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-SHUT0405-PM' })
let preview: Awaited<ReturnType<typeof t5.uploadPreview>> | null = null
let confirmation: Awaited<ReturnType<typeof t5.confirmImport>> | null = null
let importList: Awaited<ReturnType<typeof t5.readImportList>> | null = null
let cleaning: Awaited<ReturnType<typeof t5.readCleaningReport>> | null = null
try {
  const page = await loginAs(context, 'QA-SHUT0405-PM', config)
  if (reusableImportedBoundary) {
    importList = await t5.readImportList(page, { sourceFileName: fileName }, {
      config, evidence: 'shot', evidenceKey: 'stage2-t5-shut0405-two-person-import-list',
    })
    if (importList.matchingVisibleRows !== 1) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', `T-5 import list did not show exactly one prior two-person batch: ${JSON.stringify(importList)}`)
    }
    cleaning = await t5.readCleaningReport(page, { sourceFileName: fileName, batchId: String(prior.priorBatchId) }, {
      config, evidence: 'shot', evidenceKey: 'stage2-t5-shut0405-two-person-cleaning',
    })
  } else {
    preview = await t5.uploadPreview(page, { filePath, deviceSerial: device.serial, templateName: 'BioTime export' }, {
      config, evidence: 'shot', evidenceKey: 'stage2-t5-shut0405-two-person-preview',
    })
    if (preview.httpStatus < 200 || preview.httpStatus >= 300 || preview.summary.rows !== expectedEvents
      || preview.summary.valid !== expectedEvents || preview.summary.invalid !== 0 || !preview.summary.canConfirm || preview.summary.errors.length) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', `T-5 two-person preview differs from the REF fixture: ${JSON.stringify(preview.summary)}`)
    }
    confirmation = await t5.confirmImport(page, { config, evidence: 'shot', evidenceKey: 'stage2-t5-shut0405-two-person-imported' })
    if (confirmation.httpStatus < 200 || confirmation.httpStatus >= 300 || !confirmation.batchId) {
      throw new ProductError('API_NON_2XX', `T-5 two-person import returned HTTP ${confirmation.httpStatus}.`, { status: confirmation.httpStatus })
    }
    cleaning = await t5.readCleaningReport(page, { sourceFileName: fileName, batchId: confirmation.batchId }, { config })
    importList = await t5.readImportList(page, { sourceFileName: fileName }, { config })
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const batchId = confirmation?.batchId ?? String(prior.priorBatchId)
const people = world.people.filter((person) => cohort.includes(person.alias))
const personIds = people.map((person) => q(person.personId)).join(',')
const raw = readonlyQuery(`
  WITH batch AS (
    SELECT ib.id,ib.status,ib.row_count,ib.inserted_count,ib.quarantined_count,ib.source_file_name,d.serial,s.name_ar AS site_name
      FROM import_batch ib JOIN device d ON d.id=ib.device_id JOIN site s ON s.id=d.site_id WHERE ib.id=${q(batchId)}
  ), pair_readback AS (
    SELECT pp.id AS pair_id,pp.person_id,pp.entry_date::text,pp.employment_contract_id,pp.held_by_item_id,
      pp.duration_seconds,pp.superseded_by_pair_id,
      rd.day_kind,rd.pattern_code,rd.required_seconds,rd.roster_seconds,pd.shift_type_id,st.name_ar AS shift_name,
      ar.id AS attendance_id,ar.employment_contract_id AS attendance_contract_id,ar.entry_date::text AS attendance_date,
      ar.device_seconds,ar.payable_seconds
    FROM punch_pair pp
    LEFT JOIN attendance_record ar ON ar.person_id=pp.person_id AND ar.employment_contract_id=pp.employment_contract_id
      AND ar.entry_date=pp.entry_date AND NOT ar.voided_by_reattribution
    LEFT JOIN LATERAL rostering_day(ARRAY[pp.employment_contract_id]::text[],pp.entry_date,pp.entry_date,'payroll') rd ON true
    LEFT JOIN pattern_assignment pa ON pa.employment_contract_id=pp.employment_contract_id
      AND pa.valid_from<=pp.entry_date AND (pa.valid_to IS NULL OR pp.entry_date<pa.valid_to)
    LEFT JOIN pattern_day pd ON pd.roster_pattern_id=pa.roster_pattern_id AND pd.date=pp.entry_date
    LEFT JOIN shift_type st ON st.id=pd.shift_type_id
    WHERE pp.import_batch_id=${q(batchId)} AND pp.person_id IN (${personIds})
  )
  SELECT json_build_object(
    'database',current_database(),
    'batch',(SELECT json_build_object('id',id,'status',status,'rowCount',row_count,'insertedCount',inserted_count,
      'quarantinedCount',quarantined_count,'sourceFileName',source_file_name,'deviceSerial',serial,'siteName',site_name) FROM batch),
    'events',(SELECT json_build_object('count',count(*)::int,'resolved',count(*) FILTER(WHERE resolution_status='resolved')::int,
      'quarantined',count(*) FILTER(WHERE resolution_status='quarantined')::int) FROM punch_event WHERE import_batch_id=${q(batchId)}),
    'pairs',(SELECT json_build_object('count',count(*)::int,'held',count(*) FILTER(WHERE held_by_item_id IS NOT NULL)::int,
      'active',count(*) FILTER(WHERE superseded_by_pair_id IS NULL)::int) FROM pair_readback),
    'segments',COALESCE((SELECT json_agg(json_build_object('pairId',pair_id,'personId',person_id,'entryDate',entry_date,
      'contractId',employment_contract_id,'heldByItemId',held_by_item_id,'durationSeconds',duration_seconds,
      'dayClass',day_kind,'patternCode',pattern_code,'requiredSeconds',required_seconds,'rosterSeconds',roster_seconds,
      'shiftTypeId',shift_type_id,'shiftName',shift_name,'attendanceId',attendance_id,
      'attendanceContractId',attendance_contract_id,'attendanceDate',attendance_date,'deviceSeconds',device_seconds,
      'payableSeconds',payable_seconds,'half',CASE WHEN entry_date <= '2026-04-30' THEN '2026-04' ELSE '2026-05' END)
      ORDER BY person_id,entry_date,pair_id) FROM pair_readback),'[]'::json)
  )::text
`, { name: 'stage2-shut0405-t5-two-person-segment-readback', config })
const readback = JSON.parse(raw.result.trim()) as {
  database: string
  batch: Record<string, unknown>
  events: { count: number; resolved: number; quarantined: number }
  pairs: { count: number; held: number; active: number }
  segments: Segment[]
}
const segments = readback.segments.map((row) => {
  const alias = aliasesById.get(row.personId) ?? null
  return { ...row, alias, expectedContractId: alias ? expectedContract(alias, row.entryDate) : null,
    expectedBadge: alias ? manifest.alias_to_synthetic_badge[alias] ?? null : null }
})
const mismatches = segments.filter((row) => !row.alias || !cohort.includes(row.alias)
  || row.contractId !== row.expectedContractId || row.heldByItemId !== null || row.dayClass !== 'work'
  || row.requiredSeconds !== 43_200 || row.shiftName === null || row.attendanceId === null
  || row.attendanceContractId !== row.contractId || row.attendanceDate !== row.entryDate
  || row.deviceSeconds !== row.durationSeconds || row.half !== (row.entryDate <= '2026-04-30' ? '2026-04' : '2026-05'))
const pairCountsByAlias = Object.fromEntries(cohort.map((alias) => [alias, segments.filter((row) => row.alias === alias).length]))
const result = {
  database: config.expectedDb,
  actor: 'QA-SHUT0405-PM / entity-scoped project manager / T-5 import owner',
  fileName,
  aliases: cohort,
  expectedEvents,
  preflight: prior,
  preview: preview ? { httpStatus: preview.httpStatus, rows: preview.summary.rows, valid: preview.summary.valid,
    invalid: preview.summary.invalid, canConfirm: preview.summary.canConfirm, errors: preview.summary.errors } : null,
  confirmation,
  reusedPriorCommittedImport: reusableImportedBoundary,
  importList,
  cleaning: { status: cleaning!.status, totals: cleaning!.totals, ruleGroups: cleaning!.ruleGroups,
    quarantineRowsVisible: cleaning!.quarantineRowsVisible },
  eventCounts: readback.events,
  pairCounts: readback.pairs,
  pairCountsByAlias,
  pairs: segments,
  mismatchCount: mismatches.length,
  mismatches,
  sqlEvidence: raw.path,
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(artifactPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: result.database, batchId, eventCount: readback.events.count,
  pairCount: readback.pairs.count, held: readback.pairs.held, pairsByAlias: pairCountsByAlias, mismatches: mismatches.length, sqlEvidence: raw.path })}\n`)
if (readback.database !== config.expectedDb || readback.events.count !== 46 || readback.events.resolved !== 46
  || readback.events.quarantined !== 0 || readback.pairs.count !== 23 || readback.pairs.held !== 0
  || segments.length !== 23 || mismatches.length) {
  throw new HarnessError('DATABASE', `SHUT0405 two-person segment gate needs review before full import: ${JSON.stringify({ pairs: segments.length, mismatches, held: readback.pairs.held })}.`)
}
