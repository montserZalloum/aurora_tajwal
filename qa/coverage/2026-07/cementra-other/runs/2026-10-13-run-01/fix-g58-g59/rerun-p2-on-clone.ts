/**
 * G-58 verification (13 Oct 2026): the run's ONE July audit P-2, repeated with the fixed code on
 * an exact-name clone of `tajwal_qa_cemo_202607_snap_sheets_approved_wc` (the state the original
 * P-2 started from). Service-level start, same inputs as P-2's POST /api/payroll/runs
 * (department + 2026-07 + audit) under U-104. Refuses any other database.
 *
 *   DATABASE_URL=…/tajwal_qa_cemo_202607_g58_verify pnpm -C api exec tsx <this file> <out.json>
 */
import { writeFileSync } from 'node:fs'
import { createPayrollRunService } from '../../../../../../../api/src/money/payroll/index.js'
import { appPool } from '../../../../../../../api/src/platform/db/pool.js'
import { loadEnv } from '../../../../../../../api/src/platform/env.js'

const EXPECTED_DB = 'tajwal_qa_cemo_202607_g58_verify'
const DEPARTMENT_ID = '01M4T0F98MD8Y4A56QQR1TNARG' // الراجحي-اقسام (system/world-wc.json)
const out = process.argv[2]
if (!out) throw new Error('usage: rerun-p2-on-clone.ts <out.json>')
// The app role's credentials live in .env; an already-set DATABASE_URL is not overridden (checked below).
loadEnv()
if (!process.env.DATABASE_URL?.endsWith(`/${EXPECTED_DB}`)) throw new Error(`refused: DATABASE_URL is not ${EXPECTED_DB}`)

const pool = appPool()
const db = (await pool.query<{ db: string }>('SELECT current_database() AS db')).rows[0]!.db
if (db !== EXPECTED_DB) throw new Error(`refused: connected to ${db}`)
const before = (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM payroll_run')).rows[0]!.n
if (before !== 0) throw new Error(`refused: ${before} payroll run(s) already on the clone`)
const actor = (await pool.query<{ id: string; legal_entity_id: string }>(
  `SELECT u.id, d.legal_entity_id FROM user_account u, department d WHERE u.login = 'U-104' AND d.id = $1`,
  [DEPARTMENT_ID],
)).rows[0]!

const started = await createPayrollRunService().start(
  { department_id: DEPARTMENT_ID, year_month: '2026-07', version_kind: 'audit' },
  { actorId: actor.id, actorRole: 'payroll', realm: 'staff', requestId: 'g58-verify-rerun', legalEntityId: actor.legal_entity_id },
)
const run = (await pool.query(`SELECT id, version_kind, sequence, status FROM payroll_run WHERE id = $1`, [started.run_id])).rows[0]
const slips = (await pool.query(
  `SELECT right(p.name_ar, 3) AS alias, ec.id AS contract_id, ec.effective_from::text AS effective_from,
          ec.effective_to::text AS effective_to, ec.device_work_code, ps.status, ps.net::text AS net,
          json_agg(json_build_object('line_type', l.line_type, 'exact_amount', l.exact_amount::text, 'amount', l.amount::text) ORDER BY l.sequence) AS lines
     FROM payslip ps JOIN employment_contract ec ON ec.id = ps.employment_contract_id
     JOIN person p ON p.id = ps.person_id JOIN payslip_line l ON l.payslip_id = ps.id
    WHERE ps.payroll_run_id = $1
    GROUP BY 1, 2, 3, 4, 5, 6, 7 ORDER BY 1, 5 NULLS FIRST, 3`,
  [started.run_id],
)).rows
writeFileSync(out, `${JSON.stringify({ database: db, run, slips }, null, 2)}\n`)
process.stdout.write(`${JSON.stringify({ database: db, run, slipCount: slips.length })}\n`)
await pool.end()
