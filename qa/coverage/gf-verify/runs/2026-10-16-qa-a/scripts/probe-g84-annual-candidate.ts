import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_maint05_world3') throw new HarnessError('CONFIGURATION', 'G-84 candidate check requires the guarded Maint world3 clone.')
const alias = 'N22'
const typeName = 'إجازة سنوية'
const registered = JSON.parse(readFileSync(path.join(config.worktree,
  'qa/coverage/2026-05/maint/runs/2026-10-15-run-01/data/registered-people.json'), 'utf8')) as Array<{ alias: string; jobNumber: string }>
const target = registered.find((person) => person.alias === alias)
if (!target?.jobNumber) throw new HarnessError('CONFIGURATION', 'G-84 annual candidate alias is missing from the Maint setup manifest.')
const readback = await readonlyQuery(`
  WITH target AS (
    SELECT p.id AS person_id, le.id AS legal_entity_id
    FROM person p CROSS JOIN legal_entity le
    WHERE p.master_job_number='${target.jobNumber}' AND p.archived_at IS NULL AND le.code='TAJWAL' AND le.is_default IS TRUE
  ), annual_type AS (
    SELECT lt.id,lt.annual_entitlement_days,lt.accrual_rule FROM leave_type lt JOIN target t ON t.legal_entity_id=lt.legal_entity_id
    WHERE lt.kind='annual' AND lt.name_ar='${typeName}' AND lt.archived_at IS NULL
  )
  SELECT json_build_object('database',current_database(),'alias','${alias}',
    'annualEntitlement',(SELECT annual_entitlement_days::text FROM annual_type),
    'accrualRule',(SELECT accrual_rule FROM annual_type),
    'annualLedgerRows',(SELECT count(*) FROM leave_balance lb JOIN target t ON t.person_id=lb.person_id JOIN annual_type at ON at.id=lb.leave_type_id),
    'annualOpeningOrAccrualRows',(SELECT count(*) FROM leave_balance lb JOIN target t ON t.person_id=lb.person_id JOIN annual_type at ON at.id=lb.leave_type_id WHERE lb.source IN ('opening','accrual')),
    'annualRequestRows',(SELECT count(*) FROM leave_request lr JOIN target t ON t.person_id=lr.person_id JOIN annual_type at ON at.id=lr.leave_type_id)
  )::text
`, { name: 'g84-annual-candidate-preflight', config })
const state = JSON.parse(readback.result.trim()) as Record<string, unknown>
const outDir = path.join(config.runDir, 'data')
mkdirSync(outDir, { recursive: true, mode: 0o700 })
writeFileSync(path.join(outDir, 'g84-annual-candidate-preflight.json'), `${JSON.stringify({ ...state,
  sqlEvidence: path.relative(config.runDir, readback.path).split(path.sep).join('/') }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(state)}\n`)
