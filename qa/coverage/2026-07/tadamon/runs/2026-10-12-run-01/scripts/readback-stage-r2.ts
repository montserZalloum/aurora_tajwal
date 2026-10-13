import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
const stage = process.argv[2]
const base = process.env.TAD_RUN_DB ?? 'tajwal_qa_tadamon_202607_r2'
const expectedDb = stage === 'working' ? base : `${base}_snap_${stage}`
const allowedStages = new Set(['working', 'imported', 'sheets_approved', 'computed', 'final'])
if (!stage || !allowedStages.has(stage) || config.expectedDb !== expectedDb) {
  throw new Error(`Tadamon r2 stage readback refused for stage=${stage ?? ''} database=${config.expectedDb}.`)
}
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `tadamon-r2-${stage}-${name}`, config }).result.trim()
const database = query('SELECT current_database()', 'database')
const migrationHead = Number(query('SELECT max(version)::text FROM schema_migration', 'migration-head'))
const tables = [
  'client', 'site', 'department', 'job_title', 'person', 'employment_contract', 'shift_type',
  'cycle_definition', 'roster_pattern', 'pattern_assignment', 'punch_device', 'punch_event',
  'punch_classification', 'review_queue_item', 'daily_attendance_sheet', 'client_daily_sheet',
  'attendance_record', 'payroll_run', 'payslip', 'payslip_line', 'ss_wage_bound', 'ss_assessment', 'advance',
  'opening_balance_batch', 'opening_balance_plan', 'income_tax_bracket', 'rule_set', 'rule',
]
const exists = new Set(JSON.parse(query(`
  SELECT coalesce(json_agg(table_name ORDER BY table_name), '[]'::json)::text
  FROM information_schema.tables
  WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name=ANY(ARRAY[${tables.map(value => `'${value}'`).join(',')}])
`, 'table-presence')) as string[])
const counts: Record<string, number> = {}
for (const table of tables) if (exists.has(table)) counts[table] = Number(query(`SELECT count(*)::text FROM public."${table}"`, `count-${table}`))
const seeds = JSON.parse(query(`SELECT json_build_object('users',(SELECT count(*) FROM user_account),'roles',(SELECT count(*) FROM role),'profiles',(SELECT count(*) FROM site_profile))::text`, 'seed-counts')) as Record<string, number>
if (database !== config.expectedDb || migrationHead <= 0 || seeds.users <= 0 || seeds.roles <= 0 || seeds.profiles <= 0) {
  throw new Error(`Tadamon r2 stage identity/readback failed: ${JSON.stringify({ database, migrationHead, seeds })}`)
}
const output = { database, stage, migrationHead, seeds, counts }
const outputPath = path.join(config.runDir, 'snapshots', `${config.expectedDb}.readback.json`)
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`TADAMON R2 STAGE READBACK PASS ${JSON.stringify({ database, stage, migrationHead, counts })}\n`)
