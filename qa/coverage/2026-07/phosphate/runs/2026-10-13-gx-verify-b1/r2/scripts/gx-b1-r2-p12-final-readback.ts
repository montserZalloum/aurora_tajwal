import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/sql.js'

const config = loadConfig()
assert.equal(config.expectedDb, 'tajwal_qa_gx_b1r2')
const dataPath = path.join(config.runDir, 'data/gx-b1-r2-p12-cohort-settle.json')
const prior = JSON.parse(readFileSync(dataPath, 'utf8')) as Record<string, unknown> & { results: Array<Record<string, unknown>> }
const expected = JSON.parse(readFileSync(path.join(config.runDir, 'data/gx-b1-r2-settlement-expected.json'), 'utf8')) as {
  people: Array<{ alias: string; net: string; payable: string }>
}
const e40Smoke = JSON.parse(readFileSync(path.join(config.runDir, 'data/gx-b1-p12-assembly-smoke.json'), 'utf8')) as Record<string, unknown> & {
  alias: string
  assembly: Record<string, unknown>
  settlement: Record<string, unknown>
  sqlReadback: Record<string, unknown>
  checks: Record<string, boolean>
}
if (!prior.results.some((row) => row.alias === 'E40')) {
  prior.results.push({
    alias: 'E40',
    expected: expected.people.find((row) => row.alias === 'E40'),
    assembly: e40Smoke.assembly,
    settlement: e40Smoke.settlement,
    sqlReadback: e40Smoke.sqlReadback,
    checks: e40Smoke.checks,
    evidence: 'gx-b1-p12-assembly-smoke.json (settled before cohort loop; not repeated)',
  })
}
const expectedByAlias = new Map(expected.people.map((row) => [row.alias, row]))
const month = '2026-07'
const raw = readonlyQuery(`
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
  ), expected_slips AS (
    SELECT DISTINCT pr.alias, p.id
      FROM person_rows pr
      JOIN latest_payment lp ON true
      JOIN payslip p ON p.person_id = pr.person_id AND p.payroll_run_id = lp.id AND p.period_ref = '${month}'
       AND p.status IN ('computed','approved','settled')
  ), live_settlements AS (
    SELECT pr.alias, s.*
      FROM person_rows pr
      JOIN settlement s ON s.person_id = pr.person_id AND s.period_ref = '${month}' AND s.status <> 'superseded'
  )
  SELECT COALESCE(json_agg(json_build_object(
    'alias', a.alias,
    'personMatches', (SELECT count(DISTINCT person_id)::int FROM person_rows pr WHERE pr.alias = a.alias AND person_id IS NOT NULL),
    'latestFrozenRunSequence', (SELECT max(sequence)::int FROM latest_payment),
    'latestFrozenSlipCount', (SELECT count(*)::int FROM expected_slips es WHERE es.alias = a.alias),
    'latestNet', (SELECT min(p.net)::text FROM person_rows pr JOIN latest_payment lp ON true JOIN payslip p ON p.person_id=pr.person_id AND p.payroll_run_id=lp.id AND p.period_ref='${month}' WHERE pr.alias=a.alias),
    'liveSettlementRows', (SELECT count(*)::int FROM live_settlements s WHERE s.alias=a.alias),
    'settledRows', (SELECT count(*)::int FROM live_settlements s WHERE s.alias=a.alias AND s.status='settled'),
    'assembledRows', (SELECT count(*)::int FROM live_settlements s WHERE s.alias=a.alias AND s.status='assembled'),
    'settlementNet', (SELECT max(s.net)::text FROM live_settlements s WHERE s.alias=a.alias),
    'paymentInstructionAmount', (SELECT max(pi.amount)::text FROM payment_instruction pi JOIN live_settlements s ON s.id=pi.settlement_id WHERE s.alias=a.alias),
    'instructionRows', (SELECT count(*)::int FROM payment_instruction pi JOIN live_settlements s ON s.id=pi.settlement_id WHERE s.alias=a.alias),
    'instructedSettlements', (SELECT count(DISTINCT pi.settlement_id)::int FROM payment_instruction pi JOIN live_settlements s ON s.id=pi.settlement_id WHERE s.alias=a.alias),
    'settlementSlipSetMatchesLatestFrozenRun', COALESCE((
      SELECT bool_or(
        cardinality(s.payslip_ids) = (SELECT count(*) FROM expected_slips es WHERE es.alias=a.alias)
        AND NOT EXISTS (SELECT id FROM expected_slips es WHERE es.alias=a.alias EXCEPT SELECT unnest(s.payslip_ids))
        AND NOT EXISTS (SELECT unnest(s.payslip_ids) EXCEPT SELECT id FROM expected_slips es WHERE es.alias=a.alias)
      ) FROM live_settlements s WHERE s.alias=a.alias AND s.status IN ('assembled','settled')
    ), false)
  ) ORDER BY a.alias), '[]'::json)::text
    FROM aliases a
`, { name: 'gx-b1-r2-p12-final-readback', config }).result.trim()
assert.ok(raw, 'P-12 SQL readback returned no JSON')
const sqlReadback = JSON.parse(raw) as Array<Record<string, unknown>>
assert.equal(sqlReadback.length, 11)
const e40 = prior.results.find((row) => row.alias === 'E40')
const e40Assembly = e40?.assembly as Record<string, unknown> | undefined
if (e40Assembly && typeof e40Assembly.net !== 'string') {
  e40Assembly.net = sqlReadback.find((item) => item.alias === 'E40')?.latestNet
  e40Assembly.netSource = 'latest frozen payslip SQL readback; registered smoke artifact did not include assembly net'
}

const checks = prior.results.map((row) => {
  const alias = String(row.alias)
  const sql = sqlReadback.find((item) => item.alias === alias)
  const expectedRow = expectedByAlias.get(alias)
  const assembly = row.assembly as Record<string, unknown>
  const settlement = row.settlement as Record<string, unknown>
  const positive = Number(expectedRow?.payable ?? 0) > 0
  return {
    alias,
    personMatchesOne: sql?.personMatches === 1,
    latestFrozenSlipCountOne: sql?.latestFrozenSlipCount === 1,
    assemblyCountMatches: Number(assembly.payslipRows) === Number(sql?.latestFrozenSlipCount),
    latestRunSlipSetMatchesSettlement: sql?.settlementSlipSetMatchesLatestFrozenRun === true,
    assemblyNetMatchesIndependentExpected: (assembly.net ?? sql?.latestNet) === expectedRow?.net,
    positiveSettledExactlyOnce: positive ? sql?.settledRows === 1 && sql?.liveSettlementRows === 1 && sql?.instructionRows === 1 && sql?.instructedSettlements === 1 && sql?.settlementNet === expectedRow?.net && sql?.paymentInstructionAmount === expectedRow?.payable && settlement.status === 'settled' : undefined,
    zeroAssembledWithoutInstruction: !positive ? sql?.assembledRows === 1 && sql?.settledRows === 0 && sql?.instructionRows === 0 && settlement.attempted === false : undefined,
  }
})
const artifact = {
  ...prior,
  sequence: '8 positive aliases settled once; 2 zero aliases assembled without settlement; E40 reused from the earlier registered smoke',
  sqlReadback,
  checks,
  timing: {
    allElevenAssemblyFullActionMs: Math.round(prior.results.reduce((sum, row) => sum + Number((row.assembly as Record<string, unknown>)?.fullActionMs ?? 0), 0) * 100) / 100,
    allElevenAssemblyRows: prior.results.length,
    expectedPositiveAliases: 9,
    expectedZeroAliases: 2,
    e40TimingIncludedFromSmoke: true,
  },
  evidence: {
    positiveSettlement: 'screenshots/gx-b1-r2-p12-settlement-E25.png',
    zeroAssembly: 'screenshots/gx-b1-r2-p12-zero-assembly-E27.png',
  },
  readbackCapturedAt: new Date().toISOString(),
}
assert.equal(prior.results.length, 11)
writeFileSync(dataPath, `${JSON.stringify(artifact, null, 2)}\n`, { mode: 0o600 })
assert.ok(checks.every((row) => row.personMatchesOne && row.latestFrozenSlipCountOne && row.assemblyCountMatches && row.latestRunSlipSetMatchesSettlement && row.assemblyNetMatchesIndependentExpected && (row.positiveSettledExactlyOnce ?? row.zeroAssembledWithoutInstruction)), 'P-12 SQL readback did not confirm expected latest slips, amounts, settlements, or instructions')
process.stdout.write(JSON.stringify({ output: dataPath, aliases: prior.results.length, checksPassed: checks.length, allPassed: true, allElevenAssemblyFullActionMs: artifact.timing.allElevenAssemblyFullActionMs }) + '\n')
