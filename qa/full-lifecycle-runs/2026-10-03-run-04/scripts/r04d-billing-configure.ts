import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { a1, a3, a4, e3 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04d') throw new Error('R04d billing configuration refuses a non-R04d database.')

const client = 'شركة مناجم الفوسفات الأردنية'
const clientCode = 'CL-02'
const commercialContractCode = 'CNT-2025-204'
const priceListCode = 'QA-PHX-R04D-PL-01'
const priceListName = 'QA Phosphate July QA Price List R04D'
const workPackageName = 'QA Phosphate July Work Package R04D'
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
  priceList: { id: string; status: string; itemCount: number; cells: Array<{ title: string; grade: string | null; hourClass: string; unitRate: string }> } | null
  targetCommercial: { id: string; validFrom: string; priceListCode: string | null } | null
  workPackage: { id: string; status: string; validFrom: string; validTo: string; commercialContractId: string; priceListCode: string } | null
}>(
  'r04d-billing-config-before',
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
if (before.targetCommercial && before.targetCommercial.priceListCode !== priceListCode) throw new Error(`A-1 July successor already references another price list: ${JSON.stringify(before.targetCommercial)}`)

const browser = await launchBrowser(config)
const admin = await createContext(browser, { config, userId: 'U-152' })
const hr = await createContext(browser, { config, userId: 'U-133' })
try {
  const adminPage = await loginAs(admin, 'U-152', config)
  const actions: Array<Record<string, unknown>> = []

  const qaRates = { 'أساسي': '1.0000', 'إضافي': '1.5000' }
  if (!before.priceList) {
    const created = await a4.createPriceList(adminPage, {
      client, contract: commercialContractCode, name: priceListName, code: priceListCode,
      validFrom: commercialEffectiveFrom, validTo: packageValidTo,
    }, { config, evidence: 'shot', evidenceKey: 'r04d-a4-july-list-created' })
    if (created.status < 200 || created.status >= 300) throw new Error(`A-4 July price-list creation returned HTTP ${created.status}.`)
    actions.push({ action: 'a4.createPriceList', actor: 'U-152/admin', code: priceListCode, status: created.status })
  }

  const listState = queryJson<{ id: string; status: string; itemCount: number; cells: Array<{ title: string; gradeId: string | null; hourClass: string; unitRate: string }> }>(
    'r04d-a4-july-list-before-rates',
    `SELECT json_build_object('id',pl.id,'status',pl.status,'itemCount',count(i.id),
      'cells',COALESCE(json_agg(json_build_object('title',jt.code,'gradeId',i.grade_id,'hourClass',i.hour_class,'unitRate',i.unit_rate::text) ORDER BY jt.code,i.hour_class) FILTER (WHERE i.id IS NOT NULL),'[]'::json))::text
       FROM price_list pl LEFT JOIN price_list_item i ON i.price_list_id=pl.id AND i.archived_at IS NULL
       LEFT JOIN job_title jt ON jt.id=i.billing_title_id WHERE pl.code='${priceListCode}' GROUP BY pl.id`,
  )
  const existingFallback = listState.cells.filter(cell => cell.title === 'QA-PHX-R03-T1' && cell.gradeId === null)
  const ratesAlreadyMatch = existingFallback.length === 2
    && existingFallback.some(cell => cell.hourClass === 'regular' && cell.unitRate === qaRates['أساسي'])
    && existingFallback.some(cell => cell.hourClass === 'overtime' && cell.unitRate === qaRates['إضافي'])
  if (existingFallback.length === 0) {
    if (listState.status !== 'draft') throw new Error(`A-4 list must be draft before initial rates are entered; got ${listState.status}.`)
    const ratesSaved = await a4.setPriceListRates(adminPage, {
      client, contract: commercialContractCode, priceList: priceListCode,
      rows: [{ billingTitle: 'QA Shift Attendant', grade: null, rates: qaRates }],
    }, { config, evidence: 'shot', evidenceKey: 'r04d-a4-all-grades-rate-matrix' })
    if (ratesSaved.status < 200 || ratesSaved.status >= 300) throw new Error(`A-4 all-grades rate save returned HTTP ${ratesSaved.status}.`)
    actions.push({ action: 'a4.setPriceListRates', actor: 'U-152/admin', status: ratesSaved.status,
      grade: 'كل الدرجات', rates: { regular: qaRates['أساسي'], overtime: qaRates['إضافي'], currency: 'JOD/hour' },
      rateSource: 'QA synthetic rates; no Phosphate billing tariff was present in the retained source packet.' })
  } else if (!ratesAlreadyMatch) throw new Error(`Existing A-4 all-grades cells differ from the QA fixture: ${JSON.stringify(existingFallback)}`)

  let activation: number | 'already-active' = 'already-active'
  if (listState.status === 'draft') {
    const result = await a4.activatePriceList(adminPage, { client, contract: commercialContractCode, priceListCode }, {
      config, evidence: 'shot', evidenceKey: 'r04d-a4-price-list-activated',
    })
    activation = result.status
    if (result.status < 200 || result.status >= 300) throw new Error(`A-4 activation returned HTTP ${result.status}.`)
  } else if (listState.status !== 'active') throw new Error(`Unexpected A-4 list status ${listState.status}.`)
  actions.push({ action: 'a4.activatePriceList', actor: 'U-152/admin', code: priceListCode, status: activation })

  const rateReadback = queryJson<Array<{ id: string; title: string; gradeId: string | null; hourClass: string; unitRate: string }>>(
    'r04d-a4-all-grades-readback',
    `SELECT COALESCE(json_agg(json_build_object('id',i.id,'title',jt.code,'gradeId',i.grade_id,'hourClass',i.hour_class,'unitRate',i.unit_rate::text) ORDER BY i.hour_class),'[]'::json)::text
       FROM price_list_item i JOIN price_list pl ON pl.id=i.price_list_id JOIN job_title jt ON jt.id=i.billing_title_id
       WHERE pl.code='${priceListCode}' AND i.archived_at IS NULL AND i.grade_id IS NULL AND jt.code='QA-PHX-R03-T1'`,
  )
  if (rateReadback.length !== 2 || !rateReadback.some(row => row.hourClass === 'regular' && row.unitRate === qaRates['أساسي'])
    || !rateReadback.some(row => row.hourClass === 'overtime' && row.unitRate === qaRates['إضافي'])) {
    throw new Error(`A-4 all-grades rate SQL readback differs from the entered cells: ${JSON.stringify(rateReadback)}`)
  }
  await writeFile(path.join(config.runDir, 'data/r04d-a4-all-grades-rates.json'), `${JSON.stringify({
    database: config.expectedDb, actor: 'U-152/admin', action: 'a4.setPriceListRates', priceListCode,
    billingTitle: 'QA-PHX-R03-T1', grade: null, gradeLabel: 'كل الدرجات',
    rates: { regular: qaRates['أساسي'], overtime: qaRates['إضافي'], currency: 'JOD/hour' },
    rateSource: 'QA synthetic rates; retained source inventory contains no Phosphate billing tariff.',
    readback: rateReadback,
  }, null, 2)}\n`, { mode: 0o600 })

  if (!before.targetCommercial) {
    const result = await a1.createCommercialContractSuccessor(adminPage, {
      clientCode, contractCode: commercialContractCode, effectiveFrom: commercialEffectiveFrom,
      validTo: '2027-06-30', priceListCode,
    }, { config, evidence: 'shot', evidenceKey: 'r04d-a1-july-successor' })
    if (result.status < 200 || result.status >= 300) throw new Error(`A-1 successor returned HTTP ${result.status}.`)
    actions.push({ action: 'a1.createCommercialContractSuccessor', actor: 'U-152/admin', status: result.status })
  }

  if (!before.workPackage) {
    const result = await a3.createWorkPackage(adminPage, {
      clientCode, commercialContractCode, commercialContractValidFrom: commercialEffectiveFrom,
      name: workPackageName, validFrom: commercialEffectiveFrom, validTo: packageValidTo, status: 'active',
    }, { config, evidence: 'shot', evidenceKey: 'r04d-a3-july-package' })
    if (result.status < 200 || result.status >= 300) throw new Error(`A-3 work-package create returned HTTP ${result.status}.`)
    actions.push({ action: 'a3.createWorkPackage', actor: 'U-152/admin', status: result.status })
  }

  const chain = queryJson<{
    priceList: { id: string; code: string; status: string; cells: Array<{ title: string; grade: string | null; hourClass: string; unitRate: string }> }
    commercial: { id: string; code: string; validFrom: string; validTo: string; priceListCode: string; predecessorValidTo: string }
    workPackage: { id: string; name: string; status: string; validFrom: string; validTo: string; commercialContractCode: string; priceListCode: string }
  }>(
    'r04d-billing-config-chain-readback',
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
    'r04d-e3-picker-person-qa-e04',
    `SELECT json_build_object('id',p.id) FROM person p WHERE p.name_ar='موظف اختبار QA-E04' ORDER BY p.created_at DESC LIMIT 1`,
  )
  const ownerOptions = await e3.inspectWorkPackagePicker(hrPage, {
    person: 'QA-E04', personId: e04Person.id, site: 'QA Phosphate R04 Site', effectiveFrom: '2026-07-02', expectedWorkPackage: workPackageName,
  }, { config, evidence: 'shot', evidenceKey: 'r04d-e3-hr-create-package-picker' })
  if (ownerOptions.optionsApiStatus !== 200 || !ownerOptions.options.some(option => option.includes(workPackageName))) {
    throw new Error(`U-133 create selector did not expose the July package: ${JSON.stringify(ownerOptions)}`)
  }

  const e01Person = queryJson<{ id: string }>(
    'r04d-e3-picker-person-qa-e01',
    `SELECT json_build_object('id',p.id) FROM person p WHERE p.name_ar='موظف اختبار QA-E01' ORDER BY p.created_at DESC LIMIT 1`,
  )
  const e01Contract = queryJson<{ id: string; effectiveFrom: string; gradeId: string | null }>(
    'r04d-e3-picker-contract-qa-e01',
    `SELECT json_build_object('id',ec.id,'effectiveFrom',ec.effective_from,'gradeId',ec.grade_id)
       FROM employment_contract ec WHERE ec.person_id='${e01Person.id}' AND ec.effective_from <= DATE '2026-07-01'
         AND (ec.effective_to IS NULL OR ec.effective_to > DATE '2026-07-01') ORDER BY ec.effective_from DESC LIMIT 1`,
  )
  if (e01Contract.gradeId !== null || e01Contract.effectiveFrom !== '2026-07-01') {
    throw new Error(`QA-E01 does not have the expected blank-grade July predecessor: ${JSON.stringify(e01Contract)}`)
  }
  const successorPicker = await e3.inspectAmendWorkPackagePicker(hrPage, {
    person: 'QA-E01', personId: e01Person.id, contract: e01Contract.id, asOf: '2026-07-01',
    effectiveFrom: '2026-07-02', expectedWorkPackage: workPackageName,
  }, { config, evidence: 'shot', evidenceKey: 'r04d-e3-successor-grade-and-package-picker' })
  if (successorPicker.optionsApiStatus !== 200 || !successorPicker.options.some(option => option.includes(workPackageName))) {
    throw new Error(`U-133 successor selector did not expose the July package: ${JSON.stringify(successorPicker)}`)
  }

  const assignments: Array<Record<string, unknown>> = []
  for (const alias of cohort) {
    const person = queryJson<{ id: string }>(
      `r04d-e3-person-${alias.toLowerCase()}`,
      `SELECT json_build_object('id',p.id) FROM person p WHERE p.name_ar='موظف اختبار ${alias}' ORDER BY p.created_at DESC LIMIT 1`,
    )
    const active = queryJson<{ id: string; effectiveFrom: string; workPackageId: string | null }>(
      `r04d-e3-contract-${alias.toLowerCase()}`,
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
        asOf: '2026-07-01', workPackage: workPackageName, grade: null,
        reason: 'PD-675 R04D July billing work-package assignment; first permissible successor date after the 2026-07-01 predecessor start.',
      }, { config, evidence: 'shot', evidenceKey: `r04d-e3-work-package-assignment-${alias.toLowerCase()}` })
      resultStatus = result.status
      if (result.status < 200 || result.status >= 300) throw new Error(`U-133 E-3 ${alias} successor returned HTTP ${result.status}.`)
    } else successorFrom = active.effectiveFrom

    const uiRows = await e3.readContracts(hrPage, { person: alias, personId: person.id, asOf: '2026-07-02' }, {
      config, evidence: 'shot', evidenceKey: `r04d-e3-contract-row-${alias.toLowerCase()}`,
    })
    const readback = queryJson<{ effectiveFrom: string; effectiveTo: string | null; workPackageId: string; workPackage: string; status: string; contractCode: string; priceListCode: string; jobTitle: string; gradeId: string | null }>(
      `r04d-e3-assignment-readback-${alias.toLowerCase()}`,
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

  await writeFile(path.join(config.runDir, 'data/r04d-billing-config.json'), `${JSON.stringify({
    database: config.expectedDb,
    roles: { priceListCommercialPackage: 'U-152/admin', workPackageSuccessors: 'U-133/hr' },
    actions,
    packagePicker: ownerOptions,
    successorPicker,
    chain,
    assignments,
    rateFixtureOutcome: 'PD-677 all-grades fallback cells set through A-4 at QA-only rates: regular 1.0000 JOD/hour; overtime 1.5000 JOD/hour. No Phosphate billing tariff was supplied in the retained source packet. No overtime_holiday class was earned.',
  }, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`R04D billing setup PASS: A-1/A-3/A-4 chain verified with two PD-677 all-grades QA rates; U-133 assigned ${assignments.length} blank-grade E-3 successors.\n`)
} finally {
  await closeContext(admin)
  await closeContext(hr)
  await browser.close()
}
