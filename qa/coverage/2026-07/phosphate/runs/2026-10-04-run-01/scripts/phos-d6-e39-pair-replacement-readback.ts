import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { executePsql } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/db.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];x=c['employees'].find{|r|r['alias']=='E39'};y=x&&e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};puts y&&y['name']`
const person = execFileSync('ruby', ['-e', ruby, `${runDir}/calc/ui-cohort.json`, inventoryPath], { encoding: 'utf8' }).trim()
if (!person) throw new Error('E39 source mapping is unavailable.')
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Pair readback refuses a non-Phosphate QA database.')
const sql = `WITH p AS (SELECT id FROM person WHERE name_ar=${quote(person)} AND status<>'draft' ORDER BY created_at LIMIT 1), dates AS (SELECT unnest(ARRAY[DATE '2026-07-02',DATE '2026-07-27']) d), payload AS (
 SELECT json_build_object(
  'database',current_database(),
  'pairs',COALESCE((SELECT json_agg(json_build_object('date',pp.entry_date::text,'inTime',to_char(pp.in_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI'),'outTime',to_char(pp.out_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI'),'seconds',pp.duration_seconds,'method',pp.pairing_method,'origin',pp.origin,'superseded',pp.superseded_by_pair_id IS NOT NULL,'held',pp.held_by_item_id IS NOT NULL) ORDER BY pp.entry_date,pp.in_at) FROM punch_pair pp WHERE pp.person_id IN (SELECT id FROM p) AND pp.entry_date IN (SELECT d FROM dates)),'[]'::json),
  'attendance',COALESCE((SELECT json_agg(json_build_object('date',ar.entry_date::text,'deviceSeconds',ar.device_seconds,'payableSeconds',ar.payable_seconds,'sourceFlag',ar.source_flag) ORDER BY ar.entry_date) FROM attendance_record ar WHERE ar.person_id IN (SELECT id FROM p) AND ar.entry_date IN (SELECT d FROM dates)),'[]'::json),
  'classifications',COALESCE((SELECT json_agg(json_build_object('date',dc.entry_date::text,'actualSeconds',dc.actual_seconds,'basicSeconds',dc.basic_seconds,'overtimeSeconds',dc.overtime_seconds,'restDaySeconds',dc.rest_day_seconds,'computedAt',dc.computed_at) ORDER BY dc.entry_date) FROM day_classification dc JOIN attendance_record ar ON ar.id=dc.attendance_record_id WHERE ar.person_id IN (SELECT id FROM p) AND dc.entry_date IN (SELECT d FROM dates)),'[]'::json)
 ) result FROM (SELECT 1) seed
)
SELECT result::text FROM payload`
const output = executePsql(config, `BEGIN READ ONLY; SELECT current_database(); ${sql}; ROLLBACK;`, { applicationName: 'tajwal-phosphate-d6-e39-pair-readback' }).split(/\r?\n/).filter(Boolean)
if (output[0] !== config.expectedDb) throw new Error('E39 readback connected to the wrong database.')
const result = JSON.parse(output[1] ?? '{}') as Record<string, unknown>
if (result.database !== config.expectedDb) throw new Error('E39 readback returned a wrong database marker.')
const safe = { alias: 'E39', database: config.expectedDb, pairs: result.pairs, attendance: result.attendance, classifications: result.classifications }
mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
writeFileSync(`${runDir}/data/e39-pair-replacement-readback.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(JSON.stringify(safe) + '\n')
