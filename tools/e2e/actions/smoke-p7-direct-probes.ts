import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { loginAs } from '../auth.js'
import { HarnessError } from '../errors.js'
import { addComponent, cancelAdjustment, probeDirectApprovalRefusal, probeDirectPostCloseRefusal } from './p7.js'
import { readPayslip } from './p4.js'

function required(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) throw new HarnessError('CONFIGURATION', `Set ${name} for the P-7 direct-probe smoke.`)
  return value
}

function moneyUnits(value: string): bigint | null {
  const normalized = value.replaceAll(',', '').replaceAll('−', '-').replace(/[^\d.-]/g, '')
  const match = normalized.match(/-?\d+(?:\.\d{1,4})?/)
  if (!match) return null
  const negative = match[0].startsWith('-')
  const [whole = '0', fractional = ''] = match[0].replace(/^-/, '').split('.')
  const units = BigInt(whole) * 10000n + BigInt(`${fractional}0000`.slice(0, 4))
  return negative ? -units : units
}

export async function runP7SameActorRefusalSmoke() {
  const config = loadConfig()
  if (!config.expectedDb?.startsWith('tajwal_qa_')) throw new HarnessError('CONFIGURATION', 'P-7 direct-probe smoke requires a guarded QA database.')
  const alias = required('TAJWAL_E2E_P7_ALIAS')
  const period = required('TAJWAL_E2E_P7_PERIOD')
  const creatorLogin = required('TAJWAL_E2E_P7_CHECKER')
  const existingId = process.env.TAJWAL_E2E_P7_PENDING_ID?.trim() || ''
  const personSearch = process.env.TAJWAL_E2E_P7_PERSON?.trim() || ''
  const categoryLabel = process.env.TAJWAL_E2E_P7_CATEGORY?.trim() || ''
  const signText = process.env.TAJWAL_E2E_P7_SIGN?.trim() || '-1'
  if (!/^E\d{2}$/.test(alias) || !['1', '-1'].includes(signText) ||
      (existingId && !/^[A-Za-z0-9_-]{8,64}$/.test(existingId)) ||
      (!existingId && (!personSearch || !categoryLabel || creatorLogin === process.env.TAJWAL_E2E_P7_MAKER?.trim()))) {
    throw new HarnessError('CONFIGURATION', 'P-7 same-actor smoke needs an existing pending id or a cohort person/category fixture and an approval-capable maker.')
  }
  const sign = signText === '1' ? 1 : -1
  const browser = await launchBrowser(config)
  const creatorContext = await createContext(browser, { config, userId: creatorLogin })
  let componentId = existingId
  let createdDuringSmoke = false
  let cancelled = false
  try {
    const page = await loginAs(creatorContext, creatorLogin, config)
    const before = existingId ? null : await readPayslip(page, { person: personSearch, month: period }, { config, evidence: 'none' })
    if (!existingId) {
      const suffix = Date.now().toString(36)
      const created = await addComponent(page, {
        personSearch, categoryLabel, sign, amount: '0.0100', targetPeriod: period,
        reason: `DERIVED P-7 direct-probe smoke ${suffix}`,
      }, { config, evidence: 'none' })
      componentId = created.id
      createdDuringSmoke = true
    }
    const refusal = await probeDirectApprovalRefusal(page, {
      id: componentId, ...(personSearch ? { personSearch } : {}), ...(categoryLabel ? { categoryLabel } : {}), targetPeriod: period,
      reason: 'P-7 same-actor smoke refusal',
    }, { config, evidence: 'none' })
    if (refusal.status !== 409 || refusal.code !== 'SameActor') {
      throw new HarnessError('AUTOMATION', `P-7 same-actor refusal smoke expected 409 SameActor; got ${refusal.status} ${refusal.code ?? ''}.`)
    }
    let netRestored: boolean | null = null
    if (createdDuringSmoke) {
      const cancel = await cancelAdjustment(page, { id: componentId, reason: 'DERIVED P-7 same-actor smoke cleanup' }, { config, evidence: 'none' })
      cancelled = cancel.status >= 200 && cancel.status < 300
      const after = await readPayslip(page, { person: personSearch, month: period }, { config, evidence: 'none' })
      netRestored = !!before && moneyUnits(before.net) !== null && moneyUnits(after.net) === moneyUnits(before.net)
      if (!cancelled || !netRestored) throw new HarnessError('AUTOMATION', 'P-7 same-actor smoke cleanup did not restore the original P-4 net.')
    }
    const result = { alias, outcome: 'refused', httpStatus: refusal.status, code: refusal.code, existingPendingFixture: !!existingId, cancelledByCreator: cancelled, netRestored }
    mkdirSync(path.join(config.runDir, 'data'), { recursive: true })
    writeFileSync(path.join(config.runDir, 'data', 'p7-same-actor-refusal-smoke.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`PASS p7-same-actor-refusal ${JSON.stringify(result)}\n`)
    return result
  } finally {
    if (createdDuringSmoke && componentId && !cancelled) {
      try {
        const cleanupPage = await loginAs(creatorContext, creatorLogin, config)
        const response = await cancelAdjustment(cleanupPage, { id: componentId, reason: 'DERIVED P-7 same-actor smoke cleanup' }, { config, evidence: 'none' })
        cancelled = response.status >= 200 && response.status < 300
      } catch {
        process.stderr.write('CLEANUP-FAILED p7-same-actor-refusal: inspect the smoke-owned adjustment by its returned id before freeze.\n')
      }
    }
    await closeContext(creatorContext)
    await browser.close()
  }
}

export async function runP7PostCloseRefusalSmoke() {
  const config = loadConfig()
  if (!config.expectedDb?.startsWith('tajwal_qa_')) throw new HarnessError('CONFIGURATION', 'P-7 direct-probe smoke requires a guarded QA database.')
  const alias = required('TAJWAL_E2E_P7_POST_CLOSE_ALIAS')
  const personSearch = required('TAJWAL_E2E_P7_POST_CLOSE_PERSON')
  const categoryLabel = required('TAJWAL_E2E_P7_POST_CLOSE_CATEGORY')
  const period = required('TAJWAL_E2E_P7_POST_CLOSE_PERIOD')
  const componentId = required('TAJWAL_E2E_P7_POST_CLOSE_ID')
  const categoryId = required('TAJWAL_E2E_P7_POST_CLOSE_CATEGORY_ID')
  const makerLogin = required('TAJWAL_E2E_P7_MAKER')
  const checkerLogin = required('TAJWAL_E2E_P7_CHECKER')
  if (!/^E\d{2}$/.test(alias) || makerLogin === checkerLogin) throw new HarnessError('CONFIGURATION', 'P-7 post-close smoke requires an alias and different maker/checker actors.')
  const amount = process.env.TAJWAL_E2E_P7_POST_CLOSE_AMOUNT?.trim() || '0.0100'
  const rawSign = process.env.TAJWAL_E2E_P7_POST_CLOSE_SIGN?.trim() || '-1'
  if (!['1', '-1'].includes(rawSign)) throw new HarnessError('CONFIGURATION', 'P-7 post-close smoke sign must be 1 or -1.')
  const sign = rawSign === '1' ? 1 : -1

  const browser = await launchBrowser(config)
  const makerContext = await createContext(browser, { config, userId: makerLogin })
  const checkerContext = await createContext(browser, { config, userId: checkerLogin })
  try {
    const maker = await loginAs(makerContext, makerLogin, config)
    const checker = await loginAs(checkerContext, checkerLogin, config)
    const common = { personSearch, categoryLabel, targetPeriod: period, reason: 'P-7 post-close refusal smoke' }
    const create = await probeDirectPostCloseRefusal(maker, { ...common, operation: 'create', amount, sign, categoryId }, { config, evidence: 'none' })
    const edit = await probeDirectPostCloseRefusal(maker, { ...common, operation: 'edit', id: componentId, amount, sign, categoryId }, { config, evidence: 'none' })
    const approve = await probeDirectPostCloseRefusal(checker, { ...common, operation: 'approve', id: componentId }, { config, evidence: 'none' })
    const cancel = await probeDirectPostCloseRefusal(maker, { ...common, operation: 'cancel', id: componentId }, { config, evidence: 'none' })
    const results = { create, edit, approve, cancel }
    const checks = Object.fromEntries(Object.entries(results).map(([operation, result]) => [operation, result.status === 409 && result.code === 'PeriodClosed']))
    const result = { alias, period, results, checks }
    mkdirSync(path.join(config.runDir, 'data'), { recursive: true })
    writeFileSync(path.join(config.runDir, 'data', `p7-post-close-refusals-${alias}.json`), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
    const failed = Object.entries(checks).filter(([, passed]) => !passed).map(([operation]) => operation)
    if (failed.length) throw new HarnessError('AUTOMATION', `P-7 post-close refusal smoke did not receive 409 PeriodClosed for: ${failed.join(', ')}.`)
    process.stdout.write(`PASS p7-post-close-refusal ${JSON.stringify(result)}\n`)
    return result
  } finally {
    await closeContext(makerContext)
    await closeContext(checkerContext)
    await browser.close()
  }
}
