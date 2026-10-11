import { appPool, closePool } from '../../../api/src/platform/db/pool.js'
import { loadSsWageBounds } from '../../../api/db/seed/p5/ss-bounds.js'
import { loadWorkflowReasonCodes } from '../../../api/db/seed/p6/reason-codes.js'

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) throw new Error('DATABASE_URL is required for the narrow Run-02 reference loader.')
const expectedDb = process.env.QA_EXPECTED_DB
if (!['tajwal_qa_phos_run02', 'tajwal_qa_phos_run02_proof'].includes(expectedDb ?? '')
  || process.env.TAJWAL_E2E_EXPECTED_DB !== expectedDb
  || new URL(databaseUrl).pathname.replace(/^\/+/, '') !== expectedDb) {
  throw new Error('Narrow reference loader requires the explicit matching allowlisted Run-02 target database.')
}
const pool = appPool()
const workflowCodes = ['RC-W1', 'RC-W2', 'RC-W3', 'RC-W4', 'RC-W5', 'RC-W6', 'RC-W7']
const queryCount = async (sql: string) => Number((await pool.query<{ count: string }>(sql)).rows[0]?.count ?? 0)

try {
  const database = (await pool.query<{ name: string }>('SELECT current_database() AS name')).rows[0]?.name
  if (!database || database !== expectedDb) throw new Error('Reference loader connected to a different database than its guarded target.')
  const workflow = `SELECT count(*)::text AS count FROM reason_code WHERE domain='workflow' AND code = ANY($1::text[])`
  const ss = `SELECT count(*)::text AS count FROM ss_wage_bound WHERE valid_from IN (DATE '2025-01-01', DATE '2026-01-01')`
  const beforeWorkflow = Number((await pool.query<{ count: string }>(workflow, [workflowCodes])).rows[0]?.count ?? 0)
  const beforeSs = await queryCount(ss)
  if (!((beforeWorkflow === 0 && beforeSs === 0) || (beforeWorkflow === 7 && beforeSs === 2))) {
    throw new Error('Narrow Run-02 reference loader requires either an empty p0 reference set or its complete prior result; partial reference state is refused.')
  }

  await loadWorkflowReasonCodes()
  await loadSsWageBounds()
  const afterFirstWorkflow = Number((await pool.query<{ count: string }>(workflow, [workflowCodes])).rows[0]?.count ?? 0)
  const afterFirstSs = await queryCount(ss)
  if (afterFirstWorkflow !== 7 || afterFirstSs !== 2) throw new Error('Narrow Run-02 loader did not produce all seven workflow reasons and two SS bounds.')
  await loadWorkflowReasonCodes()
  await loadSsWageBounds()
  const afterSecondWorkflow = Number((await pool.query<{ count: string }>(workflow, [workflowCodes])).rows[0]?.count ?? 0)
  const afterSecondSs = await queryCount(ss)

  const report = {
    database,
    workflow: { codes: workflowCodes, firstRunInserted: afterFirstWorkflow - beforeWorkflow, secondRunInserted: afterSecondWorkflow - afterFirstWorkflow, finalCount: afterSecondWorkflow },
    ssWageBounds: { firstRunInserted: afterFirstSs - beforeSs, secondRunInserted: afterSecondSs - afterFirstSs, finalCount: afterSecondSs },
  }
  const expectedFirstWorkflowInsert = beforeWorkflow === 0 ? 7 : 0
  const expectedFirstSsInsert = beforeSs === 0 ? 2 : 0
  if (report.workflow.firstRunInserted !== expectedFirstWorkflowInsert || report.workflow.secondRunInserted !== 0
    || report.workflow.finalCount !== 7 || report.ssWageBounds.firstRunInserted !== expectedFirstSsInsert
    || report.ssWageBounds.secondRunInserted !== 0 || report.ssWageBounds.finalCount !== 2) {
    throw new Error(`Narrow reference loader failed idempotency/readback: ${JSON.stringify(report)}`)
  }
  process.stdout.write(`${JSON.stringify(report)}\n`)
} finally {
  await closePool()
}
