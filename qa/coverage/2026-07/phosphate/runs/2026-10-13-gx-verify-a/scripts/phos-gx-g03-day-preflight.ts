import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/auth.js'
import { t2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/actions/index.js'

const config = loadConfig()
if (!['tajwal_qa_gx_a_g03_dual', 'tajwal_qa_gx_a_g03_no_t2'].includes(config.expectedDb)) {
  throw new Error('G-03 day preflight requires a guarded G-03 clone.')
}
const date = '2026-07-06'
const alias = 'E18'
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
const query = `select distinct pe.name_ar from person pe join attendance_record ar on ar.person_id=pe.id where pe.name_ar ~ '${alias}' and ar.entry_date=DATE '${date}' and ar.out_of_roster order by pe.name_ar`
const personNameMatches = execFileSync('psql', ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', query], { encoding: 'utf8' })
  .split(/\r?\n/).map((value) => value.trim()).filter(Boolean)
if (personNameMatches.length !== 1) throw new Error('The guarded SQL read did not resolve one source person for the selected alias/date.')
const personName = personNameMatches[0]!
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-121' })
try {
  const page = await loginAs(context, 'U-121', config)
  const sheet = await t2.readDailySheet(page, { date, site, department }, { config })
  const matches = sheet.rows.filter((row) => Object.values(row).some((value) => new RegExp(alias).test(String(value))))
  const aliasTokens = [...new Set(sheet.rows.flatMap((row) => Object.values(row).flatMap((value) => String(value).match(/E\d{2}/g) ?? [])))].sort()
  if (matches.length !== 1) {
    const safe = {
      database: config.expectedDb, actor: 'U-121', alias, date,
      rowCount: sheet.rows.length,
      columnKeys: sheet.rows[0] ? Object.keys(sheet.rows[0]) : [],
      aliasTokens,
      aliasRowMatchCount: matches.length,
      jobNumberColumnAvailable: sheet.rows.some((row) => Object.keys(row).some((key) => /رقم|job/i.test(key))),
    }
    await mkdir(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
    await writeFile(`${config.runDir}/data/g03-day-preflight-diagnostic-${config.expectedDb}.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`${JSON.stringify(safe)}\n`)
    throw new Error('T-2 candidate selection needs the sanitized row-key diagnostic.')
  }
  const jobNumberAvailable = Boolean(matches[0]!['الرقم الموحد']?.trim())
  const cell = await t2.readDailySheetGridCell(page, { date, site, department, worker: personName }, { config })
  const readiness = await t2.readDailySheetReadiness(page, { date, site, department }, { config })
  const blockerRows = Array.isArray(readiness.blockers) ? readiness.blockers as Array<Record<string, unknown>> : []
  const byKind = blockerRows.reduce<Record<string, number>>((counts, row) => {
    const kind = typeof row.kind === 'string' ? row.kind : 'unknown'
    counts[kind] = (counts[kind] ?? 0) + 1
    return counts
  }, {})
  const safe = {
    database: config.expectedDb,
    actor: 'U-121',
    alias,
    date,
    site: 'PHOSPHATE site (alias-only case record)',
    department: 'PHOSPHATE department (alias-only case record)',
    gridRowCount: sheet.rows.length,
    uniqueCandidateRow: true,
    jobNumberAvailableInUi: jobNumberAvailable,
    cell: { recordPresent: cell.recordPresent, locked: cell.locked, segmentCount: cell.segmentCount, segments: cell.segments },
    readiness: { ready: readiness.ready, blockerCount: blockerRows.length, blockersByKind: byKind },
  }
  await mkdir(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  await writeFile(`${config.runDir}/data/g03-day-preflight-${config.expectedDb}.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
