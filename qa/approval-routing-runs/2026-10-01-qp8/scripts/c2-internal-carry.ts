import { execFileSync } from 'node:child_process'
import { closeContext, createContext, launchBrowser, loadConfig, loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8/tools/e2e/index.ts'
import { p11, t2, t16 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8/tools/e2e/actions/index.ts'

const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-01-qp8'
const QA = `${RUN}/scripts/qa-run.sh`
const STOP = `${RUN}/scripts/stop-rt-stack.sh`
const START = `${RUN}/scripts/start-rt-stack.sh`
const WORKTREE = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8'
process.env.TAJWAL_E2E_RUN_DIR = RUN
const config = loadConfig()
const authConfig = { ...config, runDir: `${WORKTREE}/.e2e-artifacts` }

function query(sql: string): string {
  return execFileSync(QA, ['psql', '-X', '-q', '-A', '-t', '-F', '\t', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    cwd: WORKTREE, encoding: 'utf8',
  }).trim()
}

function required(sql: string, description: string): string {
  const value = query(sql)
  if (!value) throw new Error(`C2 fixture read could not resolve ${description}.`)
  return value
}

function snapshot(stage: string): void {
  execFileSync(QA, [STOP], { cwd: WORKTREE, stdio: 'inherit' })
  execFileSync(QA, ['--snapshot', `tajwal_qa_e2e_qp8_after_lane_c_${stage}`], { cwd: WORKTREE, stdio: 'inherit' })
  execFileSync(QA, [START], { cwd: WORKTREE, stdio: 'inherit' })
}

const shot = (evidenceKey: string) => ({ config, evidence: 'shot' as const, evidenceKey })
const full = (evidenceKey: string) => ({ config, evidence: 'full' as const, evidenceKey })

async function main(): Promise<void> {
  if (config.expectedDb !== 'tajwal_qa_e2e_qp8') throw new Error('Guarded QP8 database required.')
  const [site, department] = required(`SELECT s.name_ar || E'\t' || d.name_ar
    FROM site s JOIN department d ON d.site_id=s.id
    WHERE s.code='GLD' AND d.code='GLD-D02'`, 'C-03/D-022 labels').split('\t')
  const client = required(`SELECT name_ar FROM client WHERE code='CL-03'`, 'C-03 client label')
  const route = query(`SELECT string_agg(r.name_ar, E'\t' ORDER BY ast.sequence)
    FROM approval_chain ac JOIN approval_station ast ON ast.chain_id=ac.id JOIN role r ON r.id=ast.role_id
    WHERE ac.scope_kind='client' AND ac.scope_ref=(SELECT id FROM client WHERE code='CL-03')
      AND ac.valid_from<=DATE '2026-08-03' AND (ac.valid_to IS NULL OR ac.valid_to>=DATE '2026-08-03')
      AND ast.sequence IN (2,3)`)
  const [siteManager, projectManager] = route.split('\t')
  if (!site || !department || !siteManager || !projectManager) throw new Error('C-03 routing fixture is incomplete.')
  const attendance = query(`SELECT string_agg(to_char(entry_date,'YYYY-MM-DD') || ':' || row_count, E'\n' ORDER BY entry_date)
    FROM (SELECT entry_date,count(*) AS row_count FROM attendance_record
      WHERE department_id=(SELECT id FROM department WHERE code='GLD-D02')
        AND entry_date IN (DATE '2026-08-03', DATE '2026-08-04') GROUP BY entry_date) days`)
  if (!attendance.includes('2026-08-03:') || !attendance.includes('2026-08-04:')) throw new Error('C-03 attendance is missing on one of the selected dates.')

  const browser = await launchBrowser(config)
  const contexts: Awaited<ReturnType<typeof createContext>>[] = []
  const pageFor = async (id: string) => {
    const context = await createContext(browser, { config: authConfig, userId: id })
    contexts.push(context)
    return loginAs(context, id, authConfig)
  }

  try {
    const preparer = await pageFor('U-121')
    const manager = await pageFor('U-112')
    const carryActor = await pageFor('U-140')
    const u2 = { date: '2026-08-03', site, department }
    const u3 = { date: '2026-08-04', site, department }

    for (const scope of [u2, u3]) {
      const before = query(`SELECT count(*) FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
        WHERE d.code='GLD-D02' AND ds.sheet_date=DATE '${scope.date}'`)
      if (before === '0') {
        const materialised = await t2.materialiseDailySheetFromT2(preparer, scope, shot(`c2-${scope.date}-t2-materialised`))
        if (materialised.rowCount !== 1) throw new Error(`T-2 did not materialise exactly one row for ${scope.date}.`)
      } else if (before !== '1') {
        throw new Error(`C2 expected one reusable daily-sheet row for ${scope.date}; found ${before}.`)
      }
      const read = await t2.readDailySheet(preparer, scope, shot(`c2-${scope.date}-t2-setup`))
      if (!read.rows.length) throw new Error(`T-2 shows no attendance rows for ${scope.date}.`)
    }

    const u2Key = { date: u2.date, department, client, site }
    const u2RouteState = () => query(`SELECT COALESCE(ai.state,'none') || E'\t' || COALESCE(r.code,'none')
      FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
      LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
      LEFT JOIN approval_station ast ON ast.id=ai.current_station_id LEFT JOIN role r ON r.id=ast.role_id
      WHERE d.code='GLD-D02' AND ds.sheet_date=DATE '2026-08-03'`)
    const u2WasCompleted = u2RouteState() === 'completed\tnone'
    if (u2RouteState() === 'none\tnone') {
      const u2Send = await t2.signAndSend(preparer, { ...u2, route: [siteManager] }, shot('c2-u2-sign-send'))
      if (u2Send.status < 200 || u2Send.status >= 300) throw new Error('U2 preparer sign/send failed.')
      snapshot('c2_u2_submitted_resumed')
    }

    if (u2RouteState() === 'at_station\tsite_manager') {
      const u2Manager = await t16.approve(manager, { ...u2Key, route: [projectManager] }, shot('c2-u2-site-manager-approval'))
      if (u2Manager.status < 200 || u2Manager.status >= 300) throw new Error('U2 site-manager approval failed.')
    }
    if (u2RouteState() === 'at_station\tproject_manager') {
      const u2Project = await t16.approve(carryActor, { ...u2Key, route: 'final' }, shot('c2-u2-project-manager-approval'))
      if (u2Project.status < 200 || u2Project.status >= 300) throw new Error('U2 project-manager approval failed.')
    }
    const u2Strip = await t2.readApprovalStrip(preparer, u2, shot('c2-u2-final-strip'))
    const u2State = query(`SELECT ds.status || E'\t' || ai.state || E'\t' || (ai.completed_at IS NOT NULL)::text || E'\t' || count(*)::text
      FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
      JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
      LEFT JOIN approval_action aa ON aa.instance_id=ai.id AND aa.decision='approve'
      WHERE d.code='GLD-D02' AND ds.sheet_date=DATE '2026-08-03'
      GROUP BY ds.status,ai.state,ai.completed_at`)
    const [u2SheetStatus, u2InstanceState, u2Completed, u2ActionCount] = u2State.split('\t')
    if (u2InstanceState !== 'completed' || u2Completed !== 'true') {
      throw new Error(`U2 did not complete the internal-only route: ${u2State}`)
    }
    const payroll = await pageFor('U-104')
    const u2Readiness = await p11.readReadiness(payroll, { month: '2026-08', scope: department }, shot('c2-u2-p11-readiness'))
    const u2DateBlockers = u2Readiness.approvalBlockers.filter((row) => row.text.includes('2026-08-03'))
    if (u2DateBlockers.length) throw new Error(`P-11 still lists U2 date 2026-08-03 after completion: ${JSON.stringify(u2DateBlockers)}`)
    console.log(JSON.stringify({ case: 'U2', route: [siteManager, projectManager], actors: ['U-121', 'U-112', 'U-140'], sheetStatus: u2SheetStatus, instanceState: u2InstanceState, approvals: Number(u2ActionCount), t2Status: u2Strip.status, t2Path: u2Strip.path, p11DateBlockers: u2DateBlockers.length, p11OverallStatus: u2Readiness.status }))
    if (!u2WasCompleted) snapshot('c2_u2_completed')

    const u3Key = { date: u3.date, department, client, site }
    const u3RouteState = () => query(`SELECT COALESCE(ai.state,'none') || E'\t' || COALESCE(r.code,'none')
      FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
      LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
      LEFT JOIN approval_station ast ON ast.id=ai.current_station_id LEFT JOIN role r ON r.id=ast.role_id
      WHERE d.code='GLD-D02' AND ds.sheet_date=DATE '2026-08-04'`)
    if (u3RouteState() === 'none\tnone') {
      const u3Send = await t2.signAndSend(preparer, { ...u3, route: [siteManager] }, shot('c2-u3-sign-send'))
      if (u3Send.status < 200 || u3Send.status >= 300) throw new Error('U3 preparer sign/send failed.')
    }
    if (u3RouteState() === 'at_station\tsite_manager') {
      const u3Approval = await t16.approve(carryActor, { ...u3Key, route: 'final' }, full('c2-u3-same-user-carry'))
      if (u3Approval.status < 200 || u3Approval.status >= 300) throw new Error('U3 same-user carry-through approval failed.')
    }
    const u3Strip = await t2.readApprovalStrip(preparer, u3, shot('c2-u3-final-strip'))
    const u3History = query(`SELECT string_agg(r.code || ':' || aa.decision || ':carried=' || aa.carried::text || ':group=' || COALESCE(aa.group_id,'') || ':actor=' || ua.login, E'\n' ORDER BY ast.sequence),
        count(*)::text || E'\t' || count(DISTINCT aa.actor_id)::text || E'\t' || count(DISTINCT aa.group_id)::text
      FROM approval_action aa JOIN approval_instance ai ON ai.id=aa.instance_id
      JOIN approval_station ast ON ast.id=aa.station_id JOIN role r ON r.id=ast.role_id
      JOIN user_account ua ON ua.id=aa.actor_id JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id
      JOIN department d ON d.id=ds.department_id
      WHERE d.code='GLD-D02' AND ds.sheet_date=DATE '2026-08-04' AND aa.decision='approve'`)
    const [history, actionCount, actorCount, groupCount] = u3History.split('\t')
    const u3Actions = Number(actionCount)
    const u3Actors = Number(actorCount)
    const u3Groups = Number(groupCount)
    if (u3Actions !== 2 || u3Actors !== 1 || u3Groups !== 1 || !history.includes('site_manager:approve') || !history.includes('project_manager:approve') || !history.includes('actor=U-140') || !history.includes('carried=true')) {
      throw new Error(`U3 did not record one same-user approval group across both stations: ${u3History}`)
    }
    const u3State = query(`SELECT ds.status || E'\t' || ai.state FROM daily_sheet ds
      JOIN department d ON d.id=ds.department_id JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
      WHERE d.code='GLD-D02' AND ds.sheet_date=DATE '2026-08-04'`)
    if (!u3State.endsWith('\tcompleted')) throw new Error(`U3 did not complete: ${u3State}`)
    console.log(JSON.stringify({ case: 'U3', actor: 'U-140', stations: ['site_manager', 'project_manager'], actionRows: u3Actions, actors: u3Actors, approvalGroups: u3Groups, history, t2Status: u3Strip.status, t2Path: u3Strip.path }))
    snapshot('c2_u3_completed')
    console.log('C2 U2/U3 ACTIONS PASS')
  } finally {
    for (const context of contexts) await closeContext(context)
    await browser.close()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error))
  process.exitCode = 1
})
