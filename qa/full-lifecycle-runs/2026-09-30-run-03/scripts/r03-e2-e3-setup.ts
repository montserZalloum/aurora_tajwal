import { readFile, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'
import { e2, e3 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const privateDir = '/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('E-2/E-3 setup refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = (await readFile(`${privateDir}/qa-user-password`, 'utf8')).trim()

const identityLinks = JSON.parse(await readFile(`${privateDir}/e7-identity-links.json`, 'utf8')) as Array<{ alias: string; personId: string; jobNumber: string | null; status: string }>
const monthlyAmounts: Record<string, string> = {
  'QA-E01': '763.00',
  'QA-E02': '1010.00',
  'QA-E03': '1391.10',
  'QA-E04': '1194.20',
}
const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: 'QA-R03-ONBOARD-APP' })
try {
  const hr = await loginAs(hrContext, 'QA-R03-ONBOARD-APP', config)
  const results: Array<{ alias: string; ssEnrollment: string; disbursement: string; contract: string; attendanceType: string; payRate: string; payRateKind: string; allowanceCount: number }> = []

  for (const link of identityLinks) {
    if (link.status !== 'approved' || !link.jobNumber) throw new Error(`E-7 did not approve ${link.alias}`)
    const amount = monthlyAmounts[link.alias]
    if (!amount) throw new Error(`Missing source monthly amount for ${link.alias}`)

    const enrollment = await e2.setSsEnrolment(hr, {
      person: link.alias,
      personId: link.personId,
      enrolled: true,
      enrolledFrom: '2026-01-01',
      registeredWage: amount,
      ssNumber: `QA-SS-R03-${link.alias.slice(-3)}`,
      reason: 'Run 03 QA assumption for Shifts comparison; DD-7 remains unresolved.',
    }, { config, evidence: 'shot', evidenceKey: `B-e2-ss-${link.alias}` })
    if (enrollment.status < 200 || enrollment.status >= 300) throw new Error(`E-2 SS enrollment failed for ${link.alias}`)
    const existingDisbursement = JSON.parse(readonlyQuery(
      `SELECT COALESCE(json_agg(to_jsonb(dp)), '[]'::json) FROM person_disbursement_profile dp WHERE dp.person_id='${link.personId}'`,
      { name: `e2-r03-disbursement-precheck-${link.alias}`, config },
    ).result.trim()) as Array<Record<string, unknown>>
    if (existingDisbursement.length === 0) {
      const disbursement = await e2.setDisbursement(hr, {
        person: link.alias,
        personId: link.personId,
        channel: 'cash',
        validFrom: '2026-01-01',
      }, { config, evidence: 'shot', evidenceKey: `B-e2-cash-${link.alias}` })
      if (disbursement.status < 200 || disbursement.status >= 300) throw new Error(`E-2 cash disbursement failed for ${link.alias}`)
    } else if (existingDisbursement.length !== 1 || existingDisbursement[0]!.channel !== 'cash' || String(existingDisbursement[0]!.valid_from).slice(0, 10) !== '2026-01-01') {
      throw new Error(`E-2 saved disbursement does not match the QA cash assumption for ${link.alias}`)
    }

    const existing = JSON.parse(readonlyQuery(
      `SELECT COALESCE(json_agg(to_jsonb(ec)), '[]'::json) FROM employment_contract ec WHERE ec.person_id='${link.personId}'`,
      { name: `e3-r03-existing-${link.alias}`, config },
    ).result.trim()) as Array<Record<string, unknown>>
    if (existing.length > 1) throw new Error(`Unexpected multiple contracts already exist for ${link.alias}`)
    if (existing.length === 0) {
      const created = await e3.createContract(hr, {
        person: link.alias,
        personId: link.personId,
        site: 'QA Phosphate R03 Site',
        department: 'QA Phosphate R03 Operations',
        jobTitle: 'QA Shift Attendant',
        attendanceType: 'شفتات',
        payRate: amount,
        effectiveFrom: '2026-01-01',
        isPrimary: true,
      }, { config, evidence: 'shot', evidenceKey: `B-e3-contract-${link.alias}` })
      if (created.status < 200 || created.status >= 300) throw new Error(`E-3 contract create failed for ${link.alias}`)
    }
    const contracts = JSON.parse(readonlyQuery(
      `SELECT COALESCE(json_agg(to_jsonb(ec)), '[]'::json) FROM employment_contract ec WHERE ec.person_id='${link.personId}'`,
      { name: `e3-r03-contract-readback-${link.alias}`, config },
    ).result.trim()) as Array<Record<string, unknown>>
    if (contracts.length !== 1) throw new Error(`Expected one E-3 contract for ${link.alias}, found ${contracts.length}`)
    const contract = contracts[0]!
    if (contract.attendance_type !== 'شفتات' || Number(contract.pay_rate) !== Number(amount) || contract.pay_rate_kind !== 'monthly' || String(contract.effective_from).slice(0, 10) !== '2026-01-01' || contract.is_primary !== true) {
      throw new Error(`E-3 saved values do not match E2E-006/source monthly amount for ${link.alias}`)
    }
    const allowances = Number(readonlyQuery(
      `SELECT count(*) FROM contract_allowance WHERE employment_contract_id='${String(contract.id)}'`,
      { name: `e3-r03-allowance-readback-${link.alias}`, config },
    ).result.trim())
    if (allowances !== 0) throw new Error(`Source has no allowance; found ${allowances} rows for ${link.alias}`)
    results.push({ alias: link.alias, ssEnrollment: 'QA-only enrolled=true from 2026-01-01; registered wage=source monthly amount; DD-7 assumption', disbursement: 'QA-only cash from 2026-01-01', contract: 'one primary Shifts contract from 2026-01-01', attendanceType: 'شفتات', payRate: amount, payRateKind: 'monthly (locked by Shifts E2E-006 rule)', allowanceCount: 0 })
    process.stdout.write(`E-2/E-3 VERIFIED ${link.alias} monthly=${amount} JOD SS=QA-assumption cash=QA-assumption\n`)
  }

  await writeFile(`${runDir}/data/e2-e3-setup.json`, `${JSON.stringify({ businessWrites: 'E-2 and E-3 @tajwal/e2e/actions only', employees: results, E2E006: 'Shifts contract rate stored as monthly salary', DD7: 'registered wage equals monthly source salary for setup; payroll comparison remains before tax and conditional on the documented Shifts SS assumption' }, null, 2)}\n`)
} finally {
  await closeContext(hrContext)
  await browser.close()
}
