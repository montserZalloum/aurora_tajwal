import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type Row = Record<string, any>
type Registered = { alias: string; jobNumber: string; personId: string }
const config = loadConfig()
assertGuardedDatabase(config)
const stage = process.argv[2]
const database = 'tajwal_qa_maint05_202605'
const snapshotDb = `${database}_snap_world2`
if (stage !== 'world2' || config.expectedDb !== snapshotDb || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new Error(`MAINT05 world2 readback requires stage=world2, ${snapshotDb}, and ports 3640/4813; got ${stage ?? ''}/${config.expectedDb}.`)
}
const readJson = <T>(relative: string): T => JSON.parse(readFileSync(path.join(config.runDir, relative), 'utf8')) as T
const registered = readJson<Registered[]>('data/registered-people.json')
const setupMap = readJson<Row>('data/maint05-setup-map.json')
const ruleEvidence = readJson<Row>('data/stage1-rules-readback.json')
const allowanceEvidence = readJson<Row>('data/stage1-allowances-readback.json')
const advanceEvidence = readJson<Row>('data/stage1-e9-advances.json')
const calendarEvidence = readJson<Row>('data/stage1-calendar-roster-readback.json')
const manifest = JSON.parse(readFileSync(path.resolve(config.runDir, '../../punches/manifest.json'), 'utf8')) as {
  source_employee_count: number; period: string; alias_to_synthetic_badge: Record<string, string>
}
const leaveEvidencePath = path.join(config.runDir, 'data/stage2-sick-approvals.json')
const leaveEvidence = existsSync(leaveEvidencePath) ? JSON.parse(readFileSync(leaveEvidencePath, 'utf8')) as Row : null
if (registered.length !== 42 || setupMap.people.length !== 42 || setupMap.database !== database
  || manifest.source_employee_count !== 42 || manifest.period !== '2026-05'
  || Object.keys(manifest.alias_to_synthetic_badge).length !== 42 || ruleEvidence.database !== database
  || allowanceEvidence.database !== database || advanceEvidence.database !== database || calendarEvidence.database !== database) {
  throw new Error('MAINT05 readback inputs must describe the 42-person May world and its guarded database.')
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const selectedPeopleSql = registered.map((person) => `(${quote(person.alias)}::text,${quote(person.personId)}::text,${quote(person.jobNumber)}::text)`).join(',')
const badgeInputsSql = Object.entries(manifest.alias_to_synthetic_badge).map(([alias, badge]) => `(${quote(alias)}::text,${quote(badge)}::text)`).join(',')
const sampleAliases = (setupMap.patterns as Row[]).map((pattern) => ({ pattern: pattern.code, alias: pattern.aliases[0] as string }))
const sampleSql = sampleAliases.map((row) => `(${quote(row.pattern)}::text,${quote(row.alias)}::text)`).join(',')
const sql = `
WITH scope AS (
  SELECT le.id AS legal_entity_id,le.code AS legal_entity_code,le.name_ar AS legal_entity_name,le.is_default,le.status AS legal_entity_status,
    c.id AS client_id,c.name_ar AS client_name,c.created_by AS client_created_by,
    s.id AS site_id,s.name_ar AS site_name,s.profile_id,s.created_by AS site_created_by,
    d.id AS department_id,d.name_ar AS department_name,d.opened_on,d.created_by AS department_created_by
  FROM legal_entity le JOIN client c ON c.legal_entity_id=le.id JOIN site s ON s.client_id=c.id AND s.legal_entity_id=le.id
  JOIN department d ON d.site_id=s.id AND d.legal_entity_id=le.id
  WHERE le.code='TAJWAL' AND le.is_default IS TRUE AND le.status='active'
    AND c.name_ar='شركة العطارات للتشغيل والصيانة (OMCO)' AND s.name_ar='MHD صيانة — العطارات'
    AND d.name_ar='Maintenance' AND d.closed_on IS NULL
), selected_people(alias,person_id,job_number) AS (VALUES ${selectedPeopleSql}),
badge_inputs(alias,badge) AS (VALUES ${badgeInputsSql}),
sample_aliases(pattern,alias) AS (VALUES ${sampleSql}),
selected_contracts AS (
  SELECT sp.alias,sp.job_number,sp.person_id,ec.id AS contract_id,ec.site_id,ec.department_id,ec.job_title_id,
    ec.attendance_type,ec.effective_from,ec.effective_to,ec.pay_rate_kind,ec.pay_rate,ec.is_primary,ec.status,
    ec.work_package_id,ec.billing_rate,ec.device_work_code,ec.created_by
  FROM selected_people sp JOIN person p ON p.id=sp.person_id AND p.master_job_number=sp.job_number
  JOIN employment_contract ec ON ec.person_id=p.id JOIN scope sc ON sc.site_id=ec.site_id AND sc.department_id=ec.department_id
  WHERE ec.effective_from=DATE '2026-05-01' AND ec.status='active'
), sample_contracts AS (
  SELECT sa.pattern,sa.alias,sc.contract_id FROM sample_aliases sa JOIN selected_contracts sc ON sc.alias=sa.alias
), roster_days AS (
  SELECT sc.alias,sc.contract_id,rd.date,rd.source,rd.day_kind,rd.pattern_code,rd.required_seconds,rd.roster_seconds,rd.boundary_split,rd.special_period
  FROM sample_contracts sc CROSS JOIN LATERAL rostering_day(ARRAY[sc.contract_id]::text[],DATE '2026-05-01',DATE '2026-05-31','payroll') rd
)
SELECT json_build_object(
  'database',current_database(),
  'migrationHead',(SELECT max(version)::text FROM schema_migration),
  'scope',(SELECT json_build_object(
    'legalEntity',json_build_object('id',sc.legal_entity_id,'code',sc.legal_entity_code,'nameAr',sc.legal_entity_name,'isDefault',sc.is_default,'status',sc.legal_entity_status),
    'client',json_build_object('id',sc.client_id,'nameAr',sc.client_name,'createdBy',sc.client_created_by),
    'site',json_build_object('id',sc.site_id,'nameAr',sc.site_name,'profileId',sc.profile_id,'createdBy',sc.site_created_by),
    'department',json_build_object('id',sc.department_id,'nameAr',sc.department_name,'openedOn',sc.opened_on::text,'createdBy',sc.department_created_by),
    'billing',json_build_object('workPackages',(SELECT count(*) FROM work_package wp WHERE wp.client_id=sc.client_id),
      'commercialContracts',(SELECT count(*) FROM commercial_contract cc WHERE cc.client_id=sc.client_id AND cc.status IN ('active','renewing')),
      'workPackageContracts',(SELECT count(*) FROM selected_contracts ec WHERE ec.work_package_id IS NOT NULL),
      'billedContracts',(SELECT count(*) FROM selected_contracts ec WHERE ec.billing_rate IS NOT NULL))
  ) FROM scope sc),
  'people',(SELECT coalesce(json_agg(json_build_object('alias',sp.alias,'id',p.id,'jobNumber',p.master_job_number,'nameAr',p.name_ar,
    'hireDate',p.hire_date::text,'status',p.status,'primaryContractId',p.primary_contract_id,'ssEnrolled',p.ss_enrolled,
    'ssRegisteredWage',p.ss_registered_wage::text,'ssEnrolledFrom',p.ss_enrolled_from::text,'createdBy',p.created_by) ORDER BY sp.alias),'[]'::json)
    FROM selected_people sp JOIN person p ON p.id=sp.person_id WHERE p.archived_at IS NULL),
  'contracts',(SELECT coalesce(json_agg(json_build_object(
    'alias',ec.alias,'jobNumber',ec.job_number,'id',ec.contract_id,'personId',ec.person_id,'siteId',ec.site_id,'departmentId',ec.department_id,
    'jobTitleId',ec.job_title_id,'jobTitle',jt.name_ar,'attendanceType',ec.attendance_type,'effectiveFrom',ec.effective_from::text,'effectiveTo',ec.effective_to::text,
    'payRateKind',ec.pay_rate_kind,'payRate',ec.pay_rate::text,'isPrimary',ec.is_primary,'status',ec.status,'workPackageId',ec.work_package_id,
    'billingRate',ec.billing_rate::text,'deviceWorkCode',ec.device_work_code,'createdBy',ec.created_by,
    'allowances',(SELECT coalesce(json_agg(json_build_object('id',ca.id,'scope',ca.scope,'amount',ca.amount::text,'validFrom',ca.valid_from::text,
      'validTo',ca.valid_to::text,'allowanceType',at.name_ar,'note',ca.note,'createdByLogin',creator.login) ORDER BY ca.valid_from,ca.id),'[]'::json)
      FROM contract_allowance ca LEFT JOIN allowance_type at ON at.id=ca.allowance_type_id LEFT JOIN user_account creator ON creator.id=ca.created_by
      WHERE ca.employment_contract_id=ec.contract_id),
    'patternAssignments',(SELECT coalesce(json_agg(json_build_object('id',pa.id,'validFrom',pa.valid_from::text,'validTo',pa.valid_to::text,'reason',pa.reason,
      'patternId',rp.id,'patternCode',rp.code,'patternName',rp.name_ar,'patternKind',rp.period_kind,'patternStart',rp.period_start::text,
      'patternEnd',rp.period_end::text,'cycleId',rp.generated_from_cycle_id) ORDER BY pa.valid_from,pa.id),'[]'::json)
      FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id WHERE pa.employment_contract_id=ec.contract_id)
  ) ORDER BY ec.alias),'[]'::json)
    FROM selected_contracts ec JOIN job_title jt ON jt.id=ec.job_title_id),
  'shiftTypes',(SELECT coalesce(json_agg(json_build_object('id',st.id,'nameAr',st.name_ar,'start',st.window_start::text,'end',st.window_end::text,
    'crossesMidnight',st.crosses_midnight,'nominalSeconds',st.nominal_seconds,'handover',st.handover_moment::text,
    'siteId',st.site_id,'createdBy',st.created_by) ORDER BY st.name_ar),'[]'::json) FROM shift_type st JOIN scope sc ON sc.site_id=st.site_id WHERE st.retired_at IS NULL),
  'cycles',(SELECT coalesce(json_agg(json_build_object('id',cd.id,'code',cd.code,'nameAr',cd.name_ar,'lengthDays',cd.cycle_length_days,
    'anchorDate',cd.anchor_date::text,'sequence',cd.shift_sequence,'siteId',cd.scope_site_id,'departmentId',cd.scope_department_id,
    'createdBy',cd.created_by) ORDER BY cd.code),'[]'::json)
    FROM cycle_definition cd JOIN scope sc ON sc.site_id=cd.scope_site_id AND sc.department_id=cd.scope_department_id WHERE cd.retired_at IS NULL),
  'patterns',(SELECT coalesce(json_agg(json_build_object('id',rp.id,'code',rp.code,'nameAr',rp.name_ar,'periodKind',rp.period_kind,
    'periodStart',rp.period_start::text,'periodEnd',rp.period_end::text,'cycleId',rp.generated_from_cycle_id,'siteId',rp.scope_site_id,
    'departmentId',rp.scope_department_id,'dayClassCounts',(SELECT coalesce(json_agg(json_build_object('kind',x.day_kind,'days',x.n) ORDER BY x.day_kind),'[]'::json)
      FROM (SELECT pd.day_kind,count(*) n FROM pattern_day pd WHERE pd.roster_pattern_id=rp.id AND pd.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31' GROUP BY pd.day_kind) x),
    'mayDays',(SELECT coalesce(json_agg(json_build_object('date',pd.date::text,'kind',pd.day_kind,'seconds',pd.seconds,'shiftId',pd.shift_type_id,'shiftName',st.name_ar)
      ORDER BY pd.date),'[]'::json) FROM pattern_day pd LEFT JOIN shift_type st ON st.id=pd.shift_type_id
      WHERE pd.roster_pattern_id=rp.id AND pd.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31')) ORDER BY rp.code,rp.id),'[]'::json)
    FROM roster_pattern rp JOIN scope sc ON sc.site_id=rp.scope_site_id AND sc.department_id=rp.scope_department_id
    WHERE rp.id IN (SELECT DISTINCT pa.roster_pattern_id FROM pattern_assignment pa JOIN selected_contracts ec ON ec.contract_id=pa.employment_contract_id)
      AND rp.retired_at IS NULL),
  'rosterDays',(SELECT coalesce(json_agg(json_build_object('alias',rd.alias,'contractId',rd.contract_id,'date',rd.date::text,'source',rd.source,
    'dayKind',rd.day_kind,'patternCode',rd.pattern_code,'requiredSeconds',rd.required_seconds,'rosterSeconds',rd.roster_seconds,
    'boundarySplit',rd.boundary_split,'specialPeriod',rd.special_period) ORDER BY rd.alias,rd.date),'[]'::json) FROM roster_days rd),
  'holidayCalendar',(SELECT json_build_object('calendarCount',(SELECT count(*) FROM holiday_calendar hc WHERE hc.legal_entity_id=sc.legal_entity_id AND hc.year=2026),
    'calendars',(SELECT coalesce(json_agg(json_build_object('id',hc.id,'legalEntityId',hc.legal_entity_id,'year',hc.year,'createdBy',hc.created_by,
      'mayDates',(SELECT coalesce(json_agg(json_build_object('date',h.date::text,'nameAr',h.name_ar,'blockId',h.block_id,'lengthDays',h.length_days,
        'dayIndex',h.day_index,'confirmedAt',h.confirmed_at::text,'confirmedBy',h.confirmed_by) ORDER BY h.date),'[]'::json)
        FROM holiday h WHERE h.calendar_id=hc.id AND h.archived_at IS NULL AND h.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31')) ORDER BY hc.id),'[]'::json)
      FROM holiday_calendar hc WHERE hc.legal_entity_id=sc.legal_entity_id AND hc.year=2026),
    'clientHolidayRecognitionCount',(SELECT count(*) FROM client_holiday_recognition chr JOIN holiday h ON h.id=chr.holiday_id
      JOIN holiday_calendar hc ON hc.id=h.calendar_id WHERE hc.legal_entity_id=sc.legal_entity_id AND hc.year=2026)) FROM scope sc),
  'siteProfile',(SELECT json_build_object('id',sp.id,'nameAr',sp.name_ar,'description',sp.description,'ruleSetId',sp.rule_set_id,'clonedFromId',sp.cloned_from_id)
    FROM site_profile sp JOIN scope sc ON sc.profile_id=sp.id),
  'activeRuleSet',(SELECT json_build_object('id',rs.id,'name',rs.name,'kind',rs.kind,'status',rs.status,'version',rs.version,
    'effectiveFrom',rs.effective_from::text,'effectiveTo',rs.effective_to::text,'createdBy',rs.created_by,'activatedBy',rs.activated_by,'activatedAt',rs.activated_at::text,
    'rules',(SELECT coalesce(json_agg(json_build_object('id',r.id,'kind',r.kind,'template',rt.code,'templateVersion',rt.template_version,
      'priority',r.priority,'scopeLevel',r.scope_level,'targeting',r.targeting,'parameters',r.parameters,'notes',r.notes) ORDER BY r.kind,r.priority,r.id),'[]'::json)
      FROM rule r JOIN rule_template rt ON rt.id=r.template_id WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL))
    FROM rule_set rs JOIN scope sc ON sc.legal_entity_id=rs.legal_entity_id
    WHERE rs.kind='system' AND rs.status='active' AND rs.effective_from<=DATE '2026-05-01' AND (rs.effective_to IS NULL OR rs.effective_to>DATE '2026-05-01')
      AND EXISTS (SELECT 1 FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL
        AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',sc.site_id))))
    ORDER BY rs.effective_from DESC,rs.version DESC,rs.created_at DESC LIMIT 1),
  'baselineSystemRuleSets',(SELECT coalesce(json_agg(json_build_object('id',rs.id,'name',rs.name,'status',rs.status,'version',rs.version,
    'effectiveFrom',rs.effective_from::text,'ruleCount',(SELECT count(*) FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL)
    ) ORDER BY rs.effective_from,rs.created_at),'[]'::json) FROM rule_set rs JOIN scope sc ON sc.legal_entity_id=rs.legal_entity_id WHERE rs.kind='system'),
  'leaveTypes',(SELECT coalesce(json_agg(json_build_object('id',lt.id,'nameAr',lt.name_ar,'kind',lt.kind,
    'annualEntitlementDays',lt.annual_entitlement_days::text,'accrualRule',lt.accrual_rule,'carriesOver',lt.carries_over,
    'expiresWithContractYear',lt.expires_with_contract_year,'requiresDocument',lt.requires_document,'directGrant',lt.direct_grant,
    'countsTowardRest',lt.counts_toward_rest_week,'windowKind',law.window_kind,
    'tiers',(SELECT coalesce(json_agg(json_build_object('sequence',t.sequence,'fromDay',t.from_day,'toDay',t.to_day,
      'percentage',t.pay_percentage::text,'condition',t.condition_kind,'evidenceRequired',t.condition_evidence_required) ORDER BY t.sequence),'[]'::json)
      FROM leave_tier t WHERE t.leave_type_id=lt.id AND t.archived_at IS NULL)) ORDER BY lt.name_ar),'[]'::json)
    FROM leave_type lt JOIN scope sc ON sc.legal_entity_id=lt.legal_entity_id LEFT JOIN leave_accrual_window law ON law.leave_type_id=lt.id
    WHERE lt.name_ar IN ('إجازة سنوية','إجازة مرضية') AND lt.archived_at IS NULL),
  'leaveBalances',(SELECT coalesce(json_agg(json_build_object('alias',sp.alias,'jobNumber',sp.job_number,'leaveType',lt.name_ar,'leaveTypeId',lt.id,
    'openingDays',coalesce(lb.opening_days,0)::text,'accruedDays',coalesce(lb.accrued,0)::text,'takenDays',coalesce(lb.taken,0)::text,
    'adjustedDays',coalesce(lb.adjusted,0)::text,'availableDays',coalesce(lb.available,0)::text,'anchor',lb.contract_year_anchor::text,
    'source',lb.source,'asOf',lb.as_of::text) ORDER BY sp.alias,lt.name_ar),'[]'::json)
    FROM selected_people sp JOIN person p ON p.id=sp.person_id CROSS JOIN leave_type lt JOIN scope sc ON sc.legal_entity_id=lt.legal_entity_id
    LEFT JOIN leave_balance lb ON lb.person_id=p.id AND lb.leave_type_id=lt.id AND lb.legal_entity_id=sc.legal_entity_id
    WHERE lt.name_ar IN ('إجازة سنوية','إجازة مرضية') AND lt.archived_at IS NULL),
  'leaveRequests',(SELECT coalesce(json_agg(json_build_object('id',lr.id,'alias',sp.alias,'jobNumber',sp.job_number,'leaveType',lt.name_ar,
    'from',lr.from_date::text,'to',lr.to_date::text,'days',lr.days::text,'status',lr.status,'countsTowardRest',lr.counts_toward_rest_week,
    'tierApplied',lr.tier_applied,'approvedBy',(SELECT login FROM user_account WHERE id=lr.approved_by),'requestedAt',lr.requested_at::text,
    'decidedAt',lr.decided_at::text) ORDER BY sp.alias,lr.from_date,lt.name_ar),'[]'::json)
    FROM leave_request lr JOIN selected_people sp ON sp.person_id=lr.person_id JOIN leave_type lt ON lt.id=lr.leave_type_id JOIN scope sc ON sc.legal_entity_id=lr.legal_entity_id
    WHERE lr.from_date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31' AND lt.name_ar IN ('إجازة سنوية','إجازة مرضية')),
  'advanceOpeningBatch',(SELECT json_build_object('id',b.id,'label',b.label_ar,'status',b.status,'asOf',b.as_of_date::text,'source',b.control_source,
    'openedBy',(SELECT login FROM user_account WHERE id=b.opened_by),'closedBy',(SELECT login FROM user_account WHERE id=b.closed_by),
    'advancePlans',(SELECT coalesce(json_agg(json_build_object('alias',sp.alias,'jobNumber',sp.job_number,'sourceRef',p.source_ref,
      'voucherNo',p.voucher_no,'channel',p.disbursed_channel,'principal',p.amount::text,'status',p.status,
      'installments',(SELECT coalesce(json_agg(json_build_object('sequence',i.sequence,'duePeriod',i.due_period,'amount',i.amount::text,'state',i.state)
        ORDER BY i.sequence),'[]'::json) FROM opening_balance_installment i WHERE i.plan_id=p.id)) ORDER BY sp.alias,p.source_ref),'[]'::json)
      FROM opening_balance_plan p JOIN selected_people sp ON sp.person_id=p.person_id WHERE p.batch_id=b.id AND p.kind='advance_plan'),
    'hireDatePlans',(SELECT coalesce(json_agg(json_build_object('alias',sp.alias,'jobNumber',sp.job_number,'status',p.status,'hireDate',p.hire_date::text,
      'sourceRef',p.source_ref,'enteredBy',(SELECT login FROM user_account WHERE id=p.entered_by),'verifiedBy',(SELECT login FROM user_account WHERE id=p.verified_by),
      'postedAt',p.posted_at::text) ORDER BY sp.alias),'[]'::json)
      FROM opening_balance_plan p JOIN selected_people sp ON sp.person_id=p.person_id WHERE p.batch_id=b.id AND p.kind='hire_date'),
    'controls',(SELECT coalesce(json_agg(json_build_object('key',m.key,'value',m.control_value::text,'status',m.status) ORDER BY m.key),'[]'::json)
      FROM migration_control_total m WHERE m.batch_id=b.id))
    FROM opening_balance_batch b JOIN scope sc ON sc.legal_entity_id=b.legal_entity_id WHERE b.label_ar='MAINT05-MAY26-OPENING-ADV'),
  'ssWageBounds',(SELECT coalesce(json_agg(json_build_object('id',sb.id,'validFrom',sb.valid_from::text,'validTo',sb.valid_to::text,
    'floor',sb.floor::text,'ceiling',sb.ceiling::text,'employeeRate',sb.employee_rate::text,'employerRate',sb.employer_rate::text,'source',sb.source,'confirmed',sb.confirmed)
    ORDER BY sb.valid_from,sb.id),'[]'::json) FROM ss_wage_bound sb JOIN scope sc ON sc.legal_entity_id=sb.legal_entity_id
    WHERE sb.valid_from<=DATE '2026-05-31' AND (sb.valid_to IS NULL OR sb.valid_to>DATE '2026-05-01')),
  'incomeTax',(SELECT json_build_object('brackets',(SELECT coalesce(json_agg(json_build_object('id',tb.id,'validFrom',tb.valid_from::text,'validTo',tb.valid_to::text,
    'sequence',tb.sequence,'lower',tb.lower::text,'upper',tb.upper::text,'rate',tb.rate::text,'annualExemption',tb.annual_exemption::text,'source',tb.source,'confirmed',tb.confirmed)
    ORDER BY tb.sequence),'[]'::json) FROM income_tax_bracket tb WHERE tb.legal_entity_id=sc.legal_entity_id AND tb.valid_from<=DATE '2026-05-31'
      AND (tb.valid_to IS NULL OR tb.valid_to>DATE '2026-05-01')),
    'taxableBaseDefinitions',(SELECT coalesce(json_agg(json_build_object('id',tbd.id,'validFrom',tbd.valid_from::text,'validTo',tbd.valid_to::text,'lineTypesIncluded',tbd.line_types_included)
      ORDER BY tbd.valid_from),'[]'::json) FROM taxable_base_definition tbd WHERE tbd.legal_entity_id=sc.legal_entity_id AND tbd.valid_from<=DATE '2026-05-31'
      AND (tbd.valid_to IS NULL OR tbd.valid_to>DATE '2026-05-01'))) FROM scope sc),
  'approvalChain',(SELECT json_build_object('id',ac.id,'name',ac.name_ar,'scopeKind',ac.scope_kind,'scopeRef',ac.scope_ref,'validFrom',ac.valid_from::text,
    'validTo',ac.valid_to::text,'createdBy',(SELECT login FROM user_account WHERE id=ac.created_by),
    'dailySheetsAtReadback',(SELECT count(*) FROM daily_sheet ds WHERE ds.site_id=sc.site_id),
    'stations',(SELECT coalesce(json_agg(json_build_object('id',ast.id,'sequence',ast.sequence,'roleId',r.id,'roleCode',r.code,'roleName',r.name_ar,
      'stationKind',ast.station_kind,'required',ast.required,'isExternal',ast.is_external,'holdsSubject',ast.holds_subject,'gates',ast.gates,
      'turnaroundSlaHours',ast.turnaround_sla_hours) ORDER BY ast.sequence),'[]'::json) FROM approval_station ast JOIN role r ON r.id=ast.role_id WHERE ast.chain_id=ac.id))
    FROM approval_chain ac JOIN scope sc ON ac.scope_ref IN (sc.client_id,sc.site_id) AND ac.legal_entity_id=sc.legal_entity_id
    WHERE ac.valid_from<=DATE '2026-05-01' AND (ac.valid_to IS NULL OR ac.valid_to>DATE '2026-05-01') AND ac.archived_at IS NULL
    ORDER BY ac.created_at DESC LIMIT 1),
  'scopedAccounts',(SELECT coalesce(json_agg(json_build_object('login',u.login,'status',u.status,'realm',u.realm,'legalEntityId',u.legal_entity_id,'clientId',u.client_id,
    'roles',(SELECT coalesce(json_agg(r.code ORDER BY r.code),'[]'::json) FROM user_role ur JOIN role r ON r.id=ur.role_id WHERE ur.user_account_id=u.id
      AND ur.valid_from<=DATE '2026-05-01' AND (ur.valid_to IS NULL OR ur.valid_to>DATE '2026-05-01') AND ur.withdrawn_at IS NULL),
    'scopes',(SELECT coalesce(json_agg(json_build_object('kind',ds.scope_kind,'ref',ds.scope_ref,'validFrom',ds.valid_from::text,'validTo',ds.valid_to::text)
      ORDER BY ds.scope_kind,ds.scope_ref),'[]'::json) FROM data_scope ds WHERE ds.user_account_id=u.id
        AND ds.valid_from<=DATE '2026-05-01' AND (ds.valid_to IS NULL OR ds.valid_to>DATE '2026-05-01') AND ds.withdrawn_at IS NULL),
    'externalLink',(SELECT json_build_object('clientId',eul.client_id,'verifiedAt',eul.verified_at::text) FROM external_user_link eul WHERE eul.user_account_id=u.id))
    ORDER BY u.login),'[]'::json) FROM user_account u
    WHERE u.login IN ('QA-MAINT05-HR','QA-MAINT05-PAYROLL','QA-MAINT05-SUPERVISOR','QA-MAINT05-CLIENT','QA-MAINT05-DEPARTMENT-HEAD','U-140','U-152')),
  'otReasons',(SELECT coalesce(json_agg(json_build_object('id',rc.id,'domain',rc.domain,'nameAr',rc.name_ar,'nameEn',rc.name_en,
    'requiresNote',rc.requires_note,'requiresApproval',rc.requires_approval,'createdBy',(SELECT login FROM user_account WHERE id=rc.created_by)) ORDER BY rc.created_at),'[]'::json)
    FROM reason_code rc WHERE rc.domain='overtime_authorization' AND rc.retired_at IS NULL),
  'device',(SELECT json_build_object('id',dv.id,'serial',dv.serial,'name',dv.name,'model',dv.model,'siteId',dv.site_id,'location',dv.location,
    'badgeSource',dv.badge_source,'connection',dv.connection,'hasCredentials',dv.has_credentials,'retired',dv.retired_at IS NOT NULL,
    'createdBy',(SELECT login FROM user_account WHERE id=dv.created_by),'eventCount',(SELECT count(*) FROM punch_event pe WHERE pe.device_serial=dv.serial))
    FROM device dv JOIN scope sc ON sc.site_id=dv.site_id AND sc.legal_entity_id=dv.legal_entity_id WHERE dv.retired_at IS NULL ORDER BY dv.created_at DESC LIMIT 1),
  'badgeIdentifiers',(SELECT coalesce(json_agg(json_build_object('alias',bi.alias,'jobNumber',sp.job_number,'personId',pi.person_id,'kind',pi.kind,'value',pi.value,
    'scopeDeviceSerial',pi.scope_device_serial,'scopeSiteId',pi.scope_site_id,'validFrom',pi.valid_from::text,'validTo',pi.valid_to::text,'source',pi.source)
    ORDER BY bi.alias),'[]'::json) FROM badge_inputs bi JOIN selected_people sp ON sp.alias=bi.alias
    JOIN person_identifier pi ON pi.person_id=sp.person_id AND pi.value=bi.badge JOIN scope sc ON sc.site_id=pi.scope_site_id
    WHERE pi.kind='client_badge' AND (pi.valid_to IS NULL OR pi.valid_to>DATE '2026-05-01')),
  'preImportState',(SELECT json_build_object('dailySheetCount',(SELECT count(*) FROM daily_sheet ds WHERE ds.site_id=sc.site_id),
    'importBatchCount',(SELECT count(*) FROM import_batch ib WHERE ib.site_id=sc.site_id),
    'devicePunchEventCount',(SELECT count(*) FROM punch_event pe JOIN device dv ON dv.serial=pe.device_serial WHERE dv.site_id=sc.site_id),
    'manualP7AmountsEntered',false,'importPerformed',false) FROM scope sc)
)::text
`
const sqlReadback = readonlyQuery(sql, { name: 'maint05-stage2-world2-snapshot-readback', config })
const state = JSON.parse(sqlReadback.result.trim()) as Row
if (state.database !== snapshotDb || !state.scope || !state.activeRuleSet) {
  throw new Error(`MAINT05 world snapshot readback is incomplete: ${JSON.stringify({ database: state.database, scope: !!state.scope, rules: !!state.activeRuleSet })}`)
}

const inputByAlias = new Map((setupMap.people as Row[]).map((person) => [String(person.alias), person]))
const people = state.people as Row[]
const contracts = state.contracts as Row[]
if (people.length !== 42 || contracts.length !== 42 || new Set(people.map((row) => row.alias)).size !== 42
  || new Set(contracts.map((row) => row.alias)).size !== 42) throw new Error(`MAINT05 needs exactly 42 people and contracts: ${JSON.stringify({ people: people.length, contracts: contracts.length })}`)
if (state.scope.legalEntity.isDefault !== true || state.scope.legalEntity.status !== 'active' || state.scope.legalEntity.code !== 'TAJWAL'
  || state.scope.client.nameAr !== 'شركة العطارات للتشغيل والصيانة (OMCO)' || state.scope.site.nameAr !== 'MHD صيانة — العطارات'
  || state.scope.department.nameAr !== 'Maintenance' || Number(state.scope.billing.workPackages) !== 0
  || Number(state.scope.billing.commercialContracts) !== 0 || Number(state.scope.billing.workPackageContracts) !== 0
  || Number(state.scope.billing.billedContracts) !== 0) throw new Error(`MAINT05 scope/payroll-only readback differs: ${JSON.stringify(state.scope)}.`)

const expectedHire = (alias: string) => ['N12','N41'].includes(alias) ? '2026-05-01' : '2026-01-01'
for (const person of people) {
  const input = inputByAlias.get(String(person.alias))
  const contract = contracts.find((row) => row.alias === person.alias)
  if (!input || !contract || person.nameAr !== input.personName || person.hireDate !== expectedHire(person.alias)
    || contract.jobTitle !== input.jobTitle || contract.attendanceType !== 'شهري' || contract.payRateKind !== 'monthly'
    || Number(contract.payRate) !== Number(input.payRate) || contract.effectiveFrom !== '2026-05-01' || contract.effectiveTo !== null
    || contract.isPrimary !== true || contract.status !== 'active' || contract.workPackageId !== null || contract.billingRate !== null
    || (contract.patternAssignments as Row[]).length !== 1 || contract.patternAssignments[0]?.validFrom !== '2026-05-01'
    || contract.patternAssignments[0]?.validTo !== null) {
    throw new Error(`MAINT05 person/contract/pay input differs for ${person.alias}: ${JSON.stringify({ person, contract, input })}.`)
  }
}

const patternInputs = setupMap.patterns as Row[]
const rosterRows = state.rosterDays as Row[]
const holidayDates = ['2026-05-25','2026-05-26','2026-05-27','2026-05-28','2026-05-29','2026-05-30']
const dayClassReadbackByPattern = patternInputs.map((input) => {
  const alias = String(input.aliases[0])
  const rows = rosterRows.filter((row) => row.alias === alias).sort((a, b) => String(a.date).localeCompare(String(b.date)))
  const summaryRequired = rows.reduce((sum, row) => sum + Number(row.requiredSeconds ?? 0), 0) / 3600
  const summaryRoster = rows.reduce((sum, row) => sum + Number(row.rosterSeconds ?? 0), 0) / 3600
  const actualWorkDays = rows.filter((row) => Number(row.rosterSeconds ?? 0) > 0).map((row) => Number(String(row.date).slice(8)))
  const actualHolidayWorkDays = rows.filter((row) => row.dayKind === 'public_holiday' && Number(row.rosterSeconds ?? 0) > 0).map((row) => Number(String(row.date).slice(8)))
  const may25To30 = rows.filter((row) => holidayDates.includes(String(row.date)))
  const expectedClasses = holidayDates.map((date) => input.workDays.includes(Number(date.slice(8))) ? 'public_holiday' : 'rest')
  const expectedRequired = input.workDays.filter((day: number) => !holidayDates.includes(`2026-05-${String(day).padStart(2,'0')}`)).length * 8
  const matches = rows.length === 31 && JSON.stringify(actualWorkDays) === JSON.stringify(input.workDays)
    && JSON.stringify(actualHolidayWorkDays) === JSON.stringify(input.holidayWorkDays)
    && JSON.stringify(may25To30.map((row) => row.dayKind)) === JSON.stringify(expectedClasses)
    && summaryRequired === Number(input.requiredHours) && summaryRequired === expectedRequired
  if (!matches) throw new Error(`MAINT05 ${input.code} roster differs from the R-1…R-18 table: ${JSON.stringify({ alias, actualWorkDays, actualHolidayWorkDays, summaryRequired, expectedRequired, may25To30 })}`)
  return { pattern: input.code, sampleAlias: alias, assignedPatternCode: rows[0]?.patternCode,
    expectedRequiredHours: Number(input.requiredHours), actualRequiredHours: summaryRequired, actualRosterHours: summaryRoster,
    expectedWorkDays: input.workDays, actualWorkDays, expectedHolidayWorkDays: input.holidayWorkDays, actualHolidayWorkDays,
    matchesRuling: true, may25To30: may25To30.map((row) => ({ date: row.date, dayKind: row.dayKind,
      requiredSeconds: row.requiredSeconds, rosterSeconds: row.rosterSeconds, shiftPattern: row.patternCode })) }
})
if ((state.cycles as Row[]).length !== 18 || dayClassReadbackByPattern.length !== 18
  || (state.shiftTypes as Row[]).length !== 1 || state.shiftTypes[0]?.nameAr !== 'maint-day-8h') {
  throw new Error(`MAINT05 needs one shift type and 18 assigned cycles/patterns: ${JSON.stringify({ cycles: state.cycles.length, patterns: dayClassReadbackByPattern.length, shifts: state.shiftTypes })}`)
}

const holidays = (state.holidayCalendar.calendars?.[0]?.mayDates ?? []) as Row[]
if (Number(state.holidayCalendar.calendarCount) !== 1 || JSON.stringify(holidays.map((row) => row.date)) !== JSON.stringify(holidayDates)
  || holidays.some((row) => !row.confirmedAt) || Number(state.holidayCalendar.clientHolidayRecognitionCount) !== 0) {
  throw new Error(`MAINT05 A-8 calendar must contain only confirmed May 25–30 and leave May 1 ordinary: ${JSON.stringify(state.holidayCalendar)}.`)
}

const ruleSet = state.activeRuleSet as Row
const ruleRows = ruleSet.rules as Row[]
const conditions = (rule: Row) => (rule.targeting?.all ?? []) as Row[]
const resolveRule = (kind: string, attendance: string) => {
  const candidates = ruleRows.filter((rule) => rule.kind === kind && conditions(rule).some((condition) => condition.attr === 'site'
      && condition.op === 'eq' && condition.value === state.scope.site.id)
    && conditions(rule).some((condition) => condition.attr === 'attendance_type' && condition.op === 'eq' && condition.value === attendance))
    .sort((a, b) => Number(b.scopeLevel) - Number(a.scopeLevel) || Number(b.priority) - Number(a.priority) || String(a.id).localeCompare(String(b.id)))
  if (!candidates[0] || (candidates[1] && candidates[0].scopeLevel === candidates[1].scopeLevel && candidates[0].priority === candidates[1].priority)) {
    throw new Error(`MAINT05 has no unique resolved ${kind}/${attendance} rule for this site: ${JSON.stringify(candidates)}.`)
  }
  return candidates[0]
}
const resolvedMonthly = Object.fromEntries(['pay_model','ot_rule','rest_day_multiplier','rest_proration','ph_multiplier','holiday_allowance','allowance_proration']
  .map((kind) => [kind,resolveRule(kind,'شهري')])) as Row
const ruleParams = (kind: string) => resolvedMonthly[kind]?.parameters as Row
const restCompletion = ruleEvidence.effectiveParams?.restCompletion as Row | undefined
if (ruleSet.status !== 'active' || ruleSet.effectiveFrom !== '2026-05-01' || Number(ruleParams('pay_model').denominator_hours_per_day) !== 8
  || ruleParams('ot_rule').multiplier !== '1.2500' || ruleParams('rest_day_multiplier').multiplier !== '1.5000'
  || ruleParams('rest_proration').weighting !== 'monthly' || Number(ruleParams('rest_proration').nominal_day_hours) !== 8
  || restCompletion?.model !== 'BR-6a monthly' || Number(restCompletion.nominalDayHours) !== 8
  || JSON.stringify(restCompletion.leaveTypesCount) !== JSON.stringify(['إجازة سنوية','إجازة مرضية'])
  || ruleParams('ph_multiplier').enabled !== true || ruleParams('ph_multiplier').multiplier !== '1.5000'
  || ruleParams('holiday_allowance').enabled !== true || ruleParams('holiday_allowance').source !== 'roster_hours_of_day'
  || Number(ruleParams('holiday_allowance').denial_cutoff) !== 0 || ruleParams('holiday_allowance').requires_continuity !== true
  || ruleParams('allowance_proration').numerator !== 'worked_days' || ruleParams('allowance_proration').denominator !== 'pattern_days') {
  throw new Error(`MAINT05 active monthly rule parameters differ from ruling 4: ${JSON.stringify(resolvedMonthly)}.`)
}
const resolvedOnContracts = ['N01','N31'].map((alias) => {
  const contract = contracts.find((row) => row.alias === alias)!
  const pattern = (contract.patternAssignments as Row[])[0]?.patternCode
  return { alias, contractId: contract.id, patternCode: pattern, attendanceType: contract.attendanceType,
    payRate: contract.payRate, basicFormula: 'C ÷ 248 (monthly C ÷ (31 × 8))', resolvedRules: resolvedMonthly }
})
if (resolvedOnContracts[0]?.patternCode === resolvedOnContracts[1]?.patternCode) throw new Error('MAINT05 resolved rules must be sampled on different patterns.')

const expectedAllowances = (setupMap.allowances as Row[]).filter((row) => !(row.alias === 'N16' && row.scope === 'personal'))
if (!expectedAllowances.some((row) => row.alias === 'N15' && row.scope === 'personal')) expectedAllowances.push({ alias: 'N15', scope: 'personal', amount: 100, requestedKind: 'personal' })
const expectedByAlias = new Map<string, Row[]>()
for (const row of expectedAllowances) {
  if (!expectedByAlias.has(row.alias)) expectedByAlias.set(row.alias, [])
  expectedByAlias.get(row.alias)!.push(row)
}
const actualPositiveAllowances = contracts.flatMap((contract) => (contract.allowances as Row[]).map((row) => ({ alias: contract.alias, ...row })))
const expectedPositive = expectedAllowances.filter((row) => Number(row.amount) > 0)
if (actualPositiveAllowances.length !== expectedPositive.length || actualPositiveAllowances.some((actual) => {
  const expectedScope = expectedByAlias.get(actual.alias)?.find((row) => Number(row.amount) === Number(actual.amount)
    && (row.scope === actual.scope || (row.requestedKind === 'bonus' && actual.scope === 'purpose')))
  return !expectedScope
})) throw new Error(`MAINT05 allowance rows differ from the positive inputs: ${JSON.stringify({ expected: expectedPositive.length, actual: actualPositiveAllowances.length })}.`)

const ssPeople = people.map((person) => ({ alias: person.alias, enrolled: person.ssEnrolled,
  registeredWageJod: person.ssRegisteredWage, enrolledFrom: person.ssEnrolledFrom }))
if (ssPeople.filter((person) => person.enrolled).length !== 39
  || ssPeople.some((person) => person.enrolled !== !['N12','N39','N41'].includes(String(person.alias))
    || (person.enrolled && Number(person.registeredWageJod) !== Number(inputByAlias.get(String(person.alias))?.ss?.registeredWage)))) {
  throw new Error(`MAINT05 P-8 SS cohort or BK wages differ: ${JSON.stringify(ssPeople)}.`)
}
const ssBounds = (state.ssWageBounds as Row[]).find((row) => row.validFrom === '2026-01-01')
if (!ssBounds || Number(ssBounds.ceiling) !== 3733 || ssBounds.floor !== null || Number(ssBounds.employeeRate) !== 0.075
  || Number(ssBounds.employerRate) !== 0.1425) throw new Error(`MAINT05 P-8 wage bounds differ: ${JSON.stringify(state.ssWageBounds)}.`)

const leaveTypes = state.leaveTypes as Row[]
if (leaveTypes.length !== 2 || !leaveTypes.some((row) => row.nameAr === 'إجازة سنوية') || !leaveTypes.some((row) => row.nameAr === 'إجازة مرضية')) {
  throw new Error(`MAINT05 A-7 annual/sick types were not both saved: ${JSON.stringify(leaveTypes)}.`)
}
const leaveBalances = state.leaveBalances as Row[]
const leaveRequests = state.leaveRequests as Row[]
if (leaveRequests.length !== 18 || leaveRequests.some((row) => row.status !== 'approved')) {
  throw new Error(`MAINT05 P-5 must read back 18 approved requests after the opening-balance workaround: ${JSON.stringify({ total: leaveRequests.length, pending: leaveRequests.filter((row) => row.status !== 'approved').length })}.`)
}
const sickBalanceTotals = new Map<string, number>()
for (const row of leaveBalances.filter((balance) => balance.leaveType === 'إجازة مرضية')) {
  sickBalanceTotals.set(String(row.alias), (sickBalanceTotals.get(String(row.alias)) ?? 0) + Number(row.availableDays))
}
for (const [alias, expected] of [['N01',8],['N07',11],['N16',8],['N23',11]] as Array<[string,number]>) {
  const opening = leaveBalances.find((row) => row.alias === alias && row.leaveType === 'إجازة مرضية' && row.source === 'opening')
  if (!opening || Number(opening.openingDays) !== 14 || opening.asOf !== '2026-01-01' || sickBalanceTotals.get(alias) !== expected) {
    throw new Error(`MAINT05 WORKAROUND LEAVE-SQL sick balance readback differs for ${alias}: ${JSON.stringify({ opening, totalAvailable: sickBalanceTotals.get(alias), expected })}.`)
  }
}
const advanceBatch = state.advanceOpeningBatch as Row
const advancePlans = (advanceBatch?.advancePlans ?? []) as Row[]
const allInstallments = advancePlans.flatMap((plan) => plan.installments as Row[])
if (advanceBatch?.status !== 'posted' || advancePlans.length !== 41 || allInstallments.length !== 41
  || allInstallments.some((row) => row.duePeriod !== '2026-05')
  || allInstallments.reduce((sum, row) => sum + Number(row.amount), 0) !== 4950) {
  throw new Error(`MAINT05 E-9 advance plans/installments differ: ${JSON.stringify({ batch: advanceBatch?.status, plans: advancePlans.length, installments: allInstallments.length })}.`)
}
const expectedHirePlans = ['N12','N41']
const hireDatePlans = (advanceBatch?.hireDatePlans ?? []) as Row[]
if (hireDatePlans.length !== 36 || hireDatePlans.some((plan) => plan.status !== 'posted'
  || (plan.hireDate !== '2026-01-01' && !expectedHirePlans.some((alias) => plan.alias === alias)))) {
  throw new Error(`MAINT05 E-9 hire-date verification plans differ: ${JSON.stringify({ count: hireDatePlans.length })}.`)
}
const tax = state.incomeTax as Row
if ((tax.brackets as Row[]).length !== 6 || (tax.taxableBaseDefinitions as Row[]).length < 1) {
  throw new Error(`MAINT05 G-28 Jordan-2026 workaround is incomplete: ${JSON.stringify(tax)}.`)
}
const chain = state.approvalChain as Row
if (!chain || (chain.stations as Row[]).length !== 4 || (chain.stations as Row[]).some((station) => station.required !== true)
  || Number(chain.dailySheetsAtReadback) !== 0) throw new Error(`MAINT05 A-14 approval chain must predate all daily sheets: ${JSON.stringify(chain)}.`)
const accounts = state.scopedAccounts as Row[]
const expectedLogins = ['QA-MAINT05-HR','QA-MAINT05-PAYROLL','QA-MAINT05-SUPERVISOR','QA-MAINT05-CLIENT','QA-MAINT05-DEPARTMENT-HEAD','U-140','U-152']
if (accounts.length !== expectedLogins.length || expectedLogins.some((login) => !accounts.some((row) => row.login === login && row.status === 'active'))) {
  throw new Error(`MAINT05 G-29/project-manager accounts are incomplete: ${JSON.stringify(accounts)}.`)
}
const projectManager = accounts.find((row) => row.login === 'U-140')
const managerScopes = new Set((projectManager?.scopes as Row[] ?? []).map((row) => `${row.kind}|${row.ref}`))
if (!managerScopes.has(`legal_entity|${state.scope.legalEntity.id}`) || !managerScopes.has(`site|${state.scope.site.id}`)
  || !managerScopes.has(`department|${state.scope.department.id}`) || !(projectManager?.roles as string[]).includes('project_manager')) {
  throw new Error(`MAINT05 U-140 lacks its entity/site/department project-manager scope: ${JSON.stringify(projectManager)}.`)
}
const otReasons = state.otReasons as Row[]
if (!otReasons.some((row) => row.domain === 'overtime_authorization' && row.nameAr === 'تشغيل/صيانة طارئة')) {
  throw new Error(`MAINT05 A-21 needs the active convention OT reason: ${JSON.stringify(otReasons)}.`)
}
const device = state.device as Row
const badges = state.badgeIdentifiers as Row[]
if (!device || device.siteId !== state.scope.site.id || device.retired !== false || Number(device.eventCount) !== 0
  || badges.length !== 42 || badges.some((badge) => badge.kind !== 'client_badge' || badge.scopeSiteId !== state.scope.site.id)
  || new Set(badges.map((badge) => badge.alias)).size !== 42) throw new Error(`MAINT05 A-15/E-4 device or badge mappings differ: ${JSON.stringify({ device, badges: badges.length })}.`)
const preImport = state.preImportState as Row
if (Number(preImport.dailySheetCount) !== 0 || Number(preImport.importBatchCount) !== 0 || Number(preImport.devicePunchEventCount) !== 0) {
  throw new Error(`MAINT05 world stop point must remain before import and before sheets: ${JSON.stringify(preImport)}.`)
}

const moneyInputsByContract = contracts.map((contract) => {
  const inputs = expectedByAlias.get(contract.alias) ?? []
  const value = (scope: string) => inputs.filter((row) => row.scope === scope || (scope === 'bonus' && row.requestedKind === 'bonus'))
    .reduce((sum, row) => sum + Number(row.amount), 0)
  return { alias: contract.alias, jobNumber: contract.jobNumber, contractId: contract.id, attendanceType: contract.attendanceType,
    pattern: (contract.patternAssignments as Row[])[0]?.patternCode, start: contract.effectiveFrom, end: contract.effectiveTo,
    payRate: contract.payRate, payRateKind: contract.payRateKind,
    sourceMoneyInputs: { C: contract.payRate, D: value('general'), BB: value('personal'), BC: value('bonus') },
    allowances: contract.allowances, advances: advancePlans.filter((plan) => plan.alias === contract.alias),
    ss: ssPeople.find((person) => person.alias === contract.alias), p7ManualAmountsEntered: false }
})
const output = {
  database: snapshotDb, stage, migrationHead: state.migrationHead, capturedAtUtc: new Date().toISOString(),
  readback: { queryCount: 1, sqlArtifact: path.relative(config.runDir, sqlReadback.path), mode: 'single read-only SQL statement against immutable _snap_world2' },
  scope: { ...state.scope, rawDepartmentFromSetup: 'Maintenence ', siteConvention: 'CONVENTION SITE-INPUT',
    departmentConvention: 'CONVENTION DEPARTMENT-normalised-from-raw', payrollOnly: true,
    workPackages: 0, A4PriceLists: 0, B1BillingEvidence: 0 },
  actors: { organizationAndJobTitles: 'U-152 / p0 super_admin via A-1/A-2/A-5 under p0 default TAJWAL',
    people: 'QA-MAINT05-SUPERVISOR via E-7; QA-MAINT05-HR approval and E-3 contracts',
    hireAndSocialSecurity: 'QA-MAINT05-HR / QA-MAINT05-PAYROLL through E-2 and P-8',
    allowances: 'QA-MAINT05-HR via E-3', advances: 'QA-MAINT05-HR entry; QA-MAINT05-PAYROLL verification/reconciliation/post through E-9',
    leaveTypesAndRequests: 'QA-MAINT05-HR via A-7/P-5; WORKAROUND LEAVE-SQL approved sick openings',
    rules: ruleEvidence.actors, approvalChain: 'U-140 / entity-scoped project manager via A-14 before any daily sheet',
    tax: 'Jordan-2026 repository bracket constants copied as labelled G-28 WORKAROUND',
    reason: 'U-152 via A-21', device: 'U-140 via A-15; QA-MAINT05-HR via E-4 for site badges' },
  persons: people, contracts, moneyInputsByContract,
  payrollSetup: { shifts: state.shiftTypes, shiftConvention: calendarEvidence.shift, cycles: state.cycles, patterns: state.patterns,
    assignments: contracts.map((contract) => ({ alias: contract.alias, assignments: contract.patternAssignments })),
    dayClassReadbackByPattern },
  publicHolidays: { scope: 'default legal-entity national calendar (A-8); no site/client recognition rows',
    may1Ordinary: true, dates: holidays, calendarReadback: state.holidayCalendar, dayClassReadbackPerPattern: dayClassReadbackByPattern },
  payrollRules: { siteProfile: state.siteProfile, activeRuleSet: ruleSet, resolvedOnContracts,
    completenessDryRunPreviewActivation: ruleEvidence.completenessDryRunPreviewActivation,
    effectiveParams: ruleEvidence.effectiveParams, unsupportedRules: ruleEvidence.unsupportedRules,
    allowanceProrationFinding: ruleEvidence.allowanceProrationFinding,
    sourceProfileDigestBefore: ruleEvidence.sourceProfileDigestBefore, sourceProfileDigestAfter: ruleEvidence.sourceProfileDigestAfter,
    p0SystemRuleSetId: ruleEvidence.p0SystemRuleSetId, p0SystemRuleDigestBefore: ruleEvidence.p0SystemRuleDigestBefore,
    p0SystemRuleDigestAfter: ruleEvidence.p0SystemRuleDigestAfter, baselineSystemRuleSets: state.baselineSystemRuleSets },
  leave: { types: leaveTypes, balances: leaveBalances, requests: leaveRequests,
    openingBalanceBatch: null, p0Policy: '14/21-day annual tenure tiers; sick days 1–14 100%, days 15–28 hospitalised 100% or medical committee 50%; annual/sick count toward rest; sick_carries_over=false.',
    requestInputs: setupMap.leave.requestRows, N07WholeDayFallback: setupMap.leave.n07WholeDayFallback,
    evidence: leaveEvidence, approvalBlocker: null,
    balanceWorkaround: { label: 'WORKAROUND LEAVE-SQL', openingDate: '2026-01-01', openingDays: 14,
      persons: ['N01','N07','N16','N23'], sourceColumn: 'opening', note: 'leave_balance has no free-text QA label column; source is constrained to opening.' },
    availableDaysAfterRequests: Object.fromEntries([...sickBalanceTotals.entries()]) },
  advances: { batch: advanceBatch, currentBLTotal: 4050, olderBMTotal: 900, plans: advancePlans, hireDatePlans,
    controls: advanceBatch.controls, zeroCurrentAttempt: readJson<Row>('data/stage1-advances-zero-current-attempt.json'),
    convention: 'ADV-BL / ADV-OLD: principal equals the single May instalment because outstanding balances and later schedules are unknown.' },
  socialSecurity: { people: ssPeople, wageBounds: state.ssWageBounds, registeredWageBasis: 'BK ÷ 7.5%; C except N11=600, N29=300, N31=4000 (N31 4000 accepted).',
    excluded: ['N12','N39','N41'], personLevelThresholdScreenOffered: false },
  incomeTax: { label: 'G-28 WORKAROUND — Jordan-2026 bracket constants, unconfirmed client data', ...tax },
  approvalChain: { ...chain, configuredBeforeDailySheets: true }, scopedAccounts: accounts, projectManagerForNextStage: projectManager,
  overtimeReasons: otReasons, deviceAndBadges: { device, badges },
  unexpressedOrClosestRules: [
    { rule: 'Bonus allowance kind', requested: 'BC bonus', storedAs: 'purpose scope through E-3', exact: false,
      evidence: allowanceEvidence.bonusFallback ?? 'E-3 exposes no dedicated bonus kind.' },
    { rule: 'Sick leave opening balance after E-9 post', requested: '14 days per N01/N07/N16/N23 as of 2026-01-01', storedAs: 'four guarded leave_balance opening rows via WORKAROUND LEAVE-SQL', exact: false,
      evidence: 'E-9 second batch and the named leave-opening route both returned 409 OpeningBatchPosted after advances batch post; no leave entitlement writer exists after batch lock.' },
  ],
  preImportState: { ...preImport, importPerformed: false },
  rulings: ['CONVENTION SITE-INPUT','CONVENTION EMPLOYMENT-DATES','CONVENTION CLOCKS-DAY','CONVENTION HIRE-PLACEHOLDER',
    'CONVENTION SS-BK','CONVENTION ADV-BL','CONVENTION ADV-OLD','CONVENTION OT-REASON','CONVENTION N15-BB','CONVENTION SICK-OPENING','WORKAROUND ALLOW-VOID','WORKAROUND LEAVE-SQL',
    '1 May remains ordinary per client input; Jordan-2026 tax is a labelled G-28 WORKAROUND.'],
}
const outputPath = path.join(config.runDir, 'system/world2.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS MAINT05 world snapshot readback ${JSON.stringify({ database: snapshotDb, people: people.length,
  contracts: contracts.length, patterns: dayClassReadbackByPattern.length, leaveRequests: leaveRequests.length,
  advancePlans: advancePlans.length, badges: badges.length, output: 'system/world2.json' })}\n`)
