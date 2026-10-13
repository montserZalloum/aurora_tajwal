import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/errors.js'
import { p2, p3, p4 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/sql.js'

const config = loadConfig()
assert.equal(config.expectedDb, 'tajwal_qa_gx_b1r2')
const runDir = config.runDir
const outDir = path.join(runDir, 'data')
mkdirSync(outDir, { recursive: true })
const sourceRunDir = path.resolve(runDir, '..')
const org = JSON.parse(readFileSync(path.join(sourceRunDir, 'data/qa-org.json'), 'utf8')) as { departmentId: string }
const first = JSON.parse(readFileSync(path.join(runDir, 'data/gx-b1-r2-first-p2.json'), 'utf8')) as {
  firstRun: { id: string; readback: { sequence: number; versionKind: string; status: string } }
}
assert.equal(first.firstRun.readback.sequence, 1)
assert.equal(first.firstRun.readback.versionKind, 'audit')
assert.equal(first.firstRun.readback.status, 'completed')

type RunSummary = {
  id: string
  sequence: number
  kind: string
  status: string
  period: string
  slipCount: number
  aliases: string[]
  slips: Array<{
    alias: string
    primary: boolean
    status: string
    gross: string
    deductions: string
    net: string
    lineCount: number
    adjustmentLines: Array<{ adjustmentId: string; status: string | null; lineType: string; amount: string }>
    advanceLines: Array<{ lineType: string; amount: string }>
  }>
  julyE40Installments: Array<{
    sequence: number
    duePeriod: string
    amount: string
    migrationPosted: boolean
    postedLineId: string | null
    pointedRunSequence: number | null
    pointedLineAmount: string | null
    pointedAlias: string | null
  }>
}

function readRun(runId: string, name: string): RunSummary {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(runId)) throw new Error('The P-2 action returned an invalid run reference.')
  const sql = `
    SELECT json_build_object(
      'database', current_database(),
      'run', (SELECT json_build_object('id',pr.id,'sequence',pr.sequence,'kind',pr.version_kind,
        'status',pr.status,'period',ap.year_month)
        FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id WHERE pr.id='${runId}'),
      'slips', COALESCE((SELECT json_agg(json_build_object(
        'alias',regexp_replace(p.name_ar,'^موظف اختبار ',''),'primary',ps.is_person_primary,
        'status',ps.status,'gross',ps.gross::text,'deductions',ps.deductions::text,'net',ps.net::text,
        'lineCount',(SELECT count(*) FROM payslip_line pl WHERE pl.payslip_id=ps.id),
        'adjustmentLines',COALESCE((SELECT json_agg(json_build_object('adjustmentId',pl.adjustment_id,
          'status',pl.adjustment_status,'lineType',pl.line_type,'amount',pl.amount::text)
          ORDER BY pl.sequence) FROM payslip_line pl WHERE pl.payslip_id=ps.id AND pl.adjustment_id IS NOT NULL),'[]'::json),
        'advanceLines',COALESCE((SELECT json_agg(json_build_object('lineType',pl.line_type,'amount',pl.amount::text)
          ORDER BY pl.sequence) FROM payslip_line pl WHERE pl.payslip_id=ps.id AND pl.line_type='advance_repayment'),'[]'::json)
      ) ORDER BY regexp_replace(p.name_ar,'^موظف اختبار ',''),ps.is_person_primary DESC)
        FROM payslip ps JOIN person p ON p.id=ps.person_id WHERE ps.payroll_run_id='${runId}'),'[]'::json),
      'julyE40Installments',COALESCE((SELECT json_agg(json_build_object(
        'sequence',ai.sequence,'duePeriod',ai.due_period,'amount',ai.amount::text,
        'migrationPosted',ai.migration_posted,'postedLineId',ai.posted_payslip_line_id,
        'pointedRunSequence',pr.sequence,'pointedLineAmount',pl.amount::text,
        'pointedAlias',regexp_replace(p.name_ar,'^موظف اختبار ','')) ORDER BY ai.sequence)
        FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id
        JOIN person owner ON owner.id=a.person_id
        LEFT JOIN payslip_line pl ON pl.id=ai.posted_payslip_line_id
        LEFT JOIN payslip ps ON ps.id=pl.payslip_id
        LEFT JOIN payroll_run pr ON pr.id=ps.payroll_run_id
        LEFT JOIN person p ON p.id=ps.person_id
        WHERE owner.name_ar='موظف اختبار E40' AND ai.due_period='2026-07'),'[]'::json)
    )::text`
  const result = readonlyQuery(sql, { name, config })
  if (!result.result) throw new Error(`The ${name} SQL read-back returned no result.`)
  const parsed = JSON.parse(result.result) as { database: string; run: RunSummary; slips: RunSummary['slips']; julyE40Installments: RunSummary['julyE40Installments'] }
  assert.equal(parsed.database, config.expectedDb)
  assert.equal(parsed.run.id, runId)
  assert.equal(parsed.run.period, '2026-07')
  const aliases = [...new Set(parsed.slips.map((slip) => slip.alias))].sort()
  assert.deepEqual(aliases, ['E04', 'E05', 'E12', 'E16', 'E18', 'E20', 'E25', 'E27', 'E37', 'E39', 'E40'])
  return { ...parsed.run, slipCount: parsed.slips.length, aliases, slips: parsed.slips, julyE40Installments: parsed.julyE40Installments }
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
const artifact: Record<string, unknown> = {
  database: config.expectedDb,
  actor: 'U-104/payroll_accountant',
  scope: org.departmentId,
  period: '2026-07',
  baseline: { sequence: 1, kind: 'audit', id: first.firstRun.id },
  recomputes: [],
  comparisons: [],
  p4Reads: [],
  actionsUsed: ['p2.runPayroll', 'p2.readRuns', 'p3.readComparison', 'p4.readPayslip'],
  capturedAt: new Date().toISOString(),
}
const persist = () => writeFileSync(path.join(outDir, 'gx-b1-r2-g20-recompute.json'), `${JSON.stringify(artifact, null, 2)}\n`)
let created: Array<{ id: string; sequence: number; kind: 'audit' | 'post_audit' | 'payment'; status: string; readback: RunSummary }> = []
try {
  const page = await loginAs(context, 'U-104', config)
  const stages: Array<{ key: string; stage: 'audit' | 'post_audit' | 'payment' }> = [
    { key: 'audit-recompute', stage: 'audit' },
    { key: 'post-audit', stage: 'post_audit' },
    { key: 'payment', stage: 'payment' },
    { key: 'payment-recompute', stage: 'payment' },
  ]
  for (const [index, item] of stages.entries()) {
    const record: Record<string, unknown> = { key: item.key, requestedKind: item.stage, ordinal: index + 1 }
    try {
      const result = await p2.runPayroll(page, { month: '2026-07', scope: org.departmentId, stage: item.stage }, {
        config,
        evidence: 'shot',
        evidenceKey: `GX-B1-R2-G20-${item.key}`,
      })
      if (!result.id) throw new Error(`P-2 ${item.key} returned no run id.`)
      const readback = readRun(result.id, `gx-b1-r2-g20-${item.key}-run-slips-adjustments-advances`)
      record.result = { outcome: 'completed', statusText: result.status, actionSequence: result.sequence ?? null, readback }
      created.push({ id: result.id, sequence: readback.sequence, kind: item.stage, status: readback.status, readback })
    } catch (error) {
      if (error instanceof ProductError) {
        const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
        const nested = payload.error && typeof payload.error === 'object' ? payload.error as Record<string, unknown> : {}
        record.result = {
          outcome: 'refused-or-failed',
          kind: error.kind,
          httpStatus: error.status ?? null,
          code: typeof payload.code === 'string' ? payload.code : typeof nested.code === 'string' ? nested.code : null,
        }
      } else {
        record.result = { outcome: 'harness-failure', class: error instanceof Error ? error.name : 'unknown', message: error instanceof Error ? error.message : 'unknown error' }
      }
    }
    ;(artifact.recomputes as unknown[]).push(record)
    persist()
  }

  const runList = await p2.readRuns(page, {}, { config, evidence: 'none' })
  artifact.p2Runs = runList
  persist()

  const orderedRuns = [
    { id: first.firstRun.id, sequence: 1, kind: 'audit' as const },
    ...created.map(({ id, sequence, kind }) => ({ id, sequence, kind })),
  ].sort((a, b) => a.sequence - b.sequence)
  const pairRows: Array<Record<string, unknown>> = []
  for (let index = 1; index < orderedRuns.length; index += 1) {
    const before = orderedRuns[index - 1]!
    const after = orderedRuns[index]!
    const diff = await p3.readComparison(page, {
      before: { kind: before.kind, sequence: before.sequence },
      after: { kind: after.kind, sequence: after.sequence },
    }, { config, evidence: 'none' })
    pairRows.push({ from: { kind: before.kind, sequence: before.sequence }, to: { kind: after.kind, sequence: after.sequence }, diff })
    artifact.comparisons = pairRows
    persist()
  }

  if (created.length) {
    const latest = [...created].sort((a, b) => b.sequence - a.sequence)[0]!
    const uiReads: Array<Record<string, unknown>> = []
    const targets = [
      { alias: 'E25', runId: first.firstRun.id, label: 'audit-1' },
      { alias: 'E25', runId: latest.id, label: `latest-${latest.kind}-${latest.sequence}` },
      { alias: 'E20', runId: latest.id, label: `latest-${latest.kind}-${latest.sequence}` },
      { alias: 'E40', runId: first.firstRun.id, label: 'audit-1' },
      { alias: 'E40', runId: latest.id, label: `latest-${latest.kind}-${latest.sequence}` },
    ]
    for (const target of targets) {
      const result = await p4.readPayslip(page, { person: target.alias, month: '2026-07', version: target.runId }, {
        config,
        evidence: target.alias === 'E25' ? 'shot' : 'none',
        ...(target.alias === 'E25' ? { evidenceKey: `GX-B1-R2-G20-P4-${target.alias}-${target.label}` } : {}),
      })
      uiReads.push({ alias: target.alias, versionLabel: target.label, selectedVersion: result.version, status: result.status, net: result.net, lines: result.lines })
    }
    artifact.p4Reads = uiReads
    persist()
  }
} finally {
  await closeContext(context, { config })
  await browser.close()
  persist()
}

console.log(JSON.stringify({ result: path.join(outDir, 'gx-b1-r2-g20-recompute.json'), recomputeCount: (artifact.recomputes as unknown[]).length, successfulVersions: created.map((run) => ({ kind: run.kind, sequence: run.sequence, status: run.status })) }))
