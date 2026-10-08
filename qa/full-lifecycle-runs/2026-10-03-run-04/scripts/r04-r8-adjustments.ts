import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'
import { t8 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04b') throw new Error('R8 adjustment gate refuses a non-R04b database.')
const runDir = config.runDir
const actor = 'U-140'
const key = { alias: 'QA-E01', date: '2026-07-21', siteName: 'QA Phosphate R04 Site', departmentName: 'QA Phosphate R04 Operations' }
const stateSql = `SELECT json_build_object(
  'database', current_database(), 'recordId', ar.id, 'contractId', ar.employment_contract_id, 'employee', p.master_job_number,
  'entryDate', to_char(ar.entry_date,'YYYY-MM-DD'), 'deviceSeconds', ar.device_seconds,
  'payableSeconds', ar.payable_seconds,
  'effectiveSegmentSeconds', (SELECT COALESCE(sum(pp.duration_seconds),0)::int FROM punch_pair pp WHERE pp.person_id=ar.person_id AND pp.employment_contract_id=ar.employment_contract_id AND pp.entry_date=ar.entry_date AND pp.superseded_by_pair_id IS NULL AND pp.held_by_item_id IS NULL),
  'adjustments', (SELECT COALESCE(json_agg(json_build_object('kind',a.kind,'from',a.from_seconds,'to',a.to_seconds,'delta',a.to_seconds-a.from_seconds) ORDER BY a.at),'[]'::json) FROM attendance_adjustment a WHERE a.attendance_record_id=ar.id))
 FROM attendance_record ar JOIN person p ON p.id=ar.person_id JOIN site s ON s.id=ar.site_id
 WHERE s.code='QA-PHX-R04-S1' AND p.master_job_number='88161' AND ar.entry_date=DATE '2026-07-21'`
const readState = (name: string) => {
  const raw = readonlyQuery(stateSql, { name, config }).result.trim()
  if (!raw) throw new Error(`R8 ${name} read-back was empty.`)
  return JSON.parse(raw) as { database:string; recordId:string; contractId:string; deviceSeconds:number; payableSeconds:number; effectiveSegmentSeconds:number; adjustments:Array<{kind:string;from:number;to:number;delta:number}> }
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const before = readState('r04-r8-before')
  if (before.database !== config.expectedDb || before.effectiveSegmentSeconds !== 47700 || before.payableSeconds !== 47700
    || before.adjustments.some(row => row.kind === 'discretion' || row.kind === 'approved_reduction')) {
    throw new Error(`R8 candidate does not match the independent precondition: ${JSON.stringify(before)}`)
  }
  const page = await loginAs(context, actor, config)
  const discretion = await t8.createAdjustment(page, {
    ...key, contractId: before.contractId, kind: 'discretion', toHours: '13.5', reasonText: 'تصحيح إداري',
    note: 'QA R8 discretion probe: raise to 13.5 hours, paired with a later approved reduction to the source-supported 13.25-hour base.',
  }, { config, evidence: 'shot', evidenceKey: 'R04-R8-discretion' })
  if (discretion.status < 200 || discretion.status >= 300) throw new Error(`R8 discretion returned HTTP ${discretion.status}.`)
  const afterDiscretion = readState('r04-r8-after-discretion')
  if (afterDiscretion.effectiveSegmentSeconds !== 47700 || afterDiscretion.payableSeconds !== 48600) {
    throw new Error(`R8 discretion did not move payable 47,700→48,600 seconds: ${JSON.stringify(afterDiscretion)}`)
  }
  const reduction = await t8.createAdjustment(page, {
    ...key, contractId: before.contractId, kind: 'approved_reduction', toHours: '13.25', reasonText: 'تصحيح إداري',
    note: 'QA R8 approved-reduction probe: restore payable to the unchanged 13.25-hour effective segment base.',
  }, { config, evidence: 'shot', evidenceKey: 'R04-R8-approved-reduction' })
  if (reduction.status < 200 || reduction.status >= 300) throw new Error(`R8 approved reduction returned HTTP ${reduction.status}.`)
  const after = readState('r04-r8-after-balanced-adjustments')
  if (after.effectiveSegmentSeconds !== 47700 || after.payableSeconds !== 47700
    || after.adjustments.filter(row => row.kind === 'discretion' || row.kind === 'approved_reduction').length !== 2) {
    throw new Error(`R8 balanced adjustment chain did not return to source-supported payable: ${JSON.stringify(after)}`)
  }
  const history = await t8.readAdjustments(page, { ...key, contractId: before.contractId }, { config, evidence: 'shot', evidenceKey: 'R04-R8-adjustment-history' })
  const grace = readonlyQuery(`SELECT json_build_object('database',current_database(),'count',count(*),'zeroDelta',count(*) FILTER (WHERE from_seconds=to_seconds),'employeeDays',count(DISTINCT a.attendance_record_id)) FROM attendance_adjustment a JOIN attendance_record ar ON ar.id=a.attendance_record_id JOIN site s ON s.id=ar.site_id WHERE s.code='QA-PHX-R04-S1' AND ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01' AND a.kind='grace'`, { name: 'r04-r8-grace-readback', config }).result.trim()
  const evidence = { database: config.expectedDb, actor: 'U-140/project_manager', key, before, discretion, afterDiscretion, reduction, after, history, graceEvidence: JSON.parse(grace) }
  await writeFile(`${runDir}/data/r8-adjustments.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
