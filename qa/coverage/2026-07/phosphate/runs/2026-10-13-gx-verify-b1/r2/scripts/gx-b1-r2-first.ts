import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/errors.js'
import { a12, p1, p2, p4 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b1r2') throw new Error('GX-B1 R2 first P-2 requires the guarded QB1 R2 clone.')
const runDir = config.runDir
const sourceRunDir = path.resolve(runDir, '..')
const org = JSON.parse(readFileSync(path.join(sourceRunDir, 'data/qa-org.json'), 'utf8')) as { departmentId: string }
const oracle = JSON.parse(readFileSync(path.join(sourceRunDir, 'data/gx-b1-independent-oracle.json'), 'utf8')) as {
  rows: Array<{ alias: string; amounts: Record<string, string>; fixtureExcludedFromExcel: boolean; openOwnerQuestionObserveOnly: boolean }>
}
const aliases = ['E04', 'E05', 'E12', 'E16', 'E18', 'E20', 'E25', 'E27', 'E37', 'E39', 'E40']
assert.equal(oracle.rows.length, 11)
assert.deepEqual(oracle.rows.map((row) => row.alias).sort(), [...aliases].sort())

const conventionPath = path.join(sourceRunDir, 'data/gx-b1-convention-activation.json')
const convention = JSON.parse(readFileSync(conventionPath, 'utf8')) as { readback?: { activeSet?: { id?: string; status?: string; ruleCount?: number } } }
const ruleSetId = convention.readback?.activeSet?.id
if (convention.readback?.activeSet?.status !== 'active' || !ruleSetId || convention.readback.activeSet.ruleCount !== 33) {
  throw new Error('First P-2 will not start unless the reviewed convention fork is active and verified.')
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
let checkpoint: Record<string, unknown> = {}
let refusal: Record<string, unknown> | null = null
try {
  const page = await loginAs(context, 'U-104', config)
  const completeness = await a12.readCompleteness(page, { ruleSetId }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-A12-post-activation-read' })
  const dashboard = await p1.readCycleDashboard(page, { month: '2026-07' }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P1-July-readiness' })
  const selected = await p2.selectPeriod(page, { month: '2026-07', scope: org.departmentId }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P2-July-period-selected' })
  const blockersBeforeRun = await p2.readBlockers(page, {}, { config, evidence: 'none' })
  let run: Awaited<ReturnType<typeof p2.runPayroll>> | null = null
  try {
    run = await p2.runPayroll(page, { month: '2026-07', scope: org.departmentId, stage: 'audit' }, {
      config,
      evidence: 'full',
      evidenceKey: 'GX-B1-R2-P2-July-first-audit',
    })
  } catch (error) {
    if (!(error instanceof ProductError) || error.status !== 409) throw error
    const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
    const nestedError = payload.error && typeof payload.error === 'object' ? payload.error as Record<string, unknown> : {}
    const details = payload.details && typeof payload.details === 'object' ? payload.details as Record<string, unknown> : {}
    const firstGap = Array.isArray(details.gaps) && details.gaps[0] && typeof details.gaps[0] === 'object'
      ? details.gaps[0] as Record<string, unknown>
      : {}
    refusal = {
      outcome: 'refused-before-run-creation',
      httpStatus: error.status,
      code: typeof payload.code === 'string' ? payload.code : typeof nestedError.code === 'string' ? nestedError.code : null,
      messageEn: typeof payload.message_en === 'string' ? payload.message_en : typeof nestedError.message_en === 'string' ? nestedError.message_en : null,
      traceId: typeof payload.trace_id === 'string' ? payload.trace_id : typeof nestedError.trace_id === 'string' ? nestedError.trace_id : null,
      details: {
        missing: details.missing ?? null,
        stale: details.stale ?? null,
        halted: details.halted ?? null,
        unassessedDays: details.unassessed_days ?? details.unassessedDays ?? null,
        totalGaps: details.total_gaps ?? details.totalGaps ?? null,
        firstGapDate: typeof firstGap.date === 'string' ? firstGap.date : null,
        firstGapKind: typeof firstGap.gap === 'string' ? firstGap.gap : null,
      },
      runCreated: false,
    }
    checkpoint = {
      database: config.expectedDb,
      actor: 'U-104/payroll_accountant',
      case: 'P-2 first July audit after completed activation refresh',
      period: '2026-07',
      stage: 'audit',
      readiness: {
        a12PostActivation: { reportLoaded: completeness.reportLoaded, rowCount: completeness.rows.length, rows: completeness.rows },
        p1JulyDashboardRows: dashboard.rows,
        p2SelectedPeriod: selected,
        p2BlockersBeforeRun: blockersBeforeRun,
      },
      result: refusal,
      class: 'uncertain',
      evidence: {
        fullTrace: 'traces/gx-b1-r2-p2-july-first-audit.zip',
        beforeScreenshot: 'screenshots/gx-b1-r2-p2-july-first-audit-before.png',
        afterScreenshot: 'screenshots/gx-b1-r2-p2-july-first-audit-after.png',
      },
      actionsUsed: ['a12.readCompleteness', 'p1.readCycleDashboard', 'p2.selectPeriod', 'p2.readBlockers', 'p2.runPayroll'],
      capturedAt: new Date().toISOString(),
    }
  }
  if (refusal) {
    // The shared P-2 action already captured the refusal trace and journey row. Keep
    // this artifact sanitized to counts/date and the trace id; never persist gap identities.
  } else if (!run?.id) {
    throw new Error(`P-2 first audit returned no run id: ${JSON.stringify(run?.response)}`)
  } else {
  const successfulRun = run

  const safeRunId = successfulRun.id.replaceAll("'", "''")
  const sql = `
    SELECT json_build_object(
      'database', current_database(),
      'run', (SELECT json_build_object('id',pr.id,'status',pr.status,'versionKind',pr.version_kind,'sequence',pr.sequence,
        'periodId',pr.accounting_period_id,'period',ap.year_month,'ruleSnapshotId',pr.rule_snapshot_id,
        'ruleSetVersion',pr.rule_set_version,'progressDone',pr.progress_done,'progressTotal',pr.progress_total,
        'haltReasons',pr.halt_reasons,'computedByLogin',(SELECT ua.login FROM user_account ua WHERE ua.id=pr.computed_by))
        FROM payroll_run pr LEFT JOIN accounting_period ap ON ap.id=pr.accounting_period_id WHERE pr.id='${safeRunId}'),
      'slips', COALESCE((
        SELECT json_agg(json_build_object(
          'alias', regexp_replace(p.name_ar, '^موظف اختبار ', ''),
          'primary', ps.is_person_primary, 'status', ps.status, 'haltReason', ps.halt_reason,
          'gross', ps.gross::text, 'deductions', ps.deductions::text, 'net', ps.net::text,
          'lines', COALESCE((SELECT json_agg(json_build_object(
            'type', pl.line_type, 'hourClass', pl.hour_class,
            'quantitySeconds', pl.quantity_seconds, 'quantity', pl.quantity::text,
            'unitRate', pl.unit_rate::text, 'exactAmount', pl.exact_amount::text,
            'amount', pl.amount::text, 'payable', pl.payable, 'sourceStatus', pl.source_status
          ) ORDER BY pl.sequence) FROM payslip_line pl WHERE pl.payslip_id=ps.id), '[]'::json)
        ) ORDER BY regexp_replace(p.name_ar, '^موظف اختبار ', ''), ps.is_person_primary DESC)
        FROM payslip ps JOIN person p ON p.id=ps.person_id WHERE ps.payroll_run_id='${safeRunId}'
      ), '[]'::json)
    )::text`
  const sqlResult = readonlyQuery(sql, { name: 'gx-b1-first-p2-all-cohort-slips-and-lines', config })
  if (!sqlResult.result) throw new Error('First P-2 SQL read-back returned no result.')
  const readback = JSON.parse(sqlResult.result) as {
    database: string
    run: { id: string; status: string; versionKind: string; sequence: number; period: string; ruleSnapshotId: string; ruleSetVersion: number; progressDone: number; progressTotal: number; haltReasons: unknown; computedByLogin: string }
    slips: Array<{ alias: string; primary: boolean; status: string; haltReason: string | null; gross: string; deductions: string; net: string; lines: Array<{ type: string; hourClass: string | null; quantitySeconds: number | null; quantity: string | null; unitRate: string | null; exactAmount: string; amount: string; payable: boolean; sourceStatus: string | null }> }>
  }
  assert.equal(readback.database, config.expectedDb)
  assert.equal(readback.run.id, successfulRun.id)
  assert.equal(readback.run.period, '2026-07')
  assert.equal(readback.run.versionKind, 'audit')
  assert.equal(readback.run.ruleSnapshotId, ruleSetId)
  assert.equal(readback.run.computedByLogin, 'U-104')
  const foundAliases = [...new Set(readback.slips.map((slip) => slip.alias))].sort()
  assert.deepEqual(foundAliases, [...aliases].sort(), `Expected all 11 July cohort aliases in first P-2; got ${foundAliases.join(', ')}`)

  const toUnits = (value: string): bigint => {
    const negative = value.startsWith('-')
    const unsigned = negative ? value.slice(1) : value
    const [whole = '0', fraction = ''] = unsigned.split('.')
    const amount = BigInt(whole) * 10_000n + BigInt(fraction.padEnd(4, '0').slice(0, 4) || '0')
    return negative ? -amount : amount
  }
  const fromUnits = (value: bigint): string => `${value < 0n ? '-' : ''}${(value < 0n ? -value : value) / 10_000n}.${String((value < 0n ? -value : value) % 10_000n).padStart(4, '0')}`
  const sum = (values: string[]): string => fromUnits(values.reduce((total, value) => total + toUnits(value), 0n))
  const categories: Record<string, string[]> = {
    basic: ['basic'],
    overtime: ['overtime'],
    rest: ['rest_entitlement', 'rest_day_work'],
    leave: ['leave_pay'],
    allowances: ['allowance_general', 'allowance_personal', 'allowance_purpose'],
    ss: ['ss_employee'],
    advances: ['advance_repayment'],
  }
  const totals = readback.slips.reduce((acc, slip) => {
    const existing = acc[slip.alias] ?? { net: '0.0000', lines: [] as typeof slip.lines, categories: {} as Record<string, string> }
    existing.net = sum([existing.net, slip.net])
    existing.lines.push(...slip.lines)
    for (const [category, types] of Object.entries(categories)) {
      existing.categories[category] = sum([
        existing.categories[category] ?? '0.0000',
        ...slip.lines.filter((line) => types.includes(line.type)).map((line) => line.amount),
      ])
    }
    acc[slip.alias] = existing
    return acc
  }, {} as Record<string, { net: string; lines: typeof readback.slips[number]['lines']; categories: Record<string, string> }>)

  const p4Reads: Array<Record<string, unknown>> = []
  const screenshotAliases = new Set(['E04', 'E12', 'E18', 'E27'])
  for (const alias of aliases) {
    try {
      const result = await p4.readPayslip(page, { person: `موظف اختبار ${alias}`, month: '2026-07' }, {
        config,
        evidence: screenshotAliases.has(alias) ? 'shot' : 'none',
        ...(screenshotAliases.has(alias) ? { evidenceKey: `GX-B1-R2-P4-${alias}-July-first-audit` } : {}),
      })
      p4Reads.push({
        alias,
        outcome: 'read',
        versionMatchesRun: result.version === successfulRun.id,
        version: result.version,
        status: result.status,
        netText: result.net,
        lineCount: result.lines.length,
        lines: result.lines.map(({ type, quantity, rate, amount }) => ({ type, quantity, rate, amount })),
      })
    } catch (error) {
      const kind = error && typeof error === 'object' && 'kind' in error ? String((error as { kind: unknown }).kind) : error instanceof Error ? error.name : 'UnknownError'
      const status = error && typeof error === 'object' && 'status' in error && typeof (error as { status: unknown }).status === 'number' ? Number((error as { status: number }).status) : null
      p4Reads.push({ alias, outcome: 'blocked', kind, status })
    }
  }

  const oracleByAlias = new Map(oracle.rows.map((row) => [row.alias, row]))
  const comparison = aliases.map((alias) => {
    const expected = oracleByAlias.get(alias)!
    const actual = totals[alias]
    const values = { ...actual.categories, net: actual.net }
    const differences = Object.fromEntries(Object.keys(expected.amounts).flatMap((key) => {
      const actualValue = values[key]
      const expectedValue = expected.amounts[key]
      return actualValue === undefined || actualValue === expectedValue ? [] : [[key, { expected: expectedValue, actual: actualValue }]]
    }))
    return {
      alias,
      expected: expected.amounts,
      actual: values,
      lineTypes: actual.lines.map((line) => ({ type: line.type, hourClass: line.hourClass, amount: line.amount, quantitySeconds: line.quantitySeconds, quantity: line.quantity, unitRate: line.unitRate, payable: line.payable })),
      comparisonDisposition: expected.openOwnerQuestionObserveOnly ? 'observe-only-owner-question' : expected.fixtureExcludedFromExcel ? 'fixture-excluded-from-Excel-equality' : Object.keys(differences).length ? 'compare-and-review-difference' : 'matches-independent-oracle',
      differences: expected.openOwnerQuestionObserveOnly || expected.fixtureExcludedFromExcel ? {} : differences,
      excludedFromExcelEquality: expected.fixtureExcludedFromExcel,
      openOwnerQuestionObserveOnly: expected.openOwnerQuestionObserveOnly,
    }
  })

  checkpoint = {
    database: config.expectedDb,
    actor: 'U-104/payroll_accountant',
    readiness: {
      a12PostActivation: { reportLoaded: completeness.reportLoaded, rowCount: completeness.rows.length, rows: completeness.rows },
      p1JulyDashboardRows: dashboard.rows,
      p2SelectedPeriod: selected,
      p2BlockersBeforeRun: blockersBeforeRun,
      p2Readiness: blockersBeforeRun.length === 0 ? 'no visible P-2 blockers' : 'visible blockers present',
    },
    firstRun: { id: successfulRun.id, sequence: successfulRun.sequence, statusText: successfulRun.status, haltRows: successfulRun.halts, response: successfulRun.response, readback: readback.run },
    slipCount: readback.slips.length,
    distinctAliasCount: foundAliases.length,
    aliases: foundAliases,
    expectedActualByAlias: comparison,
    p4UiReads: p4Reads,
    sqlReadbackArtifact: path.relative(runDir, sqlResult.path),
    actionsUsed: ['a12.readCompleteness', 'p1.readCycleDashboard', 'p2.selectPeriod', 'p2.readBlockers', 'p2.runPayroll', 'p4.readPayslip'],
    capturedAt: new Date().toISOString(),
  }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const checkpointName = refusal ? 'gx-b1-r2-first-p2-refusal-repro.json' : 'gx-b1-r2-first-p2.json'
writeFileSync(path.join(runDir, 'data', checkpointName), `${JSON.stringify(checkpoint, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({
  database: checkpoint.database,
  result: refusal ?? (checkpoint.firstRun && (checkpoint.firstRun as Record<string, unknown>).readback),
  readiness: checkpoint.readiness,
  aliases: checkpoint.aliases,
  comparison: checkpoint.expectedActualByAlias,
  p4Reads: ((checkpoint.p4UiReads as Array<Record<string, unknown>> | undefined) ?? []).map((row) => ({
    alias: row.alias, outcome: row.outcome, versionMatchesRun: row.versionMatchesRun,
    lineCount: row.lineCount, kind: row.kind, httpStatus: row.status,
  })),
  actionsUsed: checkpoint.actionsUsed,
  capturedAt: checkpoint.capturedAt,
})}\n`)
