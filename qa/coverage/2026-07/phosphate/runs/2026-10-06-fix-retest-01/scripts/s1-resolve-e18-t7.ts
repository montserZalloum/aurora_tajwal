// Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
// Resolve E18's already-paired T-7 punch review rows through T-7 UI; raw ids stay in memory.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import { executePsql } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/db.js'
import * as t7 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/t7.js'

const buildCommit = 'b3abd7b17180082ec1988a64c944ee012d85e735'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_pfr_a') throw new Error('T-7 resolution requires guarded DB A.')
const cohort = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'
const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const names = JSON.parse(execFileSync('ruby', ['-e', "require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y['name']]})", cohort, inventory], { encoding: 'utf8' })) as Record<string, string>
const quote = (x: string) => `'${x.replaceAll("'", "''")}'`
const e18Name = names.E18
if (!e18Name) throw new Error('E18 alias absent from cohort map.')
const sql = `SELECT COALESCE(json_agg(json_build_object('itemId',q.id,'alias','E18','date',COALESCE(to_char(pe.entry_date_provisional,'YYYY-MM-DD'),q.subject_ref->>'entry_date'),'kind',q.kind,'pairId',COALESCE(pi.id,po.id)) ORDER BY pe.entry_date_provisional,q.kind),'[]'::json)::text FROM review_queue_item q JOIN punch_event pe ON pe.id=q.subject_ref->>'punch_event_id' JOIN person p ON p.id=pe.person_id LEFT JOIN punch_pair pi ON pi.in_event_id=pe.id AND pi.superseded_by_pair_id IS NULL LEFT JOIN punch_pair po ON po.out_event_id=pe.id AND po.superseded_by_pair_id IS NULL WHERE q.status='open' AND q.kind IN ('unpaired_punch','orphan_out') AND p.name_ar=${quote(e18Name)} AND COALESCE(pe.entry_date_provisional::text,q.subject_ref->>'entry_date') IN ('2026-07-02','2026-07-12','2026-07-29')`
const lines = executePsql(config, `BEGIN READ ONLY; SELECT current_database(); ${sql}; ROLLBACK;`, { applicationName: 'tajwal-e2e-s1-t7-resolve-input' }).split(/\r?\n/).filter(Boolean)
if (lines[0] !== config.expectedDb) throw new Error('T-7 resolution connected to an unexpected database.')
const desired = JSON.parse(lines[1] ?? '[]') as Array<{ itemId: string; alias: string; date: string; kind: string; pairId: string | null }>
if (desired.length !== 6 || desired.some(row => !row.pairId)) throw new Error(`Expected six E18 rows with active pairs; found ${desired.length}.`)
const browser = await launchBrowser(config)
const context = await createContext(browser, { config })
const results: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-140', config)
  for (const item of desired) {
    const queue = await t7.listQueueByKind(page, { kind: item.kind }, { config })
    const listed = (queue.rows as Array<Record<string, any>>).some(row => row.id === item.itemId)
    if (!listed) throw new Error(`T-7 UI omitted the expected E18 ${item.kind} item for ${item.date}.`)
    const detail = await t7.openItem(page, { id: item.itemId }, { config })
    const admissible = (detail.admissible_resolutions as string[] | undefined) ?? []
    if (detail.status !== 'open' || !admissible.includes('paired')) throw new Error(`T-7 did not offer paired for E18 ${item.date} ${item.kind}.`)
    const resolution = await t7.resolveItem(page, { resolution: 'paired', reference: item.pairId! }, { config })
    if (resolution.status < 200 || resolution.status >= 300) throw new Error(`T-7 returned HTTP ${resolution.status}.`)
    results.push({ alias: 'E18', date: item.date, kind: item.kind, resolution: 'paired', httpStatus: resolution.status })
    writeFileSync(`${config.runDir}/data/s1-e18-t7-decisions.json`, `${JSON.stringify({ buildCommit, database: config.expectedDb, actorRole: 'project_manager', results }, null, 2)}\n`, { mode: 0o600 })
  }
  process.stdout.write(`${JSON.stringify({ buildCommit, database: config.expectedDb, resolved: results.length, results })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
