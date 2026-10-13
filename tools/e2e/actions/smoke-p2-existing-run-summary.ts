import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loginAs } from '../auth.js'
import { loadConfig } from '../config.js'
import { readonlyQuery } from '../sql.js'
import { HarnessError } from '../errors.js'
import { p2 } from './index.js'

/** Read-only smoke for selecting an existing P-2 run and reporting the UI's visible slip amounts. */
export async function runP2ExistingRunSummarySmoke() {
  const config = loadConfig()
  const required = (name: string) => {
    const value = process.env[name]?.trim()
    if (!value) throw new HarnessError('CONFIGURATION', `Set ${name} for the P-2 existing-run summary smoke.`)
    return value
  }
  const dbPrefix = required('TAJWAL_E2E_P2_SUMMARY_DB_PREFIX')
  if (!config.expectedDb?.startsWith(dbPrefix) || !/^tajwal_qa_[a-z0-9_]+$/.test(config.expectedDb)) {
    throw new HarnessError('CONFIGURATION', 'P-2 summary smoke database does not match its QA prefix guard.')
  }
  const period = required('TAJWAL_E2E_P2_SUMMARY_PERIOD')
  const versionKind = required('TAJWAL_E2E_P2_SUMMARY_KIND')
  const sequence = Number(required('TAJWAL_E2E_P2_SUMMARY_SEQUENCE'))
  const returnedRunId = required('TAJWAL_E2E_P2_SUMMARY_RUN_ID')
  const actor = required('TAJWAL_E2E_P2_SUMMARY_ACTOR')
  const scope = required('TAJWAL_E2E_P2_SUMMARY_SCOPE')
  const evidence = process.env.TAJWAL_E2E_P2_SUMMARY_EVIDENCE?.trim() || 'none'
  if (evidence !== 'none' && evidence !== 'shot' && evidence !== 'full') {
    throw new HarnessError('CONFIGURATION', 'P-2 summary evidence must be none, shot, or full.')
  }
  const expectedRows = process.env.TAJWAL_E2E_P2_SUMMARY_EXPECTED_ROWS?.trim()
    ? Number(process.env.TAJWAL_E2E_P2_SUMMARY_EXPECTED_ROWS)
    : null
  if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(period)) throw new HarnessError('CONFIGURATION', 'P-2 summary period must be YYYY-MM.')
  if (!['audit', 'post_audit', 'payment'].includes(versionKind)) throw new HarnessError('CONFIGURATION', 'P-2 summary kind must be audit, post_audit, or payment.')
  if (!Number.isSafeInteger(sequence) || sequence < 1) throw new HarnessError('CONFIGURATION', 'P-2 summary sequence must be a positive integer.')
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(returnedRunId)) throw new HarnessError('CONFIGURATION', 'P-2 summary run id has an invalid shape.')
  if (!/^[A-Za-z0-9_-]+$/.test(scope)) throw new HarnessError('CONFIGURATION', 'P-2 summary scope must be a safe department key.')
  if (expectedRows !== null && (!Number.isSafeInteger(expectedRows) || expectedRows < 1)) throw new HarnessError('CONFIGURATION', 'P-2 expected rows must be a positive integer when supplied.')

  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: actor })
  try {
    const page = await loginAs(context, actor, config)
    const ui = await p2.readExistingRunSummary(page, {
      month: period,
      scope,
      versionKind: versionKind as 'audit' | 'post_audit' | 'payment',
      sequence,
      returnedRunId,
    }, { config, evidence, evidenceKey: 'p2-existing-run-summary' })
    const expectedRaw = readonlyQuery(`
      WITH selected_runs AS (
        SELECT r.id, r.status, r.sequence, r.version_kind, ap.department_id, ap.year_month
          FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
         WHERE r.id='${returnedRunId}'
      )
      SELECT json_build_object(
        'database', current_database(),
        'runCount', (SELECT count(*) FROM selected_runs),
        'runId', (SELECT id::text FROM selected_runs LIMIT 1),
        'departmentId', (SELECT department_id::text FROM selected_runs LIMIT 1),
        'yearMonth', (SELECT year_month FROM selected_runs LIMIT 1),
        'versionKind', (SELECT version_kind FROM selected_runs LIMIT 1),
        'sequence', (SELECT sequence FROM selected_runs LIMIT 1),
        'rows', COALESCE((
          SELECT json_agg(json_build_object(
            'alias', coalesce(substring(p.name_ar from '(E[0-9]{2})'), substring(p.name_en from '(E[0-9]{2})')),
            'gross', ps.gross::text, 'deductions', ps.deductions::text,
            'net', ps.net::text, 'status', ps.status
          ) ORDER BY coalesce(substring(p.name_ar from '(E[0-9]{2})'), substring(p.name_en from '(E[0-9]{2})')))
          FROM selected_runs sr JOIN payslip ps ON ps.payroll_run_id=sr.id
          JOIN person p ON p.id=ps.person_id
          WHERE p.name_ar ~ 'E[0-9]{2}' OR p.name_en ~ 'E[0-9]{2}'
        ), '[]'::json)
      )::text`, { name: 'gx-b1-r2-p2-existing-run-summary-source', config }).result.trim()
    if (!expectedRaw) throw new HarnessError('DATABASE', 'P-2 existing-run summary readback returned no database row.')
    const sql = JSON.parse(expectedRaw) as {
      database: string
      runCount: number
      runId: string | null
      departmentId: string | null
      yearMonth: string | null
      versionKind: string | null
      sequence: number | null
      rows: Array<{ alias: string; gross: string; deductions: string; net: string; status: string }>
    }
    assert.equal(sql.database, config.expectedDb)
    assert.equal(sql.runCount, 1, 'The returned P-2 run id must identify one existing run.')
    assert.equal(ui.selectedRunId, returnedRunId, 'P-2 must display the run id selected by the smoke input.')
    assert.equal(sql.runId, ui.selectedRunId, 'The selected P-2 row and guarded SQL readback must point to the same run.')
    assert.equal(sql.yearMonth, period, 'The selected run must belong to the requested month.')
    assert.equal(sql.departmentId, ui.departmentId, 'The selected run must belong to the department resolved by the P-2 period picker.')
    assert.equal(sql.versionKind, versionKind, 'The selected run must have the exact requested version kind.')
    assert.equal(sql.sequence, sequence, 'The selected run must have the requested sequence.')
    if (expectedRows !== null) assert.equal(sql.rows.length, expectedRows, 'SQL slip count must match the configured cohort size.')
    assert.equal(ui.payslipApi.status, 200, 'The passive P-2 GET /payslips response must succeed.')
    assert.equal(ui.payslipApi.totalRowCount, sql.rows.length, 'The P-2 payslip API total must match SQL.')
    const apiAliases = ui.payslipApi.rows.map((row) => row.alias).filter((alias): alias is string => alias !== null).sort()
    assert.deepEqual(apiAliases, sql.rows.map((row) => row.alias).sort(), 'P-2 API rows must map to the same safe alias set as SQL.')
    assert.equal(ui.visibleRows, sql.rows.length, 'P-2 must visibly render every SQL slip on the selected run.')
    const sqlAliases = sql.rows.map((row) => row.alias).sort()
    const uiAliases = ui.rows.map((row) => row.alias).filter((alias): alias is string => alias !== null).sort()
    assert.deepEqual(uiAliases, sqlAliases, 'P-2 rendered rows must map to the same alias set as the guarded SQL read.')

    const sqlByAlias = new Map(sql.rows.map((row) => [row.alias, row]))
    const apiByAlias = new Map(ui.payslipApi.rows.map((row) => [row.alias, row]))
    const comparisons = ui.rows.map((row) => {
      const source = row.alias ? sqlByAlias.get(row.alias) : undefined
      const api = row.alias ? apiByAlias.get(row.alias) : undefined
      return {
        alias: row.alias,
        ui: { gross: row.gross, deductions: row.deductions, net: row.net },
        api: api ? { gross: api.gross, deductions: api.deductions, net: api.net } : null,
        sql: source ? { gross: source.gross, deductions: source.deductions, net: source.net } : null,
        fieldsMatch: !!source && row.gross === source.gross && row.deductions === source.deductions && row.net === source.net,
        apiFieldsMatch: !!source && !!api && api.gross === source.gross && api.deductions === source.deductions && api.net === source.net,
      }
    })
    const result = {
      database: config.expectedDb,
      actorRole: 'owning-payroll-role',
      period,
      versionKind,
      sequence,
      selectedRunId: ui.selectedRunId,
      selectedDepartmentId: ui.departmentId,
      ui: {
        statusText: ui.statusText,
        visibleRows: ui.visibleRows,
        visibleTotals: ui.visibleTotals,
        undefinedDisplayFields: ui.undefinedDisplayFields,
      },
      api: ui.payslipApi,
      sql: { runCount: sql.runCount, rowCount: sql.rows.length },
      comparisons,
      outcome: ui.undefinedDisplayFields.length ? 'undefined-values-visible-in-p2' : comparisons.every((row) => row.fieldsMatch) ? 'ui-matches-sql' : 'ui-format-differs-from-sql',
      evidenceKey: 'p2-existing-run-summary',
    }
    mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
    writeFileSync(path.join(config.runDir, 'data/p2-existing-run-summary.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`PASS p2-existing-run-summary ${JSON.stringify({ outcome: result.outcome, rows: ui.visibleRows, undefinedFields: ui.undefinedDisplayFields.length })}\n`)
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

if (process.argv[1]?.endsWith('/smoke-p2-existing-run-summary.ts')) await runP2ExistingRunSummarySmoke()
