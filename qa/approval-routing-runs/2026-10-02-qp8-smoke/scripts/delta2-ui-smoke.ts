import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { closeContext, createContext, launchBrowser, loadConfig, loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s/tools/e2e/index.ts'
import { p11, p2, t16, t2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s/tools/e2e/actions/index.ts'
import { HarnessError, ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s/tools/e2e/errors.ts'

const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-02-qp8-smoke'
const WORKTREE = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s'
const QA = `${RUN}/scripts/qa-run.sh`
const DB = 'tajwal_qa_e2e_qp8s'
const DATE_A = '2026-08-05'
const DATE_NC = '2026-08-03'
const NC_DEPT = 'QP8-C2-NC-DEPT'
type LoginPage = Awaited<ReturnType<typeof loginAs>>
process.env.TAJWAL_E2E_RUN_DIR = RUN
const config = loadConfig()
const authConfig = { ...config, runDir: path.join(WORKTREE, '.e2e-artifacts') }

function query(sql: string): string {
  return execFileSync(QA, ['psql', '-X', '-q', '-A', '-t', '-F', '\t', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    cwd: WORKTREE,
    encoding: 'utf8',
  }).trim()
}

function setup(sql: string): void {
  void query(sql)
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ProductError('UI_FEEDBACK_MISMATCH', message)
}

function shot(evidenceKey: string) {
  return { config, evidence: 'shot' as const, evidenceKey }
}

function normalizeDigits(value: string): string {
  return value.replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
}

function containsDate(row: Record<string, string>, date: string): boolean {
  const digits = normalizeDigits(JSON.stringify(row)).replace(/\D/g, '')
  const ymd = date.replace(/\D/g, '')
  const dmy = `${date.slice(8, 10)}${date.slice(5, 7)}${date.slice(0, 4)}`
  return digits.includes(ymd) || digits.includes(dmy)
}

async function withPages<T>(fn: (pageFor: (login: string, realm?: 'staff' | 'external') => Promise<LoginPage>) => Promise<T>): Promise<T> {
  const health = await fetch(`${config.appUrl}/api/health`)
  if (!health.ok || health.headers.get('x-qa-upstream-port') !== String(config.apiPort)) {
    throw new HarnessError('CONFIGURATION', 'The guarded app proxy is not connected to API port 3810.')
  }
  const browser = await launchBrowser(config)
  const contexts: Awaited<ReturnType<typeof createContext>>[] = []
  const pageFor = async (login: string, realm: 'staff' | 'external' = 'staff') => {
    const context = await createContext(browser, { config: authConfig, userId: login })
    contexts.push(context)
    return loginAs(context, login, authConfig, realm)
  }
  try {
    return await fn(pageFor)
  } finally {
    for (const context of contexts) await closeContext(context)
    await browser.close()
  }
}

async function caseA(): Promise<void> {
  const [site, department, firstStation, nextStation] = query(`SELECT
      s.name_ar || E'\\t' || d.name_ar || E'\\t' ||
      (SELECT r.name_ar FROM approval_chain ac JOIN approval_station ast ON ast.chain_id=ac.id JOIN role r ON r.id=ast.role_id
        WHERE ac.scope_kind='client' AND ac.scope_ref=c.id AND ac.valid_from<=DATE '${DATE_A}' AND (ac.valid_to IS NULL OR ac.valid_to>=DATE '${DATE_A}')
          AND ast.sequence=2 LIMIT 1) || E'\\t' ||
      (SELECT r.name_ar FROM approval_chain ac JOIN approval_station ast ON ast.chain_id=ac.id JOIN role r ON r.id=ast.role_id
        WHERE ac.scope_kind='client' AND ac.scope_ref=c.id AND ac.valid_from<=DATE '${DATE_A}' AND (ac.valid_to IS NULL OR ac.valid_to>=DATE '${DATE_A}')
          AND ast.station_kind='client_rep' LIMIT 1)
    FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
    WHERE c.code='CL-01' AND d.code='CEM-D01'`).split('\t')
  if (!site || !department || !firstStation || !nextStation) throw new HarnessError('CONFIGURATION', 'The selected CL-01/CEM-D01 chain fixture is incomplete.')

  const precondition = query(`SELECT
      (SELECT count(*) FROM attendance_record ar JOIN department d ON d.id=ar.department_id WHERE d.code='CEM-D01' AND ar.entry_date=DATE '${DATE_A}')::text || E'\\t' ||
      (SELECT count(*) FROM daily_sheet ds JOIN department d ON d.id=ds.department_id WHERE d.code='CEM-D01' AND ds.sheet_date=DATE '${DATE_A}')::text || E'\\t' ||
      (SELECT count(*) FROM approval_station ast JOIN approval_chain ac ON ac.id=ast.chain_id JOIN client c ON c.id=ac.scope_ref
        WHERE c.code='CL-01' AND ac.scope_kind='client' AND ac.valid_from<=DATE '${DATE_A}' AND (ac.valid_to IS NULL OR ac.valid_to>=DATE '${DATE_A}')
          AND ast.station_kind='client_rep')::text || E'\\t' ||
      (SELECT count(*) FROM user_account ua JOIN user_role ur ON ur.user_account_id=ua.id JOIN role r ON r.id=ur.role_id
        JOIN data_scope ds ON ds.user_account_id=ua.id WHERE ua.login='U-121' AND r.code='site_supervisor'
          AND ds.scope_kind='site' AND ds.scope_ref=(SELECT site_id FROM department WHERE code='CEM-D01')
          AND ur.withdrawn_at IS NULL AND ds.withdrawn_at IS NULL)::text`)
  const [attendanceCount, sheetCount, clientStations, preparerGrant] = precondition.split('\t')
  if (Number(attendanceCount) < 1 || sheetCount !== '0' || Number(clientStations) < 1 || Number(preparerGrant) < 1) {
    throw new HarnessError('CONFIGURATION', `Case A preconditions failed: attendance/sheets/client stations/preparer scope=${precondition}.`)
  }
  const before = { attendanceRows: Number(attendanceCount), dailySheetRows: Number(sheetCount), clientStations: Number(clientStations) }

  await withPages(async (pageFor) => {
    const preparer = await pageFor('U-121')
    const internal = await pageFor('U-140')
    const scope = { date: DATE_A, site, department }

    const materialised = await t2.materialiseDailySheetFromT2(preparer, scope, shot('delta2-a-materialised-open-t2'))
    const afterFirstOpen = query(`SELECT count(*) FROM daily_sheet ds JOIN department d ON d.id=ds.department_id WHERE d.code='CEM-D01' AND ds.sheet_date=DATE '${DATE_A}'`)
    const visibleRows = await t2.readDailySheet(preparer, scope, { config })
    const secondOpen = await t2.materialiseDailySheetFromT2(preparer, scope, { config })
    const thirdOpen = await t2.materialiseDailySheetFromT2(preparer, scope, { config })
    const afterRepeats = query(`SELECT count(*) FROM daily_sheet ds JOIN department d ON d.id=ds.department_id WHERE d.code='CEM-D01' AND ds.sheet_date=DATE '${DATE_A}'`)
    assert(materialised.signEnabled && visibleRows.rows.length > 0 && secondOpen.rowCount === 1 && thirdOpen.rowCount === 1,
      'The ordinary T-2 screen did not show visible rows and an enabled sign/send control on repeated opens.')
    assert(afterFirstOpen === '1' && afterRepeats === '1', `T-2 materialisation was not idempotent: after first=${afterFirstOpen}, after repeats=${afterRepeats}.`)

    const sent = await t2.signAndSend(preparer, { ...scope, route: [firstStation] }, { config })
    const strip = await t2.readApprovalStrip(preparer, scope, shot('delta2-a-signed-t2-strip'))
    const instance = query(`SELECT ai.state || E'\\t' || COALESCE(r.name_ar,'') || E'\\t' || ai.cycle::text
      FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
      JOIN approval_instance ai ON ai.daily_sheet_id=ds.id AND ai.state<>'superseded'
      LEFT JOIN approval_station ast ON ast.id=ai.current_station_id LEFT JOIN role r ON r.id=ast.role_id
      WHERE d.code='CEM-D01' AND ds.sheet_date=DATE '${DATE_A}' ORDER BY ai.cycle DESC LIMIT 1`)
    const [state, station, cycle] = instance.split('\t')
    assert(sent.status >= 200 && sent.status < 300 && state === 'at_station' && station === firstStation && cycle === '1',
      `The sign/send did not start cycle 1 at the configured first station: ${instance}.`)
    assert(Boolean(strip.path), 'T-2 approval strip was empty after sign/send.')

    const inbox = await t16.readInbox(internal, { department, from: DATE_A, to: DATE_A, station: firstStation }, shot('delta2-a-first-station-t16-inbox'))
    assert(inbox.pending.some((row) => containsDate(row, DATE_A) && Object.values(row).some((value) => value.includes(department))),
      `The first station holder's T-16 inbox did not show the submitted sheet: ${JSON.stringify(inbox.pending)}.`)
    process.stdout.write(`${JSON.stringify({ case: 'A', verdict: 'PASS', client: 'CL-01', department: 'CEM-D01', date: DATE_A, actor: 'U-121', before, afterFirstOpen, afterTwoReopensAndReload: afterRepeats, visibleAttendanceRows: visibleRows.rows.length, signEnabled: materialised.signEnabled, firstStation, instance: { state, station, cycle }, inboxPendingCount: inbox.pendingCount, screenshots: ['screenshots/delta2-a-materialised-open-t2.png', 'screenshots/delta2-a-signed-t2-strip.png', 'screenshots/delta2-a-first-station-t16-inbox.png'] })}\n`)
  })
}

async function caseB(): Promise<void> {
  const [site, department] = query(`SELECT s.name_ar || E'\\t' || d.name_ar FROM department d JOIN site s ON s.id=d.site_id WHERE d.code='${NC_DEPT}'`).split('\t')
  if (!site || !department) throw new HarnessError('CONFIGURATION', 'The QP8-C2-NC department is missing from the restored snapshot.')
  const period = query(`SELECT status FROM accounting_period ap JOIN department d ON d.id=ap.department_id WHERE d.code='${NC_DEPT}' AND ap.year_month='2026-08'`)
  if (!period) {
    setup(`INSERT INTO accounting_period (id, legal_entity_id, department_id, year_month, status, reopened_count)
      SELECT gen_random_uuid()::text, d.legal_entity_id, d.id, '2026-08', 'open', 0 FROM department d
      WHERE d.code='${NC_DEPT}' ON CONFLICT (department_id, year_month) DO NOTHING`)
  }
  const periodAfter = query(`SELECT status FROM accounting_period ap JOIN department d ON d.id=ap.department_id WHERE d.code='${NC_DEPT}' AND ap.year_month='2026-08'`)
  if (periodAfter !== 'open') throw new HarnessError('CONFIGURATION', `P-11/P-2 smoke needs an open August period; found ${periodAfter || 'none'}.`)

  await withPages(async (pageFor) => {
    const payroll = await pageFor('U-104')
    const closeBlockerResponses: Array<Promise<{ status: number; body: unknown }>> = []
    payroll.on('response', (response) => {
      if (!response.url().includes('/close-blockers')) return
      closeBlockerResponses.push(response.json()
        .then((body) => ({ status: response.status(), body }))
        .catch(() => ({ status: response.status(), body: null })))
    })

    const readiness = await p11.readReadiness(payroll, { month: '2026-08', scope: department }, shot('delta2-b-p11-no-chain-payroll'))
    const target = readiness.approvalBlockers.find((row) => row.entryDate === DATE_NC)
    assert(Boolean(target), `P-11 did not list ${DATE_NC}; visible days: ${readiness.approvalBlockers.map((row) => `${row.entryDate}:${row.structuralReason}`).join(', ')}.`)
    assert(target!.structuralReason === 'no_chain' && target!.state === 'no_chain', `P-11 did not classify ${DATE_NC} as no-chain: ${JSON.stringify(target)}.`)
    assert(Boolean(target!.clientNameAr && target!.departmentNameAr) && target!.text.includes('بلا سلسلة اعتماد سارية'),
      `The P-11 row omitted the client, department, or exact no-chain label: ${JSON.stringify(target)}.`)
    assert(target!.text.includes('على مسؤول سلاسل الاعتماد إعداد المسار قبل اعتماد الكشف أو بدء الرواتب.'),
      `The P-11 no-chain row omitted chain-admin guidance: ${target!.text}.`)
    assert(!target!.text.includes('إعداد سلسلة الاعتماد'), 'P-11 exposed the A-14 chain link to U-104, who lacks workflow.approval_chain.read.')
    const closeReads = await Promise.all(closeBlockerResponses)
    assert(closeReads.length > 0 && closeReads.every((item) => item.status >= 200 && item.status < 300),
      `P-11 close-blockers did not return successfully: ${JSON.stringify(closeReads.map(({ status }) => status))}.`)

    let payment: { refused: boolean; status?: number; code?: string; message?: string; details?: unknown }
    try {
      const result = await p2.runPayroll(payroll, { month: '2026-08', scope: department, stage: 'payment' }, shot('delta2-b-p2-payment-refusal'))
      payment = { refused: false, message: JSON.stringify(result.response) }
    } catch (error) {
      if (!(error instanceof ProductError) || error.kind !== 'API_NON_2XX') throw error
      const payload = error.payload as { code?: unknown; messageAr?: unknown; message_ar?: unknown; details?: unknown } | null
      payment = {
        refused: true,
        status: error.status,
        code: typeof payload?.code === 'string' ? payload.code : undefined,
        message: [payload?.messageAr, payload?.message_ar].find((value): value is string => typeof value === 'string') ?? '',
        details: payload?.details,
      }
    }
    assert(payment.refused && payment.status === 409 && payment.code === 'BlockingItems',
      `P-2 payment start was not refused with BlockingItems: ${JSON.stringify(payment)}.`)
    const paymentBlockerText = JSON.stringify({ message: payment.message, details: payment.details })
    assert(paymentBlockerText.includes('no_chain') || paymentBlockerText.includes(DATE_NC) || paymentBlockerText.includes('بلا سلسلة اعتماد'),
      `P-2 refusal did not identify the target no-chain blocker: ${paymentBlockerText}.`)

    let closeProposal: { refused: boolean; status?: number; code?: string; message?: string; details?: unknown }
    try {
      const result = await p11.propose(payroll, { month: '2026-08', scope: department }, shot('delta2-b-p11-close-proposal-refusal'))
      closeProposal = { refused: false, status: result.status }
    } catch (error) {
      if (!(error instanceof ProductError) || error.kind !== 'API_NON_2XX') throw error
      const payload = error.payload as { code?: unknown; messageAr?: unknown; message_ar?: unknown; details?: unknown } | null
      closeProposal = {
        refused: true,
        status: error.status,
        code: typeof payload?.code === 'string' ? payload.code : undefined,
        message: [payload?.messageAr, payload?.message_ar].find((value): value is string => typeof value === 'string') ?? '',
        details: payload?.details,
      }
    }
    assert(closeProposal.refused && (closeProposal.status === 409 || closeProposal.status === 422),
      `P-11 close proposal was not refused with the approval blocker: ${JSON.stringify(closeProposal)}.`)
    const closeText = JSON.stringify(closeProposal)
    assert(closeText.includes('no_chain') || closeText.includes(DATE_NC) || closeText.includes('بلا سلسلة اعتماد'),
      `P-11 close proposal refusal did not identify the target no-chain blocker: ${closeText}.`)

    const chainReader = await pageFor('U-140')
    const reader = await p11.readReadiness(chainReader, { month: '2026-08', scope: department }, shot('delta2-b-p11-no-chain-chain-reader'))
    const readerTarget = reader.approvalBlockers.find((row) => row.entryDate === DATE_NC)
    assert(Boolean(readerTarget) && readerTarget!.structuralReason === 'no_chain', 'The workflow.approval_chain.read user could not read the same P-11 no-chain row.')
    assert(readerTarget!.text.includes('إعداد سلسلة الاعتماد'), 'The chain-read user did not see the A-14 chain-setup link in the no-chain row.')

    process.stdout.write(`${JSON.stringify({ case: 'B', verdict: 'PASS', client: 'QP8-C2-NC', department: NC_DEPT, date: DATE_NC, payrollActor: 'U-104', period: periodAfter, noChainRow: { entryDate: target!.entryDate, client: target!.clientNameAr, department: target!.departmentNameAr, structuralReason: target!.structuralReason, guidance: true, a14LinkVisibleWithoutPermission: false }, closeBlockerStatuses: closeReads.map(({ status }) => status), payment, closeProposal, chainReader: { actor: 'U-140', hasWorkflowApprovalChainRead: true, sameDayRow: Boolean(readerTarget), a14LinkVisible: readerTarget!.text.includes('إعداد سلسلة الاعتماد') }, screenshots: ['screenshots/delta2-b-p11-no-chain-payroll.png', 'screenshots/delta2-b-p2-payment-refusal.png', 'screenshots/delta2-b-p11-close-proposal-refusal.png', 'screenshots/delta2-b-p11-no-chain-chain-reader.png'] })}\n`)
  })
}

async function caseD(): Promise<void> {
  const [site, department, firstStation, nextStation] = query(`SELECT
      s.name_ar || E'\\t' || d.name_ar || E'\\t' ||
      (SELECT r.name_ar FROM approval_chain ac JOIN approval_station ast ON ast.chain_id=ac.id JOIN role r ON r.id=ast.role_id
        WHERE ac.scope_kind='client' AND ac.scope_ref=c.id AND ac.valid_from<=DATE '${DATE_A}' AND (ac.valid_to IS NULL OR ac.valid_to>=DATE '${DATE_A}')
          AND ast.sequence=2 LIMIT 1) || E'\\t' ||
      (SELECT r.name_ar FROM approval_chain ac JOIN approval_station ast ON ast.chain_id=ac.id JOIN role r ON r.id=ast.role_id
        WHERE ac.scope_kind='client' AND ac.scope_ref=c.id AND ac.valid_from<=DATE '${DATE_A}' AND (ac.valid_to IS NULL OR ac.valid_to>=DATE '${DATE_A}')
          AND ast.station_kind='client_rep' LIMIT 1)
    FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
    WHERE c.code='CL-01' AND d.code='CEM-D01'`).split('\t')
  if (!site || !department || !firstStation || !nextStation) throw new HarnessError('CONFIGURATION', 'Case D could not resolve the active CL-01/CEM-D01 chain.')
  const before = query(`SELECT ai.state || E'\\t' || COALESCE(r.name_ar,'')
    FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
    JOIN approval_instance ai ON ai.daily_sheet_id=ds.id AND ai.state<>'superseded'
    LEFT JOIN approval_station ast ON ast.id=ai.current_station_id LEFT JOIN role r ON r.id=ast.role_id
    WHERE d.code='CEM-D01' AND ds.sheet_date=DATE '${DATE_A}' ORDER BY ai.cycle DESC LIMIT 1`)
  const [beforeState, beforeStation] = before.split('\t')
  if (beforeState !== 'at_station' || beforeStation !== firstStation) throw new HarnessError('CONFIGURATION', `Case D requires the sheet waiting at ${firstStation}; got ${before}.`)

  await withPages(async (pageFor) => {
    const internal = await pageFor('U-140')
    const result = await t16.approve(internal, { date: DATE_A, department, route: 'final' }, shot('delta2-d-internal-approval-t16'))
    assert(result.status >= 200 && result.status < 300, `T-16 internal approval returned HTTP ${result.status}.`)
    const after = query(`SELECT ai.state || E'\\t' || COALESCE(r.name_ar,'')
      FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
      JOIN approval_instance ai ON ai.daily_sheet_id=ds.id AND ai.state<>'superseded'
      LEFT JOIN approval_station ast ON ast.id=ai.current_station_id LEFT JOIN role r ON r.id=ast.role_id
      WHERE d.code='CEM-D01' AND ds.sheet_date=DATE '${DATE_A}' ORDER BY ai.cycle DESC LIMIT 1`)
    const [afterState, afterStation] = after.split('\t')
    assert(afterState === 'at_station' && afterStation === nextStation, `T-16 approval did not advance to the next station: ${after}.`)
    process.stdout.write(`${JSON.stringify({ case: 'D', verdict: 'PASS', actor: 'U-140', date: DATE_A, fromStation: beforeStation, toStation: afterStation, state: afterState, optionalProjectManagerSkipped: true, screenshot: 'screenshots/delta2-d-internal-approval-t16.png' })}\n`)
  })
}

async function main(): Promise<void> {
  if (config.expectedDb !== DB) throw new HarnessError('CONFIGURATION', `Expected ${DB}; refusing another database.`)
  const which = process.argv[2]
  if (which === 'a') await caseA()
  else if (which === 'b') await caseB()
  else if (which === 'd') await caseD()
  else throw new HarnessError('CONFIGURATION', 'Usage: delta2-ui-smoke.ts <a|b|d>.')
}

main().catch((error) => {
  const errorClass = error instanceof ProductError ? 'product' : error instanceof HarnessError ? 'harness' : 'uncertain'
  process.stderr.write(`${JSON.stringify({ event: 'delta2-smoke-failed', case: process.argv[2], class: errorClass, summary: error instanceof Error ? error.message : String(error) })}\n`)
  process.exitCode = 1
})
