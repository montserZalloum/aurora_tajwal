import { readFile, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'
import { e2, e3 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04') throw new Error('E-2/E-3 setup refuses a non-R04 database.')
const privateDir = '/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r04'
const identityLinks = JSON.parse(await readFile(`${privateDir}/e7-identity-links.json`, 'utf8')) as Array<{ alias: string; personId: string; jobNumber: string | null; status: string }>
const monthlyAmounts: Record<string, string> = {
  'QA-E01': '763.00',
  'QA-E02': '1010.00',
  'QA-E03': '1391.10',
  'QA-E04': '1194.20',
}

const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: 'U-133' })
try {
  const hr = await loginAs(hrContext, 'U-133', config)
  const results: Array<{ alias: string; ssEnrollment: string; disbursement: string; contract: string; payRate: string; allowanceCount: number }> = []

  for (const link of identityLinks) {
    if (link.status !== 'approved' || !link.jobNumber) throw new Error(`E-7 did not approve ${link.alias}.`)
    const amount = monthlyAmounts[link.alias]
    if (!amount) throw new Error(`Missing source monthly amount for ${link.alias}.`)

    const enrollment = await e2.setSsEnrolment(hr, {
      person: link.alias,
      personId: link.personId,
      enrolled: true,
      enrolledFrom: '2026-01-01',
      registeredWage: amount,
      ssNumber: `QA-SS-R04-${link.alias.slice(-3)}`,
      reason: 'Run 04 QA assumption for the Shifts comparison; source files do not provide registered-wage enrolment evidence.',
    }, { config, evidence: 'shot', evidenceKey: `R04-E2-SS-${link.alias}` })
    if (enrollment.status < 200 || enrollment.status >= 300) throw new Error(`E-2 SS enrollment failed for ${link.alias}.`)

    const disbursementRows = JSON.parse(readonlyQuery(
      `SELECT COALESCE(json_agg(json_build_object('channel',channel,'validFrom',valid_from::text)),'[]'::json)
         FROM person_disbursement_profile WHERE person_id='${link.personId}'`,
      { name: `r04-e2-disbursement-${link.alias}`, config },
    ).result.trim()) as Array<{ channel: string; validFrom: string }>
    if (disbursementRows.length === 0) {
      const disbursement = await e2.setDisbursement(hr, {
        person: link.alias, personId: link.personId, channel: 'cash', validFrom: '2026-01-01',
      }, { config, evidence: 'shot', evidenceKey: `R04-E2-cash-${link.alias}` })
      if (disbursement.status < 200 || disbursement.status >= 300) throw new Error(`E-2 cash disbursement failed for ${link.alias}.`)
    } else if (disbursementRows.length !== 1 || disbursementRows[0]!.channel !== 'cash' || disbursementRows[0]!.validFrom.slice(0, 10) !== '2026-01-01') {
      throw new Error(`E-2 saved disbursement does not match the QA cash assumption for ${link.alias}.`)
    }

    const contractRows = JSON.parse(readonlyQuery(
      `SELECT COALESCE(json_agg(json_build_object('id',id,'attendanceType',attendance_type,'payRate',pay_rate,'payRateKind',pay_rate_kind,'effectiveFrom',effective_from::text,'primary',is_primary)),'[]'::json)
         FROM employment_contract WHERE person_id='${link.personId}'`,
      { name: `r04-e3-contract-precheck-${link.alias}`, config },
    ).result.trim()) as Array<{ id: string; attendanceType: string; payRate: string; payRateKind: string; effectiveFrom: string; primary: boolean }>
    if (contractRows.length > 1) throw new Error(`Unexpected multiple contracts already exist for ${link.alias}.`)
    if (contractRows.length === 0) {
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
      }, { config, evidence: 'shot', evidenceKey: `R04-E3-contract-${link.alias}` })
      if (created.status < 200 || created.status >= 300) throw new Error(`E-3 contract create failed for ${link.alias}.`)
    }

    const saved = JSON.parse(readonlyQuery(
      `SELECT json_build_object('id',ec.id,'attendanceType',ec.attendance_type,'payRate',ec.pay_rate,'payRateKind',ec.pay_rate_kind,'effectiveFrom',ec.effective_from::text,'primary',ec.is_primary,
          'allowances',(SELECT count(*) FROM contract_allowance ca WHERE ca.employment_contract_id=ec.id))::text
         FROM employment_contract ec WHERE ec.person_id='${link.personId}'`,
      { name: `r04-e3-contract-readback-${link.alias}`, config },
    ).result.trim()) as { id: string; attendanceType: string; payRate: string; payRateKind: string; effectiveFrom: string; primary: boolean; allowances: number }
    if (saved.attendanceType !== 'شفتات' || Number(saved.payRate) !== Number(amount) || saved.payRateKind !== 'monthly'
      || saved.effectiveFrom.slice(0, 10) !== '2026-01-01' || saved.primary !== true || saved.allowances !== 0) {
      throw new Error(`E-3 saved values do not match E2E-006/source amount for ${link.alias}: ${JSON.stringify(saved)}`)
    }
    results.push({
      alias: link.alias,
      ssEnrollment: 'QA-only enrolled=true from 2026-01-01; registered wage=source monthly amount',
      disbursement: 'QA-only cash from 2026-01-01',
      contract: 'one primary Shifts contract from 2026-01-01',
      payRate: amount,
      allowanceCount: saved.allowances,
    })
    process.stdout.write(`E-2/E-3 VERIFIED ${link.alias} monthly=${amount} JOD SS=QA-assumption cash=QA-assumption\n`)
  }

  await writeFile(`${config.runDir}/data/e2-e3-setup.json`, `${JSON.stringify({
    database: config.expectedDb,
    businessWrites: 'E-2 and E-3 shared @tajwal/e2e/actions only',
    actor: { login: 'U-133', role: 'hr' },
    employees: results,
    E2E006: 'Shifts contract rate is monthly salary.',
    DD7: 'Registered wage equals source monthly salary as a QA setup assumption; payroll comparisons remain conditional on this SS basis.',
  }, null, 2)}\n`, { mode: 0o600 })
} finally {
  await closeContext(hrContext)
  await browser.close()
}
