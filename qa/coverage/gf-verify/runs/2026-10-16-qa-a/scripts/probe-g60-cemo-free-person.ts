import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_cemo07') throw new Error('G-60 fixture probe requires the guarded CEMO July clone.')
const sql = `SELECT p.master_job_number,count(ec.id)::int AS july_contract_rows
  FROM person p LEFT JOIN employment_contract ec ON ec.person_id=p.id
    AND ec.effective_from<make_date(2026,8,1)
    AND (ec.effective_to IS NULL OR ec.effective_to>make_date(2026,7,1))
  GROUP BY p.master_job_number HAVING count(ec.id)=0 ORDER BY p.master_job_number`
const result = readonlyQuery(sql, { name: 'g60-cemo-july-uncontracted-person-probe', config })
const rows = result.result ? JSON.parse(result.result) as Array<{ master_job_number: string; july_contract_rows: number }> : []
const evidence = { database: config.expectedDb, peopleWithoutJulyContract: rows.length, rows,
  sqlEvidence: path.relative(config.runDir, result.path).split(path.sep).join('/') }
const output = path.join(config.runDir, 'data/g60-cemo-july-no-free-person.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(evidence)}\n`)
