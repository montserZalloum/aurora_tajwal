import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { loginAs } from '../auth.js'
import { readonlyQuery } from '../sql.js'
import { HarnessError } from '../errors.js'
import { addComponent, approveAdjustment, cancelAdjustment } from './p7.js'
import { readPayslip } from './p4.js'

/** Fixture-driven smoke: separate owner-role logins, no dependency on a customer cohort. */
export async function runP7AdjustmentSmoke() {
  const config = loadConfig()
  const required = (name: string) => {
    const value = process.env[name]?.trim()
    if (!value) throw new HarnessError('CONFIGURATION', `Set ${name} for the P-7 adjustment smoke.`)
    return value
  }
  const personSearch = required('TAJWAL_E2E_P7_PERSON')
  const categoryLabel = required('TAJWAL_E2E_P7_CATEGORY')
  const targetPeriod = required('TAJWAL_E2E_P7_TARGET_PERIOD')
  const makerLogin = required('TAJWAL_E2E_P7_MAKER')
  const checkerLogin = required('TAJWAL_E2E_P7_CHECKER')
  if (makerLogin === checkerLogin) throw new HarnessError('CONFIGURATION', 'Use different maker and checker logins.')
  const browser = await launchBrowser(config)
  const maker = await createContext(browser, { config, userId: makerLogin })
  const checker = await createContext(browser, { config, userId: checkerLogin })
  try {
    const makerPage = await loginAs(maker, makerLogin, config)
    const checkerPage = await loginAs(checker, checkerLogin, config)
    const previous = readonlyQuery("SELECT coalesce(json_agg(id), '[]'::json) FROM payslip_line WHERE adjustment_status IN ('pending','approved') AND adjustment_reason LIKE '%E01%'", { name: 'p7-adjustment-fixture-cleanup', config }).result.trim()
    for (const id of JSON.parse(previous) as string[]) {
      await cancelAdjustment(checkerPage, { id, reason: 'تنظيف محاولة اختبار سابقة للموظف E01' }, { config })
    }
    const before = await readPayslip(makerPage, { person: personSearch, month: targetPeriod }, { config, evidence: 'none' })
    const created = await addComponent(makerPage, { personSearch, categoryLabel, sign: -1, amount: '102', targetPeriod, reason: 'خصم اختبار لمرة واحدة — الموظف E01' }, { config })
    if (created.status !== 201) throw new Error(`Create returned ${created.status}.`)
    const pending = await readPayslip(makerPage, { person: personSearch, month: targetPeriod }, { config, evidence: 'none' })
    if (pending.net !== before.net) throw new Error('A pending adjustment changed net pay.')
    const approved = await approveAdjustment(checkerPage, { id: created.id, reason: 'اعتماد خصم الموظف E01' }, { config })
    if (approved.status !== 201) throw new Error(`Approve returned ${approved.status}.`)
    const after = await readPayslip(checkerPage, { person: personSearch, month: targetPeriod }, { config, evidence: 'shot', evidenceKey: 'p7-adjustment-p4-approved' })
    const line = after.lines.find(item => item.id === created.id)
    if (!line || !/102/.test(line.amount)) throw new Error('P-4 did not show the signed approved line.')
    const cancelled = await cancelAdjustment(checkerPage, { id: created.id, reason: 'إلغاء خصم الاختبار للموظف E01' }, { config })
    if (cancelled.status !== 201) throw new Error(`Cancel returned ${cancelled.status}.`)
    const final = await readPayslip(checkerPage, { person: personSearch, month: targetPeriod }, { config, evidence: 'none' })
    if (final.net !== before.net) throw new Error('Cancellation did not restore the original net.')
    const audit = readonlyQuery(`SELECT json_agg(json_build_object('action', action, 'has_actor', actor_id IS NOT NULL, 'has_before', before IS NOT NULL, 'has_after', after IS NOT NULL, 'has_reason', length(trim(reason)) >= 3) ORDER BY at,id) FROM audit_event WHERE entity_type='payslip_line' AND entity_id='${created.id}'`, { name: 'p7-adjustment-audit', config }).result.trim()
    const result = { alias: 'E01', created, approved, cancelled, beforeNet: before.net, pendingNet: pending.net, approvedNet: after.net, finalNet: final.net, lineType: line.type, uiAmount: line.amount, audit: JSON.parse(audit) }
    mkdirSync(path.join(config.runDir, 'data'), { recursive: true })
    writeFileSync(path.join(config.runDir, 'data/p7-adjustment-smoke.json'), `${JSON.stringify(result, null, 2)}\n`)
    process.stdout.write(`PASS p7-adjustment ${JSON.stringify(result)}\n`)
  } finally {
    await closeContext(maker)
    await closeContext(checker)
    await browser.close()
  }
}
