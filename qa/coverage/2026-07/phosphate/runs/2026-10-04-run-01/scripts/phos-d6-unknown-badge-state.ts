import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { executePsql } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/db.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const cohort = JSON.parse(readFileSync(cohortPath, 'utf8')) as { employees: Array<{ alias: string }> }
const aliases = new Set(cohort.employees.map(row => row.alias))
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y&&y['name']]})`
const nameByAlias = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Record<string, string | null>
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const aliasCase = Object.entries(nameByAlias).filter((entry): entry is [string, string] => Boolean(entry[1])).map(([alias, name]) => `WHEN ${quote(name)} THEN ${quote(alias)}`).join(' ')
const badgeCase = [...aliases].map(alias => `WHEN ${quote(`PHO-${alias}`)} THEN ${quote(alias)}`).join(' ')
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Unknown-badge state check refuses a non-Phosphate QA database.')
const sql = `SELECT COALESCE(json_agg(json_build_object(
 'alias',CASE u.raw_badge ${badgeCase} ELSE NULL END,
 'resolvedAlias',CASE rp.name_ar ${aliasCase} ELSE NULL END,
 'punchCount',u.punch_count,
 'activeSameDeviceMappingAliases',(SELECT COALESCE(json_agg(DISTINCT CASE p.name_ar ${aliasCase} ELSE NULL END),'[]'::json) FROM person_identifier pi JOIN person p ON p.id=pi.person_id WHERE pi.kind='client_badge' AND pi.value=u.raw_badge AND pi.scope_device_serial=u.device_serial AND pi.valid_from<=DATE '2026-07-01' AND (pi.valid_to IS NULL OR pi.valid_to>=DATE '2026-07-01')),
 'sameDeviceMappingExists',EXISTS(SELECT 1 FROM person_identifier pi WHERE pi.kind='client_badge' AND pi.value=u.raw_badge AND pi.scope_device_serial=u.device_serial AND pi.valid_from<=DATE '2026-07-01' AND (pi.valid_to IS NULL OR pi.valid_to>=DATE '2026-07-01'))
) ORDER BY u.first_seen_at),'[]'::json)::text FROM unresolved_badge_sighting u LEFT JOIN person rp ON rp.id=u.resolved_person_id WHERE u.status='open'`
const output = executePsql(config, `BEGIN READ ONLY; SELECT current_database(); ${sql}; ROLLBACK;`, { applicationName: 'tajwal-phosphate-d6-unknown-badge-state' }).split(/\r?\n/).filter(Boolean)
if (output[0] !== config.expectedDb) throw new Error('Unknown-badge state check connected to the wrong database.')
const rows = JSON.parse(output[1] ?? '[]') as Array<Record<string, unknown>>
const safe = { database: config.expectedDb, openCount: rows.length, rows: rows.map(row => ({ alias: typeof row.alias === 'string' && aliases.has(row.alias) ? row.alias : null, resolvedAlias: row.resolvedAlias ?? null, punchCount: row.punchCount, sameDeviceMappingExists: row.sameDeviceMappingExists, activeSameDeviceMappingAliases: row.activeSameDeviceMappingAliases })) }
mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
writeFileSync(`${runDir}/data/unknown-badge-state.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(JSON.stringify(safe) + '\n')
