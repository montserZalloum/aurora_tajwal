import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type Row = Record<string, any>
const config = loadConfig()
assertGuardedDatabase(config)
const stage = process.argv[2]
const snapshotDb = 'tajwal_qa_gas05_202605_snap_world'
if (stage !== 'world' || config.expectedDb !== snapshotDb || config.apiPort !== 3620 || config.appPort !== 4793) {
  throw new Error(`GAS05 world readback requires stage=world and the guarded world snapshot on 3620/4793; got ${stage ?? ''}/${config.expectedDb}.`)
}
const readJson = <T>(relative: string): T => JSON.parse(readFileSync(path.join(config.runDir, relative), 'utf8')) as T
const registered = readJson<Array<{ alias: string; jobNumber: string; personId: string }>>('data/registered-people.json')
const setup = readJson<Row>('data/gas05-world-setup-readback.json')
const setupMap = readJson<Row>('data/gas05-setup-map.json')
const contractsInput = readJson<Row>('data/gas05-contract-create-readback.json')
const payroll = readJson<Row>('data/stage1-gas05-payroll-setup-readback.json')
const rulesInput = readJson<Row>('data/stage1-gas05-site-rules.json')
const allowances = readJson<Row>('data/stage1-gas05-allowances-readback.json')
const advances = readJson<Row>('data/stage1-e9-gas05-advances.json')
const boundsInput = readJson<Row>('data/stage1-p8-ss-wage-bound.json')
const taxInput = readJson<Row>('data/workaround-tax-brackets.json')
const deviceInput = readJson<Row>('data/stage1-gas05-device-readback.json')
const badgesInput = readJson<Row>('data/stage1-gas05-badge-mappings.json')
const holidayInput = payroll.publicHolidays as Row
const manifest = JSON.parse(readFileSync(path.resolve(config.runDir, '../../punches/manifest.json'), 'utf8')) as { source_employee_count: number; period: string; alias_to_synthetic_badge: Record<string, string> }
const expectedDb = 'tajwal_qa_gas05_202605'
if (registered.length !== 17 || contractsInput.contracts?.length !== 17 || allowances.contractMoneyInputs?.length !== 17
  || manifest.source_employee_count !== 17 || manifest.period !== '2026-05' || payroll.database !== expectedDb || holidayInput.year !== 2026
  || [setup, payroll, rulesInput, allowances, advances, boundsInput, taxInput, deviceInput, badgesInput].some((row) => row.database !== expectedDb)) {
  throw new Error('GAS05 readback inputs must all describe the seventeen-person May world in the guarded working DB.')
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const arrayText = (values: string[]) => `ARRAY[${values.map(quote).join(',')}]::text[]`
const peopleIds = registered.map((person) => person.personId)
const contractRows = contractsInput.contracts as Array<Row & { id: string; contractKey: string; alias: string; isPrimary: boolean; deviceWorkCode: string | null }>
const contractIds = contractRows.map((contract) => contract.id)
const advanceBatchId = String(advances.batch?.id ?? '')
const deviceSerial = String(deviceInput.device?.serial ?? '')
const baselineRuleSetId = String(rulesInput.p0SystemRuleSetId ?? '')
const activeRuleSetId = String(rulesInput.activeRuleSet?.id ?? '')
const profileId = String(rulesInput.siteProfile?.id ?? '')
const profileRuleSetId = String(rulesInput.siteProfile?.ruleSetId ?? '')
if (!advanceBatchId || !deviceSerial || !baselineRuleSetId || !activeRuleSetId || !profileId || !profileRuleSetId) {
  throw new Error('GAS05 world readback is missing the profile, active rules, advance batch or device identifiers.')
}

const manifestBadgeValues = Object.values(manifest.alias_to_synthetic_badge)
const sql = `
WITH gas_scope AS (
  SELECT c.id AS client_id,c.name_ar AS client_name,c.created_by AS client_created_by,
    s.id AS site_id,s.name_ar AS site_name,s.profile_id,s.legal_entity_id,
    s.created_by AS site_created_by,d.id AS department_id,d.name_ar AS department_name,d.created_by AS department_created_by
  FROM client c JOIN site s ON s.client_id=c.id JOIN department d ON d.site_id=s.id
  WHERE c.name_ar='شركة العطارات للتشغيل والصيانة (OMCO)' AND s.name_ar='العطارات — مشروع الغاز' AND d.name_ar='GAS CYLINDER'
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
  ) FROM gas_scope cs),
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
    ORDER BY st.name_ar),'[]'::json) FROM shift_type st JOIN gas_scope cs ON cs.site_id=st.site_id WHERE st.name_ar IN ('gas1-day-12h','gas2-night-12h','k-day-8h')),
  'cycles',(SELECT coalesce(json_agg(json_build_object('id',cd.id,'code',cd.code,'name',cd.name_ar,'lengthDays',cd.cycle_length_days,'anchorDate',cd.anchor_date::text,
    'sequence',cd.shift_sequence,'siteId',cd.scope_site_id,'departmentId',cd.scope_department_id,'retired',cd.retired_at IS NOT NULL) ORDER BY cd.code),'[]'::json)
    FROM cycle_definition cd JOIN gas_scope cs ON cs.site_id=cd.scope_site_id AND cs.department_id=cd.scope_department_id
    WHERE cd.code IN ('GAS05-GAS1-4ON4OFF-MAY2026','GAS05-GAS2-4ON4OFF-MAY2026')),
  'patterns',(SELECT coalesce(json_agg(json_build_object('id',rp.id,'code',rp.code,'name',rp.name_ar,'periodKind',rp.period_kind,'periodStart',rp.period_start::text,
    'periodEnd',rp.period_end::text,'cycleId',rp.generated_from_cycle_id,'siteId',rp.scope_site_id,'departmentId',rp.scope_department_id,
    'mayDayCount',(SELECT count(*) FROM pattern_day pd WHERE pd.roster_pattern_id=rp.id AND pd.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31'),
    'mayWorkDays',(SELECT count(*) FROM pattern_day pd WHERE pd.roster_pattern_id=rp.id AND pd.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31' AND pd.day_kind='work'),
    'mayRestDays',(SELECT count(*) FROM pattern_day pd WHERE pd.roster_pattern_id=rp.id AND pd.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31' AND pd.day_kind='rest'),
    'mayDayKinds',(SELECT coalesce(json_agg(json_build_object('kind',x.day_kind,'count',x.n) ORDER BY x.day_kind),'[]'::json) FROM (SELECT pd.day_kind,count(*) n FROM pattern_day pd WHERE pd.roster_pattern_id=rp.id AND pd.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31' GROUP BY pd.day_kind) x),
    'mayWorkSeconds',(SELECT coalesce(sum(pd.seconds),0) FROM pattern_day pd WHERE pd.roster_pattern_id=rp.id AND pd.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31' AND pd.day_kind='work'))
    ORDER BY rp.period_kind,rp.code,rp.id),'[]'::json) FROM roster_pattern rp JOIN gas_scope cs ON cs.site_id=rp.scope_site_id AND cs.department_id=rp.scope_department_id
    WHERE rp.code IN ('GAS05-GAS1-4ON4OFF-MAY2026','GAS05-GAS2-4ON4OFF-MAY2026','GAS05-K-DAILY-MAY2026') AND rp.period_kind='monthly_slice' AND rp.retired_at IS NULL),
  'siteProfileAndRules',(SELECT json_build_object('profile',json_build_object('id',sp.id,'name',sp.name_ar,'description',sp.description,'ruleSetId',profile_rs.id,'clonedFromId',sp.cloned_from_id),
    'ruleSet',json_build_object('id',profile_rs.id,'name',profile_rs.name,'kind',profile_rs.kind,'status',profile_rs.status,'version',profile_rs.version,'effectiveFrom',profile_rs.effective_from::text,'createdBy',profile_rs.created_by),
    'rules',(SELECT coalesce(json_agg(json_build_object('id',r.id,'kind',r.kind,'templateCode',rt.code,'templateVersion',rt.template_version,'targeting',r.targeting,
      'priority',r.priority,'scopeLevel',r.scope_level,'parameters',r.parameters,'notes',r.notes) ORDER BY r.kind,r.priority,r.id),'[]'::json)
      FROM rule r LEFT JOIN rule_template rt ON rt.id=r.template_id WHERE r.rule_set_id=profile_rs.id AND r.archived_at IS NULL))
    FROM site_profile sp JOIN rule_set profile_rs ON profile_rs.id=sp.rule_set_id JOIN gas_scope cs ON cs.profile_id=sp.id),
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
    'plans',(SELECT coalesce(json_agg(json_build_object('id',obp.id,'personId',obp.person_id,'jobNumber',plan_person.master_job_number,'alias',right(plan_person.name_ar,3),'kind',obp.kind,'status',obp.status,'amount',obp.amount::text,'hireDate',obp.hire_date::text,
      'sourceRef',obp.source_ref,'voucherNo',obp.voucher_no,'enteredBy',obp.entered_by,'verifiedBy',obp.verified_by,'postedAt',obp.posted_at::text,
      'planInstallments',(SELECT coalesce(json_agg(json_build_object('sequence',oi.sequence,'duePeriod',btrim(oi.due_period::text),'amount',oi.amount::text,'state',oi.state) ORDER BY oi.sequence),'[]'::json) FROM opening_balance_installment oi WHERE oi.plan_id=obp.id),
      'advances',(SELECT coalesce(json_agg(json_build_object('id',a.id,'requestedAmount',a.requested_amount::text,'approvedAmount',a.approved_amount::text,'voucherNo',a.voucher_no,'channel',a.channel,
        'status',a.status,'recoveryStatus',a.recovery_status,'issueDate',a.issue_date::text,'firstDuePeriod',btrim(a.first_due_period::text),'instalmentMode',a.instalment_mode,
        'instalmentCount',a.instalment_count,'instalmentAmount',a.instalment_amount::text,'installments',(SELECT coalesce(json_agg(json_build_object('sequence',ai.sequence,'duePeriod',btrim(ai.due_period::text),
          'amount',ai.amount::text,'cancelled',ai.cancelled_at IS NOT NULL,'migrationPosted',ai.migration_posted) ORDER BY ai.sequence),'[]'::json) FROM advance_installment ai WHERE ai.advance_id=a.id)) ORDER BY a.created_at,a.id),'[]'::json) FROM advance a WHERE a.opening_balance_plan_id=obp.id))
      ORDER BY obp.entered_at,obp.id),'[]'::json) FROM opening_balance_plan obp LEFT JOIN person plan_person ON plan_person.id=obp.person_id WHERE obp.batch_id=obb.id)) FROM opening_balance_batch obb WHERE obb.id=${quote(advanceBatchId)}),
  'incomeTax',json_build_object('brackets',(SELECT coalesce(json_agg(json_build_object('id',tb.id,'validFrom',tb.valid_from::text,'validTo',tb.valid_to::text,'sequence',tb.sequence,'lower',tb.lower::text,'upper',tb.upper::text,'rate',tb.rate::text,'annualExemption',tb.annual_exemption::text,'source',tb.source,'confirmed',tb.confirmed) ORDER BY tb.sequence),'[]'::json)
    FROM income_tax_bracket tb WHERE tb.valid_from<=DATE '2026-05-31' AND (tb.valid_to IS NULL OR tb.valid_to>DATE '2026-05-01')),
    'taxableBaseDefinitions',(SELECT coalesce(json_agg(json_build_object('id',tbd.id,'validFrom',tbd.valid_from::text,'validTo',tbd.valid_to::text,'lineTypesIncluded',tbd.line_types_included) ORDER BY tbd.valid_from),'[]'::json) FROM taxable_base_definition tbd WHERE tbd.valid_from<=DATE '2026-05-31' AND (tbd.valid_to IS NULL OR tbd.valid_to>DATE '2026-05-01'))),
  'approvalChain',(SELECT json_build_object('id',ac.id,'name',ac.name_ar,'scopeKind',ac.scope_kind,'scopeRef',ac.scope_ref,'validFrom',ac.valid_from::text,'validTo',ac.valid_to::text,'createdBy',ac.created_by,
    'dailySheetsAtReadback',(SELECT count(*) FROM daily_sheet ds WHERE ds.site_id=(SELECT site_id FROM gas_scope)),
    'stations',(SELECT coalesce(json_agg(json_build_object('id',ast.id,'sequence',ast.sequence,'roleId',ro.id,'roleCode',ro.code,'roleName',ro.name_ar,'stationKind',ast.station_kind,'required',ast.required,'isExternal',ast.is_external,'holdsSubject',ast.holds_subject,'gates',ast.gates,'turnaroundSlaHours',ast.turnaround_sla_hours) ORDER BY ast.sequence),'[]'::json) FROM approval_station ast JOIN role ro ON ro.id=ast.role_id WHERE ast.chain_id=ac.id))
    FROM approval_chain ac JOIN gas_scope cs ON ac.scope_ref=cs.client_id WHERE ac.scope_kind='client' AND ac.valid_from=DATE '2026-05-01' AND ac.archived_at IS NULL ORDER BY ac.created_at DESC LIMIT 1),
  'scopedAccounts',(SELECT coalesce(json_agg(json_build_object('login',u.login,'status',u.status,'scopes',(SELECT coalesce(json_agg(json_build_object('kind',ds.scope_kind,'ref',ds.scope_ref,'validFrom',ds.valid_from::text) ORDER BY ds.scope_kind,ds.scope_ref),'[]'::json) FROM data_scope ds WHERE ds.user_account_id=u.id AND ds.withdrawn_at IS NULL)) ORDER BY u.login),'[]'::json)
    FROM user_account u WHERE u.login IN ('QA-GAS05-HR','QA-GAS05-PAYROLL','QA-GAS05-SUPERVISOR','QA-GAS05-CLIENT','QA-GAS05-DEPARTMENT-HEAD','U-140')),
  'device',(SELECT json_build_object('id',dv.id,'serial',dv.serial,'name',dv.name,'model',dv.model,'siteId',dv.site_id,'location',dv.location,'badgeSource',dv.badge_source,'connection',dv.connection,'retired',dv.retired_at IS NOT NULL,'createdBy',dv.created_by,
    'eventCount',(SELECT count(*) FROM punch_event pe WHERE pe.device_serial=dv.serial)) FROM device dv WHERE dv.serial=${quote(deviceSerial)} AND dv.retired_at IS NULL ORDER BY dv.created_at DESC LIMIT 1),
  'badgeIdentifiers',(SELECT coalesce(json_agg(json_build_object('id',pi.id,'personId',pi.person_id,'alias',right(p.name_ar,3),'jobNumber',p.master_job_number,'kind',pi.kind,'value',pi.value,'scopeDeviceSerial',pi.scope_device_serial,'scopeSiteId',pi.scope_site_id,'validFrom',pi.valid_from::text,'validTo',pi.valid_to::text,'source',pi.source) ORDER BY p.master_job_number),'[]'::json)
    FROM person_identifier pi JOIN person p ON p.id=pi.person_id WHERE pi.kind='client_badge' AND pi.scope_site_id=(SELECT site_id FROM gas_scope) AND pi.scope_device_serial IS NULL AND pi.value = ANY(${arrayText(manifestBadgeValues)})),
  'holidayReadback',(SELECT json_build_object('siteLegalEntityId',cs.legal_entity_id,'calendarCountForEntity2026',(SELECT count(*) FROM holiday_calendar hc WHERE hc.legal_entity_id=cs.legal_entity_id AND hc.year=2026),
    'calendars',(SELECT coalesce(json_agg(json_build_object('id',hc.id,'legalEntityId',hc.legal_entity_id,'year',hc.year,'mayDates',(SELECT coalesce(json_agg(json_build_object('date',h.date::text,'name',h.name_ar,'confirmed',h.confirmed_at IS NOT NULL) ORDER BY h.date),'[]'::json) FROM holiday h WHERE h.calendar_id=hc.id AND h.archived_at IS NULL AND h.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31')) ORDER BY hc.id),'[]'::json) FROM holiday_calendar hc WHERE hc.legal_entity_id=cs.legal_entity_id AND hc.year=2026),
    'clientHolidayRecognitionCountForEntity2026',(SELECT count(*) FROM client_holiday_recognition chr JOIN holiday h ON h.id=chr.holiday_id JOIN holiday_calendar hc ON hc.id=h.calendar_id WHERE hc.legal_entity_id=cs.legal_entity_id AND hc.year=2026),
    'siteCalendarLink','holiday_calendar is legal-entity scoped, with no client/site holiday calendar link in this schema',
    'patternDayKindCounts',(SELECT coalesce(json_agg(json_build_object('kind',x.day_kind,'count',x.n) ORDER BY x.day_kind),'[]'::json) FROM (SELECT pd.day_kind,count(*) n FROM pattern_day pd JOIN roster_pattern rp ON rp.id=pd.roster_pattern_id JOIN gas_scope c2 ON c2.site_id=rp.scope_site_id WHERE rp.code IN ('GAS05-GAS1-4ON4OFF-MAY2026','GAS05-GAS2-4ON4OFF-MAY2026','GAS05-K-DAILY-MAY2026') AND rp.period_kind='monthly_slice' AND pd.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31' GROUP BY pd.day_kind) x),
    'phMarkedMayDays',(SELECT count(*) FROM pattern_day pd JOIN roster_pattern rp ON rp.id=pd.roster_pattern_id JOIN gas_scope c2 ON c2.site_id=rp.scope_site_id WHERE rp.code IN ('GAS05-GAS1-4ON4OFF-MAY2026','GAS05-GAS2-4ON4OFF-MAY2026','GAS05-K-DAILY-MAY2026') AND rp.period_kind='monthly_slice' AND pd.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31' AND pd.day_kind IN ('ph','public_holiday','holiday'))
  ) FROM gas_scope cs),
  'preImportState',json_build_object('dailySheetCount',(SELECT count(*) FROM daily_sheet ds WHERE ds.site_id=(SELECT site_id FROM gas_scope)),
    'devicePunchEventCount',(SELECT count(*) FROM punch_event pe WHERE pe.device_serial=${quote(deviceSerial)}),
    'contractCount',(SELECT count(*) FROM employment_contract ec WHERE ec.id IN (SELECT contract_id FROM selected_contracts)))
)::text
`
const sqlReadback = readonlyQuery(sql, { name: 'gas05-stage1-world-snapshot-readback', config })
const state = JSON.parse(sqlReadback.result.trim()) as Row
if (sqlReadback.database !== snapshotDb || state.database !== snapshotDb) throw new Error(`GAS05 world DB readback came from ${sqlReadback.database}/${state.database}.`)
if (!state.scope || state.scope.client?.name !== 'شركة العطارات للتشغيل والصيانة (OMCO)' || state.scope.site?.name !== 'العطارات — مشروع الغاز'
  || state.scope.department?.name !== 'GAS CYLINDER' || Number(state.scope.billing.workPackageContracts) !== 0 || Number(state.scope.billing.billedContracts) !== 0) {
  throw new Error(`GAS05 scope or payroll-only billing readback differs: ${JSON.stringify(state.scope)}.`)
}

const aliasToPerson = new Map(registered.map((person) => [person.personId, person]))
state.people = (state.people as Row[]).map((person) => ({ ...person, alias: aliasToPerson.get(person.id)?.alias ?? null }))
const personIdsRead = new Set((state.people as Row[]).map((person) => person.id))
const expectedAliases = new Set((setupMap.people as Row[]).map((person) => String(person.alias)))
if (state.people.length !== 17 || registered.some((person) => !personIdsRead.has(person.personId))
  || new Set((state.people as Row[]).map((person) => person.alias)).size !== 17
  || [...expectedAliases].some((alias) => !(state.people as Row[]).some((person) => person.alias === alias))) {
  throw new Error(`GAS05 expected all seventeen approved people exactly once, got ${state.people.length}.`)
}
const aliasToBadge = manifest.alias_to_synthetic_badge
state.badgeIdentifiers = (state.badgeIdentifiers as Row[]).map((row) => ({
  ...row,
  alias: aliasToPerson.get(String(row.personId))?.alias ?? null,
}))
const badgeRows = state.badgeIdentifiers as Row[]
if (badgeRows.length !== 17 || new Set(badgeRows.map((row) => row.value)).size !== 17) throw new Error(`GAS05 expected seventeen unique badge mappings, got ${badgeRows.length}.`)
for (const [alias, badge] of Object.entries(aliasToBadge)) {
  const person = registered.find((row) => row.alias === alias)
  const saved = badgeRows.find((row) => row.value === badge)
  if (!person || !saved || saved.personId !== person.personId || saved.jobNumber !== person.jobNumber || saved.alias !== alias
    || saved.kind !== 'client_badge' || saved.scopeDeviceSerial !== null || saved.scopeSiteId !== state.scope.site.id
    || saved.validFrom !== '2026-05-01' || saved.validTo !== null || saved.source !== 'e4_manual_mapping') {
    throw new Error(`GAS05 E-4 badge readback differs for ${alias}: ${JSON.stringify(saved)}.`)
  }
}

const sourceByKey = new Map<string, Row>()
for (const person of setupMap.people as Row[]) sourceByKey.set(String(person.contractKey), person)
const createdById = new Map(contractRows.map((contract) => [contract.id, contract]))
const moneyById = new Map((allowances.contractMoneyInputs as Row[]).map((money) => [money.contractId, money]))
const actualContracts = state.contracts as Row[]
if (actualContracts.length !== 17) throw new Error(`GAS05 expected seventeen persisted contracts, got ${actualContracts.length}.`)
const databasePatternCode = new Map<string, string>([
  ['GAS1', 'GAS05-GAS1-4ON4OFF-MAY2026'],
  ['GAS2', 'GAS05-GAS2-4ON4OFF-MAY2026'],
  ['K', 'GAS05-K-DAILY-MAY2026'],
])
state.contracts = actualContracts.map((contract) => {
  const input = createdById.get(contract.id)
  const source = input ? sourceByKey.get(input.contractKey) : undefined
  const money = moneyById.get(contract.id)
  if (!source || !input || !money) throw new Error(`GAS05 contract source/money input missing for ${contract.id}.`)
  const expectedPattern = databasePatternCode.get(String(source.patternCode))
  const assignment = (contract.patternAssignments as Row[])[0]
  const expectedAllowance = Number(source.allowanceGeneralJod ?? 0)
  const savedAllowances = (contract.allowances as Row[]).filter((row) => row.scope === 'general')
  if (!expectedPattern || input.alias !== source.alias || input.contractKey !== source.contractKey
    || contract.personId !== input.personId || contract.siteId !== state.scope.site.id || contract.departmentId !== state.scope.department.id
    || contract.attendanceType !== source.attendanceType || contract.jobTitle !== source.jobTitle
    || contract.effectiveFrom !== source.contractStart || contract.effectiveTo !== source.contractEnd
    || contract.status !== 'active' || Number(contract.payRate) !== Number(source.payRate) || contract.payRateKind !== source.expectedPayRateKind
    || contract.deviceWorkCode !== input.deviceWorkCode || contract.workPackageId !== null || contract.billingRate !== null || contract.supersedesContractId !== null
    || contract.isPrimary !== true || !assignment || assignment.patternCode !== expectedPattern
    || assignment.validFrom !== source.contractStart || assignment.validTo !== null || (assignment.mayDays as Row[]).length !== 31
    || savedAllowances.length !== (expectedAllowance > 0 ? 1 : 0)
    || (savedAllowances.length === 1 && Number(savedAllowances[0]?.amount) !== expectedAllowance)) {
    throw new Error(`GAS05 contract/pattern/allowance readback differs for ${input.contractKey}: ${JSON.stringify({ contract, input, expectedPattern, expectedAllowance })}.`)
  }
  return { ...contract, alias: source.alias, contractKey: input.contractKey, sourcePattern: source.patternCode,
    salaryRow: source.salaryRow, contractRole: source.contractRole, jobTitleConvention: source.jobTitleConvention,
    payRateUnitRuling: source.payRateUnitRuling, payRateSource: source.payRateSource,
    monthlySalaryNotUsedForDailyRate: source.sourceMonthlySalaryNotUsedForDailyRate,
    moneyInputs: money.sourceMoneyInputs }
})
if (new Set((state.contracts as Row[]).map((contract) => contract.alias)).size !== 17
  || (state.contracts as Row[]).some((contract) => (state.contracts as Row[]).filter((other) => other.alias === contract.alias).length !== 1)) {
  throw new Error('GAS05 requires exactly one primary P contract for every alias G01–G17.')
}
for (const person of state.people as Row[]) {
  const contract = (state.contracts as Row[]).find((row) => row.personId === person.id)
  if (!contract || person.primaryContractId !== contract.id) throw new Error(`GAS05 primary contract linkage differs for ${person.alias}.`)
}

const shifts = state.shifts as Row[]
const expectedShifts = [
  { name: 'gas1-day-12h', start: '08:00:00', end: '20:00:00', crossesMidnight: false, nominalSeconds: 43200 },
  { name: 'gas2-night-12h', start: '20:00:00', end: '08:00:00', crossesMidnight: true, nominalSeconds: 43200 },
  { name: 'k-day-8h', start: '08:00:00', end: '16:00:00', crossesMidnight: false, nominalSeconds: 28800 },
]
if (shifts.length !== expectedShifts.length || expectedShifts.some((expected) => {
  const actual = shifts.find((row) => row.name === expected.name)
  return !actual || actual.start !== expected.start || actual.end !== expected.end || actual.crossesMidnight !== expected.crossesMidnight
    || Number(actual.nominalSeconds) !== expected.nominalSeconds || actual.handover !== null || actual.retired !== false
})) throw new Error(`GAS05 R-1 shift readback differs from the three no-break shifts: ${JSON.stringify(shifts)}.`)

const patterns = state.patterns as Row[]
const patternSpecs: Record<string, Row> = {
  GAS1: { code: 'GAS05-GAS1-4ON4OFF-MAY2026', sampleAlias: 'G01', shift: 'gas1-day-12h', requiredHours: 156, secondsPerWorkDay: 43200,
    expectedClasses: ['public_holiday', 'rest', 'rest', 'rest', 'rest', 'public_holiday'] },
  GAS2: { code: 'GAS05-GAS2-4ON4OFF-MAY2026', sampleAlias: 'G04', shift: 'gas2-night-12h', requiredHours: 144, secondsPerWorkDay: 43200,
    expectedClasses: ['rest', 'public_holiday', 'public_holiday', 'public_holiday', 'public_holiday', 'rest'] },
  K: { code: 'GAS05-K-DAILY-MAY2026', sampleAlias: 'G02', shift: 'k-day-8h', requiredHours: 248, secondsPerWorkDay: 28800,
    expectedClasses: Array(6).fill('public_holiday') },
}
const dayClassReadbackByPattern: Row[] = []
if (patterns.length !== 3 || Object.keys(patternSpecs).some((code) => !patterns.some((pattern) => pattern.code === patternSpecs[code]!.code && pattern.periodKind === 'monthly_slice'))) {
  throw new Error(`GAS05 expected one May monthly projection for each GAS1/GAS2/K pattern: ${JSON.stringify(patterns)}.`)
}
const payrollPatternByCode = new Map((payroll.patterns as Row[]).map((pattern) => [String(pattern.pattern), pattern]))
for (const [patternName, spec] of Object.entries(patternSpecs)) {
  const savedPattern = patterns.find((pattern) => pattern.code === spec.code && pattern.periodKind === 'monthly_slice')!
  const sourcePattern = payrollPatternByCode.get(patternName)
  const sample = (state.contracts as Row[]).find((contract) => contract.alias === spec.sampleAlias)
  const assignment = sample?.patternAssignments?.[0] as Row | undefined
  const days = (assignment?.mayDays ?? []) as Row[]
  const scheduledDates = days.filter((day) => Number(day.seconds) > 0).map((day) => String(day.date))
  const expectedClasses = spec.expectedClasses as string[]
  const may25To30 = days.filter((day) => String(day.date) >= '2026-05-25' && String(day.date) <= '2026-05-30')
  const expectedDays = sourcePattern?.expectedReadmeScheduleWorkDates as string[] | undefined
  const actualDaysFromInput = sourcePattern?.actualScheduleWorkDates as string[] | undefined
  const requiredHours = Number((payroll.requiredHours as Row)[patternName])
  if (!sourcePattern || !sample || !assignment || assignment.patternCode !== spec.code || days.length !== 31
    || Number(savedPattern.mayDayCount) !== 31 || requiredHours !== spec.requiredHours
    || Number(sourcePattern.expectedRequiredHoursFromRuling) !== spec.requiredHours
    || Number(savedPattern.mayWorkSeconds) !== (patternName === 'K' ? 25 : patternName === 'GAS1' ? 13 : 12) * Number(spec.secondsPerWorkDay)
    || JSON.stringify(scheduledDates) !== JSON.stringify(expectedDays) || JSON.stringify(actualDaysFromInput) !== JSON.stringify(expectedDays)
    || may25To30.length !== 6 || may25To30.some((day, index) => day.kind !== expectedClasses[index] || Number(day.seconds) !== (day.kind === 'rest' ? 0 : Number(spec.secondsPerWorkDay)))) {
    throw new Error(`GAS05 ${patternName} May schedule/required-hours/PH-day-class readback differs: ${JSON.stringify({ savedPattern, sourcePattern, assignment, requiredHours }).slice(0, 5000)}.`)
  }
  const expectedWorkDays = patternName === 'GAS1' ? 13 : patternName === 'GAS2' ? 12 : 25
  const expectedRestDays = patternName === 'GAS1' ? 16 : patternName === 'GAS2' ? 15 : 0
  const expectedPhDays = patternName === 'GAS1' ? 2 : patternName === 'GAS2' ? 4 : 6
  const dayKinds = savedPattern.mayDayKinds as Row[]
  const countKind = (kind: string) => Number(dayKinds.find((row) => row.kind === kind)?.count ?? 0)
  if (Number(savedPattern.mayWorkDays) !== expectedWorkDays || Number(savedPattern.mayRestDays) !== expectedRestDays
    || countKind('public_holiday') !== expectedPhDays) throw new Error(`GAS05 ${patternName} May day-class totals differ: ${JSON.stringify(savedPattern)}.`)
  dayClassReadbackByPattern.push({ pattern: patternName, contractAlias: spec.sampleAlias, patternCode: spec.code,
    expectedReadmeScheduleWorkDates: expectedDays, actualScheduleWorkDates: scheduledDates, matchesPunchesReadme: true,
    expectedRequiredHours: spec.requiredHours, actualRequiredHours: requiredHours,
    scheduledWorkDaysByClass: { work: expectedWorkDays, rest: expectedRestDays, publicHoliday: expectedPhDays },
    may25To30: may25To30.map((day) => ({ date: day.date, dayKind: day.kind, seconds: day.seconds, shiftName: day.shiftName })) })
}
for (const contract of state.contracts as Row[]) {
  const source = sourceByKey.get(contract.contractKey)
  const expectedPattern = source ? databasePatternCode.get(String(source.patternCode)) : undefined
  const assignment = (contract.patternAssignments as Row[])[0]
  if ((contract.patternAssignments as Row[]).length !== 1 || !expectedPattern || assignment.patternCode !== expectedPattern
    || assignment.validFrom !== '2026-05-01' || assignment.validTo !== null
    || (assignment.mayDays as Row[]).length !== 31
    || (assignment.mayDays as Row[]).some((day) => day.kind === 'rest'
      ? Number(day.seconds) !== 0 || day.shiftName !== null
      : day.shiftName !== patternSpecs[String(source!.patternCode)]!.shift
        || Number(day.seconds) !== Number(patternSpecs[String(source!.patternCode)]!.secondsPerWorkDay))) {
    throw new Error(`GAS05 assignment differs from its group pattern for ${contract.contractKey}.`)
  }
}

const expectedEnrolled = new Set(['G01', 'G03', 'G04', 'G07', 'G08', 'G09', 'G10', 'G15', 'G16', 'G17'])
for (const person of state.people as Row[]) {
  const enrolled = expectedEnrolled.has(person.alias)
  const source = (setupMap.people as Row[]).find((row) => row.alias === person.alias)
  if (!source || person.ssEnrolled !== enrolled || Number(person.ssRegisteredWage) !== (enrolled ? 290 : 0)
    || person.ssEnrolledFrom !== (enrolled ? source.contractStart : null)
    || person.hireDate !== (source.hireDate ?? source.contractStart)) throw new Error(`GAS05 SS/hire-date readback differs for ${person.alias}: ${JSON.stringify(person)}.`)
}

const ruleSet = state.activeSiteRuleSet as Row
const profileRules = state.siteProfileAndRules as Row
if (profileRules.profile?.id !== profileId || profileRules.profile?.ruleSetId !== profileRuleSetId || ruleSet?.id !== activeRuleSetId
  || ruleSet.status !== 'active' || ruleSet.effectiveFrom !== '2026-05-01' || rulesInput.activeRuleSet?.effective_from !== '2026-05-01'
  || state.baselineSystemRuleSet?.id !== baselineRuleSetId || state.baselineSystemRuleSet?.digest !== rulesInput.p0SystemRuleDigestAfter
  || rulesInput.p0SystemRuleDigestBefore !== rulesInput.p0SystemRuleDigestAfter
  || rulesInput.sourceProfileDigestBefore !== rulesInput.sourceProfileDigestAfter) {
  throw new Error('GAS05 active site payroll rules or unchanged source/system rule digests could not be verified.')
}
const resolvedSamples = rulesInput.sampleContractsResolved as Row[]
const expectedSamples = new Map([['G01', { attendanceType: 'شفتات', pattern: 'GAS1', requiredHours: 156, hourlyBase: 290 / 156, workDays: 13 }],
  ['G04', { attendanceType: 'شفتات', pattern: 'GAS2', requiredHours: 144, hourlyBase: 290 / 144, workDays: 12 }],
  ['G02', { attendanceType: 'يوميات', pattern: 'K', requiredHours: 248, hourlyBase: 14 / 8, workDays: 25 }]])
if (resolvedSamples.length !== 3 || [...expectedSamples.keys()].some((alias) => !resolvedSamples.some((row) => row.alias === alias))) {
  throw new Error(`GAS05 resolved rule samples must contain G01/GAS1, G04/GAS2 and G02/K: ${JSON.stringify(resolvedSamples)}.`)
}
for (const sample of resolvedSamples) {
  const expected = expectedSamples.get(String(sample.alias))
  const actualContract = (state.contracts as Row[]).find((contract) => contract.alias === sample.alias)
  const resolved = sample.resolvedRules as Row
  const shift = sample.attendanceType === 'شفتات'
  const payModel = resolved?.pay_model?.parameters as Row
  const overtime = resolved?.ot_rule?.parameters as Row
  const restDay = resolved?.rest_day_multiplier?.parameters as Row
  const restProration = resolved?.rest_proration?.parameters as Row
  const ph = resolved?.ph_multiplier?.parameters as Row
  const holidayAllowance = resolved?.holiday_allowance?.parameters as Row
  const allowanceProration = resolved?.allowance_proration?.parameters as Row
  if (!expected || !actualContract || !contractIds.includes(sample.contractId) || actualContract.id !== sample.contractId
    || sample.attendanceType !== expected.attendanceType || sample.patternCode !== expected.pattern
    || Number(sample.hourlyBase?.requiredHours) !== expected.requiredHours || Math.abs(Number(sample.hourlyBase?.valueJodPerHour) - expected.hourlyBase) > 0.000001
    || Number(sample.allowancePatternWorkDays) !== expected.workDays
    || (shift && (resolved.pay_model?.template !== 'shifts' || payModel?.premium_denominator_source !== 'basic'
      || overtime?.variant !== 'multiplier' || overtime?.multiplier !== '1.2500' || overtime?.premium_denominator !== '1.0000'
      || restDay?.enabled !== true || restDay?.multiplier !== '1.2500' || restProration?.enabled !== false || restProration?.weighting !== 'none'
      || Number(restProration?.nominal_day_hours) !== 12 || ph?.enabled !== true || ph?.multiplier !== '1.5000'
      || holidayAllowance?.enabled !== false || holidayAllowance?.source !== 'none'))
    || (!shift && (resolved.pay_model?.template !== 'daily_wage' || payModel?.rate_source !== 'fixed_site_rate'
      || payModel?.fixed_site_rate !== '14.0000' || Number(payModel?.day_divisor) !== 8
      || overtime?.variant !== 'flat_per_hour' || overtime?.premium_flat_hourly !== '1.0000'
      || restDay?.enabled !== true || restDay?.multiplier !== '0.5714' || restProration?.enabled !== false
      || restProration?.weighting !== 'none' || Number(restProration?.nominal_day_hours) !== 8
      || ph?.enabled !== false || holidayAllowance?.enabled !== false || holidayAllowance?.source !== 'none'))
    || allowanceProration?.enabled !== true || allowanceProration?.numerator !== 'worked_days'
    || allowanceProration?.denominator !== 'pattern_days' || Number(allowanceProration?.rounding_dp) !== 2) {
    throw new Error(`GAS05 resolved rule sample is incomplete for ${sample.alias}/${sample.contractId}.`)
  }
}

const activeRuleRows = ruleSet.rules as Row[]
const matchingRule = (kind: string, attendanceType: string) => activeRuleRows.find((rule) => rule.kind === kind
  && ((rule.targeting?.all ?? []) as Row[]).some((condition) => condition.attr === 'site' && condition.op === 'eq' && condition.value === state.scope.site.id)
  && ((rule.targeting?.all ?? []) as Row[]).some((condition) => condition.attr === 'attendance_type' && condition.op === 'eq' && condition.value === attendanceType))
const activeShiftOt = matchingRule('ot_rule', 'شفتات')
const activeShiftModel = matchingRule('pay_model', 'شفتات')
const activeShiftRest = matchingRule('rest_day_multiplier', 'شفتات')
const activeShiftProration = matchingRule('rest_proration', 'شفتات')
const activeShiftPh = matchingRule('ph_multiplier', 'شفتات')
const activeShiftHoliday = matchingRule('holiday_allowance', 'شفتات')
const activeShiftAllowance = matchingRule('allowance_proration', 'شفتات')
const activeDailyModel = matchingRule('pay_model', 'يوميات')
const activeDailyOt = matchingRule('ot_rule', 'يوميات')
const activeDailyRest = matchingRule('rest_day_multiplier', 'يوميات')
const activeDailyProration = matchingRule('rest_proration', 'يوميات')
const activeDailyPh = matchingRule('ph_multiplier', 'يوميات')
const activeDailyHoliday = matchingRule('holiday_allowance', 'يوميات')
const activeDailyAllowance = matchingRule('allowance_proration', 'يوميات')
const shiftSample = resolvedSamples.find((row) => row.alias === 'G01')!
const dailySample = resolvedSamples.find((row) => row.alias === 'G02')!
const dailyOtLink = rulesInput.dailyOtReferenceReadback as Row
const workflow = rulesInput.completenessDryRunPreviewActivation as Row
const workflowDryRun = workflow?.dryRun ?? workflow?.priorDryRun
if (!activeShiftModel || activeShiftModel.parameters?.enabled !== true || activeShiftModel.parameters?.premium_denominator_source !== 'basic'
  || !activeShiftOt || activeShiftOt.parameters?.enabled !== true || activeShiftOt.parameters?.multiplier !== '1.2500' || activeShiftOt.parameters?.variant !== 'multiplier'
  || !activeShiftRest || activeShiftRest.parameters?.enabled !== true || activeShiftRest.parameters?.multiplier !== '1.2500'
  || !activeShiftProration || activeShiftProration.parameters?.enabled !== false || activeShiftProration.parameters?.weighting !== 'none'
  || Number(activeShiftProration.parameters?.nominal_day_hours) !== 12
  || !activeShiftPh || activeShiftPh.parameters?.enabled !== true || activeShiftPh.parameters?.multiplier !== '1.5000'
  || !activeShiftHoliday || activeShiftHoliday.parameters?.enabled !== false || activeShiftHoliday.parameters?.source !== 'none'
  || !activeShiftAllowance || activeShiftAllowance.parameters?.enabled !== true || activeShiftAllowance.parameters?.numerator !== 'worked_days'
  || activeShiftAllowance.parameters?.denominator !== 'pattern_days' || Number(activeShiftAllowance.parameters?.rounding_dp) !== 2
  || Number(activeShiftAllowance.parameters?.cap_percent) !== 100
  || !activeDailyModel || activeDailyModel.parameters?.rate_source !== 'fixed_site_rate' || activeDailyModel.parameters?.fixed_site_rate !== '14.0000'
  || Number(activeDailyModel.parameters?.day_divisor) !== 8 || !activeDailyOt || activeDailyOt.parameters?.variant !== 'flat_per_hour'
  || activeDailyOt.parameters?.enabled !== true || activeDailyOt.parameters?.premium_flat_hourly !== '1.0000'
  || activeDailyModel.parameters?.ot_rule_ref !== dailyOtLink.profileOtRuleId
  || !activeDailyRest || activeDailyRest.parameters?.enabled !== true || activeDailyRest.parameters?.multiplier !== '0.5714'
  || !activeDailyProration || activeDailyProration.parameters?.enabled !== false || activeDailyProration.parameters?.weighting !== 'none'
  || Number(activeDailyProration.parameters?.nominal_day_hours) !== 8
  || !activeDailyPh || activeDailyPh.parameters?.enabled !== false || !activeDailyHoliday || activeDailyHoliday.parameters?.enabled !== false
  || activeDailyHoliday.parameters?.source !== 'none' || !activeDailyAllowance || activeDailyAllowance.parameters?.numerator !== 'worked_days'
  || activeDailyAllowance.parameters?.denominator !== 'pattern_days' || Number(activeDailyAllowance.parameters?.rounding_dp) !== 2
  || Number(activeDailyAllowance.parameters?.cap_percent) !== 100
  || dailyOtLink.pointsToProfileOtRule !== true || dailyOtLink.activePayModelOtRuleRef !== dailyOtLink.profileOtRuleId
  || dailyOtLink.resolvedActiveOtRuleId === dailyOtLink.profileOtRuleId
  || workflowDryRun?.status !== 'complete' || workflowDryRun?.report_status !== 'complete'
  || Number(workflowDryRun?.row_count) !== 0 || workflowDryRun?.summary?.period_before_effective !== true
  || !Array.isArray(rulesInput.activations) || rulesInput.activations.length === 0) {
  throw new Error(`GAS05 effective rule, activation or prior dry-run evidence differs: ${JSON.stringify({ activeShiftOt, activeDailyModel, activeDailyOt, dailyOtLink, workflow }).slice(0, 6000)}.`)
}
if (shiftSample.resolvedRules.pay_model.parameters?.premium_denominator_source !== 'basic'
  || dailySample.resolvedRules.pay_model.parameters?.ot_rule_ref !== dailyOtLink.profileOtRuleId) {
  throw new Error('GAS05 resolved sample pay-model references differ from the active rule readback.')
}

const holiday = state.holidayReadback as Row
const expectedHolidayDates = ['2026-05-25', '2026-05-26', '2026-05-27', '2026-05-28', '2026-05-29', '2026-05-30']
const savedHolidayDates = ((holiday.calendars as Row[])[0]?.mayDates ?? []) as Row[]
if (holidayInput.scope !== 'legal_entity' || holidayInput.may1Ordinary !== true
  || Number(holiday.calendarCountForEntity2026) !== 1 || (holiday.calendars as Row[]).length !== 1
  || JSON.stringify(savedHolidayDates.map((row) => row.date)) !== JSON.stringify(expectedHolidayDates)
  || savedHolidayDates.some((row) => row.confirmed !== true)
  || Number(holiday.clientHolidayRecognitionCountForEntity2026) !== 0 || Number(holiday.phMarkedMayDays) !== 12) {
  throw new Error(`GAS05 A-8 legal-entity holiday calendar or May pattern PH readback differs: ${JSON.stringify({ p0: holidayInput, world: holiday })}.`)
}

const bounds = (state.ssWageBounds as Row[]).find((row) => row.validFrom === '2026-01-01')
if (!bounds || Number(bounds.ceiling) !== Number(boundsInput.readback.ceiling) || Number(bounds.employeeRate) !== Number(boundsInput.readback.employee_rate)
  || Number(bounds.employerRate) !== Number(boundsInput.readback.employer_rate) || bounds.floor !== null || bounds.confirmed !== false
  || bounds.source !== boundsInput.readback.source || bounds.validTo !== null) throw new Error('GAS05 P-8 SS bounds differ from recorded input.')
const expectedTax = taxInput.seed_source.brackets as Row[]
const tax = state.incomeTax as Row
if ((tax.brackets as Row[]).length !== expectedTax.length || (tax.taxableBaseDefinitions as Row[]).length !== 1
  || (tax.brackets as Row[]).some((row, i) => Number(row.sequence) !== Number(expectedTax[i]?.sequence) || Number(row.rate) !== Number(expectedTax[i]?.rate)
    || Number(row.lower) !== Number(expectedTax[i]?.lower) || (row.upper == null) !== (expectedTax[i]?.upper == null)
    || (row.upper != null && Number(row.upper) !== Number(expectedTax[i]?.upper))
    || Number(row.annualExemption) !== Number(taxInput.seed_source.annual_exemption) || row.confirmed !== false || row.source !== taxInput.seed_source.source)
  || JSON.stringify((tax.taxableBaseDefinitions as Row[])[0]?.lineTypesIncluded) !== JSON.stringify(taxInput.taxable_base_line_types_from_seed)) {
  throw new Error('GAS05 Jordan-2026 WORKAROUND tax readback differs from the labelled repository seed.')
}

const chain = state.approvalChain as Row
const stationNames = ['مشرف الموقع', 'رئيس القسم', 'الموارد البشرية', 'ممثل العميل']
if (!chain || (chain.stations as Row[]).length !== 4 || (chain.stations as Row[]).some((row, index) => row.roleName !== stationNames[index] || row.required !== true || row.roleCode === 'super_admin')
  || Number(chain.dailySheetsAtReadback) !== 0) throw new Error(`GAS05 daily-sheet chain/readback differs: ${JSON.stringify(chain)}.`)
const rawPlanRows = state.advanceBatch?.plans as Row[] | undefined
const personByJobNumber = new Map(registered.map((person) => [person.jobNumber, person]))
if (rawPlanRows) state.advanceBatch.plans = rawPlanRows.map((plan) => ({ ...plan, alias: personByJobNumber.get(String(plan.jobNumber))?.alias ?? null }))
const planRows = state.advanceBatch?.plans as Row[] | undefined
const advanceRows = (planRows ?? []).filter((plan) => plan.kind === 'advance_plan')
const hireRows = (planRows ?? []).filter((plan) => plan.kind === 'hire_date')
const plannedMayRecovery = advanceRows.reduce((sum, plan) => sum + Number((plan.planInstallments as Row[])[0]?.amount ?? 0), 0).toFixed(4)
const expectedAdvances = new Map((advances.advance_plans as Row[]).map((plan) => [String(plan.alias), Number(plan.principal)]))
if (state.advanceBatch?.id !== advanceBatchId || state.advanceBatch?.status !== 'posted' || state.advanceBatch?.asOfDate !== '2026-05-01'
  || advanceRows.length !== 7 || hireRows.length !== 7 || plannedMayRecovery !== '570.0000'
  || advanceRows.reduce((sum, plan) => sum + Number(plan.amount), 0) !== 570
  || Number(advances.convention.expectedMayRecoveryJod) !== 570
  || advanceRows.some((plan) => {
    const expectedAmount = expectedAdvances.get(String(plan.alias))
    const installments = plan.planInstallments as Row[]
    return expectedAmount === undefined || Number(plan.amount) !== expectedAmount || installments.length !== 1
      || installments[0]?.duePeriod !== '2026-05' || Number(installments[0]?.amount) !== expectedAmount || installments[0]?.state !== 'scheduled'
  })
  || hireRows.some((plan) => plan.hireDate !== '2026-01-01' || !expectedAdvances.has(String(plan.alias)))
  || [...expectedAdvances.keys()].some((alias) => !advanceRows.some((plan) => plan.alias === alias) || !hireRows.some((plan) => plan.alias === alias))) {
  throw new Error(`GAS05 E-9 batch/schedules differ: ${JSON.stringify({ status: state.advanceBatch?.status, advanceRows: advanceRows.length, hireRows: hireRows.length, plannedMayRecovery })}.`)
}

const device = state.device as Row
if (!device || device.id !== deviceInput.device.id || device.serial !== deviceSerial || device.siteId !== state.scope.site.id || device.eventCount !== 0
  || state.preImportState.dailySheetCount !== 0 || state.preImportState.devicePunchEventCount !== 0 || state.preImportState.contractCount !== 17) {
  throw new Error(`GAS05 device or pre-import state differs: ${JSON.stringify({ device, preImport: state.preImportState })}.`)
}
const accounts = state.scopedAccounts as Row[]
const expectedLogins = ['QA-GAS05-CLIENT', 'QA-GAS05-DEPARTMENT-HEAD', 'QA-GAS05-HR', 'QA-GAS05-PAYROLL', 'QA-GAS05-SUPERVISOR', 'U-140']
if (accounts.length !== 6 || expectedLogins.some((login) => !accounts.some((row) => row.login === login && row.status === 'active'))) {
  throw new Error(`GAS05 scoped account readback expected five G-29 personas plus U-140: ${JSON.stringify(accounts)}.`)
}
const projectManager = accounts.find((row) => row.login === 'U-140')
const managerScopeKinds = new Set(((projectManager?.scopes ?? []) as Row[]).map((scope) => scope.kind))
if (!projectManager || ['legal_entity', 'site', 'department'].some((kind) => !managerScopeKinds.has(kind))) {
  throw new Error(`GAS05 U-140 project manager must have legal-entity, site and department scope for G-75: ${JSON.stringify(projectManager)}.`)
}

const output = {
  database: snapshotDb,
  stage,
  capturedAtUtc: new Date().toISOString(),
  readback: { queryCount: 1, sqlArtifact: path.relative(config.runDir, sqlReadback.path), mode: 'single read-only SQL snapshot against the immutable _snap_world clone; merged with prior checkpoint readbacks' },
  p0Readback: readJson<Row>('system/p0-readback.json'),
  scope: state.scope,
  createdByRoles: {
    organizationAndTitles: setup.actors.organizationAndTitles,
    peopleAndContracts: contractsInput.actor,
    approvalChain: setup.actors.approvalChainConfiguration,
    scopedAccounts: 'G-29 QA organization seed; U-140 is the scoped project manager for A-14 and next-stage G-75 OT authorization.',
    payrollRules: rulesInput.actors,
    holidaysAndSS: payroll.actors,
    advances: advances.actorFlow,
    device: deviceInput.actor,
    badges: badgesInput.actor,
  },
  rulings: [
    'CONVENTION SITE-INPUT: one OMCO owning client, Attarat GAS site and GAS CYLINDER department; the available legal-entity owner is the existing p0 TAJWAL entity.',
    'Payroll only: no work package, A-4, B-1, billable flag or invoice evidence.',
    'CONVENTION JOB-TITLE (SI-019): SALARY!AT blank; use Sheet1 job title عامل.',
    'CONVENTION EMPLOYMENT-DATES: 17 primary P contracts start 2026-05-01 with no end date.',
    'CONVENTION HIRE-PLACEHOLDER: the ten specified hire dates are 2026-01-01 with the QA placeholder reason because actual dates are client input.',
    'CONVENTION SS-BK: enrol exactly the ten specified people at registered wage 290 JOD once each; G11, G14 and all K contracts are not enrolled.',
    'CONVENTION ADV-BL: each current advance principal equals its single first May 2026 instalment; total principal and May recovery are 570 JOD.',
    'G-28 WORKAROUND: repository Jordan-2026 income tax seed; statutory values remain unconfirmed customer data.',
    'G-54: daily rest-day work has only a multiplier field; 0.5714 × 1.75 JOD/hour approximates flat 1 JOD/hour as 0.99995; K has no rest days.',
    'G-63: the May rules dry run completed with zero rows because contract-rate pay models are not priceable in the cohort form; it reports 25 skipped subjects and May is before effective_from 2026-10-14. Compare payroll runs after import.',
    'A-10 allowance proration offers worked_days ÷ pattern_days, rounding_dp 2 and cap 100 only; no positive-basic-days numerator or fixed 31 denominator exists. GAS1/GAS2 denominators are 13/12; K has no allowance.',
    'G-64: A-8 offers a legal-entity-wide holiday calendar only, so May 25–30 also classifies K as PH. The ruling permits this if no narrower scope exists; K PH work retains its schedule hours and PH pay premium remains disabled.',
    'G14 sick leave is 48 hours without dates; no sick or annual leave, personal allowance, bonus, فروقات or deduction was entered.',
  ],
  scopedAccounts: {
    actual: state.scopedAccounts,
    seed: readJson<Row>('data/gas05-qa-accounts-readback.json'),
    rolesAndScopes: setup.scopedAccounts,
    projectManager: payroll.actors.projectManager,
  },
  persons: state.people,
  contracts: state.contracts,
  payrollSetup: {
    actors: payroll.actors,
    shifts: state.shifts,
    cycles: state.cycles,
    patterns: state.patterns,
    requiredHours: payroll.requiredHours,
    patternValidation: dayClassReadbackByPattern,
    assignmentsPerContract: (state.contracts as Row[]).map((row) => ({ contractKey: row.contractKey, alias: row.alias,
      attendanceType: row.attendanceType, pattern: row.sourcePattern, assignment: row.patternAssignments[0] })),
  },
  publicHolidays: {
    inputReadback: holidayInput,
    siteReadback: holiday,
    scopeOffered: holidayInput.scope,
    datesMay25To30: savedHolidayDates,
    dayClassReadbackByPattern: dayClassReadbackByPattern.map((row) => ({ pattern: row.pattern, contractAlias: row.contractAlias, days: row.may25To30 })),
    conclusion: 'A-8 provides one confirmed legal-entity calendar. May 1 is ordinary. May 25–30 are PH on GAS1/GAS2 scheduled dates and all K dates; the K overlay is permitted and recorded under G-64.',
  },
  payrollRules: {
    profile: state.siteProfileAndRules,
    activeSiteRuleSet: state.activeSiteRuleSet,
    baselineSystemRuleSet: state.baselineSystemRuleSet,
    unchangedRuleDigests: {
      p0System: { before: rulesInput.p0SystemRuleDigestBefore, after: state.baselineSystemRuleSet.digest },
      sourceProfile: { before: rulesInput.sourceProfileDigestBefore, after: rulesInput.sourceProfileDigestAfter },
    },
    configurationAndResolution: rulesInput.rules,
    workflow: rulesInput.completenessDryRunPreviewActivation,
    activationHistory: rulesInput.activations,
    resolvedContractSamples: resolvedSamples.map((sample) => ({ alias: sample.alias, attendanceType: sample.attendanceType,
      pattern: sample.patternCode, payRate: sample.payRate, payRateKind: sample.payRateKind, hourlyBase: sample.hourlyBase,
      allowancePatternWorkDays: sample.allowancePatternWorkDays, resolvedRules: sample.resolvedRules })),
    dailyOtReferenceReadback: rulesInput.dailyOtReferenceReadback,
    allowanceProrationFinding: rulesInput.allowanceProrationFinding,
  },
  socialSecurity: { people: (state.people as Row[]).map((person) => ({ alias: person.alias, enrolled: person.ssEnrolled, registeredWageJod: person.ssRegisteredWage, enrolledFrom: person.ssEnrolledFrom })), wageBounds: state.ssWageBounds },
  advances: { batch: state.advanceBatch, convention: advances.convention, inputPlans: advances.inputPlans, mayRecoveryJod: plannedMayRecovery },
  incomeTax: { label: taxInput.label, source: taxInput.seed_source.source, confirmed: false, brackets: tax.brackets, taxableBaseDefinitions: tax.taxableBaseDefinitions },
  approvalChain: { ...chain, createdBeforeAnySheet: true, configuredBy: setup.actors.approvalChainConfiguration },
  deviceAndBadges: { device, manifest, mappings: state.badgeIdentifiers, setupReadback: deviceInput, mappingReadback: badgesInput },
  moneyInputsByContract: (state.contracts as Row[]).map((contract) => ({ alias: contract.alias, contractKey: contract.contractKey, role: contract.contractRole,
    attendanceType: contract.attendanceType, pattern: contract.sourcePattern, start: contract.effectiveFrom, end: contract.effectiveTo,
    payRate: contract.payRate, payRateKind: contract.payRateKind, payRateUnitRuling: contract.payRateUnitRuling,
    salaryRow: contract.salaryRow, monthlySalaryNotUsedForDailyRate: contract.monthlySalaryNotUsedForDailyRate,
    sourceMoneyInputs: contract.moneyInputs, persistedAllowances: contract.allowances })),
  preImportState: { dailySheetCount: state.preImportState.dailySheetCount, devicePunchEventCount: state.preImportState.devicePunchEventCount, importPerformed: false },
}
const outputPath = path.join(config.runDir, 'system/world.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS GAS05 world snapshot readback ${JSON.stringify({ database: snapshotDb, people: state.people.length, contracts: state.contracts.length, advanceMayRecovery: plannedMayRecovery, output: 'system/world.json' })}\n`)
