import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { a1, a4, e3 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04b') throw new Error('R04b billing configuration refuses a non-R04b database.')

const client = 'شركة مناجم الفوسفات الأردنية'
const clientCode = 'CL-02'
const contractCode = 'CNT-2025-204'
const priceListCode = 'QA-PHX-R04-PL-01'
const effectiveFrom = '2026-07-01'

function readBillingSetup(name: string): Record<string, any> {
  const raw = readonlyQuery(
    `SELECT json_build_object(
       'database', current_database(),
       'priceList', (SELECT json_build_object('id',pl.id,'code',pl.code,'status',pl.status,'contractId',pl.commercial_contract_id,
         'itemCount',(SELECT count(*) FROM price_list_item i WHERE i.price_list_id=pl.id AND i.archived_at IS NULL))
         FROM price_list pl WHERE pl.code='${priceListCode}'),
       'versions', COALESCE((SELECT json_agg(json_build_object('id',c.id,'clientCode',cl.code,'validFrom',c.valid_from,'validTo',c.valid_to,'priceListId',c.price_list_id,'supersedesId',c.supersedes_commercial_contract_id,'status',c.status) ORDER BY c.valid_from)
         FROM commercial_contract c JOIN client cl ON cl.id=c.client_id WHERE c.code='${contractCode}' AND cl.code='${clientCode}'),'[]'::json)
     )::text`,
    { name, config },
  ).result.trim()
  if (!raw) throw new Error(`${name} returned no billing setup state.`)
  return JSON.parse(raw) as Record<string, any>
}

const browser = await launchBrowser(config)
const admin = await createContext(browser, { config, userId: 'U-152' })
try {
  const page = await loginAs(admin, 'U-152', config)
  const before = readBillingSetup('r04-billing-setup-before')
  const list = before.priceList as { id: string; status: string; itemCount: number } | null
  if (!list || list.itemCount !== 1) throw new Error(`Expected the R04 price list with one saved rate row: ${JSON.stringify(before)}`)

  let activationStatus: number | 'already-active' = 'already-active'
  if (list.status === 'draft') {
    const activated = await a4.activatePriceList(page, { client, contract: contractCode, priceListCode }, {
      config, evidence: 'shot', evidenceKey: 'r04-a4-price-list-activated',
    })
    activationStatus = activated.status
    if (activated.status < 200 || activated.status >= 300) throw new Error(`A-4 activation returned HTTP ${activated.status}.`)
  } else if (list.status !== 'active') {
    throw new Error(`The R04 billing price list has unexpected status ${list.status}.`)
  }

  const afterActivation = readBillingSetup('r04-billing-setup-after-price-list-activation')
  const activeList = afterActivation.priceList as { id: string; status: string; itemCount: number } | null
  if (!activeList || activeList.status !== 'active' || activeList.itemCount !== 1) {
    throw new Error(`The R04 price list is not active with one saved rate: ${JSON.stringify(afterActivation)}`)
  }

  const existingTarget = (afterActivation.versions as Array<Record<string, any>>).find(row => row.validFrom === effectiveFrom)
  let successorStatus: number | 'already-configured' = 'already-configured'
  if (!existingTarget) {
    const predecessor = (afterActivation.versions as Array<Record<string, any>>).find(row =>
      row.validFrom < effectiveFrom && (row.validTo === null || row.validTo >= effectiveFrom),
    )
    if (!predecessor) throw new Error(`No R04 commercial contract version covers ${effectiveFrom}: ${JSON.stringify(afterActivation.versions)}`)
    const updated = await a1.createCommercialContractSuccessor(page, {
      clientCode, contractCode, effectiveFrom, priceListCode,
    }, { config, evidence: 'shot', evidenceKey: 'r04-a1-july-billing-successor' })
    successorStatus = updated.status
    if (updated.status < 200 || updated.status >= 300) throw new Error(`A-1 commercial-contract successor returned HTTP ${updated.status}.`)
  } else if (existingTarget.priceListId !== activeList.id) {
    throw new Error(`A-1 already has a July successor with another price list: ${JSON.stringify(existingTarget)}`)
  }

  const finalState = readBillingSetup('r04-billing-setup-final-readback')
  const finalList = finalState.priceList as { id: string; code: string; status: string; itemCount: number } | null
  const versions = finalState.versions as Array<Record<string, any>>
  const target = versions.find(row => row.validFrom === effectiveFrom)
  const predecessor = target && versions.find(row => row.id === target.supersedesId)
  if (!finalList || finalList.status !== 'active' || !target || target.priceListId !== finalList.id || target.status !== 'active' || predecessor?.validTo !== effectiveFrom) {
    throw new Error(`A-1 did not attach the active R04 price list to the July successor: ${JSON.stringify(finalState)}`)
  }

  const sqlReadback = readonlyQuery(
    `SELECT json_build_object(
       'database',current_database(),
       'priceList',(SELECT json_build_object('id',pl.id,'code',pl.code,'status',pl.status,'itemCount',count(i.id),'rates',COALESCE(json_agg(json_build_object('title',jt.code,'grade',g.code,'hourClass',i.hour_class,'unitRate',i.unit_rate) ORDER BY jt.code,g.code,i.hour_class),'[]'::json))
         FROM price_list pl LEFT JOIN price_list_item i ON i.price_list_id=pl.id AND i.archived_at IS NULL
         LEFT JOIN job_title jt ON jt.id=i.billing_title_id LEFT JOIN grade g ON g.id=i.grade_id
         WHERE pl.code='${priceListCode}' GROUP BY pl.id),
       'successor',(SELECT json_build_object('id',s.id,'code',s.code,'validFrom',s.valid_from,'validTo',s.valid_to,'priceListId',s.price_list_id,'status',s.status,
         'predecessorValidTo',p.valid_to,'supersedes',s.supersedes_commercial_contract_id)
         FROM commercial_contract s JOIN client cl ON cl.id=s.client_id
         JOIN commercial_contract p ON p.id=s.supersedes_commercial_contract_id
         WHERE cl.code='${clientCode}' AND s.code='${contractCode}' AND s.valid_from=DATE '${effectiveFrom}')
     )::text`,
    { name: 'r04-billing-config-final-sql-readback', config },
  ).result.trim()
  const readback = JSON.parse(sqlReadback) as Record<string, any>
  if (readback.priceList?.status !== 'active' || readback.priceList?.itemCount !== 1 ||
    readback.successor?.priceListId !== readback.priceList?.id || readback.successor?.predecessorValidTo !== effectiveFrom) {
    throw new Error(`R04 A-4/A-1 billing setup failed its SQL post-read: ${sqlReadback}`)
  }

  const packageName = 'QA Phosphate July Work Package R04B'
  const packageRaw = readonlyQuery(
    `SELECT json_build_object('id',wp.id,'name',wp.name,'status',wp.status,'validFrom',wp.valid_from,'validTo',wp.valid_to,
       'commercialContractId',cc.id,'commercialContractCode',cc.code,'commercialValidFrom',cc.valid_from,'priceListCode',pl.code)
     FROM work_package wp JOIN commercial_contract cc ON cc.id=wp.commercial_contract_id
     JOIN price_list pl ON pl.id=cc.price_list_id
     WHERE wp.name='${packageName}' AND cc.id='${(readback.successor as { id: string }).id}' LIMIT 1`,
    { name: 'r04b-e3-package-target-readback', config },
  ).result.trim()
  if (!packageRaw) throw new Error('R04B A-3 package is missing from the July A-1/A-4 successor.')
  const packageRow = JSON.parse(packageRaw) as { id: string; name: string; status: string; validFrom: string; validTo: string; commercialContractId: string; commercialContractCode: string; commercialValidFrom: string; priceListCode: string }
  if (packageRow.status !== 'active' || packageRow.validFrom !== '2026-07-01' || packageRow.validTo !== '2026-08-01' || packageRow.priceListCode !== priceListCode) {
    throw new Error(`R04B July package does not cover the intended active A-4 successor: ${packageRaw}`)
  }

  const projectManager = await createContext(browser, { config, userId: 'U-140' })
  const assignments: Array<Record<string, unknown>> = []
  try {
    const projectManagerPage = await loginAs(projectManager, 'U-140', config)
    for (const alias of ['QA-E01', 'QA-E02', 'QA-E03', 'QA-E04']) {
      const personRaw = readonlyQuery(
        `SELECT json_build_object('id',p.id) FROM person p WHERE p.name_ar='موظف اختبار ${alias}' ORDER BY p.created_at DESC LIMIT 1`,
        { name: `r04b-e3-person-${alias.toLowerCase()}`, config },
      ).result.trim()
      if (!personRaw) throw new Error(`R04B E-3 setup could not find ${alias}.`)
      const personId = (JSON.parse(personRaw) as { id: string }).id
      const contractSql = `SELECT json_build_object('id',ec.id,'effectiveFrom',ec.effective_from,'workPackageId',ec.work_package_id)
        FROM employment_contract ec WHERE ec.person_id='${personId}'
          AND ec.effective_from <= DATE '2026-07-02'
          AND (ec.effective_to IS NULL OR ec.effective_to > DATE '2026-07-02')
        ORDER BY ec.effective_from DESC LIMIT 1`
      const contractRaw = readonlyQuery(contractSql, { name: `r04b-e3-contract-${alias.toLowerCase()}`, config }).result.trim()
      if (!contractRaw) throw new Error(`R04B E-3 setup found no ${alias} contract active on 2026-07-02.`)
      const contract = JSON.parse(contractRaw) as { id: string; effectiveFrom: string; workPackageId: string | null }
      let actionStatus: number | 'already-assigned' = 'already-assigned'
      let successorFrom = '2026-07-02'
      if (contract.workPackageId !== packageRow.id) {
        if (contract.effectiveFrom !== '2026-07-01') {
          throw new Error(`R04B E-3 setup found ${alias}'s active contract from ${contract.effectiveFrom} without the July package; refusing to invent another cut-over date.`)
        }
        const result = await e3.amendContract(projectManagerPage, {
          person: alias, personId, contract: contract.id, newRate: '', effectiveFrom: successorFrom,
          asOf: '2026-07-01', workPackage: packageName,
          reason: 'PD-675 R04B July billing work-package assignment; first permissible successor date after the existing 2026-07-01 contract start.',
        }, { config })
        actionStatus = result.status
        if (result.status < 200 || result.status >= 300) throw new Error(`E-3 ${alias} package successor returned HTTP ${result.status}.`)
      } else successorFrom = contract.effectiveFrom

      const row = await e3.readContracts(projectManagerPage, { person: alias, personId, asOf: '2026-07-02' }, {
        config, evidence: 'shot', evidenceKey: `r04-e3-work-package-contract-row-${alias.toLowerCase()}`,
      })
      const readbackRaw = readonlyQuery(
        `SELECT json_build_object('database',current_database(),'alias','${alias}','id',ec.id,'effectiveFrom',ec.effective_from,'effectiveTo',ec.effective_to,
           'workPackageId',ec.work_package_id,'workPackage',wp.name,'workPackageStatus',wp.status,'commercialContractCode',cc.code,'commercialValidFrom',cc.valid_from,
           'priceListCode',pl.code,'payRate',ec.pay_rate,'jobTitle',jt.code,'gradeId',ec.grade_id)
         FROM employment_contract ec JOIN person p ON p.id=ec.person_id
         JOIN work_package wp ON wp.id=ec.work_package_id JOIN commercial_contract cc ON cc.id=wp.commercial_contract_id
         JOIN price_list pl ON pl.id=cc.price_list_id LEFT JOIN job_title jt ON jt.id=ec.job_title_id
         WHERE p.id='${personId}' AND ec.effective_from <= DATE '2026-07-02'
           AND (ec.effective_to IS NULL OR ec.effective_to > DATE '2026-07-02') ORDER BY ec.effective_from DESC LIMIT 1`,
        { name: `r04b-e3-assignment-readback-${alias.toLowerCase()}`, config },
      ).result.trim()
      if (!readbackRaw) throw new Error(`E-3 ${alias} package successor has no linked contract read-back.`)
      const readbackRow = JSON.parse(readbackRaw) as { effectiveFrom: string; workPackageId: string; workPackage: string; workPackageStatus: string; commercialContractCode: string; commercialValidFrom: string; priceListCode: string }
      if (readbackRow.workPackageId !== packageRow.id || readbackRow.workPackage !== packageName || readbackRow.workPackageStatus !== 'active' ||
        readbackRow.commercialContractCode !== contractCode || readbackRow.commercialValidFrom !== effectiveFrom || readbackRow.priceListCode !== priceListCode) {
        throw new Error(`E-3 ${alias} work-package post-read differs from the selected A-1/A-4 chain: ${readbackRaw}`)
      }
      assignments.push({ alias, actor: 'U-140/project_manager', predecessorEffectiveFrom: contract.effectiveFrom, successorFrom, status: actionStatus, tableReadbackRows: row.contracts.length, readback: readbackRow })
    }
  } finally { await closeContext(projectManager) }

  const assignmentEvidence = { database: config.expectedDb, requestedOwner: 'U-133/hr (blocked: org.work_package.read returns 403)', performingOwner: 'U-140/project_manager', workPackage: packageRow, assignments }
  await writeFile(path.join(config.runDir, 'data/e3-work-package-assignments.json'), `${JSON.stringify(assignmentEvidence, null, 2)}\n`, { mode: 0o600 })

  const safe = {
    database: config.expectedDb,
    actors: { a4: 'U-152/admin', a1: 'U-152/admin' },
    actions: [
      { action: 'a4.activatePriceList', code: priceListCode, status: activationStatus },
      { action: 'a1.createCommercialContractSuccessor', clientCode, contractCode, effectiveFrom, priceListCode, status: successorStatus },
    ],
    readback,
    sqlEvidence: 'sql/r04-billing-config-final-sql-readback.txt',
  }
  await writeFile(path.join(config.runDir, 'data/billing-config-gate.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  await writeFile(path.join(config.runDir, 'sql/r04-billing-config-final-sql-readback.txt'), `${sqlReadback}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(admin)
  await browser.close()
}
