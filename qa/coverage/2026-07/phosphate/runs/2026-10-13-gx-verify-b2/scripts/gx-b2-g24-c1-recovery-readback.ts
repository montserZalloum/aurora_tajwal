import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { executePsql } from '../../../../../../../tools/e2e/db.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { c1 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
const expectedDb = 'tajwal_qa_gx_b2_noholder'
const department = 'GX-B2-NOHOLDER-ATTENDANCE'
const date = '2026-07-07'
const reportPath = path.join(config.runDir, 'data/gx-b2-g24-c1-recovery-readback.json')

if (config.expectedDb !== expectedDb) {
  throw new HarnessError('CONFIGURATION', 'G24 C-1 recovery readback requires its guarded no-holder clone.')
}

function safeFailure(error: unknown): { classification: string; kind: string; status: number | null; code: string | null } {
  if (error instanceof ProductError) {
    const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
    return {
      classification: 'product',
      kind: error.kind,
      status: error.status ?? null,
      code: typeof payload.code === 'string' ? payload.code : null,
    }
  }
  if (error instanceof HarnessError) return { classification: 'harness', kind: error.kind, status: null, code: null }
  return { classification: 'uncertain', kind: error instanceof Error ? error.name : 'unknown', status: null, code: null }
}

function syntheticClientLogin(): string {
  const raw = executePsql(config, `
    BEGIN READ ONLY;
    SELECT ua.login
      FROM external_user_link el
      JOIN user_account ua ON ua.id = el.user_account_id
      JOIN client c ON c.id = el.client_id
     WHERE c.name_ar = 'شركة مناجم الفوسفات الأردنية'
       AND el.offboarded_at IS NULL AND ua.status = 'active'
       AND ua.login ~ '^gx-b2-g24-[0-9]+$'
     ORDER BY ua.created_at DESC
     LIMIT 2;
    ROLLBACK;
  `, { applicationName: 'gx-b2-g24-c1-recovery-readonly' })
  const values = raw.split(/\r?\n/).filter(Boolean)
  if (values.length !== 1 || !/^gx-b2-g24-[0-9]+$/.test(values[0]!)) {
    throw new HarnessError('DATABASE', 'The private synthetic representative lookup did not resolve exactly one active account.')
  }
  return values[0]!
}

async function main(): Promise<void> {
  const invitationPassword = process.env.INVITED_USER_PASSWORD ?? ''
  if (invitationPassword.length < 12) throw new HarnessError('CONFIGURATION', 'The private invitation credential is unavailable.')
  const login = syntheticClientLogin()
  const previousPassword = process.env.SEED_DEFAULT_PASSWORD
  process.env.SEED_DEFAULT_PASSWORD = invitationPassword
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: login })
  let phase = 'login'
  const evidence: Record<string, unknown> = {
    database: config.expectedDb,
    scenario: 'G24-4 completed-client readback recovery',
    classification: 'none',
    result: 'not-run',
  }
  try {
    const page = await loginAs(context, login, config, 'external')
    phase = 'read completed sheet before history'
    const before = await c1.readClientSheets(page, { date, department }, { config })
    const summarize = (rows: Array<{ text: string; hasApprove: boolean; hasReject: boolean }>) => {
      const target = rows.find((row) => row.text.includes('07/07/2026'))
      return {
        rowCount: rows.length,
        targetVisible: Boolean(target),
        completedVisible: Boolean(target?.text.includes('مكتمل')),
        approveControl: Boolean(target?.hasApprove),
        returnControl: Boolean(target?.hasReject),
      }
    }
    const beforeSummary = summarize(before.rows)

    phase = 'assert completed in place'
    const completed = await c1.assertCompletedInPlace(page, { date, department }, { config })

    phase = 'read approval history'
    const history = await c1.readHistory(page, { date, department }, { config })

    phase = 'read completed sheet after history'
    const after = await c1.readClientSheets(page, { date, department }, { config })
    const afterSummary = summarize(after.rows)

    const passed = beforeSummary.completedVisible && !beforeSummary.approveControl && !beforeSummary.returnControl
      && completed.completedVisible && completed.sameDocument
      && afterSummary.completedVisible && !afterSummary.approveControl && !afterSummary.returnControl
    evidence.result = passed ? 'pass' : 'fail'
    evidence.reads = {
      beforeHistory: beforeSummary,
      completedInPlace: { completedVisible: completed.completedVisible, sameDocument: completed.sameDocument },
      historyEntryCount: history.entries.length,
      afterHistory: afterSummary,
    }
    if (!passed) evidence.classification = 'product'
  } catch (error) {
    const failure = safeFailure(error)
    evidence.result = 'blocked'
    evidence.classification = failure.classification
    evidence.failure = { phase, ...failure }
  } finally {
    if (previousPassword === undefined) delete process.env.SEED_DEFAULT_PASSWORD
    else process.env.SEED_DEFAULT_PASSWORD = previousPassword
    await closeContext(context)
    await browser.close()
  }

  mkdirSync(path.dirname(reportPath), { recursive: true, mode: 0o700 })
  writeFileSync(reportPath, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
}

void main().catch((error) => {
  const failure = safeFailure(error)
  process.stderr.write(`${JSON.stringify({ classification: failure.classification, kind: failure.kind, status: failure.status, code: failure.code })}\n`)
  process.exitCode = 1
})
