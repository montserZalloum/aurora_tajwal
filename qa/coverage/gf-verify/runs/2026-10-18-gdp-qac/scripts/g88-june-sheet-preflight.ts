import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { t2 } from '../../../../../../tools/e2e/actions/index.js'
import {
  ALIAS,
  evidenceStep,
  loadPrivateTarget,
  loadSensitiveIdentifiers,
  readback,
  saveJson,
} from './g88-support.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = config.expectedDb
const actor = 'QA-GDPC-G88-SUPERVISOR'
const date = '2026-06-01'
if (config.expectedDb !== database || config.apiPort !== 3763 || config.appPort !== 4963) {
  throw new Error('G-88 T-2 daily-sheet preflight requires the guarded GDP-QAC clone and assigned ports.')
}
const target = await loadPrivateTarget(config)
const sensitive = await loadSensitiveIdentifiers(config, target)
const databaseState = readback(config, `SELECT json_build_object(
  'database',current_database(),'alias','${ALIAS}',
  'attendanceRecords',(SELECT count(*) FROM attendance_record ar WHERE ar.person_id='${target.personId}' AND ar.entry_date=DATE '${date}'),
  'dailySheetExists',EXISTS(SELECT 1 FROM daily_sheet ds WHERE ds.department_id=(SELECT department_id FROM employment_contract WHERE id='${target.contractId}') AND ds.sheet_date=DATE '${date}')
)::text`, 'g88-june-first-sheet-preflight-db')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
let readiness: Record<string, unknown> | null = null
let failure: Record<string, unknown> | null = null
try {
  const page = await loginAs(context, actor, config)
  try {
    readiness = await evidenceStep({
      page, config, actor, screen: 'T-2', action: 'Read June 1 daily-sheet readiness for the imported attendance',
      expected: 'T-2 renders the imported June 1 attendance and identifies the remaining daily-sheet approval steps.',
      evidenceKey: 'g88-june-first-t2-readiness', identifiers: sensitive,
      fn: () => t2.readDailySheetReadiness(page, { date, site: target.site, department: target.department, allowEmpty: true }, { config, evidence: 'none' }),
    }) as Record<string, unknown>
  } catch (error) {
    failure = {
      classification: error instanceof ProductError ? 'environment/setup' : error instanceof HarnessError ? 'harness' : 'uncertain',
      kind: error instanceof HarnessError ? error.kind : error instanceof ProductError ? error.kind : 'UNKNOWN',
      message: error instanceof Error ? error.message : 'T-2 readiness failed without a typed error.',
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const safeReadiness = readiness ? {
  ready: readiness.ready,
  date: readiness.date,
  blockers: Array.isArray(readiness.blockers) ? (readiness.blockers as Array<Record<string, unknown>>).map((blocker) => ({
    kind: blocker.kind,
    day: blocker.day,
    description: blocker.description,
    resolutionLabel: (blocker.resolution as Record<string, unknown> | null)?.label ?? null,
  })) : [],
  signControlPresent: readiness.signControlPresent,
  signDisabled: readiness.signDisabled,
  signReason: readiness.signReason,
  panelBlockerCount: readiness.panelBlockerCount,
} : null
const result = {
  database,
  alias: ALIAS,
  actor,
  firstDate: date,
  databaseState,
  t2: safeReadiness,
  failure,
  classification: failure?.classification ?? (safeReadiness?.ready === true ? 'PASS' : 'environment/setup'),
  result: safeReadiness?.ready === true ? 'PASS' : 'BLOCKED',
}
saveJson(config, 'g88-june-sheet-preflight.json', result)
process.stdout.write(`${result.result} G-88 T-2 June 1 readiness preflight; classification=${result.classification}.\n`)
