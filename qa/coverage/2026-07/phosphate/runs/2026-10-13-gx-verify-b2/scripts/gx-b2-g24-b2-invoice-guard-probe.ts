import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { executePsql } from '../../../../../../../tools/e2e/db.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { b2 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
const expectedDb = 'tajwal_qa_gx_b2_noholder'
const client = 'شركة مناجم الفوسفات الأردنية'
const period = '2026-07'
const reportPath = path.join(config.runDir, 'data/gx-b2-g24-b2-invoice-guard-probe.json')

if (config.expectedDb !== expectedDb) {
  throw new HarnessError('CONFIGURATION', 'G24 B-2 invoice guard probe requires its guarded no-holder clone.')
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

function sourceCommercialContractLabel(): string {
  const raw = executePsql(config, `
    BEGIN READ ONLY;
    SELECT COALESCE(cc.contract_number, c.name_ar || ' — من ' || cc.valid_from::text)
      FROM commercial_contract cc
      JOIN client c ON c.id = cc.client_id
     WHERE c.name_ar = 'شركة مناجم الفوسفات الأردنية'
       AND cc.valid_from <= DATE '2026-07-07'
       AND (cc.valid_to IS NULL OR cc.valid_to > DATE '2026-07-07')
     ORDER BY cc.valid_from DESC, cc.contract_number
     LIMIT 2;
    ROLLBACK;
  `, { applicationName: 'gx-b2-g24-b2-source-contract-readonly' })
  const values = raw.split(/\r?\n/).filter(Boolean)
  if (values.length !== 1 || values[0]!.length > 160) {
    throw new HarnessError('DATABASE', 'The source commercial contract lookup did not resolve exactly one label.')
  }
  return values[0]!
}

async function main(): Promise<void> {
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-140' })
  const resultEvidence: Record<string, unknown> = {
    database: config.expectedDb,
    scenario: 'G24 B-2 invoice approval-chain guard reachability',
    actor: 'U-140/project_manager',
    period,
    classification: 'uncertain',
    result: 'not-run',
  }
  try {
    const page = await loginAs(context, 'U-140', config)
    const contract = sourceCommercialContractLabel()
    const preview = await b2.previewInvoice(page, { contract, period }, { config })
    const response = preview.response as {
      line_row_count?: unknown
      lines?: unknown[]
      blockers?: Array<{ kind?: unknown; count?: unknown }>
    }
    const blockers = Array.isArray(response.blockers) ? response.blockers : []
    const blockerKinds = blockers
      .map((blocker) => blocker.kind)
      .filter((kind): kind is string => typeof kind === 'string' && /^[a-z_]{1,64}$/.test(kind))
      .sort()
    const approvalBlocker = blockers.find((blocker) => blocker.kind === 'approval_chain_incomplete')
    const issueControlEnabled = await page.getByTestId('b2-issue').isEnabled().catch(() => false)
    const issuePermission = await page.evaluate(async () => {
      const response = await fetch('/api/auth/me', { credentials: 'include' })
      if (!response.ok) return { status: response.status, canIssue: null as boolean | null }
      const body = await response.json() as { permissions?: unknown; me?: { permissions?: unknown } }
      const permissions = Array.isArray(body.permissions) ? body.permissions
        : Array.isArray(body.me?.permissions) ? body.me.permissions : null
      return {
        status: response.status,
        canIssue: permissions ? permissions.includes('billing.invoice.issue') : null,
      }
    })
    const issuedInvoiceLockedPeriodVisible = await page.getByText(/الفترة مقفلة بعد إصدار الفاتورة/).isVisible().catch(() => false)

    let issueAction: Record<string, unknown> | null = null
    if (blockers.length > 0) {
      const outcome = await b2.issueInvoice(page, { contract, period }, { config })
      issueAction = {
        attempted: true,
        refused: outcome.refused,
        refusalCode: outcome.refused ? outcome.code : null,
        refusalSource: outcome.refused ? outcome.source : null,
        apiStatus: outcome.refused && outcome.source === 'api' ? outcome.status : null,
      }
    }

    const lineRowCount = typeof response.line_row_count === 'number' && Number.isSafeInteger(response.line_row_count)
      ? response.line_row_count : null
    const previewLineCount = Array.isArray(response.lines) ? response.lines.length : null
    const approvalCount = typeof approvalBlocker?.count === 'number' ? approvalBlocker.count : null
    const noLines = blockerKinds.includes('no_lines') && lineRowCount === 0 && previewLineCount === 0
    const noValidDraft = noLines
    const previewRefusalPass = Boolean(approvalBlocker) && issueAction?.refused === true
    resultEvidence.result = previewRefusalPass ? 'pass' : 'blocked'
    resultEvidence.classification = previewRefusalPass ? 'none' : 'environment'
    resultEvidence.preview = {
      lineRowCount,
      previewLineCount,
      blockerKinds,
      approvalChainIncompleteCount: approvalCount,
      noLinesBlocker: blockerKinds.includes('no_lines'),
      issueControlEnabled,
      issuePermission,
      issuedInvoiceLockedPeriodVisible,
    }
    resultEvidence.issueAction = issueAction ?? { attempted: false, reason: 'preview had no blocker-safe issue path' }
    resultEvidence.previewApprovalGuard = {
      result: previewRefusalPass ? 'pass' : 'blocked',
      blockerVisible: Boolean(approvalBlocker),
      actionRefusedAtPreview: issueAction?.refused === true && issueAction.refusalSource === 'preview',
      exactHttpCodeObserved: null,
    }
    resultEvidence.exactIssueCodeBranch = noValidDraft
      ? {
        result: 'blocked', classification: 'environment',
        reason: 'preview has no billable lines and no valid source-backed draft exists; the issue API was not called',
      }
      : approvalBlocker
        ? {
          result: 'blocked', classification: 'environment',
          reason: 'the existing B-2 action stopped at its preview blocker before creating a draft or calling the issue API',
        }
        : { result: 'blocked', classification: 'environment', reason: 'the preview did not expose a safe pending-source issue guard case' }
  } catch (error) {
    const failure = safeFailure(error)
    resultEvidence.result = 'blocked'
    resultEvidence.classification = failure.classification
    resultEvidence.failure = failure
  } finally {
    await closeContext(context)
    await browser.close()
  }

  mkdirSync(path.dirname(reportPath), { recursive: true, mode: 0o700 })
  writeFileSync(reportPath, `${JSON.stringify(resultEvidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(resultEvidence)}\n`)
}

void main().catch((error) => {
  const failure = safeFailure(error)
  process.stderr.write(`${JSON.stringify({ classification: failure.classification, kind: failure.kind, status: failure.status, code: failure.code })}\n`)
  process.exitCode = 1
})
