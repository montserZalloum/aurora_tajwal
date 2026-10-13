import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { launchBrowser, createContext, closeContext } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { runBilling } from '../../../../../../../tools/e2e/actions/b1.js'
import { readRunReadiness } from '../../../../../../../tools/e2e/actions/p12.js'
import { readDailySheetGridCell } from '../../../../../../../tools/e2e/actions/t2.js'
import { listQueueByKind } from '../../../../../../../tools/e2e/actions/t7.js'
import { commercialContractLabel } from '../../../../../../../app/src/lib/commercial-contract-label.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b1') throw new Error('Independent probes require the guarded QB1 clone.')
const runDir = config.runDir
const org = JSON.parse(readFileSync(path.join(runDir, 'data/qa-org.json'), 'utf8')) as { siteId: string }
const quote = (value: string) => value.replaceAll("'", "''")
const writeJson = (name: string, value: unknown) => {
  mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(runDir, 'data', name), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}

function safeProductError(error: ProductError) {
  const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
  const nested = payload.error && typeof payload.error === 'object' ? payload.error as Record<string, unknown> : {}
  const details = payload.details && typeof payload.details === 'object' ? payload.details as Record<string, unknown> : {}
  return {
    errorClass: error.kind,
    httpStatus: error.status ?? null,
    code: typeof payload.code === 'string' ? payload.code : typeof nested.code === 'string' ? nested.code : null,
    retryable: payload.retryable === true || nested.retryable === true || error.status === 503,
    details: Object.fromEntries(Object.entries(details).filter(([key, value]) =>
      /^(count|records|approval_incomplete|classification_missing|held|no_rate|missing|stale|halted|unassessed|rows)$/.test(key)
      && (typeof value === 'number' || typeof value === 'boolean' || value === null),
    )),
  }
}

const contractsRaw = readonlyQuery(`
  SELECT json_build_object(
    'clientName', cl.name_ar,
    'contracts', COALESCE(json_agg(json_build_object(
      'id', cc.id,
      'client_id', cc.client_id,
      'contract_number', cc.contract_number,
      'valid_from', to_char(cc.valid_from, 'YYYY-MM-DD'),
      'valid_to', CASE WHEN cc.valid_to IS NULL THEN NULL ELSE to_char(cc.valid_to, 'YYYY-MM-DD') END,
      'status', cc.status
    ) ORDER BY cc.valid_from, cc.id) FILTER (WHERE cc.id IS NOT NULL), '[]'::json)
  )::text
    FROM site s
    JOIN client cl ON cl.id = s.client_id
    LEFT JOIN commercial_contract cc
      ON cc.client_id = cl.id
     AND cc.legal_entity_id = s.legal_entity_id
     AND cc.valid_from <= DATE '2026-07-31'
     AND (cc.valid_to IS NULL OR cc.valid_to >= DATE '2026-07-01')
   WHERE s.id = '${quote(org.siteId)}'
   GROUP BY cl.name_ar`, { name: 'gx-b1-phosphate-july-contract-labels', config }).result.trim()
const contractScope = contractsRaw ? JSON.parse(contractsRaw) as {
  clientName: string
  contracts: Array<{ id: string; client_id: string; contract_number: string | null; valid_from: string; valid_to: string | null; status: string }>
} : null

const preflightRaw = readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'julyPayrollRuns', count(DISTINCT r.id)::int,
    'julyPayrollSlips', count(DISTINCT ps.id)::int,
    'julySettlements', (SELECT count(*)::int FROM settlement WHERE period_ref = '2026-07' AND status <> 'superseded'),
    'julyPaymentInstructions', (SELECT count(*)::int FROM payment_instruction pi JOIN settlement s ON s.id = pi.settlement_id WHERE s.period_ref = '2026-07')
  )::text
    FROM payroll_run r
    JOIN accounting_period ap ON ap.id = r.accounting_period_id AND ap.year_month = '2026-07'
    LEFT JOIN payslip ps ON ps.payroll_run_id = r.id`, { name: 'gx-b1-pre-independent-run-state', config }).result.trim()
const preflight = JSON.parse(preflightRaw) as Record<string, unknown>

const results: Record<string, unknown> = { database: config.expectedDb, preflight, probes: {} }
const probes = results.probes as Record<string, unknown>

// B-1 is the only requested independent downstream start. Use the actual visible contract label
// and the shared business action; keep identifiers out of the artifact.
const targetContracts = (contractScope?.contracts ?? []).filter((row) =>
  row.valid_from <= '2026-07-31' && (row.valid_to === null || row.valid_to >= '2026-07-01'),
)
if (!contractScope || targetContracts.length === 0) {
  probes.billing = { outcome: 'BLOCKED', class: 'environment-setup', reason: 'No Phosphate commercial contract covered July in the guarded database.' }
} else {
  const chosen = [...targetContracts].sort((a, b) => b.valid_from.localeCompare(a.valid_from))[0]!
  const contractLabel = commercialContractLabel(chosen, contractScope.clientName, targetContracts)
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-104' })
  try {
    const page = await loginAs(context, 'U-104', config)
    try {
      const run = await runBilling(page, { contract: contractLabel, period: '2026-07' }, {
        config, evidence: 'shot', evidenceKey: 'gx-b1-billing-july-start',
      })
      const response = run.response && typeof run.response === 'object' ? run.response as Record<string, unknown> : {}
      const readbackRaw = readonlyQuery(`
        WITH latest AS (
          SELECT id, status, counts
            FROM billing_run
           WHERE scope_kind = 'commercial_contract'
             AND scope_ref = '${quote(chosen.id)}'
             AND period = '2026-07'
           ORDER BY started_at DESC, id DESC
           LIMIT 1
        ), lines AS (
          SELECT bl.*
            FROM billing_line bl
            JOIN latest l ON l.id = bl.run_id
           WHERE bl.status <> 'void'
        )
        SELECT json_build_object(
          'billingRunRows', (SELECT count(*)::int FROM latest),
          'runStatus', (SELECT status FROM latest),
          'counts', (SELECT counts FROM latest),
          'lineRows', (SELECT count(*)::int FROM lines),
          'attendanceLineRows', (SELECT count(*)::int FROM lines WHERE source_kind = 'attendance'),
          'attendanceLinesWithApprovalBasis', (SELECT count(*)::int FROM lines WHERE source_kind = 'attendance' AND approval_instance_id IS NOT NULL AND approved_fingerprint IS NOT NULL),
          'attendanceLinesMissingApprovalBasis', (SELECT count(*)::int FROM lines WHERE source_kind = 'attendance' AND (approval_instance_id IS NULL OR approved_fingerprint IS NULL))
        )::text`, { name: 'gx-b1-billing-july-approved-input-readback', config }).result.trim()
      const scopePath = path.join(runDir, 'data/gx-b1-billing-scope-readback.json')
      const scopeReadback = existsSync(scopePath) ? JSON.parse(readFileSync(scopePath, 'utf8')) : null
      const readback = readbackRaw ? JSON.parse(readbackRaw) : null
      const completedEmptyRun = Boolean(readback && readback.attendanceLineRows === 0 && readback.lineRows === 0)
      probes.billing = {
        outcome: completedEmptyRun ? 'completed-empty-run' : 'completed',
        class: completedEmptyRun ? 'BLOCKED' : 'PASS',
        ...(completedEmptyRun ? {
          blockingClass: 'environment-setup',
          reason: 'The selected PHOSPHATE-2026 commercial contract has zero cohort work-package links and zero attendance candidates, so the completed run cannot demonstrate approved-only pricing.',
        } : {}),
        actor: 'U-104 / billing',
        contractScope: 'Phosphate July active contract selected in B-1',
        period: '2026-07',
        httpStatus: 200,
        apiStatus: typeof response.status === 'string' ? response.status : null,
        approvalIncomplete: run.approval_incomplete,
        visibleSummaryPresent: Boolean(run.summary),
        readback,
        scopeReadback: scopeReadback ? {
          selectedCommercialContract: scopeReadback.selectedCommercialContract,
          cohortContracts: scopeReadback.cohort?.length ?? null,
          linkedCohortContracts: scopeReadback.cohort?.filter((row: { contractsLinkedToSelectedCommercialContract?: number }) => row.contractsLinkedToSelectedCommercialContract).length ?? null,
          cohortAttendanceCandidates: scopeReadback.cohort?.reduce((sum: number, row: { selectedContractCandidates?: number }) => sum + (row.selectedContractCandidates ?? 0), 0) ?? null,
        } : null,
        approvalBasisCheck: completedEmptyRun
          ? { outcome: 'not-demonstrated', reason: 'There are zero attendance lines; zero missing approval fields is vacuous.' }
          : { outcome: 'line-readback-required', basis: 'Every priced attendance line must carry approval instance and fingerprint.' },
        completedEmptyRunSubproof: completedEmptyRun ? {
          outcome: 'PASS', httpStatus: 200, runStatus: readback.runStatus,
          recordCount: readback.counts?.records ?? null, lineRows: readback.lineRows,
        } : null,
      }
    } catch (error) {
      if (!(error instanceof ProductError)) throw error
      probes.billing = {
        outcome: 'refused',
        class: 'BLOCKED',
        actor: 'U-104 / billing',
        contractScope: 'Phosphate July active contract selected in B-1',
        period: '2026-07',
        expected: 'A billing run uses only completed/approved daily sheets and identifies incomplete approval input clearly.',
        actual: safeProductError(error),
      }
    }
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

// Read P-12's current freeze/assembly gates only; the missing payroll run prevents an assembly.
{
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-104' })
  try {
    const page = await loginAs(context, 'U-104', config)
    const readiness = await readRunReadiness(page, { person: 'E40', month: '2026-07' }, {
      config, evidence: 'shot', evidenceKey: 'gx-b1-p12-july-readiness-blocked',
    })
    probes.p12Readiness = {
      actor: 'U-104 / payroll',
      alias: 'E40',
      period: '2026-07',
      readinessVisible: readiness.readinessVisible,
      assemblyEnabled: readiness.assembleEnabled,
      settlementEnabled: readiness.settleEnabled,
      readinessText: readiness.readinessText,
      noSettlementMutation: true,
    }
  } catch (error) {
    probes.p12Readiness = { outcome: 'BLOCKED', class: 'harness', error: error instanceof Error ? error.name : 'unknown' }
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

// Preserve the representative T-2 typed-vs-device visible cell from the source ruling (PD-697/712).
{
  const scopeRaw = readonlyQuery(`
    SELECT json_build_object('site', s.name_ar, 'department', d.name_ar)::text
      FROM person p
      JOIN employment_contract ec ON ec.person_id = p.id
      JOIN site s ON s.id = ec.site_id
      JOIN department d ON d.id = ec.department_id
     WHERE p.name_ar = 'موظف اختبار E12'
       AND ec.effective_from <= DATE '2026-07-29'
       AND (ec.effective_to IS NULL OR ec.effective_to > DATE '2026-07-29')
     ORDER BY ec.effective_from DESC
     LIMIT 1`, { name: 'gx-b1-e12-t2-scope', config }).result.trim()
  const scope = scopeRaw ? JSON.parse(scopeRaw) as { site: string; department: string } : null
  if (!scope) {
    probes.typedPunchExample = { outcome: 'BLOCKED', class: 'environment-setup', alias: 'E12', date: '2026-07-29', reason: 'No effective July 29 employment scope.' }
  } else {
    const browser = await launchBrowser(config)
    const context = await createContext(browser, { config, userId: 'U-140' })
    try {
      const page = await loginAs(context, 'U-140', config)
      const cell = await readDailySheetGridCell(page, {
        date: '2026-07-29', site: scope.site, department: scope.department, worker: 'موظف اختبار E12',
      }, { config, evidence: 'none' })
      const asAmman = (value: string) => {
        const instant = new Date(value)
        return Number.isNaN(instant.valueOf())
          ? value.match(/T(\d{2}:\d{2})/)?.[1] ?? value
          : new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Amman', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(instant)
      }
      probes.typedPunchExample = {
        actor: 'U-140 / project manager', alias: 'E12', date: cell.date,
        recordPresent: cell.recordPresent, segmentCount: cell.segmentCount,
        segments: cell.segments.map((segment) => ({
          in: asAmman(String(segment.in_at ?? '')),
          out: asAmman(String(segment.out_at ?? '')),
          origin: segment.origin,
        })),
        interpretation: 'Device segment is preserved separately from the supervisor-typed interval; compare payroll against exact punch-derived seconds and retain F-11 as client input.',
      }
    } catch (error) {
      probes.typedPunchExample = {
        outcome: 'BLOCKED',
        class: error instanceof HarnessError ? 'harness' : error instanceof ProductError ? 'product' : 'uncertain',
        alias: 'E12', date: '2026-07-29', error: error instanceof Error ? error.name : 'unknown',
      }
    } finally {
      await closeContext(context)
      await browser.close()
    }
  }
}

// Read the visible unresolved-punch queue; output only aliases and counts, never queue names or ids.
{
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-140' })
  try {
    const page = await loginAs(context, 'U-140', config)
    const queue = await listQueueByKind(page, { kind: 'unpaired_punch' }, {
      config, evidence: 'shot', evidenceKey: 'gx-b1-t7-unpaired-punch-disposition' })
    const aliases = [...new Set(queue.rows.map((row) => {
      const label = String(row.person_name_ar ?? row.subject ?? '')
      return label.match(/E\d{2}/)?.[0] ?? null
    }).filter((value): value is string => value !== null))].sort()
    probes.unpairedPunchQueue = {
      actor: 'U-140 / project manager', kind: 'unpaired_punch',
      visibleRows: queue.rows.length, aliases, siteFiltered: false,
      limitation: 'Queue is the live visible product read; the Stage-A snapshot manifest separately records fixture-discarded punch aliases and their disposition reason.',
    }
  } catch (error) {
    probes.unpairedPunchQueue = { outcome: 'BLOCKED', class: 'uncertain', kind: 'unpaired_punch', error: error instanceof Error ? error.name : 'unknown' }
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

const finished = { ...results, capturedAt: new Date().toISOString() }
writeJson('gx-b1-independent-probes.json', finished)
process.stdout.write(`${JSON.stringify(finished)}\n`)
