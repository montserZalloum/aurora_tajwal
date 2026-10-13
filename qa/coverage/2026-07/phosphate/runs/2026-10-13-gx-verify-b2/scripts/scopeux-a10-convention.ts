import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { a9, a10 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (!['tajwal_qa_gx_b2', 'tajwal_qa_gx_b2_noholder'].includes(config.expectedDb ?? '')) {
  throw new HarnessError('CONFIGURATION', 'A-10 convention setup refuses a database outside the guarded b2 clones.')
}

const SITE = 'الفوسفات — الشيدية'
const DATE = process.env.TAJWAL_E2E_A10_CONVENTION_EFFECTIVE_FROM?.trim() || '2026-07-07'
if (!/^2026-07-(0[1-9]|[12]\d|3[01])$/.test(DATE)) throw new HarnessError('CONFIGURATION', 'A-10 convention effective date must be a July 2026 date.')
const RULE_KIND = 'rest_day_multiplier'
const TEMPLATE_LABEL = 'default · v1'
const values = [
  { attendanceType: 'شهري', multiplier: '1.5000', priority: 80 },
  { attendanceType: 'شفتات', multiplier: '1.2500', priority: 81 },
  { attendanceType: 'يوميات', multiplier: '1.0000', priority: 82 },
] as const

const out = path.join(config.runDir, 'data/scopeux-a10-convention.json')
mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 })
type Api = { status: number; body: any }

async function api(page: Awaited<ReturnType<typeof loginAs>>, url: string): Promise<Api> {
  return page.evaluate(async (target) => {
    const response = await fetch(target, { credentials: 'include' })
    return { status: response.status, body: await response.json().catch(() => null) }
  }, url)
}

function listRows(body: any): any[] {
  for (const candidate of [body?.items, body?.rows, body?.data, body?.results]) if (Array.isArray(candidate)) return candidate
  if (Array.isArray(body)) return body
  return []
}

function targetConditions(value: any): Array<{ attr: string; value: unknown }> {
  const all = Array.isArray(value?.all) ? value.all : Array.isArray(value?.conditions) ? value.conditions : []
  return all.map((condition: any) => ({ attr: String(condition?.attr ?? condition?.attribute ?? ''), value: condition?.value }))
}

async function main(): Promise<void> {
  const report: Record<string, unknown> = {
    database: config.expectedDb,
    status: 'RUNNING',
    basis: 'CONVENTION',
    site: 'Phosphate/Shidiya',
    effectiveFrom: DATE,
    matrix: values.map(({ attendanceType, multiplier }) => ({ attendanceType, multiplier })),
    actors: ['payroll_approver-author', 'project_manager-activator'],
  }
  const browser = await launchBrowser(config)
  const authorContext = await createContext(browser, { config, userId: 'U-104' })
  let activatorContext: Awaited<ReturnType<typeof createContext>> | undefined
  try {
    const author = await loginAs(authorContext, 'U-104', config)
    const list = await api(author, '/api/rule-sets?kind=system&page=1&limit=100')
    if (list.status < 200 || list.status >= 300) throw new ProductError('API_NON_2XX', `A-9 rule-set list returned HTTP ${list.status}.`, { status: list.status })
    const drafts = listRows(list.body).filter((row) => row?.kind === 'system' && ['draft', 'dry_run_ready'].includes(String(row?.status)))
    const activeList = await api(author, '/api/rule-sets?kind=system&status=active&page=1&limit=100')
    if (activeList.status < 200 || activeList.status >= 300) throw new ProductError('API_NON_2XX', `A-9 active rule-set list returned HTTP ${activeList.status}.`, { status: activeList.status })
    const activeRows = listRows(activeList.body).filter((row) => row?.kind === 'system' && row?.status === 'active')
    if (activeRows.length !== 1 || !activeRows[0]?.id || !activeRows[0]?.name) {
      throw new HarnessError('CONFIGURATION', `Expected one active system set to fork; found ${activeRows.length}.`)
    }
    const active = activeRows[0]
    let draft: any
    if (drafts.length === 1 && drafts[0]?.id && drafts[0]?.forked_from_id === active.id) {
      draft = drafts[0]
      report['reusedEditableFork'] = true
    } else if (drafts.length === 0) {
      const fork = await a9.forkRuleSet(author, { ruleSet: String(active.name), ruleSetId: String(active.id) }, { config, evidence: 'none' })
      if (fork.status < 200 || fork.status >= 300) throw new ProductError('API_NON_2XX', `A-9 fork returned HTTP ${fork.status}.`, { status: fork.status })
      const forkBody = fork.json as { id?: string; name?: string; forked_from_id?: string }
      if (!forkBody.id || !forkBody.name) throw new HarnessError('CONFIGURATION', 'A-9 fork returned no rule-set key.')
      draft = { ...forkBody, status: 'draft', forked_from_id: active.id }
      report['createdEditableFork'] = true
    } else {
      throw new HarnessError('CONFIGURATION', `Expected at most one editable system fork; found ${drafts.length}.`)
    }
    report['draftRuleSet'] = { present: true, status: String(draft.status), forked: true }

    const detailsResponse = await api(author, `/api/rule-sets/${encodeURIComponent(draft.id)}`)
    if (detailsResponse.status < 200 || detailsResponse.status >= 300) throw new ProductError('API_NON_2XX', `A-9 rule-set detail returned HTTP ${detailsResponse.status}.`, { status: detailsResponse.status })
    const details = detailsResponse.body?.ruleSet ?? detailsResponse.body
    const rules = Array.isArray(details?.rules) ? details.rules : []
    const sitesResponse = await api(author, '/api/sites?page=1&limit=500')
    if (sitesResponse.status < 200 || sitesResponse.status >= 300) throw new ProductError('API_NON_2XX', `A-2 site list returned HTTP ${sitesResponse.status}.`, { status: sitesResponse.status })
    const sites = listRows(sitesResponse.body)
    const site = sites.filter((row) => row?.name_ar === SITE && !row?.archived_at)
    if (site.length !== 1 || !site[0]?.id) throw new HarnessError('CONFIGURATION', 'The selected Phosphate site did not resolve to one active product record.')

    const templateResponse = await api(author, `/api/rule-templates?kind=${encodeURIComponent(RULE_KIND)}&page=1&limit=100`)
    if (templateResponse.status < 200 || templateResponse.status >= 300) throw new ProductError('API_NON_2XX', `A-10 template list returned HTTP ${templateResponse.status}.`, { status: templateResponse.status })
    const templates = listRows(templateResponse.body)
    const template = templates.filter((row) => row?.kind === RULE_KIND && Number(row?.templateVersion ?? row?.template_version) === 1 && row?.code === 'default')
    if (template.length !== 1) throw new HarnessError('CONFIGURATION', 'Could not identify the current default rest-day multiplier template.')
    const templateLabel = `${template[0].code} · v${template[0].templateVersion ?? template[0].template_version}`

    const existing = new Map<string, any>()
    for (const rule of rules) {
      if (rule?.kind !== RULE_KIND || rule?.archivedAt || rule?.archived_at) continue
      const conditions = targetConditions(rule.targeting)
      const siteCondition = conditions.find((condition) => condition.attr === 'site')
      const typeCondition = conditions.find((condition) => condition.attr === 'attendance_type')
      if (siteCondition?.value === site[0].id && typeof typeCondition?.value === 'string') existing.set(typeCondition.value, rule)
    }

    const written: Array<{ attendanceType: string; multiplier: string; created: boolean; readback: boolean }> = []
    for (const item of values) {
      const present = existing.get(item.attendanceType)
      const presentValue = present?.parameters?.multiplier
      if (present && String(presentValue) === item.multiplier && present.parameters?.enabled !== false) {
        written.push({ attendanceType: item.attendanceType, multiplier: item.multiplier, created: false, readback: true })
        continue
      }
      const response = await a10.createRule(author, {
        kind: RULE_KIND,
        template: templateLabel,
        ruleSetId: String(draft.id),
        priority: item.priority,
        targeting: { conditions: [
          { attribute: 'site', operator: 'eq', value: SITE },
          { attribute: 'attendance_type', operator: 'eq', value: item.attendanceType },
        ] },
        parameters: { enabled: true, multiplier: item.multiplier },
        notes: `CONVENTION GX-B2 Phosphate ${item.attendanceType}`,
      }, { config, evidence: 'none' })
      const savedResponse = 'response' in response ? response.response : response
      if (savedResponse.status < 200 || savedResponse.status >= 300) throw new ProductError('API_NON_2XX', `A-10 ${item.attendanceType} rule returned HTTP ${savedResponse.status}.`, { status: savedResponse.status })
      written.push({ attendanceType: item.attendanceType, multiplier: item.multiplier, created: true, readback: false })
    }

    const verifyResponse = await api(author, `/api/rule-sets/${encodeURIComponent(draft.id)}`)
    if (verifyResponse.status < 200 || verifyResponse.status >= 300) throw new ProductError('API_NON_2XX', `A-9 rule-set readback returned HTTP ${verifyResponse.status}.`, { status: verifyResponse.status })
    const verifyDetails = verifyResponse.body?.ruleSet ?? verifyResponse.body
    const verifyRules = Array.isArray(verifyDetails?.rules) ? verifyDetails.rules : []
    for (const item of written) {
      const match = verifyRules.find((rule: any) => {
        if (rule?.kind !== RULE_KIND || rule?.archivedAt || rule?.archived_at) return false
        const conditions = targetConditions(rule.targeting)
        return conditions.some((condition) => condition.attr === 'site' && condition.value === site[0].id)
          && conditions.some((condition) => condition.attr === 'attendance_type' && condition.value === item.attendanceType)
      })
      item.readback = Boolean(match && String(match.parameters?.multiplier) === item.multiplier && match.parameters?.enabled !== false)
      if (!item.readback) throw new ProductError('UI_FEEDBACK_MISMATCH', `A-10 did not persist the ${item.attendanceType} convention.`)
    }
    report['draftReadback'] = written

    // The existing owner workflow is A-9 completeness/dry-run before activation.
    const complete = await a9.runCompleteness(author, { ruleSetId: String(draft.id) }, { config, evidence: 'none' })
    const completionStatus = complete.status
    if (completionStatus < 200 || completionStatus >= 300) throw new ProductError('API_NON_2XX', `A-12 completeness returned HTTP ${completionStatus}.`, { status: completionStatus })
    const dryRun = await a9.dryRun(author, { ruleSet: String(draft.name ?? 'GX-B2 system fork'), ruleSetId: String(draft.id), period: '2026-07' }, { config, evidence: 'none' })
    const dryRunStatus = dryRun.status
    if (dryRunStatus < 200 || dryRunStatus >= 300) throw new ProductError('API_NON_2XX', `A-9 July dry run returned HTTP ${dryRunStatus}.`, { status: dryRunStatus })
    report['preActivation'] = { completenessStatus: completionStatus, dryRunStatus, period: '2026-07' }

    activatorContext = await createContext(browser, { config, userId: 'U-140' })
    const activator = await loginAs(activatorContext, 'U-140', config)
    const activation = await a9.activateRuleSet(activator, {
      ruleSet: String(draft.name ?? 'GX-B2 system fork'),
      ruleSetId: String(draft.id),
      reason: 'CONVENTION: written Phosphate rest-day matrix for payroll validation.',
      effectiveFrom: DATE,
    }, { config, evidence: 'shot', evidenceKey: 'scopeux-a10-convention-activated' })
    if (activation.status < 200 || activation.status >= 300) throw new ProductError('API_NON_2XX', `A-9 activation returned HTTP ${activation.status}.`, { status: activation.status })
    const activeAfter = await api(activator, '/api/rule-sets?kind=system&status=active&page=1&limit=100')
    if (activeAfter.status < 200 || activeAfter.status >= 300) throw new ProductError('API_NON_2XX', `A-9 active rule-set readback returned HTTP ${activeAfter.status}.`, { status: activeAfter.status })
    const activeAfterRows = listRows(activeAfter.body).filter((row) => row?.kind === 'system' && row?.status === 'active')
    if (activeAfterRows.length !== 1 || activeAfterRows[0]?.id !== draft.id) throw new ProductError('UI_FEEDBACK_MISMATCH', 'A-9 did not make the configured July system set the active rule set.')
    const activeDetailResponse = await api(activator, `/api/rule-sets/${encodeURIComponent(String(activeAfterRows[0].id))}`)
    if (activeDetailResponse.status < 200 || activeDetailResponse.status >= 300) throw new ProductError('API_NON_2XX', `A-9 activated rule-set detail readback returned HTTP ${activeDetailResponse.status}.`, { status: activeDetailResponse.status })
    const activeDetails = activeDetailResponse.body?.ruleSet ?? activeDetailResponse.body
    const activeRules = Array.isArray(activeDetails?.rules) ? activeDetails.rules : []
    const activeReadback = values.map((item) => {
      const match = activeRules.find((rule: any) => {
        if (rule?.kind !== RULE_KIND || rule?.archivedAt || rule?.archived_at) return false
        const conditions = targetConditions(rule.targeting)
        return conditions.some((condition) => condition.attr === 'site' && condition.value === site[0].id)
          && conditions.some((condition) => condition.attr === 'attendance_type' && condition.value === item.attendanceType)
      })
      return {
        attendanceType: item.attendanceType,
        multiplier: item.multiplier,
        readback: Boolean(match && String(match.parameters?.multiplier) === item.multiplier && match.parameters?.enabled !== false),
      }
    })
    if (activeReadback.some((item) => !item.readback)) throw new ProductError('UI_FEEDBACK_MISMATCH', 'The activated A-10 set does not read back the complete Phosphate July matrix.')
    const activeEffectiveFrom = activeDetails?.effectiveFrom ?? activeDetails?.effective_from
      ?? activeDetails?.validFrom ?? activeDetails?.valid_from
      ?? activeAfterRows[0]?.effectiveFrom ?? activeAfterRows[0]?.effective_from
      ?? activeAfterRows[0]?.validFrom ?? activeAfterRows[0]?.valid_from
    const effectiveDateReadback = typeof activeEffectiveFrom === 'string'
      ? activeEffectiveFrom.slice(0, 10) === DATE
      : false
    report['activeReadback'] = activeReadback
    report['activation'] = { status: activation.status, effectiveFrom: DATE, effectiveDateReadback, actorRole: 'project_manager', activeReadback: true }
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
    writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    if (activatorContext) await closeContext(activatorContext)
    await closeContext(authorContext)
    await browser.close()
  }
}

await main()
