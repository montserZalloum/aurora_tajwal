// Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
// Read-only T-7 punch queue inventory; database ids and names are reduced before persistence.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import { executePsql } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/db.js'

const buildCommit = 'b3abd7b17180082ec1988a64c944ee012d85e735'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_pfr_a') throw new Error('Inventory requires guarded DB A.')
const cohort = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'
const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const names = JSON.parse(execFileSync('ruby', ['-e', "require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y['name']]})", cohort, inventory], { encoding: 'utf8' })) as Record<string, string>
const quote = (x: string) => `'${x.replaceAll("'", "''")}'`
const whenMap = Object.entries(names).map(([alias, name]) => `WHEN ${quote(name)} THEN ${quote(alias)}`).join(' ')
const people = Object.values(names).map(quote).join(',')
const sql = `SELECT COALESCE(json_agg(json_build_object('alias',CASE p.name_ar ${whenMap} ELSE 'outside_cohort' END,'date',COALESCE(to_char(pe.entry_date_provisional,'YYYY-MM-DD'),q.subject_ref->>'entry_date'),'kind',q.kind,'status',q.status,'resolutionKind',q.resolution_kind,'resolutionRefPresent',q.resolution_ref IS NOT NULL,'activePairAvailable',COALESCE(pi.id,po.id) IS NOT NULL) ORDER BY p.name_ar,pe.entry_date_provisional,q.kind),'[]'::json)::text FROM review_queue_item q JOIN punch_event pe ON pe.id=q.subject_ref->>'punch_event_id' JOIN person p ON p.id=pe.person_id LEFT JOIN punch_pair pi ON pi.in_event_id=pe.id AND pi.superseded_by_pair_id IS NULL LEFT JOIN punch_pair po ON po.out_event_id=pe.id AND po.superseded_by_pair_id IS NULL WHERE q.kind IN ('unpaired_punch','orphan_out') AND p.name_ar IN (${people})`
const raw = executePsql(config, `BEGIN READ ONLY; SELECT current_database(); ${sql}; ROLLBACK;`, { applicationName: 'tajwal-e2e-s1-t7-inventory' }).split(/\r?\n/).filter(Boolean)
if (raw[0] !== config.expectedDb) throw new Error('T-7 inventory connected to an unexpected database.')
const rows = JSON.parse(raw[1] ?? '[]') as Array<Record<string, unknown>>
const result = { buildCommit, database: config.expectedDb, source: 'guarded read-only open T-7 punch review rows; aliases only', rowCount: rows.length, rows }
writeFileSync(`${config.runDir}/data/s1-t7-punch-inventory.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(result)}\n`)
