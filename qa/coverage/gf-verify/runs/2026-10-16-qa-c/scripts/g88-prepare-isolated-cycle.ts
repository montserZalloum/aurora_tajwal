import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { p9 } from '../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvc_advready' || config.apiPort !== 3743 || config.appPort !== 4943) {
  throw new HarnessError('CONFIGURATION', 'G-88 isolated-cycle preparation requires the ready Shutdown clone and lane C ports.')
}
const payrollLogin = 'QA-SHUT0405-PAYROLL'
const cycleStart = '2026-04-13'
const cycleEnd = '2026-05-17'
const cycleRuleId = '01M4ZPFXKG2X08V5FVK2FBNQQZ'
const query = (sql: string, name: string) => readonlyQuery(sql, { name, config }).result.trim()
const existing = query(`SELECT count(*) FROM pay_cycle WHERE kind='free_date' AND period_start='${cycleStart}' AND period_end='${cycleEnd}'`, 'g88-isolated-cycle-before')
if (Number(existing) !== 1) throw new HarnessError('DATABASE', `Expected exactly the source free-date cycle before adding an isolated test cycle; found ${existing}.`)
const rateReadback = JSON.parse(query(`
  SELECT json_build_object('personId',p.id,'contractId',ec.id,'contractAsOf',ec.effective_from::text,
    'routing',pp.routing,'personalDailyRate',pp.personal_daily_rate::text,'workPackageId',pp.work_package_id)::text
  FROM pay_cycle_participation pp JOIN pay_cycle pc ON pc.id=pp.pay_cycle_id
  JOIN person p ON p.id=pp.person_id JOIN employment_contract ec ON ec.id=pp.employment_contract_id
  WHERE pc.period_start='${cycleStart}' AND pc.period_end='${cycleEnd}' AND pc.kind='free_date'
    AND p.master_job_number='90001' ORDER BY pp.joined_at LIMIT 1
`, 'g88-isolated-cycle-participant-source')) as {
  personId: string; contractId: string; contractAsOf: string; routing: 'direct' | 'على_راتبه'; personalDailyRate: string; workPackageId: string | null
}
if (!rateReadback.personId || !rateReadback.contractId || !rateReadback.personalDailyRate) {
  throw new HarnessError('DATABASE', 'Could not read S002’s existing P-9 contract and rate for the isolated cycle participant.')
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: payrollLogin })
try {
  const page = await loginAs(context, payrollLogin, config)
  const created = await p9.createFreeDateCycle(page, {
    periodStart: cycleStart,
    periodEnd: cycleEnd,
    endMode: 'planned_editable',
    declaredStandardDayHours: 12,
    payModelRuleId: cycleRuleId,
  }, { config, evidence: 'full', evidenceKey: 'g88-p9-isolated-cycle-create' })
  const body = created.json as Record<string, unknown>
  const rawCycle = [body.cycle, body.pay_cycle, body.payCycle].find((value) => typeof value === 'object' && value !== null) as Record<string, unknown> | undefined
  const cycleId = String(rawCycle?.id ?? body.id ?? '')
  if (!cycleId) throw new HarnessError('AUTOMATION', `P-9 cycle creation response omitted its ID: ${JSON.stringify(body)}`)
  const visible = await p9.readFreeDateCycles(page, { config, evidence: 'shot', evidenceKey: 'g88-p9-isolated-cycle-visible' })
  if (!visible.some((row) => row.value === cycleId)) throw new HarnessError('SELECTOR_NOT_FOUND', 'P-9 did not display the newly created isolated cycle.')
  const added = await p9.addParticipant(page, {
    cycleId,
    personId: rateReadback.personId,
    employmentContractId: rateReadback.contractId,
    routing: rateReadback.routing,
    personalDailyRate: rateReadback.personalDailyRate,
    contractAsOf: rateReadback.contractAsOf,
    cycleStart,
    ...(rateReadback.workPackageId ? { workPackageId: rateReadback.workPackageId } : {}),
  }, { config, evidence: 'full', evidenceKey: 'g88-p9-isolated-cycle-s002-participant' })
  const readback = JSON.parse(query(`
    SELECT json_build_object('cycleId',c.id,'status',c.status,'periodStart',c.period_start::text,'periodEnd',c.period_end::text,
      'participantCount',(SELECT count(*) FROM pay_cycle_participation pp WHERE pp.pay_cycle_id=c.id),
      'S002Participates',EXISTS(SELECT 1 FROM pay_cycle_participation pp WHERE pp.pay_cycle_id=c.id AND pp.person_id='${rateReadback.personId}' AND pp.employment_contract_id='${rateReadback.contractId}'),
      'S014Participates',EXISTS(SELECT 1 FROM pay_cycle_participation pp JOIN person p ON p.id=pp.person_id WHERE pp.pay_cycle_id=c.id AND p.master_job_number='90010'))::text
    FROM pay_cycle c WHERE c.id='${cycleId}'
  `, 'g88-isolated-cycle-final-readback')) as Record<string, unknown>
  const result = {
    database: config.expectedDb,
    sourceCycleId: '01M4ZPK1FYCNXTTF8GR5YWX4G0',
    cycle: readback,
    participant: { alias: 'S002', routing: rateReadback.routing, dailyRate: rateReadback.personalDailyRate },
    nonparticipant: { alias: 'S014', primaryContractParticipation: false, oldSourceCycleParticipation: true },
    httpStatuses: { cycle: created.status, participant: added.status },
    result: readback.participantCount === 1 && readback.S002Participates === true && readback.S014Participates === false ? 'PASS' : 'FAILED',
  }
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/g88-isolated-cycle.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  if (result.result !== 'PASS') throw new HarnessError('DATABASE', `P-9 isolated-cycle SQL readback differs from the one-participant setup: ${JSON.stringify(result.cycle)}`)
  process.stdout.write(`PASS G-88 P-9 isolated cycle ${JSON.stringify({ cycleId, participantCount: readback.participantCount, S014Participates: readback.S014Participates })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
