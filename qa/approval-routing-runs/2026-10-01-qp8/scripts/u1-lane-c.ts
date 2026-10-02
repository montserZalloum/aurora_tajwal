import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser, loadConfig, loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8/tools/e2e/index.ts'
import { t2, t16, c1 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8/tools/e2e/actions/index.ts'

const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-01-qp8'
const QA = `${RUN}/scripts/qa-run.sh`
const STOP = `${RUN}/scripts/stop-rt-stack.sh`
const START = `${RUN}/scripts/start-rt-stack.sh`
const WORKTREE = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8'
process.env.TAJWAL_E2E_RUN_DIR = RUN
const config = loadConfig()
const authConfig = { ...config, runDir: path.join(WORKTREE, '.e2e-artifacts') }
mkdirSync(path.join(RUN, 'screenshots'), { recursive: true })
mkdirSync(path.join(RUN, 'traces'), { recursive: true })

function query(sql: string): string {
  return execFileSync(QA, ['psql', '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    cwd: WORKTREE, encoding: 'utf8',
  }).trim()
}

function snapshot(stage: string): void {
  execFileSync(QA, [STOP], { cwd: WORKTREE, stdio: 'inherit' })
  execFileSync(QA, ['--snapshot', `tajwal_qa_e2e_qp8_after_lane_c_${stage}`], { cwd: WORKTREE, stdio: 'inherit' })
  execFileSync(QA, [START], { cwd: WORKTREE, stdio: 'inherit' })
}

async function main(): Promise<void> {
  if (config.expectedDb !== 'tajwal_qa_e2e_qp8') throw new Error('Guarded QP8 database required.')
  const labels = query(`SELECT s.name_ar || E'\t' || d.name_ar FROM department d JOIN site s ON s.id=d.site_id WHERE d.code='CEM-D03'`)
  const [site, department] = labels.split('\t')
  const pm = query(`SELECT r.name_ar FROM approval_chain ac JOIN approval_station st ON st.chain_id=ac.id JOIN role r ON r.id=st.role_id WHERE ac.scope_kind='client' AND ac.scope_ref=(SELECT id FROM client WHERE code='CL-01') AND ac.valid_from<=DATE '2026-08-03' AND (ac.valid_to IS NULL OR ac.valid_to>=DATE '2026-08-03') AND st.station_kind='custom' ORDER BY st.sequence LIMIT 1`)
  const reason = query(`SELECT code || E'\t' || name_ar FROM reason_code WHERE domain='workflow' AND code='RC-W1' AND retired_at IS NULL LIMIT 1`)
  const correctionReason = query(`SELECT name_ar FROM reason_code WHERE domain='attendance_correction' AND retired_at IS NULL AND requires_note=false ORDER BY code LIMIT 1`)
  if (!site || !department || !pm || !reason || !correctionReason) throw new Error('The seeded U1 fixture is incomplete.')
  const [reasonCode, reasonLabel] = reason.split('\t')
  const browser = await launchBrowser(config)
  const contexts: Awaited<ReturnType<typeof createContext>>[] = []
  const pageFor = async (id: string, realm: 'staff' | 'external' = 'staff') => {
    const context = await createContext(browser, { config: authConfig, userId: id })
    contexts.push(context)
    return loginAs(context, id, authConfig, realm)
  }
  const key = { date: '2026-08-03', department }
  const scope = { date: key.date, site, department }
  const full = (evidenceKey: string) => ({ config, evidence: 'full' as const, evidenceKey })
  try {
    const preparer = await pageFor('U-121')
    const internal = await pageFor('U-140')
    const clientRep = await pageFor('p7-billing-review-cl-01', 'external')
    await t2.readDailySheet(preparer, scope, { config, evidence: 'shot', evidenceKey: 'u1-setup-sheet' })
    console.log(JSON.stringify({ stage: 'setup', case: 'U1', subject: 'QP8-C-01/QP8-D-003', date: key.date, route: ['preparer', 'optional-supervisor-skipped', 'project-manager', 'external-client'], fixture: 'seeded' }))

    const submitted = query(`SELECT supervisor_signed_at IS NOT NULL FROM daily_sheet ds JOIN department d ON d.id=ds.department_id WHERE d.code='CEM-D03' AND ds.sheet_date=DATE '${key.date}'`)
    if (submitted !== 't') {
      const sent = await t2.signAndSend(preparer, { ...scope, route: [pm] }, full('u1-01-sign-send'))
      console.log(JSON.stringify({ stage: 'submitted-to-optional-station', status: sent.status }))
      snapshot('u1_submitted')
    } else {
      const strip = await t2.readApprovalStrip(preparer, scope, { config, evidence: 'shot', evidenceKey: 'u1-resume-submitted' })
      console.log(JSON.stringify({ stage: 'resumed-at-existing-submission', status: strip.status, path: strip.path }))
    }

    const internalApproved = await t16.approve(internal, { ...key, route: 'final' }, full('u1-02-internal-approve'))
    console.log(JSON.stringify({ stage: 'internal-approved-to-client', status: internalApproved.status }))
    snapshot('u1_internal_approved')

    const rejected = await c1.rejectSheet(clientRep, { ...key, reason: { code: reasonCode, label: reasonLabel }, note: 'مراجعة ساعات يومية' }, full('u1-03-client-reject'))
    console.log(JSON.stringify({ stage: 'client-rejected', returnsTo: rejected.returnsTo }))
    snapshot('u1_client_returned')

    const returned = await t16.openSheet(internal, key, full('u1-04-returned-to-t16'))
    const worker = returned.workers[0]
    if (!worker) throw new Error('T-16 returned sheet had no worker row for the return adjustment.')
    const oldHours = Number((worker.cells.hours ?? '').replaceAll(',', ''))
    if (!Number.isFinite(oldHours)) throw new Error('T-16 returned worker hours were not readable.')
    const edited = await t16.editOnReturn(internal, { ...key, worker: worker.cells.person ?? worker.text, hours: String(oldHours + 0.5), reason: correctionReason, note: 'تصحيح ساعات الكشف بعد المراجعة' }, full('u1-05-return-adjustment'))
    console.log(JSON.stringify({ stage: 'return-adjustment', status: edited.status }))
    const resent = await t16.resubmit(internal, { ...key, route: 'final' }, full('u1-06-resend-to-client'))
    console.log(JSON.stringify({ stage: 'resent-to-client', status: resent.status }))
    snapshot('u1_resent')

    const approved = await c1.approveSheet(clientRep, { ...key, route: 'final' }, full('u1-07-client-final-approve'))
    console.log(JSON.stringify({ stage: 'client-final-approval', status: approved.status }))
    const t2Path = await t2.readApprovalStrip(preparer, scope, { config, evidence: 'shot', evidenceKey: 'u1-final-t2-path' })
    const t16Path = await t16.readPath(internal, key, { config, evidence: 'shot', evidenceKey: 'u1-final-t16-path' })
    const c1History = await c1.readHistory(clientRep, key, { config, evidence: 'shot', evidenceKey: 'u1-final-c1-history' })
    console.log(JSON.stringify({ stage: 'final-verification', t2Status: t2Path.status, t2Path: t2Path.path, t16Path: t16Path.text, c1History: c1History.text }))
    snapshot('u1_completed')
    console.log('U1 ACTIONS PASS')
  } finally {
    for (const context of contexts) await closeContext(context)
    await browser.close()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error))
  process.exitCode = 1
})
