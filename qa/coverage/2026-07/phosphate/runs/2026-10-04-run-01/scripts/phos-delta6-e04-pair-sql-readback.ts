import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/sql.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('E04 pair readback refuses a non-Phosphate QA database.')
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];x=c['employees'].find{|r|r['alias']=='E04'};y=x&&e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};puts y&&y['name']`
const person = execFileSync('ruby', ['-e', ruby, `${runDir}/calc/ui-cohort.json`, inventory], { encoding: 'utf8' }).trim()
if (!person) throw new Error('E04 readback source search key is unavailable.')
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const name = quote(person)
const pairSql = `WITH p AS (SELECT id FROM person WHERE name_ar=${name} AND status<>'draft' ORDER BY created_at LIMIT 1), per_day AS (
 SELECT pp.entry_date::text AS date,
        count(*) FILTER (WHERE pp.superseded_by_pair_id IS NULL) AS active_pair_count,
        COALESCE(sum(pp.duration_seconds) FILTER (WHERE pp.superseded_by_pair_id IS NULL),0) AS active_seconds,
        count(*) FILTER (WHERE pp.superseded_by_pair_id IS NOT NULL) AS superseded_count,
        json_agg(json_build_object('method',pp.pairing_method,'origin',pp.origin,'seconds',pp.duration_seconds,'superseded',pp.superseded_by_pair_id IS NOT NULL,'inClock',to_char(pp.in_at AT TIME ZONE 'Asia/Amman','HH24:MI'),'outClock',to_char(pp.out_at AT TIME ZONE 'Asia/Amman','HH24:MI')) ORDER BY pp.in_at) AS pairs
   FROM punch_pair pp WHERE pp.person_id IN (SELECT id FROM p) AND pp.entry_date BETWEEN '2026-07-01' AND '2026-07-31' GROUP BY pp.entry_date
)
SELECT COALESCE(json_agg(json_build_object('date',date,'activePairCount',active_pair_count,'activeSeconds',active_seconds,'supersededCount',superseded_count,'pairs',pairs) ORDER BY date),'[]'::json) FROM per_day`
const attendanceSql = `WITH p AS (SELECT id FROM person WHERE name_ar=${name} AND status<>'draft' ORDER BY created_at LIMIT 1)
SELECT COALESCE(json_agg(json_build_object('date',ar.entry_date::text,'deviceSeconds',ar.device_seconds,'payableSeconds',ar.payable_seconds) ORDER BY ar.entry_date),'[]'::json)
FROM attendance_record ar WHERE ar.person_id IN (SELECT id FROM p) AND ar.entry_date BETWEEN '2026-07-01' AND '2026-07-31'`
const pairs = JSON.parse(readonlyQuery(pairSql, { name: 'phos-d6-e04-pair-state', config }).result.trim()) as unknown
const attendance = JSON.parse(readonlyQuery(attendanceSql, { name: 'phos-d6-e04-attendance-state', config }).result.trim()) as unknown
const safe = { database: config.expectedDb, alias: 'E04', pairs, attendance }
mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
writeFileSync(`${runDir}/data/e04-pair-sql-readback.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(safe)}\n`)
