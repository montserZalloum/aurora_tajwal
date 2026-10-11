import { execFileSync } from 'node:child_process'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = `require 'json'; require 'yaml'; c=JSON.parse(File.read(ARGV[0])); e=YAML.load_file(ARGV[1])['employees']; x=c['employees'].find{|r| r['alias']=='E20'}; y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']}; puts y.fetch('name')`
process.env.TAJWAL_E2E_P5_APPROVE_PERSON = execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' }).trim()
process.env.TAJWAL_E2E_P5_APPROVE_LEAVE_TYPE = 'إجازة سنوية'
process.argv = [process.argv[0] ?? 'node', '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/smoke.ts', '--only', 'p5']
await import('/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/smoke.ts')
