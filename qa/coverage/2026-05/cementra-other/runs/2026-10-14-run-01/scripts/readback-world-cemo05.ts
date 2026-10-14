import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type Row = Record<string, any>
const config = loadConfig()
assertGuardedDatabase(config)
const stage = process.argv[2]
const snapshotDb = 'tajwal_qa_cemo05_202605_snap_world'
if (stage !== 'world' || config.expectedDb !== snapshotDb || config.apiPort !== 3610 || config.appPort !== 4783) {
  throw new Error(`CEMO05 world readback requires stage=world and the guarded world snapshot on 3610/4783; got ${stage ?? ''}/${config.expectedDb}.`)
}
const readJson = <T>(relative: string): T => JSON.parse(readFileSync(path.join(config.runDir, relative), 'utf8')) as T
const registered = readJson<Array<{ alias: string; jobNumber: string; personId: string }>>('data/registered-people.json')
const setup = readJson<Row>('data/cemo05-world-setup-readback.json')
const setupMap = readJson<Row>('data/cemo05-setup-map.json')
const contractsInput = readJson<Row>('data/cemo05-contract-create-readback.json')
const payroll = readJson<Row>('data/stage1-cemo05-payroll-setup-readback.json')
const rulesInput = readJson<Row>('data/cemo05-site-rules-readback.json')
const allowances = readJson<Row>('data/stage1-cemo05-allowances-readback.json')
const advances = readJson<Row>('data/stage1-e9-cemo05-advances.json')
const boundsInput = readJson<Row>('data/stage1-p8-ss-wage-bound.json')
const taxInput = readJson<Row>('data/workaround-tax-brackets.json')
const deviceInput = readJson<Row>('data/stage1-cemo05-device-readback.json')
const badgesInput = readJson<Row>('data/stage1-cemo05-badge-mappings.json')
const holidayInput = readJson<Row>('data/cemo05-p0-holiday-calendar.json')
const manifest = JSON.parse(readFileSync(path.resolve(config.runDir, '../../punches/manifest.json'), 'utf8')) as { source_employee_count: number; period: string; alias_to_synthetic_badge: Record<string, string> }
const expectedDb = 'tajwal_qa_cemo05_202605'
if (registered.length !== 10 || contractsInput.contractReadback?.length !== 12 || allowances.contractMoneyInputs?.length !== 12
  || manifest.source_employee_count !== 10 || manifest.period !== '2026-05' || holidayInput.database !== expectedDb
  || [setup, payroll, rulesInput, allowances, advances, boundsInput, taxInput, deviceInput, badgesInput].some((row) => row.database !== expectedDb)) {
  throw new Error('CEMO05 readback inputs must all describe the ten-person, twelve-contract May world in the guarded working DB.')
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const arrayText = (values: string[]) => `ARRAY[${values.map(quote).join(',')}]::text[]`
const peopleIds = registered.map((person) => person.personId)
const contractRows = contractsInput.contractReadback as Array<Row & { id: string; contractKey: string; alias: string; contractRole: string; deviceWorkCode: string }>
const contractIds = contractRows.map((contract) => contract.id)
const advanceBatchId = String(advances.batch?.id ?? '')
const deviceSerial = String(deviceInput.device?.serial ?? '')
const baselineRuleSetId = String(rulesInput.p0SystemRuleSetId ?? '')
const activeRuleSetId = String(rulesInput.activeRuleSet?.id ?? '')
const profileId = String(rulesInput.siteProfile?.id ?? '')
const profileRuleSetId = String(rulesInput.siteProfile?.ruleSetId ?? '')
if (!advanceBatchId || !deviceSerial || !baselineRuleSetId || !activeRuleSetId || !profileId || !profileRuleSetId) {
  throw new Error('CEMO05 world readback is missing the profile, active rules, advance batch or device identifiers.')
}

const sql = `
WITH cemo_scope AS (
  SELECT c.id AS client_id,c.name_ar AS client_name,c.created_by AS client_created_by,
    s.id AS site_id,s.name_ar AS site_name,s.profile_id,s.legal_entity_id,
    s.created_by AS site_created_by,d.id AS department_id,d.name_ar AS department_name,d.created_by AS department_created_by
  FROM client c JOIN site s ON s.client_id=c.id JOIN department d ON d.site_id=s.id
  WHERE c.name_ar='شركة سمنترا (Cementra)' AND s.name_ar='سمنترا — الأقسام الأخرى' AND d.name_ar='الراجحي-اقسام'
), selected_people AS (SELECT unnest(${arrayText(peopleIds)}) AS person_id), selected_contracts AS (SELECT unnest(${arrayText(contractIds)}) AS contract_id)
SELECT json_build_object(
  'database',current_database(),'migrationHead',(SELECT max(version)::text FROM schema_migration),
  'scope',(SELECT json_build_object(
    'legalEntityId',cs.legal_entity_id,
    'client',json_build_object('id',cs.client_id,'name',cs.client_name,'createdBy',cs.client_created_by),
    'site',json_build_object('id',cs.site_id,'name',cs.site_name,'profileId',cs.profile_id,'createdBy',cs.site_created_by),
    'department',json_build_object('id',cs.department_id,'name',cs.department_name,'createdBy',cs.department_created_by),
    'billing',json_build_object('payrollOnly',true,
      'workPackageContracts',(SELECT count(*) FROM employment_contract ec WHERE ec.id IN (SELECT contract_id FROM selected_contracts) AND ec.work_package_id IS NOT NULL),
      'billedContracts',(SELECT count(*) FROM employment_contract ec WHERE ec.id IN (SELECT contract_id FROM selected_contracts) AND ec.billing_rate IS NOT NULL))
  ) FROM cemo_scope cs),
  'people',(SELECT coalesce(json_agg(json_build_object('id',p.id,'alias',right(p.name_ar,3),'jobNumber',p.master_job_number,
    'name',p.name_ar,'hireDate',p.hire_date::text,'status',p.status,'primaryContractId',p.primary_contract_id,
    'ssEnrolled',p.ss_enrolled,'ssRegisteredWage',p.ss_registered_wage::text,'ssEnrolledFrom',p.ss_enrolled_from::text,'createdBy',p.created_by)
    ORDER BY p.name_ar),'[]'::json) FROM person p WHERE p.id IN (SELECT person_id FROM selected_people) AND p.archived_at IS NULL),
  'contracts',(SELECT coalesce(json_agg(json_build_object(
    'id',ec.id,'personId',ec.person_id,'alias',right(p.name_ar,3),'jobNumber',p.master_job_number,'siteId',ec.site_id,'departmentId',ec.department_id,
    'jobTitleId',ec.job_title_id,'jobTitle',jt.name_ar,'attendanceType',ec.attendance_type,'effectiveFrom',ec.effective_from::text,'effectiveTo',ec.effective_to::text,
    'payRateKind',ec.pay_rate_kind,'payRate',ec.pay_rate::text,'isPrimary',ec.is_primary,'status',ec.status,'workPackageId',ec.work_package_id,
    'billingRate',ec.billing_rate::text,'deviceWorkCode',ec.device_work_code,'supersedesContractId',ec.supersedes_contract_id,'createdBy',ec.created_by,
    'allowances',(SELECT coalesce(json_agg(json_build_object('id',ca.id,'scope',ca.scope,'amount',ca.amount::text,'validFrom',ca.valid_from::text,
      'validTo',ca.valid_to::text,'allowanceType',at.name_ar,'note',ca.note,'createdBy',ca.created_by) ORDER BY ca.valid_from,ca.id),'[]'::json)
      FROM contract_allowance ca LEFT JOIN allowance_type at ON at.id=ca.allowance_type_id WHERE ca.employment_contract_id=ec.id),
    'patternAssignments',(SELECT coalesce(json_agg(json_build_object('assignmentId',pa.id,'validFrom',pa.valid_from::text,'validTo',pa.valid_to::text,
      'reason',pa.reason,'patternId',rp.id,'patternCode',rp.code,'patternName',rp.name_ar,'patternKind',rp.period_kind,
      'patternStart',rp.period_start::text,'patternEnd',rp.period_end::text,'cycleId',rp.generated_from_cycle_id,
      'mayDays',(SELECT coalesce(json_agg(json_build_object('date',pd.date::text,'kind',pd.day_kind,'seconds',pd.seconds,'shiftId',pd.shift_type_id,'shiftName',st.name_ar) ORDER BY pd.date),'[]'::json)
        FROM pattern_day pd LEFT JOIN shift_type st ON st.id=pd.shift_type_id WHERE pd.roster_pattern_id=rp.id AND pd.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31'))
      ORDER BY pa.valid_from,pa.id),'[]'::json) FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id WHERE pa.employment_contract_id=ec.id)
  ) ORDER BY p.master_job_number,ec.is_primary DESC,ec.created_at,ec.id),'[]'::json)
    FROM employment_contract ec JOIN person p ON p.id=ec.person_id JOIN job_title jt ON jt.id=ec.job_title_id WHERE ec.id IN (SELECT contract_id FROM selected_contracts)),
  'shifts',(SELECT coalesce(json_agg(json_build_object('id',st.id,'name',st.name_ar,'start',st.window_start::text,'end',st.window_end::text,
    'crossesMidnight',st.crosses_midnight,'nominalSeconds',st.nominal_seconds,'handover',st.handover_moment::text,'siteId',st.site_id,'retired',st.retired_at IS NOT NULL)
    ORDER BY st.name_ar),'[]'::json) FROM shift_type st JOIN cemo_scope cs ON cs.site_id=st.site_id WHERE st.name_ar IN ('kk-day-8h','kk-eve-8h')),
  'cycles',(SELECT coalesce(json_agg(json_build_object('id',cd.id,'code',cd.code,'name',cd.name_ar,'lengthDays',cd.cycle_length_days,'anchorDate',cd.anchor_date::text,
    'sequence',cd.shift_sequence,'siteId',cd.scope_site_id,'departmentId',cd.scope_department_id,'retired',cd.retired_at IS NOT NULL) ORDER BY cd.code),'[]'::json)
    FROM cycle_definition cd JOIN cemo_scope cs ON cs.site_id=cd.scope_site_id AND cs.department_id=cd.scope_department_id
    WHERE cd.code IN ('CEMO05-KK-DAY-2026-05','CEMO05-KK-EVE-2026-05')),
  'patterns',(SELECT coalesce(json_agg(json_build_object('id',rp.id,'code',rp.code,'name',rp.name_ar,'periodKind',rp.period_kind,'periodStart',rp.period_start::text,
    'periodEnd',rp.period_end::text,'cycleId',rp.generated_from_cycle_id,'siteId',rp.scope_site_id,'departmentId',rp.scope_department_id,
    'mayDayCount',(SELECT count(*) FROM pattern_day pd WHERE pd.roster_pattern_id=rp.id AND pd.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31'),
    'mayWorkDays',(SELECT count(*) FROM pattern_day pd WHERE pd.roster_pattern_id=rp.id AND pd.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31' AND pd.day_kind='work'),
    'mayRestDays',(SELECT count(*) FROM pattern_day pd WHERE pd.roster_pattern_id=rp.id AND pd.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31' AND pd.day_kind='rest'),
    'mayDayKinds',(SELECT coalesce(json_agg(json_build_object('kind',x.day_kind,'count',x.n) ORDER BY x.day_kind),'[]'::json) FROM (SELECT pd.day_kind,count(*) n FROM pattern_day pd WHERE pd.roster_pattern_id=rp.id AND pd.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31' GROUP BY pd.day_kind) x),
    'mayWorkSeconds',(SELECT coalesce(sum(pd.seconds),0) FROM pattern_day pd WHERE pd.roster_pattern_id=rp.id AND pd.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31' AND pd.day_kind='work'))
    ORDER BY rp.period_kind,rp.code,rp.id),'[]'::json) FROM roster_pattern rp JOIN cemo_scope cs ON cs.site_id=rp.scope_site_id AND cs.department_id=rp.scope_department_id
    WHERE rp.code IN ('CEMO05-KK-DAY-2026-05','CEMO05-KK-EVE-2026-05') AND rp.retired_at IS NULL),
  'siteProfileAndRules',(SELECT json_build_object('profile',json_build_object('id',sp.id,'name',sp.name_ar,'description',sp.description,'ruleSetId',profile_rs.id,'clonedFromId',sp.cloned_from_id),
    'ruleSet',json_build_object('id',profile_rs.id,'name',profile_rs.name,'kind',profile_rs.kind,'status',profile_rs.status,'version',profile_rs.version,'effectiveFrom',profile_rs.effective_from::text,'createdBy',profile_rs.created_by),
    'rules',(SELECT coalesce(json_agg(json_build_object('id',r.id,'kind',r.kind,'templateCode',rt.code,'templateVersion',rt.template_version,'targeting',r.targeting,
      'priority',r.priority,'scopeLevel',r.scope_level,'parameters',r.parameters,'notes',r.notes) ORDER BY r.kind,r.priority,r.id),'[]'::json)
      FROM rule r LEFT JOIN rule_template rt ON rt.id=r.template_id WHERE r.rule_set_id=profile_rs.id AND r.archived_at IS NULL))
    FROM site_profile sp JOIN rule_set profile_rs ON profile_rs.id=sp.rule_set_id JOIN cemo_scope cs ON cs.profile_id=sp.id),
  'activeSiteRuleSet',(SELECT json_build_object('id',rs.id,'name',rs.name,'kind',rs.kind,'status',rs.status,'version',rs.version,'effectiveFrom',rs.effective_from::text,
    'effectiveTo',rs.effective_to::text,'createdBy',rs.created_by,'activatedBy',rs.activated_by,'activatedAt',rs.activated_at::text,
    'rules',(SELECT coalesce(json_agg(json_build_object('id',r.id,'kind',r.kind,'priority',r.priority,'scopeLevel',r.scope_level,'targeting',r.targeting,'parameters',r.parameters,'notes',r.notes) ORDER BY r.kind,r.priority,r.id),'[]'::json)
      FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL)) FROM rule_set rs WHERE rs.id=${quote(activeRuleSetId)}),
  'baselineSystemRuleSet',(SELECT json_build_object('id',rs.id,'name',rs.name,'status',rs.status,'version',rs.version,'effectiveFrom',rs.effective_from::text,
    'ruleCount',(SELECT count(*) FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL),
    'digest',md5(coalesce((SELECT string_agg(r.id||'|'||r.kind||'|'||r.priority||'|'||r.targeting::text||'|'||r.parameters::text,chr(10) ORDER BY r.kind,r.priority,r.id) FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL),'')))
    FROM rule_set rs WHERE rs.id=${quote(baselineRuleSetId)}),
  'ssWageBounds',(SELECT coalesce(json_agg(json_build_object('id',sb.id,'validFrom',sb.valid_from::text,'validTo',sb.valid_to::text,'floor',sb.floor::text,'ceiling',sb.ceiling::text,
    'employeeRate',sb.employee_rate::text,'employerRate',sb.employer_rate::text,'source',sb.source,'confirmed',sb.confirmed) ORDER BY sb.valid_from,sb.id),'[]'::json)
    FROM ss_wage_bound sb WHERE sb.valid_from=DATE '2026-01-01'),
  'advanceBatch',(SELECT json_build_object('id',obb.id,'label',obb.label_ar,'asOfDate',obb.as_of_date::text,'status',obb.status,'controlSource',obb.control_source,'openedBy',obb.opened_by,
    'plans',(SELECT coalesce(json_agg(json_build_object('id',obp.id,'personId',obp.person_id,'kind',obp.kind,'status',obp.status,'amount',obp.amount::text,'hireDate',obp.hire_date::text,
      'sourceRef',obp.source_ref,'voucherNo',obp.voucher_no,'enteredBy',obp.entered_by,'verifiedBy',obp.verified_by,'postedAt',obp.posted_at::text,
      'planInstallments',(SELECT coalesce(json_agg(json_build_object('sequence',oi.sequence,'duePeriod',btrim(oi.due_period::text),'amount',oi.amount::text,'state',oi.state) ORDER BY oi.sequence),'[]'::json) FROM opening_balance_installment oi WHERE oi.plan_id=obp.id),
      'advances',(SELECT coalesce(json_agg(json_build_object('id',a.id,'requestedAmount',a.requested_amount::text,'approvedAmount',a.approved_amount::text,'voucherNo',a.voucher_no,'channel',a.channel,
        'status',a.status,'recoveryStatus',a.recovery_status,'issueDate',a.issue_date::text,'firstDuePeriod',btrim(a.first_due_period::text),'instalmentMode',a.instalment_mode,
        'instalmentCount',a.instalment_count,'instalmentAmount',a.instalment_amount::text,'installments',(SELECT coalesce(json_agg(json_build_object('sequence',ai.sequence,'duePeriod',btrim(ai.due_period::text),
          'amount',ai.amount::text,'cancelled',ai.cancelled_at IS NOT NULL,'migrationPosted',ai.migration_posted) ORDER BY ai.sequence),'[]'::json) FROM advance_installment ai WHERE ai.advance_id=a.id)) ORDER BY a.created_at,a.id),'[]'::json) FROM advance a WHERE a.opening_balance_plan_id=obp.id))
      ORDER BY obp.entered_at,obp.id),'[]'::json) FROM opening_balance_plan obp WHERE obp.batch_id=obb.id)) FROM opening_balance_batch obb WHERE obb.id=${quote(advanceBatchId)}),
  'incomeTax',json_build_object('brackets',(SELECT coalesce(json_agg(json_build_object('id',tb.id,'validFrom',tb.valid_from::text,'validTo',tb.valid_to::text,'sequence',tb.sequence,'lower',tb.lower::text,'upper',tb.upper::text,'rate',tb.rate::text,'annualExemption',tb.annual_exemption::text,'source',tb.source,'confirmed',tb.confirmed) ORDER BY tb.sequence),'[]'::json)
    FROM income_tax_bracket tb WHERE tb.valid_from<=DATE '2026-05-31' AND (tb.valid_to IS NULL OR tb.valid_to>DATE '2026-05-01')),
    'taxableBaseDefinitions',(SELECT coalesce(json_agg(json_build_object('id',tbd.id,'validFrom',tbd.valid_from::text,'validTo',tbd.valid_to::text,'lineTypesIncluded',tbd.line_types_included) ORDER BY tbd.valid_from),'[]'::json) FROM taxable_base_definition tbd WHERE tbd.valid_from<=DATE '2026-05-31' AND (tbd.valid_to IS NULL OR tbd.valid_to>DATE '2026-05-01'))),
  'approvalChain',(SELECT json_build_object('id',ac.id,'name',ac.name_ar,'scopeKind',ac.scope_kind,'scopeRef',ac.scope_ref,'validFrom',ac.valid_from::text,'validTo',ac.valid_to::text,'createdBy',ac.created_by,
    'dailySheetsAtReadback',(SELECT count(*) FROM daily_sheet ds WHERE ds.site_id=(SELECT site_id FROM cemo_scope)),
    'stations',(SELECT coalesce(json_agg(json_build_object('id',ast.id,'sequence',ast.sequence,'roleId',ro.id,'roleCode',ro.code,'roleName',ro.name_ar,'stationKind',ast.station_kind,'required',ast.required,'isExternal',ast.is_external,'holdsSubject',ast.holds_subject,'gates',ast.gates,'turnaroundSlaHours',ast.turnaround_sla_hours) ORDER BY ast.sequence),'[]'::json) FROM approval_station ast JOIN role ro ON ro.id=ast.role_id WHERE ast.chain_id=ac.id))
    FROM approval_chain ac JOIN cemo_scope cs ON ac.scope_ref=cs.client_id WHERE ac.scope_kind='client' AND ac.valid_from=DATE '2026-05-01' AND ac.archived_at IS NULL ORDER BY ac.created_at DESC LIMIT 1),
  'scopedAccounts',(SELECT coalesce(json_agg(json_build_object('login',u.login,'status',u.status,'scopes',(SELECT coalesce(json_agg(json_build_object('kind',ds.scope_kind,'ref',ds.scope_ref,'validFrom',ds.valid_from::text) ORDER BY ds.scope_kind,ds.scope_ref),'[]'::json) FROM data_scope ds WHERE ds.user_account_id=u.id AND ds.withdrawn_at IS NULL)) ORDER BY u.login),'[]'::json)
    FROM user_account u WHERE u.login LIKE 'QA-CEMO05-%'),
  'device',(SELECT json_build_object('id',dv.id,'serial',dv.serial,'name',dv.name,'model',dv.model,'siteId',dv.site_id,'location',dv.location,'badgeSource',dv.badge_source,'connection',dv.connection,'retired',dv.retired_at IS NOT NULL,'createdBy',dv.created_by,
    'eventCount',(SELECT count(*) FROM punch_event pe WHERE pe.device_serial=dv.serial)) FROM device dv WHERE dv.serial=${quote(deviceSerial)} AND dv.retired_at IS NULL ORDER BY dv.created_at DESC LIMIT 1),
  'badgeIdentifiers',(SELECT coalesce(json_agg(json_build_object('id',pi.id,'personId',pi.person_id,'alias',right(p.name_ar,3),'jobNumber',p.master_job_number,'kind',pi.kind,'value',pi.value,'scopeDeviceSerial',pi.scope_device_serial,'scopeSiteId',pi.scope_site_id,'validFrom',pi.valid_from::text,'validTo',pi.valid_to::text,'source',pi.source) ORDER BY p.master_job_number),'[]'::json)
    FROM person_identifier pi JOIN person p ON p.id=pi.person_id WHERE pi.kind='client_badge' AND pi.scope_site_id=(SELECT site_id FROM cemo_scope) AND pi.scope_device_serial IS NULL AND pi.value LIKE 'CEMO-OTHER-O%'),
  'holidayReadback',(SELECT json_build_object('siteLegalEntityId',cs.legal_entity_id,'calendarCountForEntity2026',(SELECT count(*) FROM holiday_calendar hc WHERE hc.legal_entity_id=cs.legal_entity_id AND hc.year=2026),
    'calendars',(SELECT coalesce(json_agg(json_build_object('id',hc.id,'legalEntityId',hc.legal_entity_id,'year',hc.year,'mayDates',(SELECT coalesce(json_agg(json_build_object('date',h.date::text,'name',h.name_ar,'confirmed',h.confirmed_at IS NOT NULL) ORDER BY h.date),'[]'::json) FROM holiday h WHERE h.calendar_id=hc.id AND h.archived_at IS NULL AND h.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31')) ORDER BY hc.id),'[]'::json) FROM holiday_calendar hc WHERE hc.legal_entity_id=cs.legal_entity_id AND hc.year=2026),
    'clientHolidayRecognitionCountForEntity2026',(SELECT count(*) FROM client_holiday_recognition chr JOIN holiday h ON h.id=chr.holiday_id JOIN holiday_calendar hc ON hc.id=h.calendar_id WHERE hc.legal_entity_id=cs.legal_entity_id AND hc.year=2026),
    'siteCalendarLink','holiday_calendar is legal-entity scoped, with no client/site holiday calendar link in this schema',
    'patternDayKindCounts',(SELECT coalesce(json_agg(json_build_object('kind',x.day_kind,'count',x.n) ORDER BY x.day_kind),'[]'::json) FROM (SELECT pd.day_kind,count(*) n FROM pattern_day pd JOIN roster_pattern rp ON rp.id=pd.roster_pattern_id JOIN cemo_scope c2 ON c2.site_id=rp.scope_site_id WHERE rp.code IN ('CEMO05-KK-DAY-2026-05','CEMO05-KK-EVE-2026-05') AND rp.period_kind='monthly_slice' AND pd.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31' GROUP BY pd.day_kind) x),
    'phMarkedMayDays',(SELECT count(*) FROM pattern_day pd JOIN roster_pattern rp ON rp.id=pd.roster_pattern_id JOIN cemo_scope c2 ON c2.site_id=rp.scope_site_id WHERE rp.code IN ('CEMO05-KK-DAY-2026-05','CEMO05-KK-EVE-2026-05') AND rp.period_kind='monthly_slice' AND pd.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31' AND pd.day_kind IN ('ph','public_holiday','holiday'))
  ) FROM cemo_scope cs),
  'preImportState',json_build_object('dailySheetCount',(SELECT count(*) FROM daily_sheet ds WHERE ds.site_id=(SELECT site_id FROM cemo_scope)),
    'devicePunchEventCount',(SELECT count(*) FROM punch_event pe WHERE pe.device_serial=${quote(deviceSerial)}),
    'contractCount',(SELECT count(*) FROM employment_contract ec WHERE ec.id IN (SELECT contract_id FROM selected_contracts)))
)::text
`
const sqlReadback = readonlyQuery(sql, { name: 'cemo05-stage1-world-snapshot-readback', config })
const state = JSON.parse(sqlReadback.result.trim()) as Row
if (sqlReadback.database !== snapshotDb || state.database !== snapshotDb) throw new Error(`CEMO05 world DB readback came from ${sqlReadback.database}/${state.database}.`)
if (!state.scope || state.scope.client?.name !== 'شركة سمنترا (Cementra)' || state.scope.site?.name !== 'سمنترا — الأقسام الأخرى'
  || state.scope.department?.name !== 'الراجحي-اقسام' || Number(state.scope.billing.workPackageContracts) !== 0 || Number(state.scope.billing.billedContracts) !== 0) {
  throw new Error(`CEMO05 scope or payroll-only billing readback differs: ${JSON.stringify(state.scope)}.`)
}

const aliasToPerson = new Map(registered.map((person) => [person.personId, person]))
state.people = (state.people as Row[]).map((person) => ({ ...person, alias: aliasToPerson.get(person.id)?.alias ?? null }))
const personIdsRead = new Set((state.people as Row[]).map((person) => person.id))
if (state.people.length !== 10 || registered.some((person) => !personIdsRead.has(person.personId))) throw new Error(`CEMO05 expected ten approved people, got ${state.people.length}.`)
const aliasToBadge = manifest.alias_to_synthetic_badge
const badgeRows = state.badgeIdentifiers as Row[]
if (badgeRows.length !== 10 || new Set(badgeRows.map((row) => row.value)).size !== 10) throw new Error(`CEMO05 expected ten unique badge mappings, got ${badgeRows.length}.`)
for (const [alias, badge] of Object.entries(aliasToBadge)) {
  const person = registered.find((row) => row.alias === alias)
  const saved = badgeRows.find((row) => row.value === badge)
  if (!person || !saved || saved.personId !== person.personId || saved.jobNumber !== person.jobNumber || saved.alias !== alias
    || saved.kind !== 'client_badge' || saved.scopeDeviceSerial !== null || saved.scopeSiteId !== state.scope.site.id
    || saved.validFrom !== '2026-05-01' || saved.validTo !== null || saved.source !== 'e4_manual_mapping') {
    throw new Error(`CEMO05 E-4 badge readback differs for ${alias}: ${JSON.stringify(saved)}.`)
  }
}

const sourceByKey = new Map<string, Row>()
for (const person of setupMap.people as Row[]) {
  for (const contract of person.contracts as Row[]) sourceByKey.set(String(contract.contractKey), { ...contract, alias: person.alias })
}
const createdById = new Map(contractRows.map((contract) => [contract.id, contract]))
const moneyById = new Map((allowances.contractMoneyInputs as Row[]).map((money) => [money.contractId, money]))
const actualContracts = state.contracts as Row[]
if (actualContracts.length !== 12) throw new Error(`CEMO05 expected twelve persisted contracts, got ${actualContracts.length}.`)
state.contracts = actualContracts.map((contract) => {
  const input = createdById.get(contract.id)
  const source = input ? sourceByKey.get(input.contractKey) : undefined
  const money = moneyById.get(contract.id)
  if (!source || !input || !money) throw new Error(`CEMO05 contract source/money input missing for ${contract.id}.`)
  const expectedPattern = input.contractRole === 'primary' ? 'CEMO05-KK-DAY-2026-05' : 'CEMO05-KK-EVE-2026-05'
  const assignment = (contract.patternAssignments as Row[])[0]
  const expectedAllowance = Number(source.allowanceGeneralJod ?? 0)
  const savedAllowances = (contract.allowances as Row[]).filter((row) => row.scope === 'general')
  if (contract.alias !== input.alias || contract.attendanceType !== 'يوميات' || contract.effectiveFrom !== '2026-05-01' || contract.effectiveTo !== null
    || contract.status !== 'active' || Number(contract.payRate) !== Number(source.payRateJodPerHour) || contract.payRateKind !== 'daily'
    || contract.deviceWorkCode !== input.deviceWorkCode || contract.workPackageId !== null || contract.billingRate !== null || contract.supersedesContractId !== null
    || contract.isPrimary !== (input.contractRole === 'primary') || !assignment || assignment.patternCode !== expectedPattern
    || assignment.validFrom !== '2026-05-01' || (assignment.mayDays as Row[]).length !== 31
    || savedAllowances.length !== (expectedAllowance > 0 ? 1 : 0)
    || (savedAllowances.length === 1 && Number(savedAllowances[0]?.amount) !== expectedAllowance)) {
    throw new Error(`CEMO05 contract/pattern/allowance readback differs for ${input.contractKey}: ${JSON.stringify({ contract, input, expectedPattern, expectedAllowance })}.`)
  }
  return { ...contract, contractKey: input.contractKey, salaryRow: source.salaryRow, contractRole: input.contractRole,
    sourceTitleRaw: source.rawJobTitle, inputTitleTrimmed: source.jobTitle, personalHourlyRateFromSalaryC: source.payRateJodPerHour,
    moneyInputs: money.salaryMoneyColumns }
})
if (state.contracts.filter((contract: Row) => contract.alias === 'O02').length !== 2 || state.contracts.filter((contract: Row) => contract.alias === 'O04').length !== 2
  || state.contracts.filter((contract: Row) => contract.alias !== 'O02' && contract.alias !== 'O04').length !== 8) throw new Error('CEMO05 concurrent contract readback does not match O02/O04 only.')

const shifts = state.shifts as Row[]
const dayShift = shifts.find((row) => row.name === 'kk-day-8h')
const eveShift = shifts.find((row) => row.name === 'kk-eve-8h')
if (shifts.length !== 2 || dayShift?.start !== '08:00:00' || dayShift.end !== '16:00:00' || dayShift.crossesMidnight !== false || dayShift.nominalSeconds !== 28800 || dayShift.handover !== null
  || eveShift?.start !== '16:00:00' || eveShift.end !== '00:00:00' || eveShift.crossesMidnight !== true || eveShift.nominalSeconds !== 28800 || eveShift.handover !== null) {
  throw new Error(`CEMO05 R-1 shifts differ from the two no-break 8h shifts: ${JSON.stringify(shifts)}.`)
}
const patterns = state.patterns as Row[]
const projected = patterns.filter((pattern) => pattern.periodKind === 'monthly_slice')
if (projected.length !== 2 || projected.some((pattern) => Number(pattern.mayDayCount) !== 31 || Number(pattern.mayWorkDays) !== 31
  || Number(pattern.mayRestDays) !== 0 || Number(pattern.mayWorkSeconds) !== 31 * 28800)) throw new Error(`CEMO05 KK May patterns are not 31 work days × 8h: ${JSON.stringify(patterns)}.`)
for (const contract of state.contracts as Row[]) {
  const days = contract.patternAssignments[0].mayDays as Row[]
  const shiftName = contract.contractRole === 'primary' ? 'kk-day-8h' : 'kk-eve-8h'
  if (days.length !== 31 || days.some((day) => day.kind !== 'work' || day.shiftName !== shiftName || Number(day.seconds) !== 28800)) {
    throw new Error(`CEMO05 KK assignment has rest/PH/wrong-shift days for ${contract.contractKey}.`)
  }
}

const expectedEnrolled = new Set(['O02', 'O04', 'O06'])
for (const person of state.people as Row[]) {
  const enrolled = expectedEnrolled.has(person.alias)
  if (person.ssEnrolled !== enrolled || Number(person.ssRegisteredWage) !== (enrolled ? 290 : 0) || person.ssEnrolledFrom !== '2026-05-01'
    || (enrolled && person.hireDate !== '2026-01-01')) throw new Error(`CEMO05 SS/hire-date readback differs for ${person.alias}: ${JSON.stringify(person)}.`)
}
if (state.contracts.some((contract: Row) => (contract.patternAssignments as Row[]).length !== 1)) throw new Error('Every CEMO05 contract must have exactly one KK assignment.')

const ruleSet = state.activeSiteRuleSet as Row
const profileRules = state.siteProfileAndRules as Row
if (profileRules.profile?.id !== profileId || profileRules.profile?.ruleSetId !== profileRuleSetId || ruleSet?.id !== activeRuleSetId
  || ruleSet.kind !== 'system' || ruleSet.status !== 'active' || ruleSet.effectiveFrom !== '2026-05-01'
  || state.baselineSystemRuleSet?.id !== baselineRuleSetId || state.baselineSystemRuleSet?.digest !== rulesInput.p0SystemRuleDigestAfter
  || rulesInput.p0SystemRuleDigestBefore !== rulesInput.p0SystemRuleDigestAfter
  || rulesInput.activation?.completeness?.errorCount !== 0 || rulesInput.activation?.dryRun?.status !== 'complete'
  || rulesInput.activation?.activationPreview?.allowed !== true || Number(rulesInput.activation?.activation?.status) < 200 || Number(rulesInput.activation?.activation?.status) >= 300) {
  throw new Error('CEMO05 site payroll profile activation or unchanged p0 system rule digest could not be verified.')
}
const resolvedSamples = rulesInput.sampleContractsResolved as Row[]
if (resolvedSamples.length !== 3 || resolvedSamples.filter((row) => row.alias === 'O04').length !== 2 || resolvedSamples.filter((row) => row.alias === 'O01').length !== 1) {
  throw new Error(`CEMO05 resolved rule samples must contain O04 P/S and O01: ${JSON.stringify(resolvedSamples)}.`)
}
for (const sample of resolvedSamples) {
  if (!contractIds.includes(sample.contractId) || sample.resolvedRules?.pay_model?.parameters?.rate_source !== 'personal_hourly'
    || sample.resolvedRules?.ot_rule?.parameters?.multiplier !== '1.0000' || sample.resolvedRules?.rest_day_multiplier?.parameters?.enabled !== false
    || sample.resolvedRules?.ph_multiplier?.parameters?.enabled !== false || sample.resolvedRules?.allowance_proration?.parameters?.denominator !== 'pattern_days') {
    throw new Error(`CEMO05 resolved rule sample is incomplete for ${sample.alias}/${sample.contractId}.`)
  }
}

const holiday = state.holidayReadback as Row
if (Number(holiday.calendarCountForEntity2026) !== 0 || (holiday.calendars as Row[]).length !== 0 || Number(holiday.clientHolidayRecognitionCountForEntity2026) !== 0 || Number(holiday.phMarkedMayDays) !== 0
  || holidayInput.calendarCount2026 !== 0 || (holidayInput.calendars2026 as Row[]).length !== 0) {
  throw new Error(`CEMO05 site has an unexpected 2026 legal-entity holiday calendar or PH-marked May pattern days: ${JSON.stringify({ p0: holidayInput, world: holiday })}.`)
}

const bounds = (state.ssWageBounds as Row[]).find((row) => row.validFrom === '2026-01-01')
if (!bounds || Number(bounds.ceiling) !== Number(boundsInput.readback.ceiling) || Number(bounds.employeeRate) !== Number(boundsInput.readback.employee_rate)
  || Number(bounds.employerRate) !== Number(boundsInput.readback.employer_rate) || bounds.floor !== null || bounds.confirmed !== false) throw new Error('CEMO05 P-8 SS bounds differ from recorded input.')
const expectedTax = taxInput.seed_source.brackets as Row[]
const tax = state.incomeTax as Row
if ((tax.brackets as Row[]).length !== expectedTax.length || (tax.taxableBaseDefinitions as Row[]).length !== 1
  || (tax.brackets as Row[]).some((row, i) => Number(row.sequence) !== Number(expectedTax[i]?.sequence) || Number(row.rate) !== Number(expectedTax[i]?.rate)
    || Number(row.lower) !== Number(expectedTax[i]?.lower) || Number(row.annualExemption) !== Number(taxInput.seed_source.annual_exemption))) {
  throw new Error('CEMO05 Jordan-2026 WORKAROUND tax readback differs from the labelled repository seed.')
}

const chain = state.approvalChain as Row
const stationNames = ['مشرف الموقع', 'رئيس القسم', 'الموارد البشرية', 'ممثل العميل']
if (!chain || (chain.stations as Row[]).length !== 4 || (chain.stations as Row[]).some((row, index) => row.roleName !== stationNames[index] || row.required !== true || row.roleCode === 'super_admin')
  || Number(chain.dailySheetsAtReadback) !== 0) throw new Error(`CEMO05 daily-sheet chain/readback differs: ${JSON.stringify(chain)}.`)
const planRows = state.advanceBatch?.plans as Row[] | undefined
const advanceRows = (planRows ?? []).filter((plan) => plan.kind === 'advance_plan')
const hireRows = (planRows ?? []).filter((plan) => plan.kind === 'hire_date')
const plannedMayRecovery = advanceRows.reduce((sum, plan) => sum + Number((plan.planInstallments as Row[])[0]?.amount ?? 0), 0).toFixed(4)
if (state.advanceBatch?.id !== advanceBatchId || state.advanceBatch?.status !== 'posted' || state.advanceBatch?.asOfDate !== '2026-05-01'
  || advanceRows.length !== 5 || hireRows.length !== 3 || plannedMayRecovery !== '500.0000'
  || advanceRows.reduce((sum, plan) => sum + Number(plan.amount), 0) !== 1150
  || advanceRows.some((plan) => (plan.planInstallments as Row[]).some((row) => row.state === 'cancelled'))
  || Number(advances.convention.expectedMayRecoveryJod) !== 500) throw new Error(`CEMO05 E-9 batch/schedules differ: ${JSON.stringify({ status: state.advanceBatch?.status, advanceRows: advanceRows.length, hireRows: hireRows.length, plannedMayRecovery })}.`)

const device = state.device as Row
if (!device || device.id !== deviceInput.device.id || device.serial !== deviceSerial || device.siteId !== state.scope.site.id || device.eventCount !== 0
  || state.preImportState.dailySheetCount !== 0 || state.preImportState.devicePunchEventCount !== 0 || state.preImportState.contractCount !== 12) {
  throw new Error(`CEMO05 device or pre-import state differs: ${JSON.stringify({ device, preImport: state.preImportState })}.`)
}
const accounts = state.scopedAccounts as Row[]
if (accounts.length !== 5 || accounts.some((row) => row.status !== 'active')) throw new Error(`CEMO05 G-29 scoped account readback expected five active personas: ${JSON.stringify(accounts)}.`)

const output = {
  database: snapshotDb,
  stage,
  capturedAtUtc: new Date().toISOString(),
  readback: { queryCount: 1, sqlArtifact: path.relative(config.runDir, sqlReadback.path), mode: 'single read-only SQL snapshot against the immutable _snap_world clone; merged with prior checkpoint readbacks' },
  scope: state.scope,
  scopedAccounts: { actual: state.scopedAccounts, seed: readJson<Row>('data/cemo05-qa-accounts-readback.json'), rolesAndScopes: setup.scopedAccounts },
  persons: state.people,
  contracts: state.contracts,
  payrollSetup: { shifts: state.shifts, cycles: state.cycles, patterns: state.patterns, assignmentsPerContract: (state.contracts as Row[]).map((row) => ({ contractKey: row.contractKey, alias: row.alias, role: row.contractRole, assignment: row.patternAssignments[0] })) },
  publicHolidays: { p0Readback: holidayInput, siteReadback: holiday, conclusion: 'No 2026 holiday calendar exists for the site legal entity and no May KK pattern day is PH-marked; no client calendar/recognition/PH day kind was created.' },
  payrollRules: {
    profile: state.siteProfileAndRules,
    activeSiteRuleSet: state.activeSiteRuleSet,
    baselineSystemRuleSet: state.baselineSystemRuleSet,
    unchangedSystemRuleDigest: { before: rulesInput.p0SystemRuleDigestBefore, after: state.baselineSystemRuleSet.digest },
    configurationAndResolution: rulesInput.rules,
    activation: rulesInput.activation,
    resolvedContractSamples: resolvedSamples,
  },
  socialSecurity: { people: (state.people as Row[]).map((person) => ({ alias: person.alias, enrolled: person.ssEnrolled, registeredWageJod: person.ssRegisteredWage, enrolledFrom: person.ssEnrolledFrom })), wageBounds: state.ssWageBounds },
  advances: { batch: state.advanceBatch, convention: advances.convention, inputPlans: advances.inputPlans, mayRecoveryJod: plannedMayRecovery },
  incomeTax: { label: taxInput.label, source: taxInput.seed_source.source, confirmed: false, brackets: tax.brackets, taxableBaseDefinitions: tax.taxableBaseDefinitions },
  approvalChain: { ...chain, createdBeforeAnySheet: true, configuredBy: setup.actors.approvalChainConfiguration },
  deviceAndBadges: { device, manifest, mappings: state.badgeIdentifiers, setupReadback: deviceInput, mappingReadback: badgesInput },
  moneyInputsByContract: (state.contracts as Row[]).map((contract) => ({ alias: contract.alias, contractKey: contract.contractKey, role: contract.contractRole,
    salaryRow: contract.salaryRow, salaryRateJodPerHour: contract.personalHourlyRateFromSalaryC, moneyInputs: contract.moneyInputs,
    persistedAllowances: contract.allowances })),
  preImportState: { dailySheetCount: state.preImportState.dailySheetCount, devicePunchEventCount: state.preImportState.devicePunchEventCount, importPerformed: false },
}
const outputPath = path.join(config.runDir, 'system/world.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS CEMO05 world snapshot readback ${JSON.stringify({ database: snapshotDb, people: state.people.length, contracts: state.contracts.length, advanceMayRecovery: plannedMayRecovery, output: 'system/world.json' })}\n`)
