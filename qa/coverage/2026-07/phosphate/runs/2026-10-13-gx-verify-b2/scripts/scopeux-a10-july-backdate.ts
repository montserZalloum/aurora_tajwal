import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { a9 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b2') throw new HarnessError('CONFIGURATION', 'A-9 whole-July convention update refuses a non-b2 database.')
const SITE = 'الفوسفات — الشيدية'
const DATE = '2026-07-01'
const expectedMatrix = [
  { attendanceType: 'شهري', multiplier: '1.5000' },
  { attendanceType: 'شفتات', multiplier: '1.2500' },
  { attendanceType: 'يوميات', multiplier: '1.0000' },
]
const output = path.join(config.runDir, 'data/scopeux-a10-whole-july.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })

async function api(page: Awaited<ReturnType<typeof loginAs>>, url: string) {
  return page.evaluate(async (target) => {
    const response = await fetch(target, { credentials: 'include' })
    return { status: response.status, body: await response.json().catch(() => null) }
  }, url)
}
function rows(body: any): any[] { return Array.isArray(body?.rows) ? body.rows : [] }
function conditions(rule: any): Array<{ attr: string; value: unknown }> {
  const all = Array.isArray(rule?.targeting?.all) ? rule.targeting.all : []
  return all.map((item: any) => ({ attr: String(item?.attr ?? ''), value: item?.value }))
}
function matrixFrom(rules: any[], siteId: string) {
  return expectedMatrix.map(({ attendanceType, multiplier }) => {
    const rule = rules.find((item) => item?.kind === 'rest_day_multiplier'
      && item?.notes?.includes(`CONVENTION GX-B2 Phosphate ${attendanceType}`)
      && conditions(item).some((condition) => condition.attr === 'site' && condition.value === siteId)
      && conditions(item).some((condition) => condition.attr === 'attendance_type' && condition.value === attendanceType))
    return { attendanceType, multiplier: String(rule?.parameters?.multiplier ?? ''), enabled: rule?.parameters?.enabled !== false }
  })
}

async function main(): Promise<void> {
  const report: Record<string, unknown> = {
    database: 'tajwal_qa_gx_b2',
    status: 'RUNNING',
    convention: 'CONVENTION',
    site: 'Phosphate/Shidiya',
    effectiveFrom: DATE,
    matrix: expectedMatrix,
    actorSequence: ['U-104 fork/completeness/dry-run', 'U-140 activation'],
  }
  const browser = await launchBrowser(config)
  const authorContext = await createContext(browser, { config, userId: 'U-104' })
  let approverContext: Awaited<ReturnType<typeof createContext>> | undefined
  try {
    const author = await loginAs(authorContext, 'U-104', config)
    const sitesResponse = await api(author, '/api/sites?page=1&limit=500')
    if (sitesResponse.status < 200 || sitesResponse.status >= 300) throw new ProductError('API_NON_2XX', `A-2 site read returned HTTP ${sitesResponse.status}.`, { status: sitesResponse.status })
    const siteMatches = rows(sitesResponse.body).filter((site) => site?.name_ar === SITE && !site?.archived_at)
    if (siteMatches.length !== 1 || !siteMatches[0]?.id) throw new HarnessError('CONFIGURATION', 'The selected Phosphate site did not resolve to one active product record.')
    const siteId = String(siteMatches[0].id)
    const activeResponse = await api(author, '/api/rule-sets?kind=system&status=active&page=1&limit=100')
    if (activeResponse.status < 200 || activeResponse.status >= 300) throw new ProductError('API_NON_2XX', `A-9 active-set read returned HTTP ${activeResponse.status}.`, { status: activeResponse.status })
    const activeRows = rows(activeResponse.body)
    if (activeRows.length !== 1 || !activeRows[0]?.id || !activeRows[0]?.name) throw new HarnessError('CONFIGURATION', `Expected exactly one active system set; found ${activeRows.length}.`)
    const active = activeRows[0]
    const activeDetail = await api(author, `/api/rule-sets/${encodeURIComponent(active.id)}`)
    if (activeDetail.status < 200 || activeDetail.status >= 300) throw new ProductError('API_NON_2XX', `A-9 active-set detail returned HTTP ${activeDetail.status}.`, { status: activeDetail.status })
    const originalMatrix = matrixFrom(activeDetail.body?.rules ?? [], siteId)
    if (originalMatrix.some((item) => !item.enabled || item.multiplier !== expectedMatrix.find((want) => want.attendanceType === item.attendanceType)?.multiplier)) {
      throw new HarnessError('CONFIGURATION', 'Current active July matrix does not match the written three-type convention; stop before replacing it.')
    }
    report['currentActiveMatrix'] = originalMatrix.map(({ attendanceType, multiplier, enabled }) => ({ attendanceType, multiplier, enabled }))

    const pendingResponse = await api(author, '/api/rule-sets?kind=system&page=1&limit=100')
    if (pendingResponse.status < 200 || pendingResponse.status >= 300) throw new ProductError('API_NON_2XX', `A-9 editable-set read returned HTTP ${pendingResponse.status}.`, { status: pendingResponse.status })
    const matchingDrafts = rows(pendingResponse.body).filter((item) =>
      ['draft', 'dry_run_ready'].includes(String(item?.status)) && item?.forked_from_id === active.id)
    let forkBody: { id?: string; name?: string }
    if (matchingDrafts.length === 1 && matchingDrafts[0]?.id && matchingDrafts[0]?.name) {
      forkBody = { id: String(matchingDrafts[0].id), name: String(matchingDrafts[0].name) }
      report['reusedCurrentFork'] = true
    } else if (matchingDrafts.length === 0) {
      const fork = await a9.forkRuleSet(author, { ruleSet: String(active.name), ruleSetId: String(active.id) }, { config, evidence: 'none' })
      forkBody = fork.json as { id?: string; name?: string }
      report['forkedCurrentActive'] = true
    } else {
      throw new HarnessError('CONFIGURATION', `Expected at most one current-active fork for A-9; found ${matchingDrafts.length}.`)
    }
    if (!forkBody.id || !forkBody.name) throw new HarnessError('CONFIGURATION', 'A-9 current fork did not resolve to one system-set business record.')

    const completion = await a9.runCompleteness(author, { ruleSetId: forkBody.id }, { config, evidence: 'none' })
    const dryRun = await a9.dryRun(author, { ruleSet: forkBody.name, ruleSetId: forkBody.id, period: '2026-07' }, { config, evidence: 'none' })
    report['preActivation'] = { completenessStatus: completion.status, dryRunStatus: dryRun.status, period: '2026-07' }

    approverContext = await createContext(browser, { config, userId: 'U-140' })
    const approver = await loginAs(approverContext, 'U-140', config)
    const preview = await a9.previewActivation(approver, { ruleSet: forkBody.name, ruleSetId: forkBody.id, effectiveFrom: DATE }, { config, evidence: 'none' })
    report['preview'] = { allowed: preview.allowed, confirmDisabled: preview.confirmDisabled, backdateReasonRequiredBeforeConfirm: preview.confirmDisabled }
    if (!preview.allowed) {
      report['status'] = 'BLOCKED'
      report['block'] = { class: 'environment/setup', kind: 'A9 backdated activation preview refused' }
      return
    }
    report['reasonSuppliedByActivationAction'] = true

    const activated = await a9.activateRuleSet(approver, {
      ruleSet: forkBody.name,
      ruleSetId: forkBody.id,
      reason: 'CONVENTION: make the written Phosphate July rest-day matrix effective for the full July period.',
      effectiveFrom: DATE,
    }, { config, evidence: 'shot', evidenceKey: 'scopeux-a10-whole-july-activated' })
    if (activated.status < 200 || activated.status >= 300) throw new ProductError('API_NON_2XX', `A-9 July activation returned HTTP ${activated.status}.`, { status: activated.status })

    const verifyList = await api(approver, '/api/rule-sets?kind=system&status=active&page=1&limit=100')
    if (verifyList.status < 200 || verifyList.status >= 300) throw new ProductError('API_NON_2XX', `A-9 final active-set read returned HTTP ${verifyList.status}.`, { status: verifyList.status })
    const finalRows = rows(verifyList.body)
    if (finalRows.length !== 1 || finalRows[0]?.id !== forkBody.id) throw new ProductError('UI_FEEDBACK_MISMATCH', 'The full-July activation did not become the current active system set.')
    const finalDetail = await api(approver, `/api/rule-sets/${encodeURIComponent(forkBody.id)}`)
    if (finalDetail.status < 200 || finalDetail.status >= 300) throw new ProductError('API_NON_2XX', `A-9 final rule-set detail returned HTTP ${finalDetail.status}.`, { status: finalDetail.status })
    const finalMatrix = matrixFrom(finalDetail.body?.rules ?? [], siteId)
    if (finalMatrix.some((item) => !item.enabled || item.multiplier !== expectedMatrix.find((want) => want.attendanceType === item.attendanceType)?.multiplier)) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'The active whole-July rule set does not hold the complete written matrix.')
    }
    report['activeReadback'] = finalMatrix.map(({ attendanceType, multiplier, enabled }) => ({ attendanceType, multiplier, enabled }))
    report['activationStatus'] = activated.status
    report['status'] = 'PASS'
  } catch (error) {
    report['status'] = 'BLOCKED'
    report['block'] = error instanceof ProductError
      ? { class: 'product', kind: error.kind, status: error.status ?? null }
      : error instanceof HarnessError
        ? { class: 'harness', kind: error.kind }
        : { class: 'uncertain', kind: error instanceof Error ? error.name : 'unknown' }
    throw error
  } finally {
    writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    if (approverContext) await closeContext(approverContext)
    await closeContext(authorContext)
    await browser.close()
  }
}

await main()
