import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

type Person = { alias: string; jobNumber: string }
const config = loadConfig()
assertGuardedDatabase(config)
if (!['tajwal_qa_gdpb_zerodelta', 'tajwal_qa_gdpb_proposed_trace'].includes(config.expectedDb ?? '')) throw new HarnessError('CONFIGURATION', 'Proposed readback requires the clean retry clone.')
const month = '2026-05'
const runDir = config.runDir
const scope = (JSON.parse(readFileSync(path.join(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/stage2-gold05-p2-seq2-run.json'), 'utf8')) as { departmentId: string }).departmentId
const people = JSON.parse(readFileSync(path.join(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/registered-people.json'), 'utf8')) as Person[]
const person = people.find((item) => item.alias === 'D05')
if (!person) throw new HarnessError('DATABASE_GUARD', 'Proposed readback alias is unavailable.')
const personHash = createHash('md5').update(person.jobNumber).digest('hex')
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const sql = `WITH period AS (SELECT id,status,proposed_at,approved_at,reopened_at FROM accounting_period WHERE department_id=${q(scope)} AND year_month=${q(month)}), runs AS (SELECT r.sequence,r.version_kind,r.status,r.frozen,r.input_change_at IS NOT NULL AS input_changed FROM payroll_run r JOIN period ap ON ap.id=r.accounting_period_id ORDER BY r.version_kind,r.sequence), allowances AS (SELECT count(*) AS row_count,COALESCE(sum(ca.amount),0)::numeric(18,4)::text AS amount_sum FROM contract_allowance ca JOIN employment_contract ec ON ec.id=ca.employment_contract_id JOIN person p ON p.id=ec.person_id WHERE md5(p.master_job_number)=${q(personHash)} AND ca.valid_from<=${q('2026-05-31')}::date AND (ca.valid_to IS NULL OR ca.valid_to>${q('2026-05-01')}::date) AND ca.voided_at IS NULL), changes AS (SELECT e.operation,e.source_kind,e.source_table,e.actor_id IS NOT NULL AS actor_present,e.recorded_at FROM payroll_run_input_change_event e JOIN payroll_run r ON r.id=e.payroll_run_id JOIN period ap ON ap.id=r.accounting_period_id), writes AS (SELECT ae.entity_type,ae.action,ae.actor_role,ae.actor_id IS NOT NULL AS actor_present,ae.reason IS NOT NULL AND length(trim(ae.reason))>0 AS reason_present,ae.at FROM audit_event ae WHERE ae.at>=now()-interval '30 minutes' AND ae.entity_type IN ('contract_allowance','employment_contract') ) SELECT json_build_object('period',(SELECT json_build_object('status',status,'proposed',proposed_at IS NOT NULL,'approved',approved_at IS NOT NULL,'reopened',reopened_at IS NOT NULL) FROM period),'runs',(SELECT COALESCE(json_agg(to_jsonb(runs)),'[]'::json) FROM runs),'allowanceRows',(SELECT json_build_object('count',row_count,'amount',amount_sum) FROM allowances),'inputChangeEvents',(SELECT COALESCE(json_agg(to_jsonb(changes)),'[]'::json) FROM changes),'allowanceAuditRows',(SELECT COALESCE(json_agg(to_jsonb(writes)),'[]'::json) FROM writes))::text`
const evidence = readonlyQuery(sql, { name: 'g82-b-proposed-retry-audit-lifecycle', config })
const readback = JSON.parse(evidence.result)
const out = path.join(runDir, 'data', 'g82-b-proposed-retry-readback.json')
mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 })
writeFileSync(out, JSON.stringify({ database: config.expectedDb, alias: 'D05', month, readback, sqlEvidence: path.relative(runDir, evidence.path).split(path.sep).join('/') }, null, 2) + '\n', { mode: 0o600 })
process.stdout.write(JSON.stringify(readback) + '\n')
