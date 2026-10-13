import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { loginAs } from '../auth.js'
import { HarnessError } from '../errors.js'
import { readonlyQuery } from '../sql.js'
import { probeDirectConcurrentStarts } from './p2.js'

/** G-27 lane smoke: exactly two same-owner starts, with independent idempotency keys. */
export async function runP2ConcurrentStartsSmoke() {
  const config = loadConfig()
  if (!config.expectedDb?.startsWith('tajwal_qa_')) {
    throw new HarnessError('CONFIGURATION', 'P-2 concurrency smoke requires a guarded tajwal_qa_* database.')
  }
  const required = (name: string) => {
    const value = process.env[name]?.trim()
    if (!value) throw new HarnessError('CONFIGURATION', `Set ${name} for the P-2 concurrent-start smoke.`)
    return value
  }
  const alias = required('TAJWAL_E2E_P2_ALIAS')
  const scope = required('TAJWAL_E2E_P2_SCOPE')
  const month = required('TAJWAL_E2E_P2_MONTH')
  const rawKind = process.env.TAJWAL_E2E_P2_VERSION_KIND?.trim() || 'audit'
  const owner = process.env.TAJWAL_E2E_P2_OWNER?.trim() || 'U-104'
  if (!/^E\d{2}$/.test(alias) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !['audit', 'post_audit', 'payment'].includes(rawKind)) {
    throw new HarnessError('CONFIGURATION', 'P-2 concurrency smoke requires a cohort alias, yyyy-MM period, and offered version kind.')
  }
  const versionKind = rawKind as 'audit' | 'post_audit' | 'payment'

  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: owner })
  try {
    const page = await loginAs(context, owner, config)
    const outcome = await probeDirectConcurrentStarts(page, { month, scope, versionKind }, {
      config,
      evidence: 'shot',
      evidenceKey: `gx-b1-p2-concurrent-starts-${alias}`,
    })

    const startedIds = outcome.attempts.flatMap((attempt) => attempt.runId ? [attempt.runId] : [])
    if (startedIds.some((id) => !/^[0-9A-HJKMNP-TV-Z]{26}$/i.test(id))) {
      throw new HarnessError('AUTOMATION', 'P-2 concurrent-start response included an invalid run reference.')
    }
    const idArray = startedIds.length
      ? `ARRAY[${startedIds.map((id) => `'${id.replaceAll("'", "''")}'`).join(',')}]::text[]`
      : 'ARRAY[]::text[]'
    const escapedMonth = month.replaceAll("'", "''")
    const readbackRaw = readonlyQuery(`
      WITH selected_runs AS (
        SELECT r.*, ap.year_month AS period_month, ap.department_id
          FROM payroll_run r
          LEFT JOIN accounting_period ap ON ap.id = r.accounting_period_id
         WHERE r.id = ANY(${idArray})
      ), selected_slips AS (
        SELECT p.* FROM payslip p JOIN selected_runs r ON r.id = p.payroll_run_id
      ), selected_lines AS (
        SELECT pl.* FROM payslip_line pl JOIN selected_slips p ON p.id = pl.payslip_id
      ), duplicate_contract_slips AS (
        SELECT payroll_run_id, employment_contract_id
          FROM selected_slips
         GROUP BY payroll_run_id, employment_contract_id
        HAVING count(*) > 1
      ), duplicate_attendance_posts AS (
        SELECT attendance_record_id
          FROM selected_lines
         WHERE attendance_record_id IS NOT NULL AND payable = true
         GROUP BY attendance_record_id
        HAVING count(*) > 1
      ), duplicate_line_sequences AS (
        SELECT payslip_id, sequence FROM selected_lines
         GROUP BY payslip_id, sequence HAVING count(*) > 1
      ), selected_advance_owners AS (
        SELECT d.person_id, d.year_month, d.line_type, d.payroll_run_id
          FROM person_month_deduction d
          JOIN selected_runs r ON r.id = d.payroll_run_id
         WHERE d.year_month = '${escapedMonth}' AND d.line_type = 'advance_repayment'
      ), selected_advance_installments AS (
        SELECT ai.advance_id, ai.sequence
          FROM advance_installment ai
          JOIN selected_lines pl ON pl.id = ai.posted_payslip_line_id
         WHERE pl.line_type = 'advance_repayment'
      ), duplicate_advance_owners AS (
        SELECT person_id, year_month, line_type
          FROM selected_advance_owners
         GROUP BY person_id, year_month, line_type
        HAVING count(*) > 1
      ), duplicate_advance_installment_posts AS (
        SELECT advance_id, sequence FROM selected_advance_installments
         GROUP BY advance_id, sequence HAVING count(*) > 1
      )
      SELECT json_build_object(
        'database', current_database(),
        'acceptedRunRows', (SELECT count(*)::int FROM selected_runs),
        'sameMonthRunRows', (SELECT count(*)::int FROM selected_runs WHERE trim(period_month::text) = '${escapedMonth}'),
        'distinctDepartments', (SELECT count(DISTINCT department_id)::int FROM selected_runs),
        'distinctSequences', (SELECT count(DISTINCT sequence)::int FROM selected_runs),
        'runStatuses', COALESCE((SELECT json_agg(status ORDER BY sequence) FROM selected_runs), '[]'::json),
        'slipRows', (SELECT count(*)::int FROM selected_slips),
        'duplicateContractSlips', (SELECT count(*)::int FROM duplicate_contract_slips),
        'lineRows', (SELECT count(*)::int FROM selected_lines),
        'duplicatePayableAttendancePosts', (SELECT count(*)::int FROM duplicate_attendance_posts),
        'duplicateSlipLineSequences', (SELECT count(*)::int FROM duplicate_line_sequences),
        'advanceRepaymentLines', (SELECT count(*)::int FROM selected_lines WHERE line_type = 'advance_repayment'),
        'advanceOwnerRows', (SELECT count(*)::int FROM selected_advance_owners),
        'duplicateAdvanceOwnerGroups', (SELECT count(*)::int FROM duplicate_advance_owners),
        'advanceInstallmentOwnerRows', (SELECT count(*)::int FROM selected_advance_installments),
        'duplicateAdvanceInstallmentPosts', (SELECT count(*)::int FROM duplicate_advance_installment_posts)
      )::text`, { name: `p2-${alias}-concurrent-starts-readback`, config }).result.trim()
    if (!readbackRaw) throw new HarnessError('AUTOMATION', 'P-2 concurrent-start SQL readback returned no aggregate result.')
    const readback = JSON.parse(readbackRaw) as {
      database: string
      acceptedRunRows: number
      sameMonthRunRows: number
      distinctDepartments: number
      distinctSequences: number
      runStatuses: string[]
      slipRows: number
      duplicateContractSlips: number
      lineRows: number
      duplicatePayableAttendancePosts: number
      duplicateSlipLineSequences: number
      advanceRepaymentLines: number
      advanceOwnerRows: number
      duplicateAdvanceOwnerGroups: number
      advanceInstallmentOwnerRows: number
      duplicateAdvanceInstallmentPosts: number
    }
    const accepted = outcome.attempts.filter((attempt) => attempt.httpStatus >= 200 && attempt.httpStatus < 300)
    const refused = outcome.attempts.filter((attempt) => attempt.httpStatus < 200 || attempt.httpStatus >= 300)
    const cleanConcurrencyResponse = refused.every((attempt) =>
      attempt.httpStatus === 409 || (attempt.httpStatus === 503 && attempt.retryable),
    )
    const startsResolved = accepted.length === 2
      ? outcome.attempts.every((attempt) => attempt.sequence !== null && attempt.terminal) &&
        new Set(outcome.attempts.map((attempt) => attempt.sequence)).size === 2
      : refused.length > 0 && cleanConcurrencyResponse && accepted.every((attempt) => attempt.terminal)
    const checks = {
      distinctIdempotencyKeys: outcome.distinctIdempotencyKeys,
      noUnexpectedServerError: outcome.attempts.every((attempt) => attempt.httpStatus > 0 && (attempt.httpStatus < 500 || (attempt.httpStatus === 503 && attempt.retryable))),
      startsResolvedAsDistinctSequencesOrCleanRefusal: startsResolved,
      sqlConnectedToGuardedDatabase: readback.database === config.expectedDb,
      runRowsMatchAcceptedResponses: readback.acceptedRunRows === accepted.length,
      sameDepartmentMonth: accepted.length === 0 || (readback.sameMonthRunRows === accepted.length && readback.distinctDepartments === 1),
      sequenceRowsMatchAcceptedResponses: accepted.length === 0 || readback.distinctSequences === accepted.length,
      noDuplicateContractSlips: readback.duplicateContractSlips === 0,
      noDuplicateAttendanceLinePosts: readback.duplicatePayableAttendancePosts === 0,
      noDuplicateSlipLineSequences: readback.duplicateSlipLineSequences === 0,
      noDuplicateAdvanceOwners: readback.duplicateAdvanceOwnerGroups === 0,
      noDuplicateAdvanceInstallmentPosts: readback.duplicateAdvanceInstallmentPosts === 0,
    }
    const result = {
      alias,
      month,
      scope,
      versionKind,
      outcome: outcome.outcome,
      attempts: outcome.attempts.map(({ httpStatus, errorCode, retryable, sequence, runStatus, terminal, readStatus }) => ({
        httpStatus, errorCode, retryable, sequence, runStatus, terminal, readStatus,
      })),
      readback,
      checks,
    }
    mkdirSync(path.join(config.runDir, 'data'), { recursive: true })
    writeFileSync(path.join(config.runDir, 'data', `gx-b1-p2-concurrent-starts-${alias}.json`), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
    const failedChecks = Object.entries(checks).filter(([, pass]) => !pass).map(([name]) => name)
    if (failedChecks.length) throw new HarnessError('AUTOMATION', `P-2 concurrent-start checks failed: ${failedChecks.join(', ')}.`)
    process.stdout.write(`PASS p2-concurrent-starts ${JSON.stringify(result)}\n`)
    return result
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

if (process.argv[1]?.endsWith('/smoke-p2-concurrent-starts.ts')) await runP2ConcurrentStartsSmoke()
