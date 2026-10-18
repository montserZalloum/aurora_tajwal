import { readFileSync } from 'node:fs'
import path from 'node:path'
import { executePsql } from '../../../../../../tools/e2e/db.js'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
type Person = { alias: string; personId: string }
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp') throw new Error('Balance scan requires the imported-stage guarded GDP QA clone.')
const sourcePath = path.resolve(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/registered-people.json')
const people = JSON.parse(readFileSync(sourcePath, 'utf8')) as Person[]
const values = people.map(person => `('${person.alias}','${person.personId.replaceAll("'", "''")}')`).join(',')
const sql = `WITH target(alias,person_id) AS (VALUES ${values})
SELECT COALESCE(json_agg(json_build_object('alias',t.alias,'kind',lt.kind,'asOf',lb.as_of::text,
 'opening',lb.opening_days::text,'accrued',lb.accrued::text,'taken',lb.taken::text,'adjusted',lb.adjusted::text,
 'available',(lb.opening_days+lb.accrued-lb.taken+lb.adjusted)::text) ORDER BY t.alias,lt.kind),'[]'::json)::text
FROM target t JOIN leave_balance lb ON lb.person_id=t.person_id AND lb.as_of<=DATE '2026-05-31'
JOIN leave_type lt ON lt.id=lb.leave_type_id AND lt.archived_at IS NULL`
process.stdout.write(`${executePsql(config, `BEGIN READ ONLY;\n${sql};\nROLLBACK;`, { applicationName: 'gdpa-leave-balance-scan' })}\n`)
