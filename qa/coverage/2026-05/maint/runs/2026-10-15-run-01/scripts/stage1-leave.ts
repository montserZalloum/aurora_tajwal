import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a7, p5 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type RequestInput = { alias: string; type: 'sick'; date: string; hours: string; source: string[]; whole_day_p5_expressible: boolean }
type RegisteredPerson = { alias: string; personId: string; jobNumber: string }
type LeaveTypeRow = { id: string; name: string; kind: string; annualEntitlement: string; accrualRule: string; windowKind: string; carriesOver: boolean; expiresWithContractYear: boolean; requiresDocument: boolean; countsTowardRest: boolean }

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_maint05_202605'
const siteName = 'MHD صيانة — العطارات'
const clientName = 'شركة العطارات للتشغيل والصيانة (OMCO)'
const annualName = 'إجازة سنوية'
const sickName = 'إجازة مرضية'
const hrLogin = 'QA-MAINT05-HR'
if (config.expectedDb !== database || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 A-7/P-5 leave setup requires the guarded 3640/4813 stack.')
}
const setup = JSON.parse(readFileSync(path.join(config.runDir, 'data/maint05-setup-map.json'), 'utf8')) as {
  database: string
  people: Array<{ alias: string }>
  leave: { requestRows: RequestInput[]; n07WholeDayFallback: { alias: string; type: string; total_hours: string; dates: Array<{ date: string; hours: string; client_calendar_ph: boolean; source: string }> } }
}
const registered = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
if (setup.database !== database || setup.people.length !== 42 || registered.length !== 42) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 leave setup needs the guarded 42-person setup and registration readbacks.')
}
const requestAliases = new Set(['N01', 'N07', 'N16', 'N23'])
const sourceRequests = setup.leave.requestRows.filter((request) => requestAliases.has(request.alias))
const n07Partials = sourceRequests.filter((request) => request.alias === 'N07' && !request.whole_day_p5_expressible)
const n07Fallback = setup.leave.n07WholeDayFallback
if (sourceRequests.filter((request) => request.alias === 'N01').length !== 6
  || sourceRequests.filter((request) => request.alias === 'N07').length < 1
  || sourceRequests.filter((request) => request.alias === 'N16').length !== 6
  || sourceRequests.filter((request) => request.alias === 'N23').length !== 3
  || n07Fallback.alias !== 'N07' || n07Fallback.dates.length !== 3 || Number(n07Fallback.total_hours) !== 24
  || n07Partials.length === 0) {
  throw new HarnessError('CONFIGURATION', 'Maint May sick leave sidecar or N07 whole-day fallback is incomplete.')
}
const requests: Array<{ alias: string; type: 'sick'; from: string; to: string; hours: string; source: string[]; requestMode: string }> = [
  ...sourceRequests.filter((request) => request.alias !== 'N07').map((request) => ({ alias: request.alias, type: 'sick' as const,
    from: request.date, to: request.date, hours: request.hours, source: request.source, requestMode: 'source whole-day sick date' })),
  ...n07Fallback.dates.map((date) => ({ alias: 'N07', type: 'sick' as const,
    from: date.date, to: date.date, hours: date.hours, source: [date.source], requestMode: 'REF whole-day replacement after P-5 duration limitation' })),
]
if (requests.length !== 18 || new Set(requests.map((request) => `${request.alias}:${request.from}`)).size !== requests.length) {
  throw new HarnessError('CONFIGURATION', `Expected 18 unique whole-day P-5 requests after the N07 replacement; got ${requests.length}.`)
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, key: string) => readonlyQuery(sql, { name: `maint05-leave-${key}`, config }).result.trim()
const count = (sql: string, key: string) => Number(query(sql, key))
const save = (file: string, value: unknown) => {
  const output = path.join(config.runDir, 'data', file)
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}
const registeredByAlias = new Map(registered.map((person) => [person.alias, person]))
const approvalAttempts: Array<Record<string, unknown>> = []
const entityRaw = query(`SELECT json_build_object('id',s.legal_entity_id,'client',c.name_ar,'site',s.name_ar)::text
  FROM site s JOIN client c ON c.id=s.client_id WHERE c.name_ar=${quote(clientName)} AND s.name_ar=${quote(siteName)} AND s.archived_at IS NULL`, 'entity-preflight')
if (!entityRaw) throw new HarnessError('DATABASE', 'MAINT05 OMCO site must exist before A-7/P-5 leave setup.')
const entity = JSON.parse(entityRaw) as { id: string; client: string; site: string }
if (entity.client !== clientName || entity.site !== siteName
  || count(`SELECT count(*) FROM legal_entity WHERE id=${quote(entity.id)} AND code='TAJWAL' AND is_default IS TRUE AND status='active'`, 'p0-default-entity') !== 1) {
  throw new HarnessError('DATABASE', `A-7/P-5 must remain under p0's default TAJWAL entity: ${JSON.stringify(entity)}.`)
}
const typeRows = (name: string): LeaveTypeRow[] => JSON.parse(query(`
  SELECT coalesce(json_agg(json_build_object('id',lt.id,'name',lt.name_ar,'kind',lt.kind,
    'annualEntitlement',lt.annual_entitlement_days::text,'accrualRule',lt.accrual_rule,'windowKind',law.window_kind,
    'carriesOver',lt.carries_over,'expiresWithContractYear',lt.expires_with_contract_year,
    'requiresDocument',lt.requires_document,'countsTowardRest',lt.counts_toward_rest_week)
    ORDER BY lt.created_at),'[]'::json)::text
  FROM leave_type lt LEFT JOIN leave_accrual_window law ON law.leave_type_id=lt.id
  WHERE lt.legal_entity_id=${quote(entity.id)} AND lt.name_ar=${quote(name)} AND lt.archived_at IS NULL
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
  // No sourced opening sick balance exists in the Maint setup map, so the Golden E-9 carry-over workaround is not needed.
  { name: sickName, kind: 'sick', annualEntitlement: '14.00', accrualRule: 'annual_grant', windowKind: 'per_contract_year', carriesOver: false,
    expiresWithContractYear: true, requiresDocument: false, countsTowardRest: true, tiers: sickTiers },
]

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: hrLogin })
let typeReadback: unknown = []
let requestsReadback: Array<Record<string, unknown>> = []
let p5UiReadback: Array<Record<string, unknown>> = []
try {
  const hr = await loginAs(context, hrLogin, config)
  const initialTypes = await a7.readTypes(hr, {}, { config })
  const typeResults: Array<Record<string, unknown>> = []
  for (const [index, expected] of expectedTypes.entries()) {
    let saved = typeRows(expected.name)
    if (saved.length > 1) throw new HarnessError('DATABASE', `Duplicate MAINT05 A-7 type ${expected.name}.`)
    const existedBefore = saved.length === 1
    if (!saved.length) {
      const created = await a7.createType(hr, {
        kind: expected.kind as 'annual' | 'sick', name: expected.name,
        annualEntitlement: expected.annualEntitlement, accrualRule: expected.accrualRule as 'monthly_pro_rata' | 'annual_grant',
        windowKind: expected.windowKind as 'per_contract_year', carriesOver: expected.carriesOver,
        expiresWithContractYear: expected.expiresWithContractYear, requiresDocument: expected.requiresDocument,
        countsTowardRest: expected.countsTowardRest, directGrant: false, tiers: expected.tiers,
      }, { config, evidence: 'shot', evidenceKey: index === 0 ? 'stage1-maint05-a7-annual-type' : 'stage1-maint05-a7-sick-type' })
      if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `A-7 ${expected.name} returned HTTP ${created.status}.`, { status: created.status, payload: created.json })
      saved = typeRows(expected.name)
    }
    if (saved.length !== 1) throw new HarnessError('DATABASE', `A-7 ${expected.name} was not persisted exactly once.`)
    const type = saved[0]!
    const actualTiers = tiersFor(type.id)
    const expectedTierRows = expected.tiers.map((tier, tierIndex) => ({ sequence: tierIndex + 1, fromDay: tier.fromDay, toDay: tier.toDay,
      percentage: tier.percentage, condition: tier.conditionKind, evidenceRequired: tier.evidenceRequired }))
    const expectedBasic = type.kind === expected.kind && Number(type.annualEntitlement) === Number(expected.annualEntitlement)
      && type.accrualRule === expected.accrualRule && type.windowKind === expected.windowKind
      && type.carriesOver === expected.carriesOver && type.expiresWithContractYear === expected.expiresWithContractYear
      && type.requiresDocument === expected.requiresDocument && type.countsTowardRest === expected.countsTowardRest
    if (!expectedBasic || JSON.stringify(actualTiers) !== JSON.stringify(expectedTierRows)) {
      throw new HarnessError('DATABASE', `A-7 ${expected.name} saved configuration differs: ${JSON.stringify({ type, actualTiers, expectedTierRows })}.`)
    }
    typeResults.push({ ...type, tiers: actualTiers, created: !existedBefore })
  }
  const finalTypes = await a7.readTypes(hr, { expectedNames: [annualName, sickName] }, { config, evidence: 'shot', evidenceKey: 'stage1-maint05-a7-leave-types-readback' })
  if (!JSON.stringify(finalTypes).includes(annualName) || !JSON.stringify(finalTypes).includes(sickName)) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'A-7 readTypes did not show both Maint leave types.')
  }
  typeReadback = { actor: `${hrLogin} / scoped HR owning role`, initial: initialTypes, final: finalTypes, types: typeResults }

  for (const [index, request] of requests.entries()) {
    const person = registeredByAlias.get(request.alias)
    if (!person) throw new HarnessError('CONFIGURATION', `Missing registered person ${request.alias} for P-5.`)
    const sick = typeRows(sickName)[0]!
    const before = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'status',status,'from',from_date::text,'to',to_date::text)
      ORDER BY requested_at),'[]'::json)::text FROM leave_request WHERE legal_entity_id=${quote(entity.id)}
        AND person_id=${quote(person.personId)} AND leave_type_id=${quote(sick.id)}
        AND from_date=DATE ${quote(request.from)} AND to_date=DATE ${quote(request.to)}`, `request-before-${index}`)) as Array<{ id: string; status: string; from: string; to: string }>
    if (before.length > 1) throw new HarnessError('DATABASE', `Duplicate P-5 ${request.alias}/${request.from} requests.`)
    let requestId = before[0]?.id
    if (!before.length) {
      const created = await p5.createRequest(hr, { person: person.jobNumber, leaveType: sickName, from: request.from, to: request.to },
        { config, ...(index === 0 ? { evidence: 'shot', evidenceKey: 'stage1-maint05-p5-first-sick-request' } : {}) })
      if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `P-5 ${request.alias}/${request.from} returned HTTP ${created.status}.`, { status: created.status })
      requestId = created.requestId
    }
    if (!requestId) throw new HarnessError('AUTOMATION', `P-5 did not return a request ID for ${request.alias}/${request.from}.`)
    const beforeDecision = JSON.parse(query(`SELECT json_build_object('id',id,'status',status,'from',from_date::text,'to',to_date::text)::text
      FROM leave_request WHERE id=${quote(requestId)} AND legal_entity_id=${quote(entity.id)}`, `request-created-${index}`)) as { id: string; status: string; from: string; to: string }
    if (beforeDecision.from !== request.from || beforeDecision.to !== request.to || !['requested', 'approved'].includes(beforeDecision.status)) {
      throw new HarnessError('DATABASE', `P-5 request key differs from its date input: ${JSON.stringify(beforeDecision)}.`)
    }
    let approvalAttempt: Record<string, unknown> = { status: 'already-approved' }
    if (beforeDecision.status === 'requested') {
      try {
        const approved = await p5.approveRequest(hr, { person: person.jobNumber, requestId,
          note: `Approved as a whole-day Maint May 2026 sick request from the supplied sidecar; its dates are synthetic because the source provides aggregate hours only.`,
        }, { config, ...(index === 0 ? { evidence: 'shot', evidenceKey: 'stage1-maint05-p5-first-sick-approval' } : {}) })
        approvalAttempt = { status: approved.status >= 200 && approved.status < 300 ? 'approved' : 'refused', httpStatus: approved.status,
          response: approved.json ?? null }
        if (approved.status < 200 || approved.status >= 300) {
          approvalAttempts.push({ alias: request.alias, date: request.from, ...approvalAttempt })
          if (approved.status !== 409) throw new ProductError('API_NON_2XX', `P-5 ${request.alias}/${request.from} approval returned HTTP ${approved.status}.`, { status: approved.status, payload: approved.json })
        } else approvalAttempts.push({ alias: request.alias, date: request.from, ...approvalAttempt })
      } catch (error) {
        const status = Number((error as { status?: number })?.status)
        if (status !== 409) throw error
        approvalAttempt = { status: 'refused', httpStatus: status, refusal: String((error as Error)?.message ?? error) }
        approvalAttempts.push({ alias: request.alias, date: request.from, ...approvalAttempt })
      }
    }
    const after = JSON.parse(query(`SELECT json_build_object('id',lr.id,'jobNumber',p.master_job_number,'status',lr.status,'from',lr.from_date::text,'to',lr.to_date::text,
      'days',lr.days::text,'countsTowardRest',lr.counts_toward_rest_week,'tierApplied',lr.tier_applied)::text
      FROM leave_request lr JOIN person p ON p.id=lr.person_id WHERE lr.id=${quote(requestId)} AND lr.person_id=${quote(person.personId)} AND lr.legal_entity_id=${quote(entity.id)}`, `request-approved-${index}`)) as {
      id: string; jobNumber: string; status: string; from: string; to: string; days: string; countsTowardRest: boolean | null; tierApplied: unknown[]
    }
    if (!['approved','requested'].includes(after.status) || after.jobNumber !== person.jobNumber || after.from !== request.from || after.to !== request.to
      || Number(after.days) !== 1 || (after.status === 'approved' && (after.countsTowardRest !== true || !Array.isArray(after.tierApplied) || after.tierApplied.length !== 1))) {
      throw new HarnessError('DATABASE', `P-5 sick readback differs for ${request.alias}/${request.from}: ${JSON.stringify(after)}.`)
    }
    requestsReadback.push({ ...after, alias: request.alias, inputHours: request.hours, source: request.source, requestMode: request.requestMode, approvalAttempt })
  }
  for (const alias of ['N01', 'N07', 'N16', 'N23']) {
    const person = registeredByAlias.get(alias)!
    const visible = await p5.readRequests(hr, { person: person.jobNumber, asOf: '2026-05-31' }, { config }) as Array<{ requestId: string; status: string; dateRange: string }>
    const expectedIds = new Set(requestsReadback.filter((row) => row.alias === alias).map((row) => row.id))
    if ([...expectedIds].some((id) => !visible.some((row) => row.requestId === id))) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', `P-5 list omitted a Maint request for ${alias}: ${JSON.stringify(visible)}.`)
    }
    p5UiReadback.push({ alias, expectedRequests: expectedIds.size, visibleRows: visible })
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const peopleValues = registered.map((person) => `(${quote(person.alias)}::text,${quote(person.jobNumber)}::text)`).join(',')
const leaveTypes = typeRows(annualName).concat(typeRows(sickName))
const typeIds = leaveTypes.map((type) => quote(type.id)).join(',')
const balances = JSON.parse(query(`WITH people(alias,job_number) AS (VALUES ${peopleValues}), grouped AS (
  SELECT x.alias,lt.name_ar AS leave_type,coalesce(sum(lb.opening_days),0)::text AS opening_days,
    coalesce(sum(lb.accrued),0)::text AS accrued_days,coalesce(sum(lb.taken),0)::text AS taken_days,
    coalesce(sum(lb.adjusted),0)::text AS adjusted_days,coalesce(sum(lb.available),0)::text AS available_days,count(lb.id) AS ledger_rows
  FROM people x CROSS JOIN leave_type lt LEFT JOIN person p ON p.master_job_number=x.job_number AND p.archived_at IS NULL
  LEFT JOIN leave_balance lb ON lb.person_id=p.id AND lb.leave_type_id=lt.id AND lb.legal_entity_id=${quote(entity.id)}
  WHERE lt.id IN (${typeIds}) GROUP BY x.alias,lt.name_ar)
  SELECT coalesce(json_agg(json_build_object('alias',alias,'leaveType',leave_type,'openingDays',opening_days,'accruedDays',accrued_days,
    'takenDays',taken_days,'adjustedDays',adjusted_days,'availableDays',available_days,'ledgerRows',ledger_rows) ORDER BY alias,leave_type),'[]'::json)::text FROM grouped`, 'final-balances')) as Array<Record<string, unknown>>
const finalRequests = JSON.parse(query(`WITH people(alias,job_number) AS (VALUES ${peopleValues})
  SELECT coalesce(json_agg(json_build_object('id',lr.id,'alias',x.alias,'type',lt.name_ar,
  'from',lr.from_date::text,'to',lr.to_date::text,'days',lr.days::text,'status',lr.status,'tierApplied',lr.tier_applied,
  'countsTowardRest',lr.counts_toward_rest_week) ORDER BY x.alias,lr.from_date),'[]'::json)::text
  FROM leave_request lr JOIN person p ON p.id=lr.person_id JOIN people x ON x.job_number=p.master_job_number JOIN leave_type lt ON lt.id=lr.leave_type_id
  WHERE lr.legal_entity_id=${quote(entity.id)} AND x.alias IN ('N01','N07','N16','N23')
    AND lt.name_ar=${quote(sickName)} AND lr.from_date >= DATE '2026-05-01' AND lr.to_date <= DATE '2026-05-31'`, 'final-requests')) as Array<Record<string, unknown>>
if (finalRequests.length !== 18 || balances.length !== 84) {
  throw new HarnessError('DATABASE', `MAINT05 final leave readback differs: ${JSON.stringify({ requestCount: finalRequests.length, balances: balances.length })}.`)
}
const fallbackOriginals = sourceRequests.filter((request) => request.alias === 'N07').map((request) => ({ date: request.date, hours: request.hours }))
const output = {
  database, legalEntityId: entity.id, site: siteName,
  actors: { createTypesAndRequests: `${hrLogin} / scoped HR owning role`, approveRequests: `${hrLogin} / scoped HR owning role` },
  types: typeReadback,
  balanceReadback: { rows: balances, openingBalancePlansCreated: 0, reason: 'Maint setup map contains no sourced opening leave-balance amounts; Sick values are aggregate hours, and E-9 sick carry-over workaround is therefore not needed.' },
  requests: { rows: finalRequests, actionReadback: requestsReadback, uiReadback: p5UiReadback, approvalAttempts, approvedCount: finalRequests.filter((row) => row.status === 'approved').length,
    refusalCount: approvalAttempts.filter((row) => row.status === 'refused').length, totalCount: finalRequests.length,
    n07PartialHourInputs: n07Partials.map((request) => ({ date: request.date, hours: request.hours, source: request.source })),
    n07OriginalWholeDayInputsReplaced: fallbackOriginals.filter((row) => row.hours === '8'),
    n07Fallback, fallbackApplied: true,
    limitation: 'P-5 request action exposes person, leave type, start/end dates and optional document; it has no hours input. Partial-hour N07 source values cannot be represented as requests, so the REF three-day, 24-hour replacement was used without adding it to the original dates.' },
  p0LeavePolicy: 'Existing p0 default leave rule remains the source for 14/21-day annual tenure tiers, 1–14 sick at 100%, days 15–28 hospitalisation at 100% or medical committee at 50%, annual/sick count toward rest, and sick_carries_over=false.',
}
save('stage1-leave-readback.json', output)
process.stdout.write(`PASS MAINT05 A-7/P-5 setup/readback ${JSON.stringify({ database, leaveTypes: 2,
  requests: finalRequests.length, approved: finalRequests.filter((row) => row.status === 'approved').length,
  approvalRefusals: approvalAttempts.filter((row) => row.status === 'refused').length, balanceRows: balances.length,
  n07Fallback: true, output: 'data/stage1-leave-readback.json' })}\n`)
