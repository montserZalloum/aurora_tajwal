import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a7, e9, p5 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type Balance = { sourceHours: number; nominalDayHours: number; days: number }
type InputPerson = { alias: string; personName: string; hireDate: string; attendanceType: string; openingLeaveBalances: { annual: Balance | null; sick: Balance | null } }
type RegisteredPerson = { alias: string; personId: string; jobNumber: string }
type LeaveRequestInput = { alias: string; type: 'annual' | 'sick'; from: string; to: string; hours: number }
type LeaveTypeRow = { id: string; name: string; kind: string; annualEntitlement: string; accrualRule: string; windowKind: string; carriesOver: boolean; expiresWithContractYear: boolean; requiresDocument: boolean; countsTowardRest: boolean }
type PlanRow = { id: string; sourceRef: string; status: string; kind: string; amount: string; days: string; leaveTypeId: string; anchor: string }

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gold05_202605'
const startDate = '2026-05-01'
const batchName = 'GOLD05-MAY26-LEAVE-BALANCES'
const annualName = 'إجازة سنوية'
const sickName = 'إجازة مرضية'
const hrLogin = 'QA-GOLD05-HR'
const payrollLogin = 'QA-GOLD05-PAYROLL'
if (config.expectedDb !== database || config.apiPort !== 3630 || config.appPort !== 4803) {
  throw new HarnessError('CONFIGURATION', 'GOLD05 A-7/E-9/P-5 leave setup requires the guarded 3630/4803 stack.')
}
const setup = JSON.parse(readFileSync(path.join(config.runDir, 'data/gold05-setup-map.json'), 'utf8')) as { database: string; people: InputPerson[]; leaveRequests: LeaveRequestInput[] }
const registered = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
const hireReadback = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage1-e2-hire-dates.json'), 'utf8')) as { database: string; hire_date: string; succeeded: string[] }
if (setup.database !== database || setup.people.length !== 14 || setup.leaveRequests.length !== 12 || registered.length !== 14
  || hireReadback.database !== database || hireReadback.hire_date !== '2026-01-01'
  || ['D01','D02','D03','D04','D05','D06','D07','D08','D09','D10','D11','D12'].some((alias) => !hireReadback.succeeded.includes(alias))) {
  throw new HarnessError('CONFIGURATION', 'GOLD05 leave setup requires all 14 people, exact 12 leave requests, and the 12 saved E-2 hire placeholders.')
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, key: string) => readonlyQuery(sql, { name: `gold05-leave-${key}`, config }).result.trim()
const count = (sql: string, key: string) => Number(query(sql, key))
const save = (file: string, value: unknown) => {
  const output = path.join(config.runDir, 'data', file)
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}
const registeredByAlias = new Map(registered.map((person) => [person.alias, person]))
const requestInputs = setup.leaveRequests

const entityRaw = query(`SELECT json_build_object('id',legal_entity_id)::text FROM site
  WHERE name_ar='موقع المثلث الذهبي — غير مسمى' AND archived_at IS NULL`, 'entity-preflight')
if (!entityRaw) throw new HarnessError('DATABASE', 'Golden site must exist before A-7/E-9/P-5 leave setup.')
const entityId = (JSON.parse(entityRaw) as { id: string }).id
if (count(`SELECT count(*) FROM legal_entity WHERE id=${quote(entityId)} AND code='TAJWAL' AND is_default IS TRUE AND status='active'`, 'p0-default-entity-check') !== 1) {
  throw new HarnessError('DATABASE', `Leave setup must resolve the active p0 default TAJWAL employing entity; got ${entityId}.`)
}

const typeRows = (name: string): LeaveTypeRow[] => JSON.parse(query(`
  SELECT coalesce(json_agg(json_build_object('id',lt.id,'name',lt.name_ar,'kind',lt.kind,
    'annualEntitlement',lt.annual_entitlement_days::text,'accrualRule',lt.accrual_rule,'windowKind',law.window_kind,
    'carriesOver',lt.carries_over,'expiresWithContractYear',lt.expires_with_contract_year,
    'requiresDocument',lt.requires_document,'countsTowardRest',lt.counts_toward_rest_week)
    ORDER BY lt.created_at),'[]'::json)::text
  FROM leave_type lt LEFT JOIN leave_accrual_window law ON law.leave_type_id=lt.id
  WHERE lt.legal_entity_id=${quote(entityId)} AND lt.name_ar=${quote(name)} AND lt.archived_at IS NULL
`, `type-${name}`)) as LeaveTypeRow[]
const tiersFor = (id: string) => JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('sequence',sequence,'fromDay',from_day,
  'toDay',to_day,'percentage',pay_percentage::text,'condition',condition_kind,'evidenceRequired',condition_evidence_required)
  ORDER BY sequence),'[]'::json)::text FROM leave_tier WHERE leave_type_id=${quote(id)}`, `tiers-${id}`)) as Array<Record<string, unknown>>

const annualTiers = [{ fromDay: 1, toDay: null, percentage: '100.00', conditionKind: 'none' as const, evidenceRequired: false }]
const sickTiers = [
  { fromDay: 1, toDay: 14, percentage: '100.00', conditionKind: 'none' as const, evidenceRequired: false },
  { fromDay: 15, toDay: 28, percentage: '100.00', conditionKind: 'hospitalised' as const, evidenceRequired: true },
  { fromDay: 15, toDay: 28, percentage: '50.00', conditionKind: 'medical_committee' as const, evidenceRequired: true },
]
const expectedTypes = [
  { name: annualName, kind: 'annual', annualEntitlement: '14.00', accrualRule: 'monthly_pro_rata', windowKind: 'per_contract_year', carriesOver: true,
    expiresWithContractYear: false, requiresDocument: false, countsTowardRest: true, tiers: annualTiers },
  // E-9 rejects opening balances for a non-carrying type. Only the A-7 type flag is set to
  // true as the documented entry-workflow workaround; A-10 leave_policy.sick_carries_over
  // remains false and the statutory schedule stays on its existing policy.
  { name: sickName, kind: 'sick', annualEntitlement: '14.00', accrualRule: 'annual_grant', windowKind: 'per_contract_year', carriesOver: true,
    expiresWithContractYear: true, requiresDocument: false, countsTowardRest: true, tiers: sickTiers },
]

const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: hrLogin })
const payrollContext = await createContext(browser, { config, userId: payrollLogin })
let typeResults: unknown = []
let e9Readback: Record<string, unknown> | null = null
let p5UiReadback: Record<string, unknown>[] = []
try {
  const hr = await loginAs(hrContext, hrLogin, config)
  const payroll = await loginAs(payrollContext, payrollLogin, config)

  // A-7: create only missing scoped types, then verify their saved tiers and rest flags.
  typeResults = await a7.readTypes(hr, {}, { config })
  const createdTypes: Array<Record<string, unknown>> = []
  for (const [index, expected] of expectedTypes.entries()) {
    let saved = typeRows(expected.name)
    if (saved.length > 1) throw new HarnessError('DATABASE', `Duplicate Golden A-7 type ${expected.name}.`)
    if (!saved.length) {
      const created = await a7.createType(hr, {
        kind: expected.kind as 'annual' | 'sick', name: expected.name,
        annualEntitlement: expected.annualEntitlement, accrualRule: expected.accrualRule as 'monthly_pro_rata' | 'annual_grant',
        windowKind: expected.windowKind as 'per_contract_year', carriesOver: expected.carriesOver,
        expiresWithContractYear: expected.expiresWithContractYear, requiresDocument: expected.requiresDocument,
        countsTowardRest: expected.countsTowardRest, directGrant: false, tiers: expected.tiers,
      }, { config, ...(index === 0 ? { evidence: 'shot', evidenceKey: 'stage1-gold05-a7-annual-type' } : { evidence: 'shot', evidenceKey: 'stage1-gold05-a7-sick-type' }) })
      if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `A-7 ${expected.name} create returned HTTP ${created.status}.`, { status: created.status })
      createdTypes.push(created as unknown as Record<string, unknown>)
      saved = typeRows(expected.name)
    }
    if (saved.length !== 1) throw new HarnessError('DATABASE', `A-7 ${expected.name} was not persisted exactly once.`)
    const type = saved[0]!
    const expectedBasic = type.kind === expected.kind && Number(type.annualEntitlement) === Number(expected.annualEntitlement)
      && type.accrualRule === expected.accrualRule && type.windowKind === expected.windowKind
      && type.carriesOver === expected.carriesOver && type.expiresWithContractYear === expected.expiresWithContractYear
      && type.requiresDocument === expected.requiresDocument && type.countsTowardRest === expected.countsTowardRest
    const actualTiers = tiersFor(type.id)
    const expectedTierRows = expected.tiers.map((tier, tierIndex) => ({ sequence: tierIndex + 1, fromDay: tier.fromDay, toDay: tier.toDay,
      percentage: tier.percentage, condition: tier.conditionKind, evidenceRequired: tier.evidenceRequired }))
    if (!expectedBasic || JSON.stringify(actualTiers) !== JSON.stringify(expectedTierRows)) {
      throw new HarnessError('DATABASE', `A-7 ${expected.name} saved configuration differs: ${JSON.stringify({ type, actualTiers, expectedTierRows })}.`)
    }
    createdTypes.push({ name: type.name, id: type.id, createdOrReused: saved.length === 1, tiers: actualTiers })
  }
  const a7Ui = await a7.readTypes(hr, { expectedNames: [annualName, sickName] },
    { config, evidence: 'shot', evidenceKey: 'stage1-gold05-a7-leave-types-readback' })
  const uiText = JSON.stringify(a7Ui)
  if (!uiText.includes(annualName) || !uiText.includes(sickName)) throw new ProductError('UI_FEEDBACK_MISMATCH', 'A-7 list readback did not show both Golden leave types.')
  typeResults = [{ actor: hrLogin, action: 'A-7 readTypes/createType', initialReadback: typeResults, finalReadback: a7Ui, types: createdTypes }]

  const annual = typeRows(annualName)[0]!
  const sick = typeRows(sickName)[0]!
  const peopleIds = registered.map((person) => quote(person.jobNumber)).join(',')
  const batchRows = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'status',status,'asOf',as_of_date::text,
    'source',control_source) ORDER BY opened_at),'[]'::json)::text FROM opening_balance_batch WHERE legal_entity_id=${quote(entityId)} AND label_ar=${quote(batchName)}`, 'batch-before')) as Array<{ id: string; status: string; asOf: string; source: string }>
  if (batchRows.length > 1) throw new HarnessError('DATABASE', `Duplicate E-9 Golden leave-balance batches: ${JSON.stringify(batchRows)}.`)

  const planInputs = setup.people.flatMap((person) => (['annual', 'sick'] as const).flatMap((kind) => {
    const balance = person.openingLeaveBalances[kind]
    if (!balance || balance.sourceHours <= 0) return []
    const type = kind === 'annual' ? annual : sick
    return [{ alias: person.alias, jobNumber: registeredByAlias.get(person.alias)!.jobNumber,
      type: kind, typeName: type.name, typeId: type.id, sourceHours: balance.sourceHours,
      nominalDayHours: balance.nominalDayHours, exactDays: balance.days,
      days: (balance.days).toFixed(2), hireDate: person.hireDate,
      sourceRef: `GOLD05-LEAVE-${person.alias}-${kind.toUpperCase()}` }]
  }))
  if (planInputs.length !== 20 || new Set(planInputs.map((plan) => plan.sourceRef)).size !== 20) {
    throw new HarnessError('CONFIGURATION', `GOLD05 E-9 expects 20 positive annual/sick opening balances; found ${planInputs.length}.`)
  }
  const planPeople = new Set(planInputs.map((plan) => plan.alias))
  if (planPeople.size !== 12 || [...planPeople].some((alias) => !hireReadback.succeeded.includes(alias))) {
    throw new HarnessError('CONFIGURATION', `GOLD05 E-9 leave balances must cover the twelve E-2 hire-date placeholders; found ${planPeople.size} people.`)
  }
  const hirePlans = [...planPeople].sort().map((alias) => {
    const person = setup.people.find((row) => row.alias === alias)
    const identity = registeredByAlias.get(alias)
    if (!person || !identity) throw new HarnessError('CONFIGURATION', `Missing Golden person or E-2 hire-date placeholder for ${alias}.`)
    return { alias, personId: identity.personId, jobNumber: identity.jobNumber, hireDate: person.hireDate, sourceRef: `GOLD05-HIRE-${alias}` }
  })
  const planSourceRefs = planInputs.map((plan) => quote(plan.sourceRef)).join(',')
  const existingPlans = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',p.id,'sourceRef',p.source_ref,'status',p.status,
    'kind',p.kind,'amount',p.amount::text,'days',p.days::text,'leaveTypeId',p.leave_type_id,'anchor',p.contract_year_anchor::text)
    ORDER BY p.source_ref),'[]'::json)::text FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id
    WHERE b.legal_entity_id=${quote(entityId)} AND b.label_ar=${quote(batchName)} AND p.source_ref IN (${planSourceRefs})`, 'plans-before')) as PlanRow[]
  const existingByRef = new Map(existingPlans.map((plan) => [plan.sourceRef, plan]))
  if (existingPlans.length !== new Set(existingPlans.map((plan) => plan.sourceRef)).size) throw new HarnessError('DATABASE', 'E-9 has duplicate non-void Golden leave plans.')

  if (!batchRows.length) {
    const opened = await e9.openBatch(hr, { asOf: startDate, label: batchName, source: 'customer' }, { config, evidence: 'shot', evidenceKey: 'stage1-gold05-e9-leave-batch' })
    if (opened.status < 200 || opened.status >= 300) throw new ProductError('API_NON_2XX', `E-9 Golden leave batch returned HTTP ${opened.status}.`, { status: opened.status })
  }
  const batchRead = JSON.parse(query(`SELECT json_build_object('id',id,'status',status,'asOf',as_of_date::text,'source',control_source)::text
    FROM opening_balance_batch WHERE legal_entity_id=${quote(entityId)} AND label_ar=${quote(batchName)}`, 'batch-after')) as { id: string; status: string; asOf: string; source: string }
  if (!batchRead.id || batchRead.asOf !== startDate || batchRead.source !== 'customer') throw new HarnessError('DATABASE', `E-9 Golden leave batch differs: ${JSON.stringify(batchRead)}.`)

  if (batchRead.status !== 'posted') {
    for (const [index, plan] of planInputs.entries()) {
      const existing = existingByRef.get(plan.sourceRef)
      if (existing && (existing.kind !== 'leave_balance' || existing.leaveTypeId !== plan.typeId
        || Number(existing.days) !== Number(plan.days) || existing.anchor !== plan.hireDate)) {
        throw new HarnessError('DATABASE', `Existing E-9 ${plan.sourceRef} differs from the mapped source hours or anchor: ${JSON.stringify(existing)}.`)
      }
      if (!existing) {
        const result = await e9.createPlan(hr, {
          batch: batchName, kind: 'leave_balance', person: plan.jobNumber, sourceRef: plan.sourceRef,
          days: plan.days, leaveType: plan.typeName, contractYearAnchor: plan.hireDate,
          note: `CONVENTION LEAVE-BALANCE-UNIT: ${plan.sourceHours} source hours ÷ ${plan.nominalDayHours} nominal hours/day = ${plan.exactDays} days; E-9 stores two decimal days, entered ${plan.days}. Contract-year anchor uses the saved E-2 hire-date placeholder ${plan.hireDate}; client confirmation pending. Source: Golden May setup-inputs Annual/SICK AI values.`,
        }, { config, ...(index === 0 ? { evidence: 'shot', evidenceKey: 'stage1-gold05-e9-first-leave-plan' } : {}) })
        if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `E-9 ${plan.sourceRef} returned HTTP ${result.status}.`, { status: result.status })
      }
      const current = existing ?? (JSON.parse(query(`SELECT json_build_object('id',p.id,'sourceRef',p.source_ref,'status',p.status,
        'kind',p.kind,'amount',p.amount::text,'days',p.days::text,'leaveTypeId',p.leave_type_id,'anchor',p.contract_year_anchor::text)::text
        FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.legal_entity_id=${quote(entityId)}
          AND b.label_ar=${quote(batchName)} AND p.source_ref=${quote(plan.sourceRef)}`, `plan-created-${plan.alias}-${plan.type}`)) as PlanRow)
      if (!current?.id || current.days !== plan.days || current.leaveTypeId !== plan.typeId) throw new HarnessError('DATABASE', `E-9 plan readback differs for ${plan.sourceRef}: ${JSON.stringify(current)}.`)
      if (current.status === 'entered') {
        const verified = await e9.verifyPlan(payroll, { batch: batchName, sourceRef: plan.sourceRef,
          note: `Verified by ${payrollLogin} against the Golden May setup-inputs AI opening-hour value and CONVENTION LEAVE-BALANCE-UNIT; days are rounded to two decimals by the E-9 storage scale.` },
        { config, ...(index === 0 ? { evidence: 'shot', evidenceKey: 'stage1-gold05-e9-first-leave-plan-verification' } : {}) })
        if (verified.status < 200 || verified.status >= 300) throw new ProductError('API_NON_2XX', `E-9 verify ${plan.sourceRef} returned HTTP ${verified.status}.`, { status: verified.status })
      } else if (!['verified', 'posted'].includes(current.status)) {
        throw new HarnessError('DATABASE', `E-9 ${plan.sourceRef} is ${current.status}, expected entered/verified.`)
      }
    }

    // R-9 requires one independently verified E-9 hire-date plan for every person in this batch.
    // E-2 already saved these explicitly labelled placeholders; the E-9 entries prove the batch cohort.
    for (const [index, plan] of hirePlans.entries()) {
      const savedPersonHireDate = query(`SELECT hire_date::text FROM person WHERE id=${quote(plan.personId)} AND archived_at IS NULL`, `person-hire-date-${plan.alias}`)
      if (savedPersonHireDate !== plan.hireDate) throw new HarnessError('DATABASE', `E-2 hire date differs before the E-9 prerequisite for ${plan.alias}: ${savedPersonHireDate}.`)
      const existing = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',p.id,'status',p.status,'hireDate',p.hire_date::text)
        ORDER BY p.source_ref),'[]'::json)::text FROM opening_balance_plan p
        WHERE p.batch_id=${quote(batchRead.id)} AND p.source_ref=${quote(plan.sourceRef)} AND p.kind='hire_date' AND p.status<>'void'`, `hire-plan-before-${plan.alias}`)) as Array<{ id: string; status: string; hireDate: string }>
      if (existing.length > 1) throw new HarnessError('DATABASE', `Duplicate E-9 hire-date plan ${plan.sourceRef}.`)
      if (!existing.length) {
        const created = await e9.createPlan(hr, { batch: batchName, kind: 'hire_date', person: plan.jobNumber, sourceRef: plan.sourceRef,
          hireDate: plan.hireDate, note: `CONVENTION HIRE-PLACEHOLDER: E-2 saved ${plan.hireDate} for ${plan.alias}; this is a client-input placeholder, not a client-confirmed hire date. Reason: QA placeholder — hire date is a client input (Golden May 2026 coverage).` },
        { config, ...(index === 0 ? { evidence: 'shot', evidenceKey: 'stage1-gold05-e9-first-hire-date-plan' } : {}) })
        if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `E-9 hire-date plan returned HTTP ${created.status} for ${plan.alias}.`, { status: created.status })
      }
      const saved = JSON.parse(query(`SELECT json_build_object('status',p.status,'hireDate',p.hire_date::text)::text
        FROM opening_balance_plan p WHERE p.batch_id=${quote(batchRead.id)} AND p.source_ref=${quote(plan.sourceRef)} AND p.kind='hire_date' AND p.status<>'void'`, `hire-plan-after-${plan.alias}`)) as { status: string; hireDate: string }
      if (saved.hireDate !== plan.hireDate) throw new HarnessError('DATABASE', `E-9 hire-date plan differs from the saved E-2 placeholder for ${plan.alias}: ${JSON.stringify(saved)}.`)
      if (saved.status === 'entered') {
        const verified = await e9.verifyPlan(payroll, { batch: batchName, sourceRef: plan.sourceRef,
          note: `Verified against the exact E-2 QA placeholder already saved for ${plan.alias}; the hire date remains a client input, not client-confirmed.` },
        { config, ...(index === 0 ? { evidence: 'shot', evidenceKey: 'stage1-gold05-e9-first-hire-date-verification' } : {}) })
        if (verified.status < 200 || verified.status >= 300) throw new ProductError('API_NON_2XX', `E-9 hire-date verification returned HTTP ${verified.status} for ${plan.alias}.`, { status: verified.status })
      } else if (!['verified', 'posted'].includes(saved.status)) {
        throw new HarnessError('DATABASE', `E-9 hire-date plan for ${plan.alias} is ${saved.status}, expected entered/verified.`)
      }
    }

    const typeTotals = new Map<string, number>()
    for (const plan of planInputs) typeTotals.set(plan.typeId, (typeTotals.get(plan.typeId) ?? 0) + Number(plan.days))
    const standardControls = [
      { key: 'advances_total', value: '0.0000' }, { key: 'advances_outstanding_total', value: '0.0000' },
      { key: 'advances_withheld_total', value: '0.0000' }, { key: 'withheld_unvouchered_total', value: '0.0000' },
      { key: 'suspense_held_total', value: '0.0000' }, { key: 'ss_registered_wage_total', value: '0.0000' },
      { key: 'hire_date_verified_count', value: `${hirePlans.length}.0000` }, { key: 'persons_in_batch_count', value: `${planPeople.size}.0000` },
      { key: 'in_flight_transfer_count', value: '0.0000' }, { key: 'open_review_item_count', value: '0.0000' },
    ]
    const leaveControls = [...typeTotals.entries()].map(([typeId, total]) => ({ key: `leave_liability_days:${typeId}`, value: total.toFixed(4) }))
    const controls = [...standardControls, ...leaveControls]
    await e9.supplyControlTotals(payroll, {
      batch: batchName,
      suppliedBy: 'QA-derived from user-provided Golden May setup-inputs opening-hour values and CONVENTION LEAVE-BALANCE-UNIT; not an independent control certificate',
      sourceDocumentKey: 'GOLD05-MAY26-LEAVE-BALANCE-CONVENTION',
      controls,
    }, { config, evidence: 'shot', evidenceKey: 'stage1-gold05-e9-leave-controls' })
    const batchStatus = query(`SELECT status FROM opening_balance_batch WHERE id=${quote(batchRead.id)}`, 'batch-status-before-reconcile')
    if (!['reconciled', 'posted'].includes(batchStatus)) {
      const reconciled = await e9.reconcileBatch(payroll, { batch: batchName }, { config, evidence: 'shot', evidenceKey: 'stage1-gold05-e9-leave-reconcile' })
      if (reconciled.status < 200 || reconciled.status >= 300) throw new ProductError('API_NON_2XX', `E-9 leave reconcile returned HTTP ${reconciled.status}.`, { status: reconciled.status })
    }
    const controlRead = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('key',key,'value',control_value::text,'status',status)
      ORDER BY key),'[]'::json)::text FROM migration_control_total WHERE batch_id=${quote(batchRead.id)}`, 'control-readback')) as Array<{ key: string; value: string; status: string }>
    if (controlRead.length !== controls.length || controlRead.some((row) => row.status !== 'match')) {
      throw new HarnessError('DATABASE', `E-9 leave controls do not match the input totals: ${JSON.stringify(controlRead)}.`)
    }
    const posted = await e9.postBatch(payroll, { batch: batchName,
      reason: 'Post the 20 positive Annual/SICK opening balances from the user-provided Golden May inputs under CONVENTION LEAVE-BALANCE-UNIT; two-decimal day precision and the E-2 hire placeholder anchor are recorded.' },
    { config, evidence: 'shot', evidenceKey: 'stage1-gold05-e9-leave-post' })
    if (posted.status < 200 || posted.status >= 300) throw new ProductError('API_NON_2XX', `E-9 leave posting returned HTTP ${posted.status}.`, { status: posted.status })
  }
  const e9Final = JSON.parse(query(`SELECT json_build_object('batch',json_build_object('id',b.id,'status',b.status,'asOf',b.as_of_date::text,'source',b.control_source),
    'plans',coalesce((SELECT json_agg(json_build_object('alias',p.master_job_number,'sourceRef',obp.source_ref,'status',obp.status,
      'kind',obp.kind,'days',obp.days::text,'leaveType',lt.name_ar,'leaveTypeId',obp.leave_type_id,
      'anchor',obp.contract_year_anchor::text,'postedRef',obp.posted_ref)
      ORDER BY obp.source_ref) FROM opening_balance_plan obp JOIN person p ON p.id=obp.person_id JOIN leave_type lt ON lt.id=obp.leave_type_id
      WHERE obp.batch_id=b.id AND obp.kind='leave_balance'),'[]'::json),
    'hireDatePlans',coalesce((SELECT json_agg(json_build_object('alias',substring(obp.source_ref from 'GOLD05-HIRE-(.*)'),'sourceRef',obp.source_ref,
      'status',obp.status,'hireDate',obp.hire_date::text,'postedRef',obp.posted_ref) ORDER BY obp.source_ref)
      FROM opening_balance_plan obp WHERE obp.batch_id=b.id AND obp.kind='hire_date'),'[]'::json),
    'controls',coalesce((SELECT json_agg(json_build_object('key',key,'value',control_value::text,'status',status) ORDER BY key)
      FROM migration_control_total WHERE batch_id=b.id),'[]'::json))::text
    FROM opening_balance_batch b WHERE b.id=${quote(batchRead.id)}`, 'e9-final')) as Record<string, unknown>
  const finalPlans = e9Final.plans as Array<{ status: string; days: string; leaveTypeId: string; anchor: string }>
  const finalHirePlans = e9Final.hireDatePlans as Array<{ alias: string; status: string; hireDate: string }>
  if (!e9Final.batch || (e9Final.batch as { status: string }).status !== 'posted' || finalPlans.length !== 20
    || finalPlans.some((plan) => !['posted', 'verified'].includes(plan.status))
    || finalHirePlans.length !== 12 || finalHirePlans.some((plan) => plan.status !== 'posted' || plan.hireDate !== '2026-01-01')
    || (e9Final.controls as Array<{ status: string }>).some((row) => row.status !== 'match')) {
    throw new HarnessError('DATABASE', `E-9 final leave batch readback differs: ${JSON.stringify(e9Final)}.`)
  }
  e9Readback = { actor: `${hrLogin} / scoped HR creates; ${payrollLogin} / scoped payroll verifies, reconciles and posts`, convention: 'CONVENTION LEAVE-BALANCE-UNIT; 20 positive leave-balance plans plus 12 verified E-2 hire-date prerequisite plans, zero/blank source balances omitted', ...e9Final,
    sourceToEnteredDays: planInputs.map((plan) => ({ alias: plan.alias, type: plan.type, sourceHours: plan.sourceHours,
      nominalDayHours: plan.nominalDayHours, exactDays: plan.exactDays, enteredDays: plan.days,
      rounding: 'nearest 0.01 day because leave balance storage uses two decimal days', anchor: plan.hireDate })) }

  // P-5: create and approve exactly the twelve dated single-day requests from the input map.
  const requestRows: Array<{ id: string; alias: string; type: string; from: string; to: string; status: string }> = []
  for (const [index, request] of requestInputs.entries()) {
    const person = registeredByAlias.get(request.alias)
    const leaveType = request.type === 'annual' ? annual : sick
    if (!person) throw new HarnessError('CONFIGURATION', `Missing registered person ${request.alias} for P-5.`)
    const before = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'status',status,'from',from_date::text,'to',to_date::text)
      ORDER BY requested_at),'[]'::json)::text FROM leave_request WHERE legal_entity_id=${quote(entityId)}
        AND person_id=${quote(person.personId)} AND leave_type_id=${quote(leaveType.id)}
        AND from_date=DATE ${quote(request.from)} AND to_date=DATE ${quote(request.to)}`, `request-before-${index}`)) as Array<{ id: string; status: string; from: string; to: string }>
    if (before.length > 1) throw new HarnessError('DATABASE', `Duplicate P-5 ${request.alias}/${request.type}/${request.from} requests.`)
    let requestId = before[0]?.id
    if (!before.length) {
      const created = await p5.createRequest(hr, { person: person.jobNumber, leaveType: leaveType.name, from: request.from, to: request.to },
        { config, ...(index === 0 ? { evidence: 'shot', evidenceKey: 'stage1-gold05-p5-first-leave-request' } : {}) })
      if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `P-5 ${request.alias}/${request.from} create returned HTTP ${created.status}.`, { status: created.status })
      requestId = created.requestId
    }
    if (!requestId) throw new HarnessError('AUTOMATION', `P-5 did not return a request id for ${request.alias}/${request.from}.`)
    const persistedBeforeDecision = JSON.parse(query(`SELECT json_build_object('id',id,'status',status,'from',from_date::text,'to',to_date::text)::text
      FROM leave_request WHERE id=${quote(requestId)} AND legal_entity_id=${quote(entityId)}`, `request-after-create-${index}`)) as { id: string; status: string; from: string; to: string }
    if (persistedBeforeDecision.from !== request.from || persistedBeforeDecision.to !== request.to || !['requested', 'approved'].includes(persistedBeforeDecision.status)) {
      throw new HarnessError('DATABASE', `P-5 request natural key differs: ${JSON.stringify(persistedBeforeDecision)}.`)
    }
    if (persistedBeforeDecision.status === 'requested') {
      const approved = await p5.approveRequest(hr, { person: person.jobNumber, requestId,
        note: `Approved from Golden May 2026 dated ${request.type} sheet; first statutory tier is paid and counts toward rest.`,
      }, { config, ...(index === 0 ? { evidence: 'shot', evidenceKey: 'stage1-gold05-p5-first-leave-approval' } : {}) })
      if (approved.status < 200 || approved.status >= 300) throw new ProductError('API_NON_2XX', `P-5 ${request.alias}/${request.from} approval returned HTTP ${approved.status}.`, { status: approved.status })
    } else if (persistedBeforeDecision.status !== 'approved') {
      throw new HarnessError('DATABASE', `P-5 request ${requestId} is already ${persistedBeforeDecision.status}.`)
    }
    const after = JSON.parse(query(`SELECT json_build_object('id',id,'status',status,'from',from_date::text,'to',to_date::text,
      'days',days::text,'countsTowardRest',counts_toward_rest_week,'tierApplied',tier_applied)::text
      FROM leave_request WHERE id=${quote(requestId)} AND legal_entity_id=${quote(entityId)}`, `request-after-approval-${index}`)) as { id: string; status: string; from: string; to: string; days: string; countsTowardRest: boolean | null; tierApplied: unknown[] }
    if (after.status !== 'approved' || after.from !== request.from || after.to !== request.to
      || Number(after.days) !== 1 || after.countsTowardRest !== true || !Array.isArray(after.tierApplied) || after.tierApplied.length !== 1) {
      throw new HarnessError('DATABASE', `P-5 approved leave readback differs for ${request.alias}/${request.from}: ${JSON.stringify(after)}.`)
    }
    requestRows.push({ id: after.id, alias: request.alias, type: request.type, from: after.from, to: after.to, status: after.status })
  }

  for (const alias of [...new Set(requestInputs.map((request) => request.alias))]) {
    const person = registeredByAlias.get(alias)!
    const visible = await p5.readRequests(hr, { person: person.jobNumber, asOf: '2026-05-31' }, { config })
    const expectedIds = new Set(requestRows.filter((row) => row.alias === alias).map((row) => row.id))
    const visibleRows = visible as Array<{ requestId: string; status: string; dateRange: string }>
    if ([...expectedIds].some((id) => !visibleRows.some((row) => row.requestId === id && row.status === 'approved'))) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', `P-5 UI list did not show all approved leave requests for ${alias}: ${JSON.stringify(visibleRows)}.`)
    }
    p5UiReadback.push({ alias, expectedRequests: expectedIds.size, visibleRows })
  }

  const balanceRows = JSON.parse(query(`SELECT coalesce(json_agg(to_jsonb(balance_rows) ORDER BY alias, "leaveType"),'[]'::json)::text
    FROM (SELECT p.master_job_number AS alias,lt.name_ar AS "leaveType",
      sum(lb.opening_days)::text AS "openingDays",sum(lb.accrued)::text AS "accruedDays",
      sum(lb.taken)::text AS "takenDays",sum(lb.adjusted)::text AS "adjustedDays",
      sum(lb.available)::text AS "availableDays",count(lb.id) AS "ledgerRows"
      FROM leave_balance lb JOIN person p ON p.id=lb.person_id JOIN leave_type lt ON lt.id=lb.leave_type_id
      WHERE lb.legal_entity_id=${quote(entityId)} AND p.master_job_number IN (${peopleIds})
        AND lt.id IN (${quote(annual.id)},${quote(sick.id)})
      GROUP BY p.master_job_number,lt.name_ar) balance_rows`, 'balance-after-requests')) as Array<Record<string, unknown>>
  const output = {
    database,
    legalEntityId: entityId,
    types: typeResults,
    a10Policy: { unchanged: true, readFrom: 'p0/site-profile rule; statutory sick policy is not changed here' },
    e9: e9Readback,
    openingBalanceInputSummary: {
      positivePlanCount: planInputs.length, zeroOrBlankSourceBalancesOmitted: 8,
      sourceToDays: (e9Readback as { sourceToEnteredDays: unknown[] }).sourceToEnteredDays,
      note: 'A-7 sick type carries_over=true only because E-9 refuses an opening balance for carries_over=false; the A-10 policy remains sick_carries_over=false. E-9 days are stored at 0.01-day precision, and the contract-year anchor uses the saved E-2 placeholder pending client confirmation.',
    },
    requests: { actor: `${hrLogin} / scoped HR via P-5; each approved request is paid and counts toward rest`, inputs: requestInputs, readback: requestRows, p5UiReadback },
    balancesAfterApprovedRequests: balanceRows,
    moneyInputs: { advancePlans: 0, allowances: 0, personalAllowance: 0, manualDifferences: 0, manualDeductions: 0, manualGrossOverrides: 0 },
  }
  save('stage1-gold05-leave-readback.json', output)
  process.stdout.write(`PASS GOLD05 A-7/E-9/P-5 ${JSON.stringify({ database, leaveTypes: 2, openingPlans: planInputs.length, requests: requestRows.length, batch: (e9Readback.batch as { status: string }).status })}\n`)
} finally {
  await closeContext(hrContext)
  await closeContext(payrollContext)
  await browser.close()
}
