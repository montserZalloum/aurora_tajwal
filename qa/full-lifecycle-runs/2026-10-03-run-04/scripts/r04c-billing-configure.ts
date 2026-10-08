import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { a1, a3, a4, e3 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04c') throw new Error('R04c billing configuration refuses a non-R04c database.')

const client = 'شركة مناجم الفوسفات الأردنية'
const clientCode = 'CL-02'
const commercialContractCode = 'CNT-2025-204'
const priceListCode = 'QA-PHX-R04-PL-01'
const workPackageName = 'QA Phosphate July Work Package R04C'
const commercialEffectiveFrom = '2026-07-01'
const packageValidTo = '2026-08-01'
const cohort = ['QA-E01', 'QA-E02', 'QA-E03', 'QA-E04']

function queryJson<T>(name: string, sql: string): T {
  const raw = readonlyQuery(sql, { name, config }).result.trim()
  if (!raw) throw new Error(`${name} returned no row.`)
  return JSON.parse(raw) as T
}

const before = queryJson<{
  database: string
  priceList: { id: string; status: string; itemCount: number; cells: Array<{ title: string; grade: string; hourClass: string; unitRate: string }> } | null
  targetCommercial: { id: string; validFrom: string; priceListCode: string | null } | null
  workPackage: { id: string; status: string; validFrom: string; validTo: string; commercialContractId: string; priceListCode: string } | null
}>(
  'r04c-billing-config-before',
  `SELECT json_build_object(
    'database',current_database(),
    'priceList',(SELECT json_build_object('id',pl.id,'status',pl.status,
      'itemCount',count(i.id),
      'cells',COALESCE(json_agg(json_build_object('title',jt.code,'grade',g.code,'hourClass',i.hour_class,'unitRate',i.unit_rate) ORDER BY jt.code,g.code,i.hour_class) FILTER (WHERE i.id IS NOT NULL),'[]'::json))
      FROM price_list pl LEFT JOIN price_list_item i ON i.price_list_id=pl.id AND i.archived_at IS NULL
      LEFT JOIN job_title jt ON jt.id=i.billing_title_id LEFT JOIN grade g ON g.id=i.grade_id
      WHERE pl.code='${priceListCode}' GROUP BY pl.id),
    'targetCommercial',(SELECT json_build_object('id',cc.id,'validFrom',cc.valid_from,'priceListCode',pl.code)
      FROM commercial_contract cc JOIN client cl ON cl.id=cc.client_id LEFT JOIN price_list pl ON pl.id=cc.price_list_id
      WHERE cl.code='${clientCode}' AND cc.code='${commercialContractCode}' AND cc.valid_from=DATE '${commercialEffectiveFrom}'),
    'workPackage',(SELECT json_build_object('id',wp.id,'status',wp.status,'validFrom',wp.valid_from,'validTo',wp.valid_to,
      'commercialContractId',wp.commercial_contract_id,'priceListCode',pl.code)
      FROM work_package wp JOIN commercial_contract cc ON cc.id=wp.commercial_contract_id
      LEFT JOIN price_list pl ON pl.id=cc.price_list_id WHERE wp.name='${workPackageName}')
  )::text`,
)
if (before.database !== config.expectedDb) throw new Error(`Connected database mismatch: ${before.database}`)
if (!before.priceList || before.priceList.itemCount < 1) throw new Error(`Expected the seeded A-4 price list with its existing saved cell: ${JSON.stringify(before)}`)
if (before.targetCommercial && before.targetCommercial.priceListCode !== priceListCode) throw new Error(`A-1 July successor already references another price list: ${JSON.stringify(before.targetCommercial)}`)

const browser = await launchBrowser(config)
const admin = await createContext(browser, { config, userId: 'U-152' })
const hr = await createContext(browser, { config, userId: 'U-133' })
try {
  const adminPage = await loginAs(admin, 'U-152', config)
  const actions: Array<Record<string, unknown>> = []

  let activation: number | 'already-active' = 'already-active'
  if (before.priceList.status === 'draft') {
    const result = await a4.activatePriceList(adminPage, { client, contract: commercialContractCode, priceListCode }, {
      config, evidence: 'shot', evidenceKey: 'r04c-a4-price-list-activated',
    })
    activation = result.status
    if (result.status < 200 || result.status >= 300) throw new Error(`A-4 activation returned HTTP ${result.status}.`)
  } else if (before.priceList.status !== 'active') throw new Error(`Unexpected A-4 list status ${before.priceList.status}.`)
  actions.push({ action: 'a4.activatePriceList', actor: 'U-152/admin', code: priceListCode, status: activation })

  if (!before.targetCommercial) {
    const result = await a1.createCommercialContractSuccessor(adminPage, {
      clientCode, contractCode: commercialContractCode, effectiveFrom: commercialEffectiveFrom,
      validTo: '2027-06-30', priceListCode,
    }, { config, evidence: 'shot', evidenceKey: 'r04c-a1-july-successor' })
    if (result.status < 200 || result.status >= 300) throw new Error(`A-1 successor returned HTTP ${result.status}.`)
    actions.push({ action: 'a1.createCommercialContractSuccessor', actor: 'U-152/admin', status: result.status })
  }

  if (!before.workPackage) {
    const result = await a3.createWorkPackage(adminPage, {
      clientCode, commercialContractCode, commercialContractValidFrom: commercialEffectiveFrom,
      name: workPackageName, validFrom: commercialEffectiveFrom, validTo: packageValidTo, status: 'active',
    }, { config, evidence: 'shot', evidenceKey: 'r04c-a3-july-package' })
    if (result.status < 200 || result.status >= 300) throw new Error(`A-3 work-package create returned HTTP ${result.status}.`)
    actions.push({ action: 'a3.createWorkPackage', actor: 'U-152/admin', status: result.status })
  }

  const chain = queryJson<{
    priceList: { id: string; code: string; status: string; cells: Array<{ title: string; grade: string; hourClass: string; unitRate: string }> }
    commercial: { id: string; code: string; validFrom: string; validTo: string; priceListCode: string; predecessorValidTo: string }
    workPackage: { id: string; name: string; status: string; validFrom: string; validTo: string; commercialContractCode: string; priceListCode: string }
  }>(
    'r04c-billing-config-chain-readback',
    `SELECT json_build_object(
      'priceList',(SELECT json_build_object('id',pl.id,'code',pl.code,'status',pl.status,
        'cells',COALESCE(json_agg(json_build_object('title',jt.code,'grade',g.code,'hourClass',i.hour_class,'unitRate',i.unit_rate) ORDER BY jt.code,g.code,i.hour_class) FILTER (WHERE i.id IS NOT NULL),'[]'::json))
        FROM price_list pl LEFT JOIN price_list_item i ON i.price_list_id=pl.id AND i.archived_at IS NULL
        LEFT JOIN job_title jt ON jt.id=i.billing_title_id LEFT JOIN grade g ON g.id=i.grade_id
        WHERE pl.code='${priceListCode}' GROUP BY pl.id),
      'commercial',(SELECT json_build_object('id',cc.id,'code',cc.code,'validFrom',cc.valid_from,'validTo',cc.valid_to,'priceListCode',pl.code,'predecessorValidTo',prior.valid_to)
        FROM commercial_contract cc JOIN client cl ON cl.id=cc.client_id JOIN price_list pl ON pl.id=cc.price_list_id
        JOIN commercial_contract prior ON prior.id=cc.supersedes_commercial_contract_id
        WHERE cl.code='${clientCode}' AND cc.code='${commercialContractCode}' AND cc.valid_from=DATE '${commercialEffectiveFrom}'),
      'workPackage',(SELECT json_build_object('id',wp.id,'name',wp.name,'status',wp.status,'validFrom',wp.valid_from,'validTo',wp.valid_to,'commercialContractCode',cc.code,'priceListCode',pl.code)
        FROM work_package wp JOIN commercial_contract cc ON cc.id=wp.commercial_contract_id JOIN price_list pl ON pl.id=cc.price_list_id
        WHERE wp.name='${workPackageName}')
    )::text`,
  )
  if (chain.priceList.status !== 'active' || chain.priceList.code !== priceListCode
    || chain.commercial.priceListCode !== priceListCode || chain.commercial.validFrom !== commercialEffectiveFrom
    || chain.commercial.predecessorValidTo !== commercialEffectiveFrom
    || chain.workPackage.status !== 'active' || chain.workPackage.validFrom !== commercialEffectiveFrom
    || chain.workPackage.validTo !== packageValidTo || chain.workPackage.commercialContractCode !== commercialContractCode
    || chain.workPackage.priceListCode !== priceListCode) {
    throw new Error(`A-1/A-3/A-4 chain differs from the July setup: ${JSON.stringify(chain)}`)
  }

  const hrPage = await loginAs(hr, 'U-133', config)
  const e04Person = queryJson<{ id: string }>(
    'r04c-e3-picker-person-qa-e04',
    `SELECT json_build_object('id',p.id) FROM person p WHERE p.name_ar='موظف اختبار QA-E04' ORDER BY p.created_at DESC LIMIT 1`,
  )
  const ownerOptions = await e3.inspectWorkPackagePicker(hrPage, {
    person: 'QA-E04', personId: e04Person.id, site: 'QA Phosphate R04 Site', effectiveFrom: '2026-07-02', expectedWorkPackage: workPackageName,
  }, { config, evidence: 'shot', evidenceKey: 'r04c-e3-hr-create-package-picker' })
  if (ownerOptions.optionsApiStatus !== 200 || !ownerOptions.options.some(option => option.includes(workPackageName))) {
    throw new Error(`U-133 create selector did not expose the July package: ${JSON.stringify(ownerOptions)}`)
  }

  const assignments: Array<Record<string, unknown>> = []
  for (const alias of cohort) {
    const person = queryJson<{ id: string }>(
      `r04c-e3-person-${alias.toLowerCase()}`,
      `SELECT json_build_object('id',p.id) FROM person p WHERE p.name_ar='موظف اختبار ${alias}' ORDER BY p.created_at DESC LIMIT 1`,
    )
    const active = queryJson<{ id: string; effectiveFrom: string; workPackageId: string | null }>(
      `r04c-e3-contract-${alias.toLowerCase()}`,
      `SELECT json_build_object('id',ec.id,'effectiveFrom',ec.effective_from,'workPackageId',ec.work_package_id)
        FROM employment_contract ec WHERE ec.person_id='${person.id}' AND ec.effective_from <= DATE '2026-07-02'
          AND (ec.effective_to IS NULL OR ec.effective_to > DATE '2026-07-02') ORDER BY ec.effective_from DESC LIMIT 1`,
    )
    let successorFrom = '2026-07-02'
    let resultStatus: number | 'already-assigned' = 'already-assigned'
    if (active.workPackageId !== chain.workPackage.id) {
      if (active.effectiveFrom !== '2026-07-01') throw new Error(`${alias} has unexpected active contract start ${active.effectiveFrom}; refusing to invent a cut-over.`)
      const result = await e3.amendContract(hrPage, {
        person: alias, personId: person.id, contract: active.id, newRate: '', effectiveFrom: successorFrom,
        asOf: '2026-07-01', workPackage: workPackageName,
        reason: 'PD-675 R04C July billing work-package assignment; first permissible successor date after the 2026-07-01 predecessor start.',
      }, { config, evidence: 'shot', evidenceKey: `r04c-e3-work-package-assignment-${alias.toLowerCase()}` })
      resultStatus = result.status
      if (result.status < 200 || result.status >= 300) throw new Error(`U-133 E-3 ${alias} successor returned HTTP ${result.status}.`)
    } else successorFrom = active.effectiveFrom

    const uiRows = await e3.readContracts(hrPage, { person: alias, personId: person.id, asOf: '2026-07-02' }, {
      config, evidence: 'shot', evidenceKey: `r04c-e3-contract-row-${alias.toLowerCase()}`,
    })
    const readback = queryJson<{ effectiveFrom: string; effectiveTo: string | null; workPackageId: string; workPackage: string; status: string; contractCode: string; priceListCode: string; jobTitle: string; gradeId: string | null }>(
      `r04c-e3-assignment-readback-${alias.toLowerCase()}`,
      `SELECT json_build_object('effectiveFrom',ec.effective_from,'effectiveTo',ec.effective_to,'workPackageId',ec.work_package_id,
        'workPackage',wp.name,'status',wp.status,'contractCode',cc.code,'priceListCode',pl.code,'jobTitle',jt.code,'gradeId',ec.grade_id)
        FROM employment_contract ec JOIN work_package wp ON wp.id=ec.work_package_id
        JOIN commercial_contract cc ON cc.id=wp.commercial_contract_id JOIN price_list pl ON pl.id=cc.price_list_id
        LEFT JOIN job_title jt ON jt.id=ec.job_title_id WHERE ec.person_id='${person.id}'
          AND ec.effective_from <= DATE '2026-07-02' AND (ec.effective_to IS NULL OR ec.effective_to > DATE '2026-07-02')
        ORDER BY ec.effective_from DESC LIMIT 1`,
    )
    if (readback.workPackageId !== chain.workPackage.id || readback.workPackage !== workPackageName
      || readback.status !== 'active' || readback.contractCode !== commercialContractCode
      || readback.priceListCode !== priceListCode || readback.gradeId !== null) {
      throw new Error(`U-133 E-3 ${alias} read-back differs from the selected package/rate chain: ${JSON.stringify(readback)}`)
    }
    assignments.push({ alias, actor: 'U-133/hr', predecessorEffectiveFrom: active.effectiveFrom, successorFrom, httpStatus: resultStatus, uiContractRows: uiRows.contracts.length, readback })
  }

  await writeFile(path.join(config.runDir, 'data/r04c-billing-config.json'), `${JSON.stringify({
    database: config.expectedDb,
    roles: { priceListCommercialPackage: 'U-152/admin', workPackageSuccessors: 'U-133/hr' },
    actions,
    packagePicker: ownerOptions,
    chain,
    assignments,
    rateFixtureOutcome: 'No no-grade rate cell could be entered: A-4 exposes QA-1 only and requires selecting a non-empty grade. The existing QA-1/regular cell was retained; no misleading QA-1 overtime cells were added for grade-null contracts.',
  }, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`R04C billing setup PASS: A-1/A-3/A-4 chain verified; U-133 assigned ${assignments.length} E-3 successors; A-4 no-grade fixture limitation retained for B-1.\n`)
} finally {
  await closeContext(admin)
  await closeContext(hr)
  await browser.close()
}
