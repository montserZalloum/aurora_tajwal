import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const worktree = process.env.TAJWAL_E2E_WORKTREE
if (!worktree) throw new Error('TAJWAL_E2E_WORKTREE is required for Run-01 count evidence.')
const runDir = path.join(worktree, 'qa/coverage/2026-07/phosphate/runs/2026-10-10-run-02-prep')
const baseline = 'tajwal_qa_phosphate_snap_setup_done'
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required to establish the guarded worktree connection parameters.')
const tables = [
  'schema_migration','client','commercial_contract','site','department','job_title','bank','leave_type','leave_tier','rule_set','rule',
  'shift_type','cycle_definition','roster_pattern','device','site_profile','person','employment_contract',
  'person_disbursement_profile','contract_allowance','pattern_assignment','data_scope','external_user_link',
  'approval_chain','approval_station','ss_wage_bound','settlement_category','reason_code','opening_balance_batch',
  'opening_balance_plan','opening_balance_installment','migration_control_total','leave_balance','overtime_authorization','advance_request_window',
  'person_identifier','unresolved_badge_sighting','attendance_record','payroll_run',
]
const array = tables.map((table) => `'${table}'`).join(',')
const psqlInput = `BEGIN READ ONLY;\nSELECT current_database();\nSELECT format('SELECT %L || chr(9) || count(*)::text FROM public.%I', tablename, tablename)\nFROM pg_catalog.pg_tables WHERE schemaname='public' AND tablename = ANY(ARRAY[${array}]::text[]) ORDER BY tablename\n\\gexec\nROLLBACK;\n`
const output = execFileSync('rtk', ['proxy', 'psql', '-d', baseline, '-X', '-q', '-A', '-t', '-F', '\t', '-v', 'ON_ERROR_STOP=1'], {
  encoding: 'utf8', input: psqlInput, maxBuffer: 2 * 1024 * 1024,
  env: { ...process.env, PGDATABASE: baseline, PGAPPNAME: 'run02-baseline-read-only-counts' },
})
const lines = output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
if (lines.shift() !== baseline) throw new Error('Read-only baseline query connected to the wrong database.')
const rowCounts: Record<string, number> = {}
for (const line of lines) {
  const [table, rawCount] = line.split('\t')
  if (!table || !tables.includes(table) || !rawCount || !/^\d+$/.test(rawCount)) throw new Error('Baseline read-only row-count output was malformed.')
  rowCounts[table] = Number(rawCount)
}
const missing = tables.filter((table) => rowCounts[table] === undefined)
if (missing.length) throw new Error(`Baseline is missing expected tables: ${missing.join(', ')}.`)
const file = path.join(runDir, 'data/run01-setup-done-counts.json')
mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
writeFileSync(file, `${JSON.stringify({ database: baseline, migrationHead: 1156, rowCounts }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`READ-ONLY BASELINE COUNTS PASS database=${baseline} tables=${tables.length}\n`)
