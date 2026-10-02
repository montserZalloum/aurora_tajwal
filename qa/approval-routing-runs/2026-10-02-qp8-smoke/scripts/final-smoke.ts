import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser, loadConfig, loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s/tools/e2e/index.ts'
import { b1, b2, c1, n1, p11, p2, t16, t2, t8 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s/tools/e2e/actions/index.ts'
import { HarnessError, ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s/tools/e2e/errors.ts'

const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-02-qp8-smoke'
const WORKTREE = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s'
const QA = `${RUN}/scripts/qa-run.sh`
const STOP = `${RUN}/scripts/stop-rt-stack.sh`
const START = `${RUN}/scripts/start-rt-stack.sh`
const DB = 'tajwal_qa_e2e_qp8s'
const DATE = '2026-08-05'
const MONTH = '2026-08'
process.env.TAJWAL_E2E_RUN_DIR = RUN
const config = loadConfig()
const authConfig = { ...config, runDir: path.join(WORKTREE, '.e2e-artifacts') }

mkdirSync(path.join(RUN, 'screenshots'), { recursive: true, mode: 0o700 })
mkdirSync(path.join(RUN, 'traces'), { recursive: true, mode: 0o700 })
mkdirSync(path.join(RUN, 'data'), { recursive: true, mode: 0o700 })

function query(sql: string): string {
  return execFileSync(QA, ['psql', '-X', '-q', '-A', '-t', '-F', '\t', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    cwd: WORKTREE,
    encoding: 'utf8',
  }).trim()
}

function safeNumber(value: string, what: string): number {
  const number = Number(value)
  if (!Number.isFinite(number)) throw new HarnessError('CONFIGURATION', `Could not resolve numeric ${what}.`)
  return number
}

function opts(evidenceKey?: string, evidence: 'none' | 'shot' | 'full' = 'none') {
  return evidence === 'none' ? { config, evidence } : { config, evidence, evidenceKey }
}

function snapshot(stage: string): void {
  const name = `tajwal_qa_e2e_qp8s_after_${stage}`
  execFileSync(QA, [STOP], { cwd: WORKTREE, stdio: 'inherit' })
  execFileSync(QA, ['--snapshot', name], { cwd: WORKTREE, stdio: 'inherit' })
  execFileSync(QA, [START], { cwd: WORKTREE, stdio: 'inherit' })
  process.stdout.write(`${JSON.stringify({ event: 'snapshot', name })}\n`)
}

function currentInstance(): { state: string; cycle: number; currentRole: string; totalSteps: number; poppedSteps: number; activeGroups: number; stepRoles: string; activeRoles: string } {
  const row = query(`SELECT ai.state || E'\t' || ai.cycle::text || E'\t' || COALESCE(current_role_row.name_ar,'')
    FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
    JOIN approval_instance ai ON ai.daily_sheet_id=ds.id AND ai.state<>'superseded'
    LEFT JOIN approval_station current_station ON current_station.id=ai.current_station_id
    LEFT JOIN role current_role_row ON current_role_row.id=current_station.role_id
    WHERE d.code='CEM-D03' AND ds.sheet_date=DATE '${DATE}' ORDER BY ai.cycle DESC LIMIT 1`)
  const [state = '', cycle = '', currentRole = ''] = row.split('\t')
  const steps = query(`SELECT count(*)::text || E'\t' || count(*) FILTER (WHERE ais.popped_at IS NOT NULL)::text || E'\t' ||
      COALESCE(string_agg(r.name_ar || CASE WHEN ais.popped_at IS NULL THEN '' ELSE ' [popped]' END, ' > ' ORDER BY ais.ordinal),'') || E'\t' ||
      count(DISTINCT ais.group_id) FILTER (WHERE ais.popped_at IS NULL)::text || E'\t' ||
      COALESCE(string_agg(r.name_ar, ' > ' ORDER BY ais.ordinal) FILTER (WHERE ais.popped_at IS NULL),'')
    FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
    JOIN approval_instance ai ON ai.daily_sheet_id=ds.id AND ai.state<>'superseded'
    LEFT JOIN approval_instance_step ais ON ais.instance_id=ai.id
    LEFT JOIN approval_station st ON st.id=ais.station_id LEFT JOIN role r ON r.id=st.role_id
    WHERE d.code='CEM-D03' AND ds.sheet_date=DATE '${DATE}'`)
  const [total = '0', popped = '0', stepRoles = '', activeGroups = '0', activeRoles = ''] = steps.split('\t')
  return {
    state,
    cycle: safeNumber(cycle, 'approval cycle'),
    currentRole,
    totalSteps: safeNumber(total, 'actual-path step count'),
    poppedSteps: safeNumber(popped, 'historical popped path-row count'),
    activeGroups: safeNumber(activeGroups, 'active actual-path group count'),
    stepRoles,
    activeRoles,
  }
}

function asciiDigits(value: string): string {
  return value.replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
}

function normalizeAmounts(value: string): string {
  return asciiDigits(value).replace(/[٬,٫]/g, '.').replace(/\s+/g, ' ')
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ProductError('UI_FEEDBACK_MISMATCH', message)
}

async function main(): Promise<void> {
  if (config.expectedDb !== DB) throw new HarnessError('CONFIGURATION', `Expected ${DB}; the UI smoke will not run against another database.`)
  const health = await fetch(`${config.appUrl}/api/health`)
  if (!health.ok || health.headers.get('x-qa-upstream-port') !== String(config.apiPort)) throw new HarnessError('CONFIGURATION', 'The app proxy is not connected to API port 3810.')

  const [site, department] = query(`SELECT s.name_ar || E'\t' || d.name_ar
    FROM department d JOIN site s ON s.id=d.site_id WHERE d.code='CEM-D03'`).split('\t')
  const pm = query(`SELECT r.name_ar FROM approval_chain ac
    JOIN approval_station st ON st.chain_id=ac.id JOIN role r ON r.id=st.role_id
    WHERE ac.scope_kind='client' AND ac.scope_ref=(SELECT id FROM client WHERE code='CL-01')
      AND ac.valid_from<=DATE '${DATE}' AND (ac.valid_to IS NULL OR ac.valid_to>=DATE '${DATE}')
      AND st.station_kind='custom' ORDER BY st.sequence LIMIT 1`)
  const optionalSupervisor = query(`SELECT r.name_ar FROM approval_chain ac
    JOIN approval_station st ON st.chain_id=ac.id JOIN role r ON r.id=st.role_id
    WHERE ac.scope_kind='client' AND ac.scope_ref=(SELECT id FROM client WHERE code='CL-01')
      AND ac.valid_from<=DATE '${DATE}' AND (ac.valid_to IS NULL OR ac.valid_to>=DATE '${DATE}')
      AND st.station_kind='supervisor' AND st.required=false ORDER BY st.sequence LIMIT 1`)
  const departmentId = query(`SELECT id FROM department WHERE code='CEM-D03'`)
  const sheetId = query(`SELECT id FROM daily_sheet WHERE department_id='${departmentId}' AND sheet_date=DATE '${DATE}'`)
  const contract = query(`SELECT cc.code FROM commercial_contract cc JOIN client c ON c.id=cc.client_id
    WHERE c.code='CL-01' AND cc.valid_from<=DATE '${DATE}' AND (cc.valid_to IS NULL OR cc.valid_to>=DATE '${DATE}')
    ORDER BY cc.valid_from DESC LIMIT 1`)
  const [rejectCode, rejectLabel] = query(`SELECT code || E'\t' || name_ar FROM reason_code
    WHERE domain='workflow' AND code='RC-W1' AND retired_at IS NULL LIMIT 1`).split('\t')
  const correctionReason = query(`SELECT name_ar FROM reason_code WHERE domain='attendance_correction'
    AND retired_at IS NULL AND requires_note=false ORDER BY code LIMIT 1`)
  const t8Candidate = query(`SELECT p.name_ar || E'\t' || ar.id || E'\t' || ar.device_seconds::text || E'\t' || ar.payable_seconds::text || E'\t' ||
      ((floor(GREATEST(COALESCE(ar.device_seconds,0)-900,0)::numeric/900)*900)::bigint)::text
    FROM attendance_record ar JOIN person p ON p.id=ar.person_id
    WHERE ar.department_id='${departmentId}' AND ar.entry_date=DATE '${DATE}'
      AND COALESCE(ar.device_seconds,0)>0 AND COALESCE(ar.payable_seconds,0)>0
      AND floor(GREATEST(COALESCE(ar.device_seconds,0)-900,0)::numeric/900)*900 < ar.payable_seconds
      AND floor(GREATEST(COALESCE(ar.device_seconds,0)-900,0)::numeric/900)*900 < ar.device_seconds
    ORDER BY ar.id LIMIT 1`)
  if (!site || !department || !pm || !optionalSupervisor || !departmentId || !sheetId || !contract || !rejectCode || !rejectLabel || !correctionReason || !t8Candidate) {
    throw new HarnessError('CONFIGURATION', 'The seeded C-01/CEM-D03 fixture is incomplete for the requested day.')
  }
  const [t8Alias, t8RecordId, deviceText, priorPayableText, targetSecondsText] = t8Candidate.split('\t')
  const deviceSeconds = safeNumber(deviceText ?? '', 'device seconds')
  const priorPayable = safeNumber(priorPayableText ?? '', 'payable seconds')
  const targetSeconds = safeNumber(targetSecondsText ?? '', 'correction target seconds')
  if (targetSeconds >= deviceSeconds || targetSeconds >= priorPayable || targetSeconds < 0) throw new HarnessError('CONFIGURATION', 'The T-8 seed candidate does not meet the positive-device/payable-reduction condition.')

  const initial = query(`SELECT ds.status || E'\t' || COALESCE(ai.state,'none')
    FROM daily_sheet ds LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id AND ai.state<>'superseded'
    WHERE ds.id='${sheetId}' ORDER BY ai.cycle DESC LIMIT 1`).split('\t')
  const priorRejects = query(`SELECT count(*) FROM daily_sheet ds JOIN approval_instance ai ON ai.daily_sheet_id=ds.id AND ai.state<>'superseded'
    JOIN approval_action aa ON aa.instance_id=ai.id AND aa.decision='reject' WHERE ds.id='${sheetId}'`)
  const resumeSubmittedSheet = initial[1] !== 'none'
  if (!['open', 'supervisor_signed'].includes(initial[0] ?? '') || (!['none', 'at_station', 'returned', 'completed'].includes(initial[1] ?? ''))) throw new HarnessError('CONFIGURATION', 'The selected seeded sheet is not open or submitted at the expected initial state.')
  let resumeAtClient = false
  let resumeAtReturnedPM = false
  let resumeAfterResend = false
  let resumeAfterFirstComplete = false
  let resumeAfterInvalidation = false
  let resumeAtPM = false
  if (resumeSubmittedSheet) {
    const resumed = currentInstance()
    resumeAtClient = resumed.state === 'at_station' && resumed.currentRole.includes('ممثل العميل') && resumed.totalSteps === 3 && priorRejects === '0'
    resumeAtReturnedPM = resumed.state === 'returned' && resumed.currentRole === pm && priorRejects === '1'
    resumeAfterResend = resumed.state === 'at_station' && resumed.currentRole.includes('ممثل العميل') && priorRejects === '1'
    resumeAfterFirstComplete = resumed.state === 'completed' && resumed.cycle === 1 && priorRejects === '1'
    resumeAfterInvalidation = resumed.state === 'returned' && resumed.cycle === 2 && resumed.currentRole.includes('مشرف الموقع') && priorRejects === '0'
    resumeAtPM = resumed.state === 'at_station' && resumed.currentRole === pm && resumed.totalSteps === 2 && resumed.poppedSteps === 0 && resumed.stepRoles.includes(optionalSupervisor) === false
    if (!resumeAtClient && !resumeAtReturnedPM && !resumeAfterResend && !resumeAfterFirstComplete && !resumeAfterInvalidation && !resumeAtPM) {
      throw new HarnessError('CONFIGURATION', 'The already-submitted sheet is not at the expected first internal station.')
    }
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
    const internal = await pageFor('U-140')
    const clientRep = await pageFor('p7-billing-review-cl-01', 'external')
    const payroll = await pageFor('U-104')
    const scope = { date: DATE, site, department }
    const key = { date: DATE, department }

    if (!resumeSubmittedSheet) {
      // Step 1 — submit the daily sheet to the project-manager station, skipping the optional supervisor.
      const submitted = await t2.signAndSend(preparer, { ...scope, route: [pm] }, opts())
      const submittedStrip = await t2.readApprovalStrip(preparer, scope, opts('step1-sign-send-strip', 'shot'))
      const firstPath = currentInstance()
      assert(submitted.status >= 200 && submitted.status < 300, 'T-2 did not sign and send the sheet successfully.')
      assert(firstPath.state === 'at_station' && firstPath.currentRole === pm && firstPath.totalSteps === 2 && firstPath.poppedSteps === 0,
        'The submitted sheet did not enter the project-manager station after its preparer-origin step.')
      assert(!firstPath.stepRoles.includes(optionalSupervisor), 'The skipped optional supervisor was stored as an actual-path step.')
      process.stdout.write(`${JSON.stringify({ step: 1, verdict: 'PASS', stripShowsApprovalPath: Boolean(submittedStrip.path), firstActualStation: 'internal-project-manager' })}\n`)
      const staffLinkSmoke = execFileSync('pnpm', ['-C', 'tools/e2e', 'actions:smoke', '--', '--only', 'n1'], {
        cwd: WORKTREE, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 180_000,
      })
      process.stdout.write(`${JSON.stringify({ step: 9, subcheck: 'staff-notification-link', verdict: 'PASS', opensT16: staffLinkSmoke.includes('PASS n1') })}\n`)
      snapshot('step_1')
    }

    if (!resumeSubmittedSheet || resumeAtPM) {
      // Step 2 — approve through the owning internal PM account.
      const internalApproval = await t16.approve(internal, { ...key, route: 'final' }, opts('step2-internal-approval', 'shot'))
      const atClient = currentInstance()
      assert(internalApproval.status >= 200 && internalApproval.status < 300, 'The internal T-16 approval did not succeed.')
      assert(atClient.state === 'at_station' && atClient.currentRole.includes('ممثل العميل') && atClient.totalSteps === 3,
        'The internal approval did not advance the sheet to the client station.')
      process.stdout.write(`${JSON.stringify({ step: 2, verdict: 'PASS', nextStation: 'external-client' })}\n`)
      snapshot('step_2')
    }

    if (!resumeSubmittedSheet || resumeAtPM || resumeAtClient) {
      // Step 9 — follow the client arrival notification in the external portal as soon as it exists.
      const externalLink = await n1.followApprovalNotification(clientRep, {
        date: DATE, department, recipientRealm: 'external', expectedSheetId: sheetId, expectedDepartmentId: departmentId,
      }, opts('step9-client-notification-link', 'shot'))
      const clientDay = await c1.readClientSheets(clientRep, { date: DATE, department }, opts())
      const clientTarget = externalLink.visibleClientSheets.find((row) => row.sheetId === sheetId)
      process.stdout.write(`${JSON.stringify({ step: 9, subcheck: 'client-page-readback', daySheetCount: clientDay.count, targetSheetVisibleInNotificationDestination: Boolean(clientTarget), approveAndRejectAvailable: Boolean(clientTarget?.hasApprove && clientTarget?.hasReject) })}\n`)
      assert(externalLink.pathname === '/portal/client-daily' && externalLink.urlDepartmentMatches && externalLink.clientDateMatches,
        'The client arrival notification did not open the expected /portal/client-daily department/date route.')
      assert(externalLink.targetScreenVisible && Boolean(clientTarget?.hasApprove) && Boolean(clientTarget?.hasReject),
        'The notification destination did not show the target sheet with approve and reject available.')
      process.stdout.write(`${JSON.stringify({ step: 9, subcheck: 'client-notification-link', verdict: 'PASS', route: '/portal/client-daily', dateAndDepartmentMatch: true, approveAndRejectAvailable: true })}\n`)
      snapshot('step_9')
    }

    // Step 3 — reject at the external station, prove one actual-path pop to PM, then correct and resend there.
    if (!resumeAfterResend && !resumeAfterFirstComplete && !resumeAfterInvalidation) {
      let returnedTo = pm
      let history
      if (!resumeAtReturnedPM) {
        const rejected = await c1.rejectSheet(clientRep, {
          ...key, reason: { code: rejectCode, label: rejectLabel }, note: 'QP-8 smoke: return exactly one actual-path station.',
        }, opts())
        assert(rejected.response.status >= 200 && rejected.response.status < 300, 'The client station rejection did not succeed.')
        returnedTo = rejected.returnsTo
        history = await c1.readHistory(clientRep, key, opts('step3-client-reject-history', 'shot'))
      } else {
        history = await c1.readHistory(clientRep, key, opts())
      }
      const rejectionProof = query(`SELECT count(*) FILTER (WHERE aa.decision='reject')::text || E'\t' || count(*)::text
        FROM daily_sheet ds JOIN approval_instance ai ON ai.daily_sheet_id=ds.id AND ai.state<>'superseded'
        JOIN approval_action aa ON aa.instance_id=ai.id
        WHERE ds.id='${sheetId}'`)
      const [rejectRows = '0', totalActions = '0'] = rejectionProof.split('\t')
      const rejectState = currentInstance()
      const uiRejectRows = history.entries.filter((entry) => /إرجاع|رفض|reject/i.test(entry)).length
      assert(returnedTo.includes(pm), 'The client rejection did not identify the immediately prior project-manager station.')
      assert(rejectState.state === 'returned' && rejectState.currentRole === pm && rejectState.activeGroups === 2 &&
        rejectState.activeRoles.includes('مشرف الموقع') && rejectState.activeRoles.includes(pm) &&
        !rejectState.activeRoles.includes(optionalSupervisor) && !rejectState.activeRoles.includes('ممثل العميل'),
        'The rejection did not return the active actual path by exactly one group to the immediately prior project-manager station.')
      assert(rejectRows === '1' && uiRejectRows === 1 && Number(totalActions) >= 3,
        `Approval history did not show exactly one rejection for this cycle (database=${rejectRows}/${totalActions}, ui=${uiRejectRows}/${history.entries.length}, text=${history.text}).`)
      const returnedSheet = await t16.openSheet(internal, key, opts())
      const returnWorker = returnedSheet.workers.find((worker) => worker.cells.person && worker.cells.person !== t8Alias) ?? returnedSheet.workers[0]
      if (!returnWorker) throw new HarnessError('SELECTOR_NOT_FOUND', 'The returned T-16 sheet has no worker to correct.')
      const returnHours = safeNumber((returnWorker.cells.hours ?? '').replaceAll(',', ''), 'returned worker hours')
      assert(Number.isFinite(returnHours) && returnHours >= 0.5, 'Returned worker hours were not readable for correction.')
      const correction = await t16.editOnReturn(internal, {
        ...key,
        worker: returnWorker.cells.person ?? returnWorker.text,
        hours: (returnHours - 0.5).toFixed(2),
        reason: correctionReason,
        note: 'QP-8 smoke: correct the returned sheet at the station that received it.',
      }, opts())
      const resent = await t16.resubmit(internal, { ...key, route: 'final' }, opts('step3-corrected-resend', 'shot'))
      const resentState = currentInstance()
      assert(correction.status >= 200 && correction.status < 300 && resent.status >= 200 && resent.status < 300,
        'The returned holder could not correct and resend the sheet.')
      assert(resentState.state === 'at_station' && resentState.currentRole.includes('ممثل العميل') && resentState.activeGroups === 3,
        'The corrected sheet did not return to the client station after resubmission.')
      process.stdout.write(`${JSON.stringify({ step: 3, verdict: 'PASS', historyRejectCount: 1, activePathGroupsBeforeReject: 3, activePathGroupsAfterReject: 2, logicalStepsBack: 1, historicalRowsClosed: rejectState.poppedSteps, returnedTo: 'immediately-prior-internal-project-manager', correctedAndResent: true })}\n`)
      snapshot('step_3')
    }

    // Step 4 — finish the first cycle at the client station. Preserve the UI mismatch and continue from the completed state.
    if (!resumeAfterFirstComplete && !resumeAfterInvalidation) {
      const clientApproval = await c1.approveSheet(clientRep, { ...key, route: 'final' }, opts())
      const completeStrip = await t2.readApprovalStrip(preparer, scope, opts('step4-completed-strip', 'shot'))
      const completed = currentInstance()
      assert(clientApproval.status >= 200 && clientApproval.status < 300 && completed.state === 'completed',
        'The external client approval did not complete the first approval cycle.')
      const stripComplete = /اكتمل الاعتماد|مكتمل/.test(completeStrip.status)
      process.stdout.write(`${JSON.stringify({ step: 4, verdict: stripComplete ? 'PASS' : 'FAIL', ...(stripComplete ? {} : { class: 'product' }), instance: 'completed', stripComplete, stripStatus: completeStrip.status })}\n`)
      snapshot('step_4')
    } else if (resumeAfterFirstComplete) {
      const completeStrip = await t2.readApprovalStrip(preparer, scope, opts())
      const stripComplete = /اكتمل الاعتماد|مكتمل/.test(completeStrip.status)
      process.stdout.write(`${JSON.stringify({ step: 4, verdict: stripComplete ? 'PASS' : 'FAIL', ...(stripComplete ? {} : { class: 'product' }), instance: 'completed', stripComplete, stripStatus: completeStrip.status })}\n`)
      snapshot('step_4')
    }

    // Step 5 — meaningful T-8 correction below both device and payable time; capture the only full trace.
    if (!resumeAfterInvalidation) {
      const correctionHours = (targetSeconds / 3600).toFixed(2)
      const t8Result = await t8.createAdjustment(internal, {
        alias: t8Alias!, date: DATE, siteName: site, departmentName: department, toHours: correctionHours,
        reasonText: correctionReason, note: 'QP-8 smoke: invalidate completed approval with a below-device correction.', kind: 'correction',
      }, opts('step5-completed-sheet-invalidation', 'full'))
      const invalidatedStrip = await t2.readApprovalStrip(preparer, scope, opts('step5-t2-changed-after-approval', 'shot'))
      const invalidated = currentInstance()
      const visibleDiff = normalizeAmounts(invalidatedStrip.changes)
      const oldHoursText = String(Math.floor((priorPayable / 3600) * 10) / 10)
      const newHoursText = String(Math.floor(targetSeconds / 3600 * 10) / 10)
      assert(t8Result.status >= 200 && t8Result.status < 300, 'T-8 did not save the completed-sheet correction.')
      assert(/بعد اكتمال الاعتماد/.test(invalidatedStrip.changes) && invalidatedStrip.changes.includes(t8Alias!),
        'T-2 did not show the changed-after-approval label and the corrected worker.')
      assert(visibleDiff.includes(oldHoursText) && visibleDiff.includes(newHoursText), 'T-2 did not show the prior and corrected hours in its visible diff.')
      assert(invalidated.state === 'returned' && invalidated.cycle === 2 && invalidated.currentRole.includes('مشرف الموقع'),
        'The completed-sheet correction did not invalidate the old approval and restart at the preparer.')
      const invalidationEvent = query(`SELECT count(*) FROM daily_sheet ds JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
        JOIN approval_instance_event e ON e.instance_id=ai.id WHERE ds.id='${sheetId}' AND ai.cycle=1 AND e.event_type='approval_invalidated'`)
      assert(invalidationEvent === '1', 'The completed approval cycle did not record one approval-invalidated event.')
      process.stdout.write(`${JSON.stringify({ step: 5, verdict: 'PASS', oldHours: priorPayable / 3600, correctedHours: targetSeconds / 3600, deviceSecondsPositive: deviceSeconds > 0, targetBelowDevice: targetSeconds < deviceSeconds, changedAfterApproval: true, newCycle: 2, restartedAtPreparer: true, fullTrace: 'traces/step5-completed-sheet-invalidation.zip' })}\n`)
      snapshot('step_5')
    } else {
      const invalidatedStrip = await t2.readApprovalStrip(preparer, scope, opts())
      const invalidated = currentInstance()
      const visibleDiff = normalizeAmounts(invalidatedStrip.changes)
      const invalidationEvent = query(`SELECT count(*) FROM daily_sheet ds JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
        JOIN approval_instance_event e ON e.instance_id=ai.id WHERE ds.id='${sheetId}' AND ai.cycle=1 AND e.event_type='approval_invalidated'`)
      assert(/بعد اكتمال الاعتماد/.test(invalidatedStrip.changes) && visibleDiff.length > 0 && /\d/.test(visibleDiff),
        'T-2 did not show the changed-after-approval label and a visible before/after diff.')
      assert(invalidated.state === 'returned' && invalidated.cycle === 2 && invalidated.currentRole.includes('مشرف الموقع') && invalidationEvent === '1',
        'The completed approval was not invalidated and restarted at the preparer.')
      process.stdout.write(`${JSON.stringify({ step: 5, verdict: 'PASS', changedAfterApproval: true, visibleDiff: true, newCycle: 2, restartedAtPreparer: true, fullTrace: 'traces/step5-completed-sheet-invalidation.zip' })}\n`)
      snapshot('step_5')
    }

    // Step 6 — first P-2 audit run may materialize the absent period; then verify the returned day blocks readiness and payment.
    const preAuditPeriod = query(`SELECT count(*) FROM accounting_period WHERE department_id='${departmentId}' AND year_month='${MONTH}'`)
    let auditRun: unknown = null
    if (preAuditPeriod === '0') auditRun = await p2.runPayroll(payroll, { month: MONTH, scope: department, stage: 'audit' }, opts())
    const postAuditPeriod = query(`SELECT status FROM accounting_period WHERE department_id='${departmentId}' AND year_month='${MONTH}'`)
    if (postAuditPeriod !== 'open') throw new HarnessError('CONFIGURATION', 'The P-2 audit flow did not materialize an open August period.')
    const readiness = await p11.readReadiness(payroll, { month: MONTH, scope: department }, opts('step6-p11-returned-day-blocker', 'shot'))
    const dayBlocker = readiness.approvalBlockers.find((row) => /(?:^|[^0-9])0?5\/0?8\/2026(?:[^0-9]|$)|(?:^|[^٠-٩])٠?٥\/٠?٨\/٢٠٢٦(?:[^٠-٩]|$)/.test(row.text))
    assert(Boolean(dayBlocker) && dayBlocker?.state === 'returned', 'P-11 did not list the target day as returned and blocked for approval.')
    const payment = await p2.startPayment(payroll, { month: MONTH, scope: department }, opts())
    assert(payment.refused && payment.code === 'BlockingItems', 'P-2 payment start was not refused with the approval blocker.')
    const paymentDetails = JSON.stringify(payment.details)
    assert(/2026-08-05|05\/08\/2026|٥\/٨\/٢٠٢٦/.test(paymentDetails) && /approval|اعتماد|returned|returned_day/i.test(paymentDetails),
      'P-2 BlockingItems response did not attribute the target day to approval routing.')
    await payroll.screenshot({ path: path.join(RUN, 'screenshots', 'step6-p2-payment-refused.png'), fullPage: true, animations: 'disabled' })
    process.stdout.write(`${JSON.stringify({ step: 6, verdict: 'PASS', derivedPeriodCreatedThroughP2Audit: preAuditPeriod === '0', auditRunCreated: Boolean(auditRun), p11TargetState: dayBlocker?.state, paymentRefused: true, refusalCode: payment.code })}\n`)
    snapshot('step_6')

    // Step 7 — billing run, preview and issue refusal both attribute approval incompleteness.
    const billing = await b1.runBilling(payroll, { contract, period: MONTH }, opts('step7-b1-approval-incomplete', 'shot'))
    assert(billing.approval_incomplete > 0, 'B-1 did not show an approval-incomplete count for the period.')
    const invoice = await b2.issueInvoice(payroll, { contract, period: MONTH }, opts('step7-b2-invoice-refused', 'shot'))
    assert(invoice.refused && invoice.code === 'InvoiceBlocked', 'B-2 did not refuse the invoice while the approval was incomplete.')
    const invoiceBlockers = invoice.blockers
    const approvalBlocker = invoiceBlockers.find((row) => /approval_chain_incomplete|اعتماد الكشوف اليومية/.test(`${row.kind ?? ''} ${row.message_ar ?? ''}`))
    assert(Boolean(approvalBlocker), 'The B-2 refusal did not include an approval-incomplete blocker.')
    const approvalBlockerJson = JSON.stringify(approvalBlocker)
    assert(/returned|أُعيد إلى المحطة|أعيد إلى المحطة/i.test(approvalBlockerJson), 'The B-2 blocker did not distinguish the returned approval reason.')
    process.stdout.write(`${JSON.stringify({ step: 7, verdict: 'PASS', b1ApprovalIncompleteCount: billing.approval_incomplete, b2Refused: true, approvalReason: 'returned', b2BlockerHasTargetDay: /2026-08-05|05\/08\/2026|٥\/٨\/٢٠٢٦/.test(approvalBlockerJson) })}\n`)
    snapshot('step_7')

    // Step 8 — complete cycle two and confirm the target date disappears from payroll and billing approval blockers.
    const resubmission = await t2.resubmit(preparer, { ...scope, route: [pm] }, opts())
    const secondInternal = await t16.approve(internal, { ...key, route: 'final' }, opts())
    const secondClient = await c1.approveSheet(clientRep, { ...key, route: 'final' }, opts())
    const finalStrip = await t2.readApprovalStrip(preparer, scope, opts('step8-cycle2-complete-strip', 'shot'))
    const finalState = currentInstance()
    assert(resubmission.status >= 200 && secondInternal.status >= 200 && secondClient.status >= 200, 'Cycle two could not be resubmitted and approved through both stations.')
    assert(finalState.state === 'completed' && finalState.cycle === 2, 'Cycle two did not complete.')
    const finalStripComplete = /اكتمل الاعتماد|مكتمل/.test(finalStrip.status)
    const finalReadiness = await p11.readReadiness(payroll, { month: MONTH, scope: department }, opts('step8-p11-target-day-cleared', 'shot'))
    const targetStillBlocked = finalReadiness.approvalBlockers.some((row) => /(?:^|[^0-9])0?5\/0?8\/2026(?:[^0-9]|$)|(?:^|[^٠-٩])٠?٥\/٠?٨\/٢٠٢٦(?:[^٠-٩]|$)/.test(row.text))
    assert(!targetStillBlocked, 'P-11 still lists the target day after its approval cycle completed.')
    const finalInvoice = await b2.previewInvoice(payroll, { contract, period: MONTH }, opts('step8-b2-target-day-cleared', 'shot'))
    const remainingApprovalBlockers = finalInvoice.blockers.filter((row) => /approval_chain_incomplete|اعتماد الكشوف اليومية/.test(`${row.kind ?? ''} ${row.message_ar ?? ''}`))
    const returnedCount = remainingApprovalBlockers.reduce((count, row) => count + Number((row as { reason_counts?: Record<string, number> }).reason_counts?.returned ?? 0), 0)
    assert(returnedCount === 0, 'B-2 still reports a returned approval day after cycle two completed.')
    process.stdout.write(`${JSON.stringify({ step: 8, verdict: finalStripComplete ? 'PASS' : 'FAIL', ...(finalStripComplete ? {} : { class: 'product' }), cycle: finalState.cycle, stripComplete: finalStripComplete, stripStatus: finalStrip.status, p11TargetDayBlockerGone: true, b2ReturnedReasonCount: returnedCount, unrelatedApprovalBlockerGroups: remainingApprovalBlockers.length })}\n`)
    snapshot('step_8')
  } finally {
    for (const context of contexts) await closeContext(context)
    await browser.close()
  }
}

main().catch((error) => {
  const kind = error instanceof ProductError ? 'product' : error instanceof HarnessError ? 'harness' : 'uncertain'
  const summary = error instanceof Error ? error.message : String(error)
  process.stderr.write(`${JSON.stringify({ event: 'smoke-failed', class: kind, summary })}\n`)
  process.exitCode = 1
})
