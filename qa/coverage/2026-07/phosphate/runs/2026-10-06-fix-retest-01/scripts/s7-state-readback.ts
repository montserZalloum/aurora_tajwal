// Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
// Read-only recovery probe after the UI run outlived its first shell wait.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { executePsql } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/db.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'

const buildCommit = 'b3abd7b17180082ec1988a64c944ee012d85e735'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_pfr_a') throw new Error('S7 readback requires guarded DB A.')
const cohort = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'
const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const names = JSON.parse(execFileSync('ruby', ['-e', "require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y['name']]})", cohort, inventory], { encoding: 'utf8' })) as Record<string, string>
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const aliasCase = Object.entries(names).map(([alias, name]) => `WHEN p.name_ar=${quote(name)} THEN ${quote(alias)}`).join(' ')
const personNames = Object.values(names).map(quote).join(',')
const sql = `SELECT COALESCE(json_agg(json_build_object('alias',CASE p.name_ar ${aliasCase} ELSE 'outside_cohort' END,'typeCode',lt.code,'from',lr.from_date::text,'to',lr.to_date::text,'status',lr.status) ORDER BY lr.from_date,lt.code),'[]'::json)::text FROM leave_request lr JOIN person p ON p.id=lr.person_id JOIN leave_type lt ON lt.id=lr.leave_type_id WHERE p.name_ar IN (${personNames}) AND lr.from_date >= DATE '2026-10-08'`
const raw = executePsql(config, `BEGIN READ ONLY; SELECT current_database(); ${sql}; ROLLBACK;`, { applicationName: 'tajwal-e2e-s7-recovery-readback' }).split(/\r?\n/).filter(Boolean)
if (raw[0] !== config.expectedDb) throw new Error('S7 readback connected to an unexpected database.')
const requests = JSON.parse(raw[1] ?? '[]') as Array<Record<string, unknown>>
const evidence = { buildCommit, database: config.expectedDb, readOnly: true, requests, leaveTypeProbe: 'Use A-7 business action readTypes/readTypeTiers in a separate smoke.' }
writeFileSync(`${config.runDir}/data/s7-state-after-interruption.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ buildCommit, database: config.expectedDb, requestCount: requests.length, requests: requests.map(({ alias, typeCode, from, status }) => ({ alias, typeCode, from, status })) })}\n`)
