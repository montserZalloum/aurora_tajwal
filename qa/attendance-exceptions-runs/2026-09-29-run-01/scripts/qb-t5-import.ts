import fs from 'node:fs'
import * as t5 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/t5.ts'
import { classifyFailure, openActor, readSql, RUN, updateCase, writeJson } from './qb-lib.ts'

const deviceSerial = 'QP1-PHX-DEV-01'
const firstName = 'QP1-batch-1-july.xlsx'
const secondName = 'QP1-batch-2-derived-june.xlsx'
const firstFile = `${RUN}/data/imports/${firstName}`
const secondFile = `${RUN}/data/imports/${secondName}`
const expected = JSON.parse(fs.readFileSync(`${RUN}/data/QB01-pre-observation-expectations.json`, 'utf8'))

const outcomeSql = `
WITH selected_batches AS (
  SELECT id, source_file_name, status, row_count, physical_rows, inserted_count,
         quarantined_count, source_kind, cleaning_report
  FROM public.import_batch
  WHERE source_file_name IN ('QP1-batch-1-july.xlsx', 'QP1-batch-2-derived-june.xlsx')
), cohort AS (
  SELECT id, substring(name_ar from 'QP1-E0[1-6]') AS alias
  FROM public.person WHERE name_ar LIKE '%QP1-E0%'
), event_counts AS (
  SELECT COALESCE(c.alias, 'UNRESOLVED') AS alias, b.source_file_name,
         pe.cleaning_state, pe.resolution_status, pe.resolution_reason,
         count(*) AS event_count, count(DISTINCT pe.raw_badge) AS distinct_badges
  FROM public.punch_event pe JOIN selected_batches b ON b.id=pe.import_batch_id
  LEFT JOIN cohort c ON c.id=pe.person_id
  GROUP BY 1,2,3,4,5
), pair_counts AS (
  SELECT COALESCE(c.alias, 'UNRESOLVED') AS alias, b.source_file_name,
         count(*) AS pair_count
  FROM public.punch_pair pp JOIN selected_batches b ON b.id=pp.import_batch_id
  LEFT JOIN cohort c ON c.id=pp.person_id
  GROUP BY 1,2
), queue_counts AS (
  SELECT COALESCE(c.alias, 'UNRESOLVED') AS alias, r.kind, r.status,
         count(*) AS item_count, count(*) FILTER (WHERE r.blocks_close) AS close_blocking_count
  FROM public.review_queue_item r LEFT JOIN cohort c ON c.id=r.person_id
  WHERE r.import_batch_id IN (SELECT id FROM selected_batches)
     OR r.person_id IN (SELECT id FROM cohort)
  GROUP BY 1,2,3
), day_counts AS (
  SELECT c.alias, ar.entry_date, count(*) AS record_count,
         sum(ar.device_seconds) AS device_seconds, sum(ar.payable_seconds) AS payable_seconds,
         string_agg(DISTINCT ar.status, ',') AS statuses
  FROM public.attendance_record ar JOIN cohort c ON c.id=ar.person_id
  WHERE ar.entry_date BETWEEN DATE '2026-06-01' AND DATE '2026-07-31'
  GROUP BY c.alias, ar.entry_date
)
SELECT json_build_object(
  'batches', (SELECT COALESCE(json_agg(json_build_object(
    'file', source_file_name, 'status', status, 'row_count', row_count,
    'physical_rows', physical_rows, 'inserted_count', inserted_count,
    'quarantined_count', quarantined_count, 'source_kind', source_kind,
    'report_totals', cleaning_report->'totals') ORDER BY source_file_name), '[]'::json)
    FROM selected_batches),
  'events', (SELECT COALESCE(json_agg(row_to_json(event_counts)), '[]'::json) FROM event_counts),
  'pairs', (SELECT COALESCE(json_agg(row_to_json(pair_counts)), '[]'::json) FROM pair_counts),
  'queue', (SELECT COALESCE(json_agg(row_to_json(queue_counts)), '[]'::json) FROM queue_counts),
  'days', (SELECT COALESCE(json_agg(row_to_json(day_counts) ORDER BY alias,entry_date), '[]'::json) FROM day_counts)
)`;

function summarizeFirst(raw: any) {
  const aliases: Record<string, { raw: number; states: Record<string, number>; pairs: number; unresolvedBadges: number }> = {}
  for (const item of raw.events ?? []) {
    if (item.source_file_name !== firstName) continue
    const alias = item.alias === 'UNRESOLVED' ? 'QP1-E05' : item.alias
    const target = aliases[alias] ??= { raw: 0, states: {}, pairs: 0, unresolvedBadges: 0 }
    target.raw += Number(item.event_count)
    const state = String(item.cleaning_state ?? 'null')
    target.states[state] = (target.states[state] ?? 0) + Number(item.event_count)
    if (item.alias === 'UNRESOLVED') target.unresolvedBadges = Math.max(target.unresolvedBadges, Number(item.distinct_badges))
  }
  for (const item of raw.pairs ?? []) {
    if (item.source_file_name !== firstName) continue
    const alias = item.alias === 'UNRESOLVED' ? 'QP1-E05' : item.alias
    const target = aliases[alias] ??= { raw: 0, states: {}, pairs: 0, unresolvedBadges: 0 }
    target.pairs += Number(item.pair_count)
  }
  return aliases
}

async function main() {
  const session = await openActor('U-140')
  const progress: Record<string, unknown> = {}
  try {
    progress.before = await t5.readImportList(session.page, { sourceFileName: firstName }, { config: session.config })
    if ((progress.before as any).matchingVisibleRows !== 0) throw new Error('QB02 found a pre-existing QP1 batch; import withheld for idempotence.')

    const preview1 = await t5.uploadPreview(session.page,
      { filePath: firstFile, deviceSerial }, { config: session.config })
    progress.preview1 = preview1
    if (!preview1.summary.canConfirm || preview1.duplicateWarning) {
      throw new Error('QB02 first batch preview was not clean and confirmable; no import was submitted.')
    }
    const confirmed1 = await t5.confirmImport(session.page,
      { config: session.config, evidence: 'shot', evidenceKey: 'QB02-T5-batch1-result' })
    progress.confirmed1 = confirmed1
    const report1 = await t5.readCleaningReport(session.page,
      { sourceFileName: firstName, batchId: confirmed1.batchId ?? undefined },
      { config: session.config, evidence: 'shot', evidenceKey: 'QB02-T5-batch1-cleaning' })
    progress.report1 = report1
    progress.download1 = await t5.downloadCleaningReport(session.page,
      { sourceFileName: firstName, batchId: confirmed1.batchId ?? undefined }, { config: session.config })
    await session.page.reload({ waitUntil: 'domcontentloaded' })
    progress.reload1 = await t5.readImportList(session.page, { sourceFileName: firstName }, { config: session.config })
    const sql1: any = readSql('QB02-T5-batch1', outcomeSql, session.config)
    progress.sql1 = sql1
    const firstAliases = summarizeFirst(sql1)
    const differences: string[] = []
    for (const [alias, target] of Object.entries(expected.batch1.per_alias as Record<string, any>)) {
      if ((firstAliases[alias]?.raw ?? 0) !== target.raw) differences.push(`${alias} raw ${firstAliases[alias]?.raw ?? 0} vs ${target.raw}`)
      if (alias !== 'QP1-E05' && (firstAliases[alias]?.pairs ?? 0) !== target.pairs)
        differences.push(`${alias} pairs ${firstAliases[alias]?.pairs ?? 0} vs ${target.pairs}`)
    }
    if (sql1.batches.filter((row: any) => row.file === firstName).length !== 1) differences.push('batch1 persisted count is not one')
    if (Number(report1.totals.parsed_rows) !== expected.batch1.punch_rows) differences.push('batch1 parsed punch rows differ')
    updateCase({
      caseId: 'QP1-T5-BATCH1', alias: 'QP1-E01…E06', sourceType: 'REAL',
      sourceRows: 'Transaction_July_2026.xlsx/20260804: 774–805, 1002–1042, 1043–1086, 1670–1708, 1422–1479, 347–412',
      expected: { punchRows: 250, perAlias: Object.fromEntries(Object.entries(expected.batch1.per_alias).map(([a, v]: any) => [a, { raw: v.raw, pairs: v.pairs }])) },
      observed: { preview: preview1.summary, confirmation: confirmed1, reportTotals: report1.totals,
        perAlias: firstAliases, unknownE05DeferredUntilMapping: true, download: progress.download1 },
      difference: differences, verdict: differences.length ? 'FAIL' : 'PASS', failureClass: differences.length ? 'product' : undefined,
      actor: 'U-140 project_manager', route: '/attendance/import', action: 'preview and confirm July BioTime batch 1; read cleaning report, attempt download, reload',
      evidence: ['screenshots/QB02-T5-batch1-result.png', 'screenshots/QB02-T5-batch1-cleaning.png', 'data/QB02-T5-batch1-readonly-verification.txt'],
    })
    updateCase({
      caseId: 'QP1-T5-CLEAN-E04', alias: 'QP1-E04', sourceType: 'REAL', sourceRows: 'Transaction_July_2026.xlsx/20260804: 1670–1708',
      expected: { raw: 37, kept: 33, pairs: 16, unpaired: 1, duplicateRows: 2, noiseRows: 2 },
      observed: { alias: firstAliases['QP1-E04'], reportTotals: report1.totals, reportRules: report1.ruleGroups },
      difference: 'Cleaning and queue detail pending specific event and queue readback', verdict: 'UNVERIFIED', failureClass: 'uncertain',
      actor: 'U-140 project_manager', route: '/attendance/import', action: 'read E04 cleaning outcome',
      evidence: ['screenshots/QB02-T5-batch1-cleaning.png', 'data/QB02-T5-batch1-readonly-verification.txt'],
    })

    const duplicate = await t5.probeDuplicateRefusal(session.page,
      { filePath: firstFile, deviceSerial },
      { config: session.config, evidence: 'shot', evidenceKey: 'QB03-T5-duplicate-refusal' })
    progress.duplicate = duplicate
    await session.page.reload({ waitUntil: 'domcontentloaded' })
    progress.reloadDuplicate = await t5.readImportList(session.page, { sourceFileName: firstName }, { config: session.config })
    const sqlDuplicate: any = readSql('QB03-T5-duplicate', outcomeSql, session.config)
    progress.sqlDuplicate = sqlDuplicate
    const oneBatch = sqlDuplicate.batches.filter((row: any) => row.file === firstName).length === 1
    const refused = duplicate.refusedAtPreview || duplicate.confirmation?.result === 'duplicate'
    updateCase({
      caseId: 'QP1-T5-DUPLICATE', alias: 'QP1-E01…E06', sourceType: 'REAL', sourceRows: 'same batch-1 pseudonymised workbook',
      expected: { duplicateRefused: true, batchCount: 1 },
      observed: { warning: duplicate.preview.duplicateWarning, refusedAtPreview: duplicate.refusedAtPreview,
        confirmationResult: duplicate.confirmation?.result ?? null, batchCount: sqlDuplicate.batches.filter((row: any) => row.file === firstName).length },
      difference: refused && oneBatch ? 'none' : 'duplicate created or no refusal observed',
      verdict: refused && oneBatch ? 'PASS' : 'FAIL', failureClass: refused && oneBatch ? undefined : 'product',
      actor: 'U-140 project_manager', route: '/attendance/import', action: 're-upload identical file once and observe duplicate refusal',
      evidence: ['screenshots/QB03-T5-duplicate-refusal.png', 'data/QB03-T5-duplicate-readonly-verification.txt'],
    })

    const preview2 = await t5.uploadPreview(session.page,
      { filePath: secondFile, deviceSerial }, { config: session.config })
    progress.preview2 = preview2
    if (!preview2.summary.canConfirm || preview2.duplicateWarning) throw new Error('QB04 derived June preview was not confirmable.')
    const confirmed2 = await t5.confirmImport(session.page,
      { config: session.config, evidence: 'shot', evidenceKey: 'QB04-T5-batch2-result' })
    progress.confirmed2 = confirmed2
    const report2 = await t5.readCleaningReport(session.page,
      { sourceFileName: secondName, batchId: confirmed2.batchId ?? undefined },
      { config: session.config, evidence: 'shot', evidenceKey: 'QB04-T5-batch2-cleaning' })
    progress.report2 = report2
    await session.page.reload({ waitUntil: 'domcontentloaded' })
    progress.reload2 = await t5.readImportList(session.page, { sourceFileName: secondName }, { config: session.config })
    const sql2: any = readSql('QB04-T5-batch2', outcomeSql, session.config)
    progress.sql2 = sql2
    const batch2Count = sql2.batches.filter((row: any) => row.file === secondName).length
    const batch2Pass = batch2Count === 1 && Number(report2.totals.parsed_rows) === 8
    updateCase({
      caseId: 'QP1-T5-BATCH2', alias: 'QP1-E01/E02/E06', sourceType: 'DERIVED',
      sourceRows: 'Transaction_July_2026.xlsx/20260804: 799/798, 1021/1020, 1019/1018, 356/354 (date-only June shift)',
      expected: { punchRows: 8, batchCount: 1, June17Recognized: true },
      observed: { preview: preview2.summary, confirmation: confirmed2, reportTotals: report2.totals,
        batchCount: batch2Count, queue: sql2.queue },
      difference: batch2Pass ? 'none for import count; case classifications judged in later QB stages' : 'batch2 count or parsed rows differ',
      verdict: batch2Pass ? 'PASS' : 'FAIL', failureClass: batch2Pass ? undefined : 'product',
      actor: 'U-140 project_manager', route: '/attendance/import', action: 'preview and confirm derived June batch 2; reload cleaning report',
      evidence: ['screenshots/QB04-T5-batch2-result.png', 'screenshots/QB04-T5-batch2-cleaning.png', 'data/QB04-T5-batch2-readonly-verification.txt'],
    })
    writeJson('QB02-QB04-t5-import-progress.json', progress)
    console.log(JSON.stringify({ batch1: { preview: preview1.summary, report: report1.totals, differences },
      duplicate: { warned: duplicate.preview.duplicateWarning, refused, oneBatch },
      batch2: { preview: preview2.summary, report: report2.totals, batchCount: batch2Count } }, null, 2))
  } catch (cause) {
    progress.error = { name: cause instanceof Error ? cause.name : 'unknown', message: cause instanceof Error ? cause.message : 'unknown', failureClass: classifyFailure(cause) }
    writeJson('QB02-QB04-t5-import-progress.json', progress)
    throw cause
  } finally {
    await session.close()
  }
}

main().catch((cause) => {
  console.error(`QB T-5 import stopped: ${cause instanceof Error ? cause.message : 'unknown error'}`)
  process.exitCode = 1
})
