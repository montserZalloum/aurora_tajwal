import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/sql.js'
import { p12 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'

const config = loadConfig()
assert.equal(config.expectedDb, 'tajwal_qa_gx_b1r2')
const actor = 'QA-GX-QB1-PAYROLL'
const month = '2026-07'
const positiveAliases = ['E04','E05','E12','E18','E20','E25','E37','E39']
const zeroAliases = ['E16','E27']
const expected = JSON.parse(readFileSync(path.join(config.runDir, 'data/gx-b1-r2-settlement-expected.json'), 'utf8')) as {
  people: Array<{ alias: string; net: string; payable: string }>
}
const expectedByAlias = new Map(expected.people.map((row) => [row.alias, row]))
const existingE40 = JSON.parse(readFileSync(path.join(config.runDir, 'data/gx-b1-p12-assembly-smoke.json'), 'utf8')) as {
  alias: string
  assembly: { httpStatus: number; settlementStatus: string; payslipRows: number; apiClickToResponseMs: number; fullActionMs: number }
  settlement: { httpStatus: number; status: string; paymentInstructionCreated: boolean; apiClickToResponseMs: number }
  sqlReadback: Record<string, unknown>
  checks: Record<string, boolean>
}
assert.equal(existingE40.alias, 'E40')
assert.equal(existingE40.settlement.status, 'settled')
assert.equal(existingE40.sqlReadback.instructionRows, 1)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
const results: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, actor, config)
  for (const alias of positiveAliases) {
    const expectedRow = expectedByAlias.get(alias)
    assert.ok(expectedRow, `missing settlement expectation for ${alias}`)
    const evidence = alias === 'E25' ? 'shot' : 'none'
    const outcome = await p12.settlePerson(page, { person: `موظف اختبار ${alias}`, month }, {
      config,
      evidence,
      ...(alias === 'E25' ? { evidenceKey: 'gx-b1-r2-p12-settlement-E25' } : {}),
    })
    results.push({
      alias,
      expected: expectedRow,
      assembly: {
        httpStatus: outcome.assembly.httpStatus,
        settlementStatus: outcome.assembly.settlementStatus,
        net: outcome.assembly.net,
        payslipRows: outcome.assembly.payslipRows,
        apiClickToResponseMs: Math.round(outcome.assembly.apiClickToResponseMs * 100) / 100,
        fullActionMs: Math.round(outcome.assembly.fullActionMs * 100) / 100,
      },
      settlement: {
        httpStatus: outcome.settlement.httpStatus,
        status: outcome.settlement.settlementStatus,
        paymentInstructionCreated: outcome.settlement.paymentInstructionCreated,
        apiClickToResponseMs: Math.round(outcome.settlement.apiClickToResponseMs * 100) / 100,
      },
    })
    savePartial()
  }
  for (const alias of zeroAliases) {
    const expectedRow = expectedByAlias.get(alias)
    assert.ok(expectedRow, `missing settlement expectation for ${alias}`)
    const outcome = await p12.assemblePerson(page, { person: `موظف اختبار ${alias}`, month }, {
      config,
      evidence: alias === 'E27' ? 'shot' : 'none',
      ...(alias === 'E27' ? { evidenceKey: 'gx-b1-r2-p12-zero-assembly-E27' } : {}),
    })
    results.push({
      alias,
      expected: expectedRow,
      assembly: {
        httpStatus: outcome.httpStatus,
        settlementStatus: outcome.settlementStatus,
        net: outcome.net,
        payslipRows: outcome.payslipRows,
        apiClickToResponseMs: Math.round(outcome.apiClickToResponseMs * 100) / 100,
        fullActionMs: Math.round(outcome.fullActionMs * 100) / 100,
      },
      settlement: { attempted: false, reason: 'zero payable; no payment instruction should be created' },
    })
    savePartial()
  }
} finally {
  await closeContext(context, { config })
  await browser.close()
}

results.push({
  alias: 'E40',
  expected: expectedByAlias.get('E40'),
  assembly: existingE40.assembly,
  settlement: existingE40.settlement,
  sqlReadback: existingE40.sqlReadback,
  checks: existingE40.checks,
  evidence: 'gx-b1-p12-assembly-smoke.json (settled before cohort loop; not repeated)',
})

const sqlReadbackRaw = readonlyQuery(`
  WITH aliases(alias, person_pattern) AS (VALUES
    ('E04','%موظف اختبار E04%'), ('E05','%موظف اختبار E05%'), ('E12','%موظف اختبار E12%'),
    ('E16','%موظف اختبار E16%'), ('E18','%موظف اختبار E18%'), ('E20','%موظف اختبار E20%'),
    ('E25','%موظف اختبار E25%'), ('E27','%موظف اختبار E27%'), ('E37','%موظف اختبار E37%'),
    ('E39','%موظف اختبار E39%'), ('E40','%موظف اختبار E40%')
  ), person_rows AS (
    SELECT a.alias, p.id AS person_id
      FROM aliases a
      LEFT JOIN person p ON p.status <> 'archived' AND p.merged_into_person_id IS NULL
       AND (p.name_ar ILIKE a.person_pattern OR p.name_en ILIKE a.person_pattern OR p.master_job_number ILIKE a.person_pattern)
  ), latest_payment AS (
    SELECT DISTINCT ON (r.accounting_period_id) r.id, r.accounting_period_id, r.sequence
      FROM payroll_run r JOIN accounting_period ap ON ap.id = r.accounting_period_id
     WHERE ap.year_month = '${month}' AND r.version_kind = 'payment' AND r.status = 'frozen'
     ORDER BY r.accounting_period_id, r.sequence DESC
  ), per_person AS (
    SELECT pr.alias,
           count(DISTINCT pr.person_id)::int AS person_matches,
           count(DISTINCT p.id)::int AS latest_frozen_slips,
           min(p.net)::text AS latest_net,
           count(DISTINCT s.id) FILTER (WHERE s.status = 'settled')::int AS settled_rows,
           count(DISTINCT s.id) FILTER (WHERE s.status = 'assembled')::int AS assembled_rows,
           max(s.net)::text AS settlement_net,
           count(DISTINCT pi.id)::int AS instruction_rows,
           count(DISTINCT pi.settlement_id)::int AS instructed_settlements
      FROM person_rows pr
      LEFT JOIN latest_payment lp ON true
      LEFT JOIN payslip p ON p.person_id = pr.person_id AND p.payroll_run_id = lp.id AND p.period_ref = '${month}'
       AND p.status IN ('computed','approved','settled')
      LEFT JOIN settlement s ON s.person_id = pr.person_id AND s.period_ref = '${month}' AND s.status <> 'superseded'
      LEFT JOIN payment_instruction pi ON pi.settlement_id = s.id
     GROUP BY pr.alias
  )
  SELECT COALESCE(json_agg(per_person ORDER BY alias), '[]'::json)::text FROM per_person
`, { name: 'gx-b1-r2-p12-cohort-final-readback', config }).result.trim()
assert.ok(sqlReadbackRaw, 'P-12 final SQL readback returned no JSON')
const sqlReadback = JSON.parse(sqlReadbackRaw) as Array<Record<string, unknown>>

const all = [...results].sort((a, b) => String(a.alias).localeCompare(String(b.alias)))
const elapsed = all.reduce((sum, row) => {
  const assembly = row.assembly as Record<string, unknown> | undefined
  return sum + Number(assembly?.fullActionMs ?? 0)
}, 0)
const checks = all.map((row) => {
  const alias = String(row.alias)
  const sql = sqlReadback.find((item) => item.alias === alias)
  const assembly = row.assembly as Record<string, unknown>
  const settlement = row.settlement as Record<string, unknown>
  const expectedRow = expectedByAlias.get(alias)
  const positive = Number(expectedRow?.payable ?? 0) > 0
  return {
    alias,
    onePersonMatch: sql?.person_matches === 1,
    oneLatestFrozenSlip: sql?.latest_frozen_slips === 1,
    assemblyRowsMatchLatestSlip: Number(assembly.payslipRows) === Number(sql?.latest_frozen_slips),
    expectedNet: assembly.net === expectedRow?.net,
    settlementAcceptedOrZeroSkipped: positive
      ? settlement.status === 'settled' && sql?.settled_rows === 1 && sql?.instruction_rows === 1 && sql?.instructed_settlements === 1
        && sql?.settlement_net === expectedRow?.payable
      : settlement.attempted === false && sql?.settled_rows === 0 && sql?.assembled_rows === 1 && sql?.instruction_rows === 0,
  }
})
const artifact = {
  database: config.expectedDb,
  month,
  actor,
  sequence: '8 positive aliases settled once; 2 zero aliases assembled without settlement; E40 reused from earlier registered smoke',
  results: all,
  sqlReadback,
  checks,
  timing: {
    allElevenAssemblyFullActionMs: Math.round(elapsed * 100) / 100,
    allElevenAssemblyRows: all.length,
    expectedPositiveAliases: 9,
    expectedZeroAliases: 2,
    e40TimingIncludedFromSmoke: true,
  },
  evidence: {
    positiveSettlement: 'screenshots/gx-b1-r2-p12-settlement-E25.png',
    zeroAssembly: 'screenshots/gx-b1-r2-p12-zero-assembly-E27.png',
  },
  capturedAt: new Date().toISOString(),
}
assert.equal(all.length, 11)
assert.equal(sqlReadback.length, 11)
assert.ok(checks.every((row) => row.onePersonMatch && row.oneLatestFrozenSlip && row.assemblyRowsMatchLatestSlip && row.expectedNet && row.settlementAcceptedOrZeroSkipped), 'P-12 outcome differs from its expected amount, latest slip, settlement, or instruction count')
savePartial(artifact)
process.stdout.write(JSON.stringify({ output: path.join(config.runDir, 'data/gx-b1-r2-p12-cohort-settle.json'), aliases: all.length, sqlRows: sqlReadback.length, assemblyWallMs: artifact.timing.allElevenAssemblyFullActionMs }) + '\n')

function savePartial(finalArtifact?: Record<string, unknown>) {
  const data = finalArtifact ?? {
    database: config.expectedDb,
    month,
    actor,
    sequence: 'in progress; no automatic retries',
    results,
    capturedAt: new Date().toISOString(),
  }
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true })
  writeFileSync(path.join(config.runDir, 'data/gx-b1-r2-p12-cohort-settle.json'), `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
}
