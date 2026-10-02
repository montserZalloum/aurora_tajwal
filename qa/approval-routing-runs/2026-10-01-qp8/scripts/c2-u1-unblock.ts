import { execFileSync } from 'node:child_process'
import { closeContext, createContext, launchBrowser, loadConfig, loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8/tools/e2e/index.ts'
import { c1, p11, p2, t16, t2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8/tools/e2e/actions/index.ts'
import { ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8/tools/e2e/errors.ts'

const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-01-qp8'
const WORKTREE = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8'
process.env.TAJWAL_E2E_RUN_DIR = RUN
const config = loadConfig()
const authConfig = { ...config, runDir: `${WORKTREE}/.e2e-artifacts` }
const QA = `${RUN}/scripts/qa-run.sh`
const SHEET = { site: 'سمنترا', department: 'الصيانة الكهربائية' }
const CLIENT = 'شركة مصانع الإسمنت — سمنترا'
const stationDate = (date: string) => ({ date, ...SHEET })
const t16Key = (date: string) => ({ date, client: CLIENT, ...SHEET })

function query(sql: string): string {
  return execFileSync(QA, ['psql', '-X', '-q', '-A', '-t', '-F', '\t', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    cwd: WORKTREE, encoding: 'utf8',
  }).trim()
}

function sheetState(date: string): { sheetStatus: string; state: string; stationKind: string } {
  const value = query(`SELECT ds.status || E'\\t' || coalesce(ai.state,'none') || E'\\t' || coalesce(aps.station_kind,'')
    FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
    LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
    LEFT JOIN approval_station aps ON aps.id=ai.current_station_id
    WHERE d.code='CEM-D03' AND ds.sheet_date=DATE '${date}'`)
  if (!value) throw new Error(`No U1 CEM-D03 sheet exists for ${date}.`)
  const [sheetStatus, state, stationKind] = value.split('\t')
  return { sheetStatus: sheetStatus ?? '', state: state ?? '', stationKind: stationKind ?? '' }
}

function actionOpts(key: string, evidence: 'none' | 'shot' | 'full' = 'none') {
  return { config, evidence, evidenceKey: key }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function statusOf(result: any): number | null {
  if (typeof result?.status === 'number') return result.status
  if (typeof result?.response?.status === 'number') return result.response.status
  return null
}

function closeBlockerSummary(reads: Array<{ status: number; body: any }>) {
  return reads.map(({ status, body }) => ({
    status,
    code: body?.code ?? null,
    itemCount: Array.isArray(body?.items) ? body.items.length : null,
    items: Array.isArray(body?.items) ? body.items.map((item: any) => ({
      kind: item.kind,
      day_count: item.day_count ?? null,
      reason_counts: item.reason_counts ?? null,
    })) : [],
  }))
}

async function main(): Promise<void> {
  if (config.expectedDb !== 'tajwal_qa_e2e_qp8') throw new Error('Guarded QP8 database required.')
  const browser = await launchBrowser(config)
  const contexts: Awaited<ReturnType<typeof createContext>>[] = []
  const pageFor = async (id: string) => {
    const context = await createContext(browser, { config: authConfig, userId: id })
    contexts.push(context)
    return loginAs(context, id, authConfig)
  }

  const u6ActionCountBefore = Number(query(`SELECT count(*) FROM approval_action aa
    JOIN approval_instance ai ON ai.id=aa.instance_id
    JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id JOIN department d ON d.id=ds.department_id
    WHERE d.code='CEM-D03' AND ds.sheet_date=DATE '2026-08-05'`))
  const outcome: Record<string, unknown> = {
    u1RejectReturn: {},
    approvals: [],
  }

  try {
    const preparer = await pageFor('U-121')
    const internal = await pageFor('U-140')
    const external = await pageFor('p7-billing-review-cl-01')
    const payroll = await pageFor('U-104')
    const rejectDay = stationDate('2026-08-23')
    const specialState = sheetState(rejectDay.date)
    if (specialState.state === 'completed') {
      const history = await c1.readHistory(external, rejectDay, actionOpts('c2-u1-reject-history-final', 'shot'))
      const rejectReadback = query(`SELECT
        count(*) FILTER (WHERE aa.decision='reject')::text || E'\\t' ||
        count(*)::text || E'\\t' || coalesce(ai.state,'')
        FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
        JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
        JOIN approval_action aa ON aa.instance_id=ai.id
        WHERE d.code='CEM-D03' AND ds.sheet_date=DATE '2026-08-23'
        GROUP BY ai.state`)
      outcome.u1RejectReturn = { date: rejectDay.date, alreadyCompleted: true, historyRows: history.entries.length, history: history.entries, dbReadback: rejectReadback.split('\t'), returnDialogEvidence: 'screenshots/c2-u1-reject-return-* and traces/c2-u1-reject-return-*' }
    } else {
      const submitted = await t2.signAndSend(preparer, { ...rejectDay, route: ['مدير المشروع'] }, actionOpts('c2-u1-reject-submit', 'shot'))
      const forwarded = await t16.approve(internal, { ...t16Key(rejectDay.date), route: 'final' }, actionOpts('c2-u1-reject-pm-forward', 'shot'))
      const rejected = await c1.rejectSheet(external, {
        ...rejectDay,
        reason: { code: 'RC-W1', label: 'الساعات لا تطابق كشف الموقع' },
        note: 'QP-8 C2: verify one client return to the prior internal station.',
      }, actionOpts('c2-u1-reject-return', 'full'))
      const resent = await t16.resubmit(internal, { ...t16Key(rejectDay.date), route: 'final' }, actionOpts('c2-u1-reject-resend', 'shot'))
      const clientApproval = await c1.approveSheet(external, { ...rejectDay, route: 'final' }, actionOpts('c2-u1-reject-final-approval', 'shot'))
      const history = await c1.readHistory(external, rejectDay, actionOpts('c2-u1-reject-history', 'shot'))
      const rejectReadback = query(`SELECT
        count(*) FILTER (WHERE aa.decision='reject')::text || E'\\t' ||
        count(*)::text || E'\\t' || coalesce(ai.state,'')
        FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
        JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
        JOIN approval_action aa ON aa.instance_id=ai.id
        WHERE d.code='CEM-D03' AND ds.sheet_date=DATE '2026-08-23'
        GROUP BY ai.state`)
      outcome.u1RejectReturn = {
        date: rejectDay.date,
        submitStatus: statusOf(submitted),
        internalForwardStatus: statusOf(forwarded),
        rejectStatus: statusOf(rejected.response),
        returnsTo: rejected.returnsTo,
        resendStatus: statusOf(resent),
        finalApprovalStatus: statusOf(clientApproval),
        historyRows: history.entries.length,
        history: history.entries,
        dbReadback: rejectReadback.split('\t'),
      }
    }

    const preparerWork: Array<{ date: string; action: string; status: number | null }> = []
    const openDates = ['2026-08-01', '2026-08-02', '2026-08-24', '2026-08-25', '2026-08-27', '2026-08-29', '2026-08-30', '2026-08-31']
    const returnedDates = ['2026-08-11', '2026-08-13', '2026-08-16', '2026-08-21']
    for (const date of openDates) {
      const current = sheetState(date)
      if (current.state === 'completed') continue
      if (current.state !== 'none' && current.sheetStatus !== 'open') continue
      const result = await t2.signAndSend(preparer, { ...stationDate(date), route: ['مدير المشروع'] }, actionOpts(`c2-u1-submit-${date}`, date === '2026-08-01' ? 'shot' : 'none'))
      preparerWork.push({ date, action: 'signAndSend', status: statusOf(result) })
    }
    for (const date of returnedDates) {
      const current = sheetState(date)
      if (current.state !== 'returned' || current.stationKind !== 'preparer') continue
      const result = await t2.resubmit(preparer, { ...stationDate(date), route: ['مدير المشروع'] }, actionOpts(`c2-u1-resubmit-${date}`, 'none'))
      preparerWork.push({ date, action: 'resubmit', status: statusOf(result) })
    }

    const internalDates = [
      '2026-08-01', '2026-08-02', '2026-08-04', '2026-08-06', '2026-08-11',
      '2026-08-13', '2026-08-16', '2026-08-18', '2026-08-21', '2026-08-24',
      '2026-08-25', '2026-08-27', '2026-08-29', '2026-08-30', '2026-08-31',
    ]
    const internalApprovals: Array<{ date: string; status: number | null }> = []
    for (const date of internalDates) {
      const current = sheetState(date)
      if (current.state !== 'at_station' || current.stationKind !== 'custom') continue
      const result = await t16.approve(internal, { ...t16Key(date), route: 'final' }, actionOpts(`c2-u1-pm-${date}`, date === '2026-08-01' ? 'shot' : 'none'))
      internalApprovals.push({ date, status: statusOf(result) })
    }

    const clientDates = [
      '2026-08-01', '2026-08-02', '2026-08-04', '2026-08-06', '2026-08-08',
      '2026-08-09', '2026-08-10', '2026-08-11', '2026-08-13', '2026-08-16',
      '2026-08-18', '2026-08-19', '2026-08-20', '2026-08-21', '2026-08-24',
      '2026-08-25', '2026-08-27', '2026-08-29', '2026-08-30', '2026-08-31',
    ]
    const clientApprovals: Array<{ date: string; status: number | null }> = []
    for (const date of clientDates) {
      const current = sheetState(date)
      if (current.state !== 'at_station' || current.stationKind !== 'client_rep') continue
      await delay(7_500)
      let result: any
      for (let attempt = 0; ; attempt += 1) {
        try {
          result = await c1.approveSheet(external, { ...stationDate(date), route: 'final' }, actionOpts(`c2-u1-client-${date}`, date === '2026-08-01' ? 'shot' : 'none'))
          break
        } catch (error) {
          if (!(error instanceof ProductError) || error.status !== 429 || attempt >= 1) throw error
          await delay(65_000)
        }
      }
      clientApprovals.push({ date, status: statusOf(result) })
    }
    outcome.approvals = { preparerWork, internalApprovals, clientApprovals }

    const monthReadback = query(`SELECT
      count(*)::text || E'\\t' ||
      count(*) FILTER (WHERE ai.state='completed' AND ds.status='supervisor_signed')::text || E'\\t' ||
      count(*) FILTER (WHERE ai.state IS DISTINCT FROM 'completed' OR ds.status IS DISTINCT FROM 'supervisor_signed')::text || E'\\t' ||
      count(*) FILTER (WHERE ds.sheet_date=DATE '2026-08-05')::text
      FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
      LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
      WHERE d.code='CEM-D03' AND ds.sheet_date >= DATE '2026-08-01' AND ds.sheet_date < DATE '2026-09-01'`)
    const u6ActionCountAfter = Number(query(`SELECT count(*) FROM approval_action aa
      JOIN approval_instance ai ON ai.id=aa.instance_id
      JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id JOIN department d ON d.id=ds.department_id
      WHERE d.code='CEM-D03' AND ds.sheet_date=DATE '2026-08-05'`))

    const closeBlockerReads: Promise<{ status: number; body: unknown }>[] = []
    payroll.on('response', (response) => {
      if (!response.url().includes('/close-blockers')) return
      closeBlockerReads.push(response.json()
        .then((body) => ({ status: response.status(), body }))
        .catch(() => ({ status: response.status(), body: null })))
    })
    const readiness = await p11.readReadiness(payroll, { month: '2026-08', scope: 'الصيانة الكهربائية' }, actionOpts('c2-u1-p11-after-all-approved', 'shot'))
    const readinessCalls = closeBlockerSummary(await Promise.all(closeBlockerReads))

    let paymentStart: unknown
    try {
      paymentStart = await p2.startPayment(payroll, { month: '2026-08', scope: 'الصيانة الكهربائية' }, actionOpts('c2-u1-p2-payment-start'))
    } catch (error) {
      paymentStart = error instanceof ProductError
        ? { errorKind: error.kind, status: error.status, payload: error.payload }
        : { error: error instanceof Error ? error.message : String(error) }
    }
    const payrollRuns = await p2.readRuns(payroll, {}, actionOpts('c2-u1-p2-readback', 'shot'))

    let closeProposal: unknown
    try {
      closeProposal = await p11.propose(payroll, { month: '2026-08', scope: 'الصيانة الكهربائية' }, actionOpts('c2-u1-p11-close-proposal', 'full'))
    } catch (error) {
      closeProposal = error instanceof ProductError
        ? { errorKind: error.kind, status: error.status, payload: error.payload }
        : { error: error instanceof Error ? error.message : String(error) }
    }
    const finalState = query(`SELECT coalesce(ai.state,'none') || E'\\t' || ds.status || E'\\t' || count(*)::text
      FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
      LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
      WHERE d.code='CEM-D03' AND ds.sheet_date >= DATE '2026-08-01' AND ds.sheet_date < DATE '2026-09-01'
      GROUP BY ai.state, ds.status ORDER BY ai.state, ds.status`)

    outcome.final = {
      monthReadback: monthReadback.split('\t'),
      finalState,
      u6ActionCountBefore,
      u6ActionCountAfter,
      p11Readiness: { status: readiness.status, screenApprovalRows: readiness.approvalBlockers.length, visibleBlockerRows: readiness.blockers.length, closeBlockers: readinessCalls },
      p2PaymentStart: paymentStart,
      p2RunRows: payrollRuns,
      p11CloseProposal: closeProposal,
    }
  } finally {
    for (const context of contexts) await closeContext(context)
    await browser.close()
  }

  console.log(JSON.stringify(outcome, null, 2))
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error))
  process.exitCode = 1
})
