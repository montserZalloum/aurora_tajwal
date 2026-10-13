import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type JsonRecord = Record<string, any>
type ContractInput = { id: string; personId: string; alias: string; contractKey: string; contractRole: string; payRate: string; effectiveFrom: string; isPrimary: boolean }
type World = { contracts: ContractInput[]; persons: Array<{ id: string; alias: string; primaryContractId: string; ssEnrolled: boolean; ssRegisteredWage: string | null; ssEnrolledFrom: string | null }>; moneyInputsPerContract: Array<JsonRecord>; [key: string]: any }

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cemo_202607' || config.apiPort !== 3590 || config.appPort !== 4763) {
  throw new HarnessError('CONFIGURATION', 'WC-API requires guarded tajwal_qa_cemo_202607 on ports 3590/4763.')
}
const runDir = config.runDir
const worldPath = path.join(runDir, 'system/world.json')
const world = JSON.parse(readFileSync(worldPath, 'utf8')) as World
if (world.database !== 'tajwal_qa_cemo_202607_snap_world' || world.contracts.length !== 19 || world.moneyInputsPerContract.length !== 19) {
  throw new HarnessError('CONFIGURATION', 'WC-API expects the accepted 14-person, 19-contract _snap_world map.')
}
const contracts = world.contracts.map((row) => ({ ...row }))
const ids = contracts.map((row) => row.id)
const personIds = [...new Set(contracts.map((row) => row.personId))]
const sqlText = (value: string) => `'${value.replaceAll("'", "''")}'`
const sqlArray = (values: string[]) => `ARRAY[${values.map(sqlText).join(',')}]::text[]`

function readFamilyState(name: string): JsonRecord {
  const raw = readonlyQuery(`
    WITH selected AS (SELECT unnest(${sqlArray(ids)}) AS original_id),
    families AS (
      SELECT o.id AS original_id, o.person_id,
             (SELECT s.id FROM employment_contract s WHERE s.supersedes_contract_id=o.id ORDER BY s.created_at DESC LIMIT 1) AS successor_id
        FROM employment_contract o JOIN selected x ON x.original_id=o.id
    )
    SELECT json_build_object(
      'database', current_database(),
      'families', COALESCE((
        SELECT json_agg(json_build_object(
          'original', (SELECT json_build_object('id',o.id,'personId',o.person_id,'siteId',o.site_id,'departmentId',o.department_id,
            'jobTitleId',o.job_title_id,'attendanceType',o.attendance_type,'payRateKind',o.pay_rate_kind,'payRate',o.pay_rate::text,
            'billingRate',o.billing_rate::text,'workPackageId',o.work_package_id,'overtimeEligible',o.overtime_eligible,
            'isPrimary',o.is_primary,'status',o.status,'effectiveFrom',o.effective_from::text,'effectiveTo',o.effective_to::text,
            'deviceWorkCode',o.device_work_code,'supersedesContractId',o.supersedes_contract_id) FROM employment_contract o WHERE o.id=f.original_id),
          'successor', (SELECT json_build_object('id',s.id,'personId',s.person_id,'siteId',s.site_id,'departmentId',s.department_id,
            'jobTitleId',s.job_title_id,'attendanceType',s.attendance_type,'payRateKind',s.pay_rate_kind,'payRate',s.pay_rate::text,
            'billingRate',s.billing_rate::text,'workPackageId',s.work_package_id,'overtimeEligible',s.overtime_eligible,
            'isPrimary',s.is_primary,'status',s.status,'effectiveFrom',s.effective_from::text,'effectiveTo',s.effective_to::text,
            'deviceWorkCode',s.device_work_code,'supersedesContractId',s.supersedes_contract_id) FROM employment_contract s WHERE s.id=f.successor_id),
          'allowances', COALESCE((SELECT json_agg(json_build_object('id',ca.id,'contractId',ca.employment_contract_id,
            'typeId',ca.allowance_type_id,'type',at.name_ar,'scope',ca.scope,'amount',ca.amount::text,
            'validFrom',ca.valid_from::text,'validTo',ca.valid_to::text,'note',ca.note) ORDER BY ca.valid_from,ca.id)
            FROM contract_allowance ca LEFT JOIN allowance_type at ON at.id=ca.allowance_type_id
            WHERE ca.employment_contract_id=f.original_id OR ca.employment_contract_id=f.successor_id), '[]'::json),
          'patterns', COALESCE((SELECT json_agg(json_build_object('id',pa.id,'contractId',pa.employment_contract_id,
            'validFrom',pa.valid_from::text,'validTo',pa.valid_to::text,'departmentId',pa.department_id,
            'patternId',rp.id,'patternCode',rp.code,'patternName',rp.name_ar) ORDER BY pa.valid_from,pa.id)
            FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
            WHERE pa.employment_contract_id=f.original_id OR pa.employment_contract_id=f.successor_id), '[]'::json),
          'person', (SELECT json_build_object('id',p.id,'ssEnrolled',p.ss_enrolled,'ssRegisteredWage',p.ss_registered_wage::text,
            'ssEnrolledFrom',p.ss_enrolled_from::text,'primaryContractId',p.primary_contract_id) FROM person p WHERE p.id=f.person_id),
          'advances', COALESCE((SELECT json_agg(json_build_object('id',a.id,'requestedAmount',a.requested_amount::text,
            'approvedAmount',a.approved_amount::text,'voucherNo',a.voucher_no,'status',a.status,'recoveryStatus',a.recovery_status,
            'issueDate',a.issue_date::text,'firstDuePeriod',a.first_due_period,'instalmentMode',a.instalment_mode,
            'instalmentCount',a.instalment_count,'instalmentAmount',a.instalment_amount::text,
            'installments',COALESCE((SELECT json_agg(json_build_object('sequence',ai.sequence,'duePeriod',ai.due_period,
              'amount',ai.amount::text,'cancelled',ai.cancelled_at IS NOT NULL,'migrationPosted',ai.migration_posted)
              ORDER BY ai.sequence) FROM advance_installment ai WHERE ai.advance_id=a.id),'[]'::json)) ORDER BY a.id)
            FROM advance a WHERE a.person_id=f.person_id), '[]'::json)
        ) ORDER BY f.original_id)
        FROM families f
      ), '[]'::json)
    )::text
  `, { name, config }).result.trim()
  return JSON.parse(raw) as JsonRecord
}

const before = readFamilyState('stage3-cemo-work-code-before')
if (before.database !== config.expectedDb || before.families.length !== 19
  || before.families.some((row: JsonRecord) => !row.original || row.successor || row.original.deviceWorkCode !== null)) {
  throw new HarnessError('DATABASE', `WC-API requires a clean _snap_world restore with 19 unamended, uncoded source contracts: ${JSON.stringify({ database: before.database, families: before.families.length })}.`)
}
const baselinePersons = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',p.id,'ssEnrolled',p.ss_enrolled,'ssRegisteredWage',p.ss_registered_wage::text,
    'ssEnrolledFrom',p.ss_enrolled_from::text,'primaryContractId',p.primary_contract_id) ORDER BY p.master_job_number),'[]'::json)::text
  FROM person p WHERE p.id=ANY(${sqlArray(personIds)})
`, { name: 'stage3-cemo-work-code-person-before', config }).result.trim()

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
const responses: Array<JsonRecord> = []
try {
  const hr = await loginAs(context, 'U-133', config)
  for (const contract of contracts) {
    const workCode = contract.contractRole === 'primary' ? 'CEMO-P' : 'CEMO-S'
    const existing = readonlyQuery(`
      SELECT COALESCE(json_agg(json_build_object('id',id,'deviceWorkCode',device_work_code,'effectiveFrom',effective_from::text,
        'status',status) ORDER BY created_at),'[]'::json)::text
      FROM employment_contract WHERE supersedes_contract_id=${sqlText(contract.id)}
    `, { name: `stage3-cemo-wc-successor-check-${contract.contractKey}`, config }).result.trim()
    const priorSuccessors = JSON.parse(existing) as Array<JsonRecord>
    if (priorSuccessors.length > 0) {
      if (priorSuccessors.length !== 1 || priorSuccessors[0]?.deviceWorkCode !== workCode
        || priorSuccessors[0]?.effectiveFrom !== '2026-07-02') {
        throw new HarnessError('DATABASE', `Existing WC-API successor differs for ${contract.contractKey}: ${JSON.stringify(priorSuccessors)}.`)
      }
      responses.push({ contractKey: contract.contractKey, originalContractId: contract.id, workCode, result: 'already-applied', successorId: priorSuccessors[0].id })
      continue
    }
    const result = await hr.evaluate(async ({ contractId, code }) => {
      const response = await fetch(`/api/contracts/${contractId}/amend`, {
        method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          effective_from: '2026-07-02',
          changes: { device_work_code: code },
          reason: 'WC-API labelled workaround: FR-EMP-15 work_code is not exposed in E-3; July 2026 Cementra Other attribution coverage.',
        }),
      })
      const text = await response.text()
      let body: any = text
      try { body = JSON.parse(text) } catch { /* retain bounded text for a refusal record */ }
      return { status: response.status, body }
    }, { contractId: contract.id, code: workCode }) as { status: number; body: any }
    if (result.status < 200 || result.status >= 300 || !result.body?.successor?.id) {
      throw new ProductError('API_NON_2XX', `WC-API amendment refused for ${contract.contractKey} (HTTP ${result.status}): ${JSON.stringify(result.body).slice(0, 1800)}`, { status: result.status })
    }
    const successorId = String(result.body.successor.id)
    const applied = readonlyQuery(`
      SELECT json_build_object('id',id,'deviceWorkCode',device_work_code,'effectiveFrom',effective_from::text,
        'effectiveTo',effective_to::text,'payRate',pay_rate::text,'isPrimary',is_primary,'status',status,
        'supersedesContractId',supersedes_contract_id)::text
      FROM employment_contract WHERE id=${sqlText(successorId)}
    `, { name: `stage3-cemo-wc-successor-readback-${contract.contractKey}`, config }).result.trim()
    const successor = JSON.parse(applied) as JsonRecord
    if (successor.id !== successorId || successor.deviceWorkCode !== workCode || successor.effectiveFrom !== '2026-07-02'
      || successor.supersedesContractId !== contract.id || successor.payRate !== contract.payRate
      || successor.isPrimary !== contract.isPrimary || successor.status !== 'active') {
      throw new HarnessError('DATABASE', `WC-API successor readback differs for ${contract.contractKey}: ${JSON.stringify(successor)}.`)
    }
    responses.push({ contractKey: contract.contractKey, alias: contract.alias, role: contract.contractRole,
      originalContractId: contract.id, successorId, workCode, effectiveFrom: '2026-07-02', httpStatus: result.status,
      responseKind: 'dated_successor', responseKeys: Object.keys(result.body), readback: successor })
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const after = readFamilyState('stage3-cemo-work-code-after')
const peopleAfter = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',p.id,'ssEnrolled',p.ss_enrolled,'ssRegisteredWage',p.ss_registered_wage::text,
    'ssEnrolledFrom',p.ss_enrolled_from::text,'primaryContractId',p.primary_contract_id) ORDER BY p.master_job_number),'[]'::json)::text
  FROM person p WHERE p.id=ANY(${sqlArray(personIds)})
`, { name: 'stage3-cemo-work-code-person-after', config }).result.trim()
const originalPersonState = JSON.parse(baselinePersons) as Array<JsonRecord>
const finalPersonState = JSON.parse(peopleAfter) as Array<JsonRecord>
if (after.database !== config.expectedDb || after.families.length !== 19 || finalPersonState.length !== 14) {
  throw new HarnessError('DATABASE', `WC-API final readback expected 19 families and 14 people: ${JSON.stringify({ database: after.database, families: after.families.length, people: finalPersonState.length })}.`)
}
const finalByOriginal = new Map((after.families as Array<JsonRecord>).map((family) => [family.original.id, family]))
const beforeByOriginal = new Map((before.families as Array<JsonRecord>).map((family) => [family.original.id, family]))
const activeOn = (row: JsonRecord, date: string) => row.validFrom <= date && (row.validTo === null || row.validTo > date)
const allowanceStateOn = (family: JsonRecord, date: string) => (family.allowances as Array<JsonRecord>)
  .filter((row) => activeOn(row, date))
  .map((row) => `${row.typeId}|${row.scope}|${row.amount}`)
  .sort()
const patternStateOn = (family: JsonRecord, date: string) => (family.patterns as Array<JsonRecord>)
  .filter((row) => activeOn(row, date))
  .map((row) => `${row.patternId}|${row.patternCode}|${row.departmentId}`)
  .sort()
const apiInvariants = contracts.map((source) => {
  const family = finalByOriginal.get(source.id)
  const originalFamily = beforeByOriginal.get(source.id)
  const oldRow = family?.original as JsonRecord | undefined
  const newRow = family?.successor as JsonRecord | undefined
  const wanted = source.contractRole === 'primary' ? 'CEMO-P' : 'CEMO-S'
  const scalarKeys = ['personId','siteId','departmentId','jobTitleId','attendanceType','payRateKind','payRate','billingRate','workPackageId','overtimeEligible']
  const scalarUnchanged = !!oldRow && !!newRow && scalarKeys.every((key) => oldRow[key] === newRow[key])
  const monthlyAllowanceCoverageUnchanged = !!family && !!originalFamily && Array.from({ length: 31 }, (_, i) => `2026-07-${String(i + 1).padStart(2, '0')}`)
    .every((date) => JSON.stringify(allowanceStateOn(originalFamily, date)) === JSON.stringify(allowanceStateOn(family, date)))
  const monthlyPatternCoverageUnchanged = !!family && !!originalFamily && Array.from({ length: 31 }, (_, i) => `2026-07-${String(i + 1).padStart(2, '0')}`)
    .every((date) => JSON.stringify(patternStateOn(originalFamily, date)) === JSON.stringify(patternStateOn(family, date)))
  const advancesUnchanged = !!family && !!originalFamily && JSON.stringify(originalFamily.advances) === JSON.stringify(family.advances)
  return { contractKey: source.contractKey, alias: source.alias, role: source.contractRole,
    workCode: newRow?.deviceWorkCode, effectiveFrom: newRow?.effectiveFrom,
    predecessorEndedAt: oldRow?.effectiveTo, scalarUnchanged,
    monthlyAllowanceCoverageUnchanged, monthlyPatternCoverageUnchanged, advancesUnchanged,
    allowanceIntervals: family?.allowances?.length ?? 0, patternIntervals: family?.patterns?.length ?? 0,
    successorId: newRow?.id, originalId: oldRow?.id,
    codeAndDatesValid: !!oldRow && !!newRow && oldRow.status === 'ended' && oldRow.effectiveTo === '2026-07-02'
      && newRow.status === 'active' && newRow.effectiveFrom === '2026-07-02'
      && newRow.supersedesContractId === source.id && newRow.deviceWorkCode === wanted
      && newRow.isPrimary === source.isPrimary,
  }
})
const personById = new Map((finalPersonState as Array<JsonRecord>).map((row) => [row.id, row]))
const originalPersonById = new Map((originalPersonState as Array<JsonRecord>).map((row) => [row.id, row]))
const people = world.persons.map((source) => {
  const beforePerson = originalPersonById.get(source.id)
  const afterPerson = personById.get(source.id)
  const primary = contracts.find((contract) => contract.personId === source.id && contract.contractRole === 'primary')
  const successorId = primary ? finalByOriginal.get(primary.id)?.successor?.id : null
  return { alias: source.alias, personId: source.id, ssValuesUnchanged: !!beforePerson && !!afterPerson
      && beforePerson.ssEnrolled === afterPerson.ssEnrolled
      && beforePerson.ssRegisteredWage === afterPerson.ssRegisteredWage
      && beforePerson.ssEnrolledFrom === afterPerson.ssEnrolledFrom,
    primaryMovedToSuccessor: afterPerson?.primaryContractId === successorId,
    ssEnrolled: afterPerson?.ssEnrolled, ssRegisteredWage: afterPerson?.ssRegisteredWage,
    primaryContractId: afterPerson?.primaryContractId, primarySuccessorId: successorId }
})
if (apiInvariants.some((row) => !row.scalarUnchanged || !row.codeAndDatesValid || !row.monthlyAllowanceCoverageUnchanged
    || !row.monthlyPatternCoverageUnchanged || !row.advancesUnchanged)
  || people.some((row) => !row.ssValuesUnchanged || !row.primaryMovedToSuccessor)) {
  throw new HarnessError('DATABASE', `WC-API changed a contract scalar, July pattern/allowance coverage, advance schedule, or SS/person-primary state outside the labelled successor move: ${JSON.stringify({ apiInvariants, people })}.`)
}

const worldWc = structuredClone(world)
worldWc.stage = 'world_wc'
worldWc.workCodeWorkaround = { kind: 'WC-API labelled API workaround', endpoint: 'POST /api/contracts/{id}/amend', actor: 'U-133 / HR', effectiveFrom: '2026-07-02', reason: 'The E-3 screen and onboarding screen write device_work_code=null; only the dated contract API accepts the field.' }
worldWc.contracts = world.contracts.map((source: JsonRecord) => {
  const family = finalByOriginal.get(source.id)!
  const successor = family.successor as JsonRecord
  const current = { ...source, id: successor.id, effectiveFrom: successor.effectiveFrom, effectiveTo: successor.effectiveTo,
    status: successor.status, isPrimary: successor.isPrimary, deviceWorkCode: successor.deviceWorkCode,
    allowances: family.allowances.filter((row: JsonRecord) => row.contractId === successor.id),
    patternAssignments: family.patterns.filter((row: JsonRecord) => row.contractId === successor.id),
    sourceContractId: source.id, sourceContractStart: source.effectiveFrom }
  return current
})
worldWc.moneyInputsPerContract = world.moneyInputsPerContract.map((source: JsonRecord) => {
  const family = finalByOriginal.get(source.contractId)!
  return { ...source, sourceContractId: source.contractId, contractId: family.successor.id,
    deviceWorkCode: family.successor.deviceWorkCode, effectiveFrom: family.successor.effectiveFrom }
})
worldWc.persons = world.persons.map((source: JsonRecord) => {
  const match = world.persons.find((p: JsonRecord) => p.id === source.id)
  const primary = contracts.find((contract) => contract.personId === source.id && contract.contractRole === 'primary')
  return { ...source, primaryContractId: primary ? finalByOriginal.get(primary.id)?.successor?.id : source.primaryContractId }
})
worldWc.readback = { ...world.readback, workCodeReadback: 'data/stage3-work-code-api.json' }
const report = {
  database: config.expectedDb, label: 'WC-API labelled workaround', actor: 'U-133 / HR owning role',
  endpoint: 'POST /api/contracts/{id}/amend', effectiveFrom: '2026-07-02',
  bodyChanges: { device_work_code: 'CEMO-P on primary / CEMO-S on second' },
  contractCount: contracts.length, responses,
  readback: { database: after.database, families: after.families, persons: finalPersonState },
  verification: { scalarContractsUnchanged: apiInvariants.every((row) => row.scalarUnchanged),
    codeAndEffectiveDates: apiInvariants.every((row) => row.codeAndDatesValid),
    julyAllowanceCoverage: apiInvariants.every((row) => row.monthlyAllowanceCoverageUnchanged),
    julyPatternCoverage: apiInvariants.every((row) => row.monthlyPatternCoverageUnchanged),
    ssAndPrimaryPersonState: people.every((row) => row.ssValuesUnchanged && row.primaryMovedToSuccessor),
    advancesAndInstallments: apiInvariants.every((row) => row.advancesUnchanged),
    allowanceAndPatternRows: apiInvariants.map(({ contractKey, allowanceIntervals, patternIntervals, monthlyAllowanceCoverageUnchanged, monthlyPatternCoverageUnchanged }) => ({ contractKey, allowanceIntervals, patternIntervals, monthlyAllowanceCoverageUnchanged, monthlyPatternCoverageUnchanged })) },
  apiInvariants, people,
  sourceContractMap: contracts.map((source) => ({ alias: source.alias, contractKey: source.contractKey,
    sourceContractId: source.id, successorContractId: finalByOriginal.get(source.id)?.successor?.id,
    role: source.contractRole, workCode: source.contractRole === 'primary' ? 'CEMO-P' : 'CEMO-S' })),
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage3-work-code-api.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
writeFileSync(path.join(runDir, 'system/world-wc.json'), `${JSON.stringify(worldWc, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, actor: report.actor, endpoint: report.endpoint, contractCount: report.contractCount,
  passed: apiInvariants.filter((row) => row.scalarUnchanged && row.codeAndDatesValid).length,
  ssPeopleUnchanged: people.filter((row) => row.ssValuesUnchanged && row.primaryMovedToSuccessor).length,
  C07: report.sourceContractMap.filter((row) => row.alias === 'C07') })}\n`)
