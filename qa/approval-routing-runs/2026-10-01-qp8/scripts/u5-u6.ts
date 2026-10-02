import { execFileSync } from 'node:child_process'
import { closeContext, createContext, launchBrowser, loadConfig, loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8/tools/e2e/index.ts'
import { t2, t16, c1, t8, p11, b2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8/tools/e2e/actions/index.ts'
import { ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8/tools/e2e/errors.ts'

const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-01-qp8'
const QA = `${RUN}/scripts/qa-run.sh`
const WORKTREE = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8'
const STOP = `${RUN}/scripts/stop-rt-stack.sh`
const START = `${RUN}/scripts/start-rt-stack.sh`
process.env.TAJWAL_E2E_RUN_DIR = RUN
const config = loadConfig()
const authConfig = { ...config, runDir: `${WORKTREE}/.e2e-artifacts` }

function query(sql: string): string {
  return execFileSync(QA, ['psql', '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql], { cwd: WORKTREE, encoding: 'utf8' }).trim()
}
function snapshot(stage: string): void {
  const name = `tajwal_qa_e2e_qp8_after_lane_c_${stage}`
  if (query(`SELECT count(*) FROM pg_database WHERE datname='${name}'`) !== '0') return
  execFileSync(QA, [STOP], { cwd: WORKTREE, stdio: 'inherit' })
  execFileSync(QA, ['--snapshot', name], { cwd: WORKTREE, stdio: 'inherit' })
  execFileSync(QA, [START], { cwd: WORKTREE, stdio: 'inherit' })
}
function safeNumber(value: string, label: string): number {
  const result = Number(value)
  if (!Number.isFinite(result)) throw new Error(`Missing numeric seed input for ${label}.`)
  return result
}
function adjustmentCount(date: string): number {
  return Number(query(`SELECT count(*) FROM attendance_adjustment aa JOIN attendance_record ar ON ar.id=aa.attendance_record_id WHERE ar.department_id=(SELECT id FROM department WHERE code='CEM-D03') AND ar.entry_date=DATE '${date}' AND aa.kind='correction'`))
}
function secondsReadback(recordId: string): { device: number; payable: number; activeApproval: string; cycle: number } {
  const row = query(`SELECT COALESCE(ar.device_seconds,0)::text || E'\\t' || COALESCE(ar.payable_seconds,0)::text || E'\\t' || ai.state || E'\\t' || ai.cycle::text FROM attendance_record ar JOIN daily_sheet ds ON ds.department_id=ar.department_id AND ds.sheet_date=ar.entry_date JOIN approval_instance ai ON ai.daily_sheet_id=ds.id AND ai.state<>'superseded' WHERE ar.id='${recordId}' ORDER BY ai.cycle DESC LIMIT 1`)
  const [device, payable, activeApproval, cycle] = row.split('\t')
  return { device: safeNumber(device ?? '', 'device seconds'), payable: safeNumber(payable ?? '', 'payable seconds'), activeApproval: activeApproval ?? '', cycle: safeNumber(cycle ?? '', 'approval cycle') }
}

async function main(): Promise<void> {
  if (config.expectedDb !== 'tajwal_qa_e2e_qp8') throw new Error('Guarded QP8 database required.')
  const labels = query(`SELECT s.name_ar || E'\t' || d.name_ar FROM department d JOIN site s ON s.id=d.site_id WHERE d.code='CEM-D03'`).split('\t')
  const [site, department] = labels
  const pm = query(`SELECT r.name_ar FROM approval_chain ac JOIN approval_station st ON st.chain_id=ac.id JOIN role r ON r.id=st.role_id WHERE ac.scope_kind='client' AND ac.scope_ref=(SELECT id FROM client WHERE code='CL-01') AND ac.valid_to IS NULL AND st.station_kind='custom' ORDER BY st.sequence LIMIT 1`)
  const clientContract = query(`SELECT cc.code FROM commercial_contract cc JOIN client c ON c.id=cc.client_id WHERE c.code='CL-01' AND cc.valid_from<=DATE '2026-08-01' AND (cc.valid_to IS NULL OR cc.valid_to>=DATE '2026-08-01') ORDER BY cc.valid_from DESC LIMIT 1`)
  const correctionReason = query(`SELECT name_ar FROM reason_code WHERE domain='attendance_correction' AND retired_at IS NULL AND requires_note=false ORDER BY code LIMIT 1`)
  const aliases: Record<string, string> = {}
  const hours: Record<string, string> = {}
  for (const date of ['2026-08-04', '2026-08-05']) {
    const row = query(`SELECT p.name_ar || E'\t' || to_char((floor(GREATEST(COALESCE(ar.device_seconds,0)-900,0)::numeric/900)*900)/3600,'FM999990.00') FROM attendance_record ar JOIN person p ON p.id=ar.person_id WHERE ar.department_id=(SELECT id FROM department WHERE code='CEM-D03') AND ar.entry_date=DATE '${date}' ORDER BY p.name_ar LIMIT 1`)
    const [alias, hour] = row.split('\t')
    if (!alias || !hour) throw new Error(`No attendance worker available for ${date}.`)
    aliases[date] = alias
    hours[date] = hour
  }
  if (!site || !department || !pm || !clientContract || !correctionReason) throw new Error('The C-01 fixture is incomplete.')

  const browser = await launchBrowser(config)
  const contexts: Awaited<ReturnType<typeof createContext>>[] = []
  const pageFor = async (id: string, realm: 'staff' | 'external' = 'staff') => {
    const context = await createContext(browser, { config: authConfig, userId: id })
    contexts.push(context)
    return loginAs(context, id, authConfig, realm)
  }
  const opts = (evidenceKey: string, evidence: 'shot' | 'full' = 'shot') => ({ config, evidence, evidenceKey })
  try {
    const prep = await pageFor('U-121')
    const internal = await pageFor('U-140')
    const clientRep = await pageFor('p7-billing-review-cl-01', 'external')
    const payroll = await pageFor('U-104')
    const scope = (date: string) => ({ date, site, department })
    const key = (date: string) => ({ date, department })

    // U5: edit a submitted sheet while it remains at the current T-16 station.
    const u5 = '2026-08-04'
    const u5Submitted = query(`SELECT supervisor_signed_at IS NOT NULL FROM daily_sheet ds JOIN department d ON d.id=ds.department_id WHERE d.code='CEM-D03' AND ds.sheet_date=DATE '${u5}'`)
    const u5State = query(`SELECT ai.state FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id JOIN department d ON d.id=ds.department_id WHERE d.code='CEM-D03' AND ds.sheet_date=DATE '${u5}' AND ai.state<>'superseded' ORDER BY ai.cycle DESC LIMIT 1`)
    if (u5State === 'completed') {
      console.log(JSON.stringify({ case: 'U5', decision: 'already-completed-after-C2', state: u5State, note: 'Prior C lane evidence retained; waiting-inbox step not replayed against a completed sheet.' }))
    } else {
      if (u5Submitted !== 't') {
        const u5sent = await t2.signAndSend(prep, { ...scope(u5), route: [pm] }, opts('u5-01-submit'))
        console.log(JSON.stringify({ case: 'U5', decision: 'submit', status: u5sent.status }))
        snapshot('u5_waiting')
      }
      const u5edit = adjustmentCount(u5) ? { status: 200 } : await t8.createAdjustment(internal, { alias: aliases[u5]!, date: u5, siteName: site, departmentName: department, toHours: hours[u5]!, reasonText: correctionReason, note: 'تصحيح أثناء انتظار اعتماد المحطة' , kind: 'correction' }, opts('u5-02-t8-correction'))
      const u5changes = await t16.readChanges(internal, key(u5), opts('u5-03-inbox-change'))
      const u5inbox = await t16.readInbox(internal, { department, from: u5, to: u5 }, { config })
      const u5stillWaiting = u5inbox.pending.some((row) => (row.station ?? '').includes(pm))
      console.log(JSON.stringify({ case: 'U5', decision: 'edit-while-waiting', editStatus: u5edit.status, hasDiff: u5changes.changes.length > 0, stillAtCurrentStation: u5stillWaiting }))
      snapshot('u5_changed_waiting')
    }

    // X6 negative control: the UI saves identical 0 -> 0 content on a completed day.
    const x6 = '2026-08-06'
    const x6Worker = query(`SELECT p.name_ar || E'\\t' || ar.id FROM attendance_record ar JOIN person p ON p.id=ar.person_id JOIN department d ON d.id=ar.department_id JOIN daily_sheet ds ON ds.department_id=ar.department_id AND ds.sheet_date=ar.entry_date JOIN approval_instance ai ON ai.daily_sheet_id=ds.id AND ai.state<>'superseded' WHERE d.code='CEM-D03' AND ar.entry_date=DATE '${x6}' AND ai.state='completed' AND COALESCE(ar.device_seconds,0)=0 AND COALESCE(ar.payable_seconds,0)=0 ORDER BY ar.id LIMIT 1`)
    const [x6Alias, x6RecordId] = x6Worker.split('\t')
    if (!x6Alias || !x6RecordId) throw new Error('No completed 0-device/0-payable X6 worker is available.')
    const x6Before = secondsReadback(x6RecordId)
    if (x6Before.activeApproval !== 'completed' || x6Before.device !== 0 || x6Before.payable !== 0) throw new Error('X6 precondition is not a completed 0 -> 0 record.')
    const x6Save = await t8.createAdjustment(internal, { alias: x6Alias, date: x6, siteName: site, departmentName: department, toHours: '0', reasonText: correctionReason, note: 'حفظ مطابق للمحتوى بعد اكتمال الاعتماد', kind: 'correction' }, opts('x6-identical-save', 'shot'))
    const x6After = secondsReadback(x6RecordId)
    const x6Strip = await t2.readApprovalStrip(prep, scope(x6), opts('x6-still-approved', 'shot'))
    if (x6After.payable !== x6Before.payable || x6After.activeApproval !== 'completed' || x6Strip.status.includes('تغيّر بعد اكتمال الاعتماد')) throw new Error('X6 identical-content save unexpectedly changed the completed approval.')
    console.log(JSON.stringify({ case: 'X6', decision: 'identical-content-save', saveStatus: x6Save.status, beforePayableSeconds: x6Before.payable, afterPayableSeconds: x6After.payable, approvalState: x6After.activeApproval, t2Status: x6Strip.status, outcome: 'approved-no-op' }))
    snapshot('x6_identical_save')

    // U6: complete, mutate meaningful content, confirm invalidation, then complete the new cycle.
    const u6 = '2026-08-05'
    const u6State = query(`SELECT ai.state FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id JOIN department d ON d.id=ds.department_id WHERE d.code='CEM-D03' AND ds.sheet_date=DATE '${u6}' AND ai.state<>'superseded' ORDER BY ai.cycle DESC LIMIT 1`)
    if (u6State !== 'completed' && u6State !== 'returned') {
      await t2.signAndSend(prep, { ...scope(u6), route: [pm] }, opts('u6-01-submit', 'full'))
      await t16.approve(internal, { ...key(u6), route: 'final' }, opts('u6-02-internal-approve', 'full'))
      await c1.approveSheet(clientRep, { ...key(u6), route: 'final' }, opts('u6-03-client-approve', 'full'))
      snapshot('u6_completed')
    }

    const u6AlreadyInvalidated = u6State === 'returned'
    const u6Candidate = u6AlreadyInvalidated
      ? query(`SELECT p.name_ar || E'\\t' || ar.id || E'\\t' || aa.from_seconds::text || E'\\t' || aa.to_seconds::text FROM attendance_record ar JOIN person p ON p.id=ar.person_id JOIN department d ON d.id=ar.department_id JOIN daily_sheet ds ON ds.department_id=ar.department_id AND ds.sheet_date=ar.entry_date JOIN approval_instance ai ON ai.daily_sheet_id=ds.id AND ai.state='returned' AND ai.state<>'superseded' JOIN attendance_adjustment aa ON aa.attendance_record_id=ar.id AND aa.kind='correction' AND aa.to_seconds=ar.payable_seconds WHERE d.code='CEM-D03' AND ar.entry_date=DATE '${u6}' AND COALESCE(ar.device_seconds,0)>0 AND aa.from_seconds>aa.to_seconds ORDER BY aa.seq DESC LIMIT 1`)
      : query(`SELECT p.name_ar || E'\\t' || ar.id || E'\\t' || ar.payable_seconds::text || E'\\t' || ((floor(GREATEST(COALESCE(ar.device_seconds,0)-900,0)::numeric/900)*900)::bigint)::text FROM attendance_record ar JOIN person p ON p.id=ar.person_id JOIN department d ON d.id=ar.department_id JOIN daily_sheet ds ON ds.department_id=ar.department_id AND ds.sheet_date=ar.entry_date JOIN approval_instance ai ON ai.daily_sheet_id=ds.id AND ai.state<>'superseded' WHERE d.code='CEM-D03' AND ar.entry_date=DATE '${u6}' AND ai.state='completed' AND COALESCE(ar.device_seconds,0)>0 AND floor(GREATEST(COALESCE(ar.device_seconds,0)-900,0)::numeric/900)*900 < ar.payable_seconds AND NOT EXISTS (SELECT 1 FROM attendance_adjustment aa WHERE aa.attendance_record_id=ar.id AND aa.kind='correction') ORDER BY ar.id LIMIT 1`)
    const [u6Alias, u6RecordId, u6PriorPayableText, u6TargetSecondsText] = u6Candidate.split('\t')
    if (!u6Alias || !u6RecordId) throw new Error('No completed U6 worker with positive device seconds and a payable-reducing correction target is available.')
    const u6PriorPayable = safeNumber(u6PriorPayableText ?? '', 'U6 prior payable seconds')
    const u6TargetSeconds = safeNumber(u6TargetSecondsText ?? '', 'U6 correction seconds')
    const u6Current = secondsReadback(u6RecordId)
    const u6Before = { ...u6Current, payable: u6PriorPayable, activeApproval: u6AlreadyInvalidated ? 'completed' : u6Current.activeApproval }
    if (u6Before.activeApproval !== 'completed' || u6Current.device <= 0 || (!u6AlreadyInvalidated && u6Current.payable !== u6PriorPayable) || (u6AlreadyInvalidated && (u6State !== 'returned' || u6Current.payable !== u6TargetSeconds)) || u6TargetSeconds >= u6PriorPayable || u6TargetSeconds >= u6Current.device) throw new Error('U6 guarded SQL candidate failed its completed/positive-device/payable-reduction preconditions.')
    const u6Hours = (u6TargetSeconds / 3600).toFixed(2)

    let u6edit: { status: number } = { status: 200 }
    if (!u6AlreadyInvalidated) {
      try {
        u6edit = await t8.createAdjustment(internal, { alias: u6Alias, date: u6, siteName: site, departmentName: department, toHours: u6Hours, reasonText: correctionReason, note: 'تصحيح بعد اكتمال الاعتماد' , kind: 'correction' }, opts('u6-04-post-completion-correction', 'full'))
      } catch (error) {
        if (error instanceof ProductError && error.payload && typeof error.payload === 'object') {
          const payload = error.payload as { code?: unknown; messageAr?: unknown; message_ar?: unknown }
          console.log(JSON.stringify({ case: 'U6', decision: 'correction-refused', status: error.status, code: payload.code, message: payload.messageAr ?? payload.message_ar }))
        }
        throw error
      }
    }
    const u6After = secondsReadback(u6RecordId)
    if (u6After.payable === u6Before.payable || u6After.payable !== u6TargetSeconds) throw new Error(`U6 correction did not change payable seconds as expected (${u6Before.payable} -> ${u6After.payable}, target ${u6TargetSeconds}).`)
    const invalidated = await t2.readApprovalStrip(prep, scope(u6), opts('u6-05-invalidated-at-preparer', 'full'))
    const expectedChangeText = 'تغيّر بعد اكتمال الاعتماد'
    const normalisedChanges = invalidated.changes.replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit))).replace(/[٬,٫]/g, '.').replace(/\s+/g, ' ')
    const t2LabelPresent = `${invalidated.status} ${invalidated.changes}`.includes(expectedChangeText)
    const t2WorkerPresent = invalidated.changes.includes(u6Alias)
    const t2TargetPresent = normalisedChanges.includes(String(Math.floor(Number(u6Hours) * 10) / 10))
    const t2PriorPresent = normalisedChanges.includes(String(Math.floor((u6Before.payable / 3600) * 10) / 10))
    if (!t2LabelPresent || !t2WorkerPresent || !t2PriorPresent || !t2TargetPresent) throw new Error('U6 T-2 did not show the post-completion change label and the selected worker approved-to-corrected diff.')
    const p11Blocked = await p11.readReadiness(payroll, { month: '2026-08', scope: department }, opts('u6-06-p11-blocked', 'full'))
    const p11DayRows = p11Blocked.approvalBlockers.filter((row) => /0?5\/0?8\/2026|٠?٥\/٠?٨\/٢٠٢٦/.test(row.text)).length
    const p11DayHasReason = p11Blocked.approvalBlockers.some((row) => /0?5\/0?8\/2026|٠?٥\/٠?٨\/٢٠٢٦/.test(row.text) && /أُعيد إلى المحطة|أعيد إلى المحطة/.test(row.text))
    if (!p11DayRows || !p11DayHasReason) throw new Error('P-11 did not list the U6 day as returned and blocked for approval.')
    const preview = await b2.previewInvoice(payroll, { contract: clientContract, period: '2026-08' }, opts('u6-07-invoice-blocked', 'full'))
    const invoiceApprovalBlockers = preview.blockers.filter((row) => /approval_chain_incomplete|اعتماد الكشوف اليومية/.test(`${row.kind ?? ''} ${row.message_ar ?? ''}`))
    const invoiceApprovalProof = invoiceApprovalBlockers.map((row) => JSON.stringify(row)).join(' ')
    if (!invoiceApprovalBlockers.length || !/returned|أُعيد إلى المحطة|أعيد إلى المحطة/.test(invoiceApprovalProof)) throw new Error('Invoice preview did not attribute an approval-incomplete blocker to the returned U6 day.')
    console.log(JSON.stringify({ case: 'U6', decision: 'invalidation', editStatus: u6edit.status, correctionReusedAfterHarnessAssertion: u6AlreadyInvalidated, priorPayableSeconds: u6Before.payable, correctedPayableSeconds: u6After.payable, deviceSeconds: u6After.device, targetSeconds: u6TargetSeconds, t2Status: invalidated.status, t2ShowsWorkerDiff: invalidated.changes.includes(u6Alias), p11BlockerCount: p11DayRows, p11Reason: 'returned', invoiceApprovalBlockerCount: invoiceApprovalBlockers.length, invoiceReason: 'returned' }))
    snapshot('u6_invalidated')

    await t2.resubmit(prep, { ...scope(u6), route: [pm] }, opts('u6-08-resubmit', 'full'))
    await t16.approve(internal, { ...key(u6), route: 'final' }, opts('u6-09-reapprove-internal', 'full'))
    await c1.approveSheet(clientRep, { ...key(u6), route: 'final' }, opts('u6-10-reapprove-client', 'full'))
    const completed = await p11.readReadiness(payroll, { month: '2026-08', scope: department }, opts('u6-11-unblocked-readiness', 'full'))
    const stillListed = completed.approvalBlockers.filter((row) => /0?5\/0?8\/2026|٠?٥\/٠?٨\/٢٠٢٦/.test(row.text)).length
    const finalState = secondsReadback(u6RecordId)
    if (stillListed || finalState.activeApproval !== 'completed') throw new Error('U6 did not complete its new cycle and clear the P-11 day blocker.')
    const unblockedPreview = await b2.previewInvoice(payroll, { contract: clientContract, period: '2026-08' }, opts('u6-12-invoice-unblocked', 'full'))
    const finalApprovalBlockers = unblockedPreview.blockers.filter((row) => /approval_chain_incomplete|اعتماد الكشوف اليومية/.test(`${row.kind ?? ''} ${row.message_ar ?? ''}`))
    const remainingReturnedDays = finalApprovalBlockers.reduce((count, row) => {
      const reasonCounts = (row as { reason_counts?: Record<string, number> }).reason_counts
      return count + Number(reasonCounts?.returned ?? 0)
    }, 0)
    if (remainingReturnedDays > 0) throw new Error(`Invoice preview still reports ${remainingReturnedDays} returned source day(s) after U6 reapproval.`)
    console.log(JSON.stringify({ case: 'U6', decision: 're-approved', approvalState: finalState.activeApproval, approvalCycle: finalState.cycle, payableSeconds: finalState.payable, p11BlockerRowsForDay: stillListed, invoiceApprovalBlockerCountFromOtherReasons: finalApprovalBlockers.length, invoiceReturnedReasonCount: remainingReturnedDays }))
    snapshot('u6_reapproved')
  } finally {
    for (const context of contexts) await closeContext(context)
    await browser.close()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error))
  process.exitCode = 1
})
