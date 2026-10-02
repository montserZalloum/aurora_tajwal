import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { closeContext, createContext, launchBrowser, loadConfig, loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s/tools/e2e/index.ts'
import { c1, t16, t2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s/tools/e2e/actions/index.ts'
import { HarnessError, ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s/tools/e2e/errors.ts'

const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-02-qp8-smoke'
const WORKTREE = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s'
const QA = `${RUN}/scripts/qa-run.sh`
const DB = 'tajwal_qa_e2e_qp8s'
const COMPLETED_DATE = '2026-08-05'
const FRESH_DATE = '2026-08-08'
process.env.TAJWAL_E2E_RUN_DIR = RUN
const config = loadConfig()
const authConfig = { ...config, runDir: path.join(WORKTREE, '.e2e-artifacts') }

function query(sql: string): string {
  return execFileSync(QA, ['psql', '-X', '-q', '-A', '-t', '-F', '\t', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    cwd: WORKTREE,
    encoding: 'utf8',
  }).trim()
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ProductError('UI_FEEDBACK_MISMATCH', message)
}

function opts(evidenceKey: string) {
  return { config, evidence: 'shot' as const, evidenceKey }
}

function latestInstance(date: string): { state: string; cycle: number; stationRole: string; sheetStatus: string } {
  const row = query(`SELECT COALESCE(ai.state, 'none') || E'\\t' || COALESCE(ai.cycle::text, '0') || E'\\t' ||
      COALESCE(role_row.name_ar, '') || E'\\t' || ds.status
    FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
    LEFT JOIN LATERAL (
      SELECT candidate.* FROM approval_instance candidate
      WHERE candidate.daily_sheet_id=ds.id AND candidate.state<>'superseded'
      ORDER BY candidate.cycle DESC LIMIT 1
    ) ai ON true
    LEFT JOIN approval_station station ON station.id=ai.current_station_id
    LEFT JOIN role role_row ON role_row.id=station.role_id
    WHERE d.code='CEM-D03' AND ds.sheet_date=DATE '${date}'`)
  const [state = '', cycle = '0', stationRole = '', sheetStatus = ''] = row.split('\t')
  const parsedCycle = Number(cycle)
  if (!Number.isInteger(parsedCycle)) throw new HarnessError('CONFIGURATION', `Could not read the ${date} approval cycle.`)
  return { state, cycle: parsedCycle, stationRole, sheetStatus }
}

async function verifyT2(page: Awaited<ReturnType<typeof loginAs>>, scope: { date: string; site: string; department: string }, expected: 'completed' | 'at_station', evidenceKey: string) {
  const strip = await t2.readApprovalStrip(page, scope, opts(evidenceKey))
  const inPathCallout = await page.getByText('الكشف في مسار الاعتماد', { exact: true }).count()
  const editableCells = await page.getByTestId('t2-hours').evaluateAll((elements) => ({
    count: elements.length,
    allDisabled: elements.length > 0 && elements.every((element) => (element as HTMLInputElement).disabled),
  }))
  assert(strip.status.includes('مقفل'), `T-2 did not show the locked sheet status on ${scope.date}: ${strip.status}`)
  assert(editableCells.allDisabled, `T-2 hours cells were not all disabled on ${scope.date}: ${JSON.stringify(editableCells)}`)
  if (expected === 'completed') {
    assert(strip.completed.includes('اكتمل اعتماد الكشف'), `T-2 completed callout was missing on ${scope.date}: ${strip.completed}`)
    assert(strip.path.includes('مكتمل'), `T-2 approval path lacked the completed treatment on ${scope.date}: ${strip.path}`)
    assert(inPathCallout === 0, `T-2 still showed the in-path callout after completion on ${scope.date}.`)
  } else {
    assert(strip.completed.length === 0, `T-2 showed the completed callout while waiting on ${scope.date}: ${strip.completed}`)
    assert(strip.path.includes('بانتظار'), `T-2 approval path lacked its waiting treatment on ${scope.date}: ${strip.path}`)
    assert(inPathCallout === 1, `T-2 did not show exactly one in-path callout while waiting on ${scope.date}.`)
  }
  return { status: strip.status, completed: strip.completed, path: strip.path, inPathCalloutCount: inPathCallout, editableCells }
}

async function main(): Promise<void> {
  if (config.expectedDb !== DB) throw new HarnessError('CONFIGURATION', `Expected ${DB}; refusing another database.`)
  const health = await fetch(`${config.appUrl}/api/health`)
  if (!health.ok || health.headers.get('x-qa-upstream-port') !== String(config.apiPort)) {
    throw new HarnessError('CONFIGURATION', 'The app proxy is not connected to API port 3810.')
  }
  const [site, department, departmentId, managerRole] = query(`SELECT
      s.name_ar || E'\\t' || d.name_ar || E'\\t' || d.id || E'\\t' ||
      (SELECT r.name_ar FROM approval_chain ac
        JOIN approval_station ast ON ast.chain_id=ac.id JOIN role r ON r.id=ast.role_id
        WHERE ac.scope_kind='client' AND ac.scope_ref=(SELECT id FROM client WHERE code='CL-01')
          AND ac.valid_from<=DATE '${FRESH_DATE}' AND (ac.valid_to IS NULL OR ac.valid_to>=DATE '${FRESH_DATE}')
          AND ast.station_kind='custom' AND r.code='project_manager'
        ORDER BY ast.sequence LIMIT 1)
    FROM department d JOIN site s ON s.id=d.site_id WHERE d.code='CEM-D03'`).split('\t') as [string, string, string, string]
  if (!site || !department || !departmentId || !managerRole) throw new HarnessError('CONFIGURATION', 'CEM-D03 site, department, ID, or project-manager station label was not found.')

  const completedBefore = latestInstance(COMPLETED_DATE)
  assert(completedBefore.state === 'completed' && completedBefore.cycle === 2, `Expected 2026-08-05 cycle 2 to be completed; got ${JSON.stringify(completedBefore)}`)
  const freshBefore = query(`SELECT ds.status || E'\\t' || count(ar.id)::text || E'\\t' || count(ai.id)::text
    FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
    LEFT JOIN attendance_record ar ON ar.department_id=d.id AND ar.entry_date=ds.sheet_date
    LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id AND ai.state<>'superseded'
    WHERE d.code='CEM-D03' AND ds.sheet_date=DATE '${FRESH_DATE}'
    GROUP BY ds.id, ds.status`)
  const [freshStatus, attendanceRows, priorInstances] = freshBefore.split('\t')
  if (freshStatus !== 'open' || Number(attendanceRows) < 1 || Number(priorInstances) !== 0) {
    throw new HarnessError('CONFIGURATION', `Fresh sheet precondition failed for ${FRESH_DATE}: ${freshBefore}`)
  }
  const actualPath = query(`SELECT string_agg(ast.station_kind || ':' || r.code, ' > ' ORDER BY ast.sequence)
    FROM approval_chain ac JOIN approval_station ast ON ast.chain_id=ac.id JOIN role r ON r.id=ast.role_id
    WHERE ac.scope_kind='client' AND ac.scope_ref=(SELECT id FROM client WHERE code='CL-01')
      AND ac.valid_from<=DATE '${FRESH_DATE}' AND (ac.valid_to IS NULL OR ac.valid_to>=DATE '${FRESH_DATE}')`)
  if (!actualPath.includes('custom:project_manager') || !actualPath.includes('client_rep:')) {
    throw new HarnessError('CONFIGURATION', `Fresh date does not have an internal project-manager and client station: ${actualPath}`)
  }

  const browser = await launchBrowser(config)
  const contexts: Awaited<ReturnType<typeof createContext>>[] = []
  const pageFor = async (userId: string, realm: 'staff' | 'external' = 'staff') => {
    const context = await createContext(browser, { config: authConfig, userId })
    contexts.push(context)
    return loginAs(context, userId, authConfig, realm)
  }
  try {
    const preparer = await pageFor('U-121')
    const completedT2 = await verifyT2(preparer, { date: COMPLETED_DATE, site, department }, 'completed', 'delta1-step4-step8-cycle2-completed-t2')
    process.stdout.write(`${JSON.stringify({ case: 'steps 4 and 8 current state', verdict: 'PASS', date: COMPLETED_DATE, approval: completedBefore, t2: completedT2, screenshot: 'screenshots/delta1-step4-step8-cycle2-completed-t2.png' })}\n`)

    const scope = { date: FRESH_DATE, site, department }
    const submitted = await t2.signAndSend(preparer, { ...scope, route: [managerRole] }, { config })
    assert(submitted.status >= 200 && submitted.status < 300, `T-2 sign/send failed with HTTP ${submitted.status}.`)
    const atInternal = latestInstance(FRESH_DATE)
    assert(atInternal.state === 'at_station' && atInternal.stationRole === managerRole, `The fresh sheet did not wait at the internal project-manager station: ${JSON.stringify(atInternal)}`)
    const waitingT2 = await verifyT2(preparer, scope, 'at_station', 'delta1-fresh-cycle-waiting-in-path-t2')
    process.stdout.write(`${JSON.stringify({ case: 'fresh-cycle waiting regression', verdict: 'PASS', date: FRESH_DATE, approval: atInternal, t2: waitingT2, screenshot: 'screenshots/delta1-fresh-cycle-waiting-in-path-t2.png' })}\n`)

    const internal = await pageFor('U-140')
    const internalApproval = await t16.approve(internal, { date: FRESH_DATE, department, route: 'final' }, { config })
    assert(internalApproval.status >= 200 && internalApproval.status < 300, `T-16 approve failed with HTTP ${internalApproval.status}.`)
    const atClient = latestInstance(FRESH_DATE)
    assert(atClient.state === 'at_station' && atClient.stationRole.includes('ممثل العميل'), `T-16 did not advance the fresh sheet to its client station: ${JSON.stringify(atClient)}`)

    const client = await pageFor('p7-billing-review-cl-01', 'external')
    const clientApproval = await c1.approveSheet(client, { date: FRESH_DATE, department, route: 'final' }, { config })
    assert(clientApproval.status >= 200 && clientApproval.status < 300, `C-1 approve failed with HTTP ${clientApproval.status}.`)
    const completedAfter = latestInstance(FRESH_DATE)
    assert(completedAfter.state === 'completed' && completedAfter.cycle === 1, `The fresh approval cycle did not complete: ${JSON.stringify(completedAfter)}`)
    const freshCompletedT2 = await verifyT2(preparer, scope, 'completed', 'delta1-fresh-cycle-completed-t2')
    process.stdout.write(`${JSON.stringify({ case: 'fresh cycle T-2 completion', verdict: 'PASS', date: FRESH_DATE, approval: completedAfter, t2: freshCompletedT2, screenshot: 'screenshots/delta1-fresh-cycle-completed-t2.png' })}\n`)
  } finally {
    for (const context of contexts) await closeContext(context)
    await browser.close()
  }
}

main().catch((error) => {
  process.stderr.write(`${JSON.stringify({ event: 'delta1-smk1-retest-failed', class: error instanceof HarnessError ? 'harness' : error instanceof ProductError ? 'product' : 'uncertain', summary: error instanceof Error ? error.message : String(error) })}\n`)
  process.exitCode = 1
})
