import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { c1 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new Error('Client approval reproduction refuses a non-main gx-qa-a database.')
const worktree = resolve(process.env.TAJWAL_E2E_WORKTREE ?? process.cwd())
const outDir = resolve(worktree, 'lanes-gx/qa-a/client-approvals')
const runDir = resolve(config.runDir)
const resultPath = resolve(outDir, 'gx-a-client-approval-repro-jul19.json')
const staffPassword = process.env.SEED_DEFAULT_PASSWORD ?? ''
const invitedPassword = process.env.INVITED_USER_PASSWORD ?? ''
const login = 'gx-a-u171h2'
if (!staffPassword || !invitedPassword) throw new HarnessError('CONFIGURATION', 'Staff and invited QA credentials must be configured; their values are never logged.')

function scrub(value: string): string {
  return value
    .replaceAll(staffPassword, '[staff-credential-redacted]')
    .replaceAll(invitedPassword, '[invited-credential-redacted]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email-redacted]')
    .replace(/(?:token|password|secret)[=: ]+[^\s,;]+/gi, '$1=[redacted]')
}

const state = readonlyQuery(`
  SELECT json_build_object(
    'sheetStatus', ds.status,
    'clientSigned', ds.client_signed_at IS NOT NULL,
    'approvalState', ai.state
  )::text
  FROM daily_sheet ds
  JOIN approval_instance ai ON ai.daily_sheet_id = ds.id
  WHERE ds.sheet_date = DATE '2026-07-19'
    AND ds.department_id = (SELECT id FROM department WHERE name_ar = 'الفوسفات' LIMIT 1)
`, { name: 'gx-a-client-approval-jul19-before-repro', config }).result
if (!state) throw new HarnessError('DATABASE', 'The July 19 target sheet was absent from the guarded database.')
const before = JSON.parse(state) as { sheetStatus: string; clientSigned: boolean; approvalState: string }

const result: Record<string, unknown> = {
  case: 'One fresh client action reproduction for July 19',
  database: config.expectedDb,
  actorAlias: 'U171h2',
  helperStatus: 'active',
  date: '2026-07-19',
  stateBefore: before,
  stateAwareSkip: before.clientSigned || before.approvalState === 'completed',
}
mkdirSync(outDir, { recursive: true, mode: 0o700 })
const save = () => writeFileSync(resultPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })

let context: Awaited<ReturnType<typeof createContext>> | undefined
let browser: Awaited<ReturnType<typeof launchBrowser>> | undefined
try {
  if (!result.stateAwareSkip) {
    browser = await launchBrowser(config)
    context = await createContext(browser, { config, userId: login })
    process.env.SEED_DEFAULT_PASSWORD = invitedPassword
    const page = await loginAs(context, login, config, 'external')
    process.env.SEED_DEFAULT_PASSWORD = staffPassword

    const inbox = await c1.readClientSheets(page, { month: '2026-07', department: 'الفوسفات' }, { config })
    const rows = (inbox as { rows?: Array<{ text?: string; hasApprove?: boolean }> }).rows ?? []
    const targetRow = rows.find((row) => (row.text ?? '').includes('19/07/2026'))
    result.screenEvidence = {
      screen: 'C-2',
      viewAction: 'c1.readClientSheets',
      visibleSheetCount: rows.length,
      actionableSheetCount: rows.filter((row) => row.hasApprove).length,
      targetDateVisible: Boolean(targetRow),
      targetDateActionable: targetRow?.hasApprove === true,
      targetText: 'date-only presence derived in memory; card text omitted',
      screenRootAndDepartmentOptionCounts: 'not exposed by existing shared read action; no scenario selectors used',
    }
    save()

    try {
      const response = await c1.approveSheet(page, {
        date: '2026-07-19', month: '2026-07', department: 'الفوسفات', route: 'final',
      }, { config, evidence: 'full', evidenceKey: 'gx-a-client-approval-jul19-repro' })
      result.attempt = { status: 'PASS', httpStatus: (response as { status?: number }).status ?? null }
    } catch (error) {
      const outer = error instanceof Error ? error : new Error(String(error))
      const cause = outer.cause instanceof Error ? outer.cause : undefined
      result.attempt = {
        status: 'NON_PASS',
        class: error instanceof ProductError ? 'product' : error instanceof HarnessError ? 'harness' : 'uncertain',
        kind: error instanceof ProductError || error instanceof HarnessError ? error.kind : outer.name,
        message: scrub(outer.message),
        causeName: cause?.name ?? null,
        causeMessage: cause ? scrub(cause.message) : null,
        stack: outer.stack ? scrub(outer.stack) : null,
        causeStack: cause?.stack ? scrub(cause.stack) : null,
      }
    }
  }
} catch (error) {
  const outer = error instanceof Error ? error : new Error(String(error))
  result.setupFailure = {
    class: error instanceof ProductError ? 'product' : error instanceof HarnessError ? 'harness' : 'uncertain',
    kind: error instanceof ProductError || error instanceof HarnessError ? error.kind : outer.name,
    message: scrub(outer.message),
  }
} finally {
  process.env.SEED_DEFAULT_PASSWORD = staffPassword
  save()
  if (context) await closeContext(context)
  if (browser) await browser.close()
  rmSync(resolve(runDir, 'auth'), { recursive: true, force: true })
}

process.stdout.write(`${JSON.stringify({ date: result.date, stateAwareSkip: result.stateAwareSkip, attempt: result.attempt ?? result.setupFailure })}\n`)
