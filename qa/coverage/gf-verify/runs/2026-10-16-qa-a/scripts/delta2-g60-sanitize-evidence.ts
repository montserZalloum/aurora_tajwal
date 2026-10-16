import { existsSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'

const config = loadConfig()
if (!config.expectedDb?.startsWith('tajwal_qa_gfva_d1_g60_phosphate_imported_')) throw new Error('Trace sanitization requires a guarded G-60 Phosphate clone.')
const identifiers = readonlyQuery(`
  SELECT json_agg(value)::text FROM (
    SELECT p.id AS value FROM person p WHERE p.master_job_number BETWEEN '90000' AND '90010'
    UNION SELECT p.master_job_number FROM person p WHERE p.master_job_number BETWEEN '90000' AND '90010'
    UNION SELECT ec.id FROM employment_contract ec JOIN person p ON p.id=ec.person_id WHERE p.master_job_number BETWEEN '90000' AND '90010'
    UNION SELECT p.name_ar FROM person p WHERE p.master_job_number BETWEEN '90000' AND '90010'
  ) ids WHERE value IS NOT NULL
`, { name: 'delta2-g60-private-trace-identifiers', config })
const values = JSON.parse(identifiers.result.trim()) as string[]
const traceDir = path.join(config.runDir, 'traces')
const names = ['delta2-g60-p2-blocker-inventory.zip', 'delta2-g60-e04-t2-overlap-refusal.zip', 'delta2-g60-amended-e04-t2-jul27.zip']
const sanitized = names.filter(name => existsSync(path.join(traceDir, name)))
for (const name of sanitized) sanitizeTraceArchive(path.join(traceDir, name), { identifiers: values })
process.stdout.write(`${JSON.stringify({ sanitizedTraceCount: sanitized.length, targets: sanitized.map(name => name.replace(/\.zip$/, '')) })}\n`)
