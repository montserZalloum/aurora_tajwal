import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { loginAs } from '../auth.js'
import { HarnessError } from '../errors.js'
import { readonlyQuery } from '../sql.js'
import { settlePerson } from './p12.js'

/** Lane-fixture smoke: the first real cohort assembly is immediately settled on the same P-12 page. */
export async function runP12AssemblySmoke() {
  const config = loadConfig()
  if (!config.expectedDb?.startsWith('tajwal_qa_')) {
    throw new HarnessError('CONFIGURATION', 'P-12 assembly smoke requires a guarded tajwal_qa_* database.')
  }
  const required = (name: string) => {
    const value = process.env[name]?.trim()
    if (!value) throw new HarnessError('CONFIGURATION', `Set ${name} for the P-12 assembly smoke.`)
    return value
  }
  const person = required('TAJWAL_E2E_P12_PERSON')
  const alias = required('TAJWAL_E2E_P12_ALIAS')
  const month = required('TAJWAL_E2E_P12_MONTH')
  const expectedRows = Number(required('TAJWAL_E2E_P12_EXPECTED_ROWS'))
  const maker = process.env.TAJWAL_E2E_P12_MAKER?.trim() || 'U-104'
  if (!/^E\d{2}$/.test(alias) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !Number.isSafeInteger(expectedRows) || expectedRows < 1) {
    throw new HarnessError('CONFIGURATION', 'P-12 smoke requires a cohort alias, yyyy-MM period, and positive expected row count.')
  }

  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: maker })
  try {
    const page = await loginAs(context, maker, config)
    const outcome = await settlePerson(page, { person, month }, {
      config,
      evidence: 'shot',
      evidenceKey: `gx-b1-p12-settlement-${alias}`,
    })
    const assembly = outcome.assembly
    const settlement = outcome.settlement

    const escapedPerson = person.replaceAll("'", "''")
    const escapedMonth = month.replaceAll("'", "''")
    const readbackRaw = readonlyQuery(`
      WITH person_matches AS (
        SELECT p.id
          FROM person p
         WHERE p.status <> 'archived'
           AND p.merged_into_person_id IS NULL
           AND (p.name_ar ILIKE '%' || '${escapedPerson}' || '%'
             OR p.name_en ILIKE '%' || '${escapedPerson}' || '%'
             OR p.master_job_number LIKE '${escapedPerson}%')
      ), latest_frozen_runs AS (
        SELECT DISTINCT ON (r.accounting_period_id) r.id, r.accounting_period_id, r.sequence
          FROM payroll_run r
          JOIN accounting_period ap ON ap.id = r.accounting_period_id
         WHERE ap.year_month = '${escapedMonth}'
           AND r.version_kind = 'payment'
           AND r.status = 'frozen'
         ORDER BY r.accounting_period_id, r.sequence DESC
      ), expected_slips AS (
        SELECT p.id
          FROM payslip p
          JOIN payroll_run r ON r.id = p.payroll_run_id
          JOIN latest_frozen_runs lfr ON lfr.id = r.id
         WHERE p.person_id IN (SELECT id FROM person_matches)
           AND p.period_ref = '${escapedMonth}'
           AND p.status IN ('computed', 'approved', 'settled')
      ), live_settlements AS (
        SELECT s.*
          FROM settlement s
         WHERE s.person_id IN (SELECT id FROM person_matches)
           AND s.period_ref = '${escapedMonth}'
           AND s.status <> 'superseded'
      )
      SELECT json_build_object(
        'personMatches', (SELECT count(*)::int FROM person_matches),
        'latestFrozenRuns', (SELECT count(*)::int FROM latest_frozen_runs),
        'expectedSlipCount', (SELECT count(*)::int FROM expected_slips),
        'settlementRows', (SELECT count(*)::int FROM live_settlements),
        'settledRows', (SELECT count(*)::int FROM live_settlements WHERE status = 'settled'),
        'settlementStatus', (SELECT status FROM live_settlements LIMIT 1),
        'settlementSlipCount', (SELECT cardinality(payslip_ids)::int FROM live_settlements LIMIT 1),
        'slipSetMatches', COALESCE((
          SELECT cardinality(s.payslip_ids) = (SELECT count(*) FROM expected_slips)
             AND NOT EXISTS (SELECT id FROM expected_slips EXCEPT SELECT unnest(s.payslip_ids))
             AND NOT EXISTS (SELECT unnest(s.payslip_ids) EXCEPT SELECT id FROM expected_slips)
            FROM live_settlements s
           WHERE s.status = 'settled'
           LIMIT 1
        ), false),
        'instructionRows', (
          SELECT count(*)::int
            FROM payment_instruction pi
            JOIN live_settlements s ON s.id = pi.settlement_id
        ),
        'uniqueInstructionSettlements', (
          SELECT count(DISTINCT pi.settlement_id)::int
            FROM payment_instruction pi
            JOIN live_settlements s ON s.id = pi.settlement_id
        )
      )::text`, { name: `p12-${alias}-settlement-readback`, config }).result.trim()
    if (!readbackRaw) throw new HarnessError('AUTOMATION', 'P-12 settlement SQL readback returned no aggregate result.')
    const readback = JSON.parse(readbackRaw) as {
      personMatches: number
      latestFrozenRuns: number
      expectedSlipCount: number
      settlementRows: number
      settledRows: number
      settlementStatus: string | null
      settlementSlipCount: number | null
      slipSetMatches: boolean
      instructionRows: number
      uniqueInstructionSettlements: number
    }

    const result = {
      alias,
      month,
      assembly: {
        httpStatus: assembly.httpStatus,
        settlementStatus: assembly.settlementStatus,
        payslipRows: assembly.payslipRows,
        apiClickToResponseMs: Math.round(assembly.apiClickToResponseMs * 100) / 100,
        fullActionMs: Math.round(assembly.fullActionMs * 100) / 100,
      },
      settlement: {
        httpStatus: settlement.httpStatus,
        status: settlement.settlementStatus,
        paymentInstructionCreated: settlement.paymentInstructionCreated,
        apiClickToResponseMs: Math.round(settlement.apiClickToResponseMs * 100) / 100,
      },
      sqlReadback: readback,
    }
    const checks = {
      assemblyAccepted: assembly.httpStatus >= 200 && assembly.httpStatus < 300,
      assemblyStatusAssembled: assembly.settlementStatus === 'assembled',
      assemblyRowsMatchFixture: assembly.payslipRows === expectedRows,
      settlementAccepted: settlement.httpStatus >= 200 && settlement.httpStatus < 300,
      settlementStatusSettled: settlement.settlementStatus === 'settled',
      paymentInstructionCreated: settlement.paymentInstructionCreated,
      onePersonMatch: readback.personMatches === 1,
      frozenPaymentRunPresent: readback.latestFrozenRuns > 0,
      expectedSlipRowsMatchFixture: readback.expectedSlipCount === expectedRows,
      oneLiveSettlement: readback.settlementRows === 1 && readback.settledRows === 1 && readback.settlementStatus === 'settled',
      settlementSlipSetMatchesLatestFrozenRun: readback.slipSetMatches && readback.settlementSlipCount === expectedRows,
      onePaymentInstruction: readback.instructionRows === 1 && readback.uniqueInstructionSettlements === 1,
    }
    mkdirSync(path.join(config.runDir, 'data'), { recursive: true })
    writeFileSync(path.join(config.runDir, 'data', 'gx-b1-p12-assembly-smoke.json'), `${JSON.stringify({ ...result, checks }, null, 2)}\n`, { mode: 0o600 })
    const failedChecks = Object.entries(checks).filter(([, pass]) => !pass).map(([name]) => name)
    if (failedChecks.length) throw new HarnessError('AUTOMATION', `P-12 smoke checks failed: ${failedChecks.join(', ')}.`)
    process.stdout.write(`PASS p12-assembly ${JSON.stringify(result)}\n`)
    return result
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

if (process.argv[1]?.endsWith('/smoke-p12-assembly.ts')) await runP12AssemblySmoke()
