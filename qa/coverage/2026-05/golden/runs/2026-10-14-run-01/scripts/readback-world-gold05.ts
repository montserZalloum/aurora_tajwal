import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type Row = Record<string, any>
type Registered = { alias: string; jobNumber: string; personId: string }
const config = loadConfig()
assertGuardedDatabase(config)
const stage = process.argv[2]
const snapshotDb = 'tajwal_qa_gold05_202605_snap_world'
if (stage !== 'world' || config.expectedDb !== snapshotDb || config.apiPort !== 3630 || config.appPort !== 4803) {
  throw new Error(`GOLD05 readback requires stage=world and ${snapshotDb}; got ${stage ?? ''}/${config.expectedDb}.`)
}
const readJson = <T>(relative: string): T => JSON.parse(readFileSync(path.join(config.runDir, relative), 'utf8')) as T
const registered = readJson<Registered[]>('data/registered-people.json')
const setupMap = readJson<Row>('data/gold05-setup-map.json')
const ruleEvidence = readJson<Row>('data/stage1-gold05-site-rules.json')
const leaveEvidence = readJson<Row>('data/stage1-gold05-leave-readback.json')
const manifest = JSON.parse(readFileSync(path.resolve(config.runDir, '../../punches/manifest.json'), 'utf8')) as {
  source_employee_count: number; period: string; alias_to_synthetic_badge: Record<string, string>
}
if (registered.length !== 14 || setupMap.people.length !== 14 || setupMap.database !== 'tajwal_qa_gold05_202605'
  || manifest.source_employee_count !== 14 || manifest.period !== '2026-05'
  || Object.keys(manifest.alias_to_synthetic_badge).length !== 14 || ruleEvidence.database !== 'tajwal_qa_gold05_202605'
  || leaveEvidence.database !== 'tajwal_qa_gold05_202605') {
  throw new Error('GOLD05 final readback inputs must describe the 14-person Golden May world.')
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const selectedPeopleSql = registered.map((person) => `(${quote(person.alias)}::text,${quote(person.personId)}::text,${quote(person.jobNumber)}::text)`).join(',')
const badgeInputsSql = Object.entries(manifest.alias_to_synthetic_badge).map(([alias, badge]) => `(${quote(alias)}::text,${quote(badge)}::text)`).join(',')
const sql = `
WITH scope AS (
  SELECT le.id AS legal_entity_id,le.code AS legal_entity_code,le.name_ar AS legal_entity_name,le.is_default,le.status AS legal_entity_status,
    c.id AS client_id,c.name_ar AS client_name,c.created_by AS client_created_by,
    s.id AS site_id,s.name_ar AS site_name,s.profile_id,s.created_by AS site_created_by,
    d.id AS department_id,d.name_ar AS department_name,d.opened_on,d.created_by AS department_created_by
  FROM legal_entity le JOIN client c ON c.legal_entity_id=le.id JOIN site s ON s.client_id=c.id AND s.legal_entity_id=le.id
  JOIN department d ON d.site_id=s.id AND d.legal_entity_id=le.id
  WHERE le.code='TAJWAL' AND le.is_default IS TRUE AND le.status='active' AND c.name_ar='شركة المثلث الذهبي'
    AND s.name_ar='موقع المثلث الذهبي — غير مسمى' AND d.name_ar='عام' AND d.closed_on IS NULL
), selected_people(alias,person_id,job_number) AS (VALUES ${selectedPeopleSql}),
badge_inputs(alias,badge) AS (VALUES ${badgeInputsSql}),
selected_contracts AS (
  SELECT sp.alias,sp.job_number,sp.person_id,ec.id AS contract_id,ec.site_id,ec.department_id,ec.job_title_id,
    ec.attendance_type,ec.effective_from,ec.effective_to,ec.pay_rate_kind,ec.pay_rate,ec.is_primary,ec.status,
    ec.work_package_id,ec.billing_rate,ec.device_work_code,ec.created_by
  FROM selected_people sp JOIN person p ON p.id=sp.person_id AND p.master_job_number=sp.job_number
  JOIN employment_contract ec ON ec.person_id=p.id JOIN scope sc ON sc.site_id=ec.site_id AND sc.department_id=ec.department_id
  WHERE ec.effective_from=DATE '2026-05-01' AND ec.status='active'
), roster_days AS (
  SELECT sc.alias,sc.contract_id,rd.date,rd.source,rd.day_kind,rd.pattern_code,rd.required_seconds,rd.roster_seconds,rd.boundary_split,rd.special_period
  FROM selected_contracts sc CROSS JOIN LATERAL rostering_day(ARRAY[sc.contract_id]::text[],DATE '2026-05-01',DATE '2026-05-31','payroll') rd
  WHERE sc.alias IN ('D01','D05','D04','D11')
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
      'validTo',ca.valid_to::text,'allowanceType',at.name_ar,'note',ca.note,'createdBy',ca.created_by) ORDER BY ca.valid_from,ca.id),'[]'::json)
      FROM contract_allowance ca LEFT JOIN allowance_type at ON at.id=ca.allowance_type_id WHERE ca.employment_contract_id=ec.contract_id),
    'patternAssignments',(SELECT coalesce(json_agg(json_build_object('id',pa.id,'validFrom',pa.valid_from::text,'validTo',pa.valid_to::text,'reason',pa.reason,
      'patternId',rp.id,'patternCode',rp.code,'patternName',rp.name_ar,'patternKind',rp.period_kind,'patternStart',rp.period_start::text,
      'patternEnd',rp.period_end::text,'cycleId',rp.generated_from_cycle_id) ORDER BY pa.valid_from,pa.id),'[]'::json)
      FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id WHERE pa.employment_contract_id=ec.contract_id)
  ) ORDER BY ec.alias),'[]'::json)
    FROM selected_contracts ec JOIN job_title jt ON jt.id=ec.job_title_id),
  'shiftTypes',(SELECT coalesce(json_agg(json_build_object('id',st.id,'nameAr',st.name_ar,'start',st.window_start::text,'end',st.window_end::text,
    'crossesMidnight',st.crosses_midnight,'nominalSeconds',st.nominal_seconds,'handover',st.handover_moment::text,'siteId',st.site_id,'createdBy',st.created_by)
    ORDER BY st.name_ar),'[]'::json) FROM shift_type st JOIN scope sc ON sc.site_id=st.site_id WHERE st.retired_at IS NULL),
  'cycles',(SELECT coalesce(json_agg(json_build_object('id',cd.id,'code',cd.code,'nameAr',cd.name_ar,'lengthDays',cd.cycle_length_days,'anchorDate',cd.anchor_date::text,
    'sequence',cd.shift_sequence,'siteId',cd.scope_site_id,'departmentId',cd.scope_department_id,'createdBy',cd.created_by) ORDER BY cd.code),'[]'::json)
    FROM cycle_definition cd JOIN scope sc ON sc.site_id=cd.scope_site_id AND sc.department_id=cd.scope_department_id WHERE cd.retired_at IS NULL),
  'patterns',(SELECT coalesce(json_agg(json_build_object('id',rp.id,'code',rp.code,'nameAr',rp.name_ar,'periodKind',rp.period_kind,'periodStart',rp.period_start::text,
    'periodEnd',rp.period_end::text,'cycleId',rp.generated_from_cycle_id,'siteId',rp.scope_site_id,'departmentId',rp.scope_department_id,
    'dayClassCounts',(SELECT coalesce(json_agg(json_build_object('kind',x.day_kind,'days',x.n) ORDER BY x.day_kind),'[]'::json) FROM
      (SELECT pd.day_kind,count(*) n FROM pattern_day pd WHERE pd.roster_pattern_id=rp.id AND pd.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31' GROUP BY pd.day_kind) x),
    'mayDays',(SELECT coalesce(json_agg(json_build_object('date',pd.date::text,'kind',pd.day_kind,'seconds',pd.seconds,'shiftId',pd.shift_type_id,'shiftName',st.name_ar)
      ORDER BY pd.date),'[]'::json) FROM pattern_day pd LEFT JOIN shift_type st ON st.id=pd.shift_type_id
      WHERE pd.roster_pattern_id=rp.id AND pd.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31')) ORDER BY rp.code,rp.id),'[]'::json)
    FROM roster_pattern rp JOIN scope sc ON sc.site_id=rp.scope_site_id AND sc.department_id=rp.scope_department_id
    WHERE rp.code LIKE 'GOLD05-%' AND rp.period_kind='monthly_slice' AND rp.period_start<=DATE '2026-05-31'
      AND rp.period_end>=DATE '2026-05-01' AND rp.retired_at IS NULL),
  'patternReadback',(SELECT coalesce(json_agg(json_build_object('alias',sc.alias,'contractId',sc.contract_id,
    'patternCode',(SELECT rp.code FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id WHERE pa.employment_contract_id=sc.contract_id
      AND pa.valid_from<=DATE '2026-05-31' AND (pa.valid_to IS NULL OR pa.valid_to>DATE '2026-05-01') ORDER BY pa.valid_from DESC LIMIT 1),
    'monthSummary',(SELECT json_build_object('requiredHours',coalesce(sum(rd.required_seconds),0)::numeric/3600,
      'rosterHours',coalesce(sum(rd.roster_seconds),0)::numeric/3600,
      'dayClassCounts',(SELECT coalesce(json_agg(json_build_object('kind',x.day_kind,'days',x.n) ORDER BY x.day_kind),'[]'::json)
        FROM (SELECT rd2.day_kind,count(*) n FROM roster_days rd2 WHERE rd2.alias=sc.alias GROUP BY rd2.day_kind) x))
      FROM roster_days rd WHERE rd.alias=sc.alias),
    'may25To30',(SELECT coalesce(json_agg(json_build_object('date',rd.date::text,'source',rd.source,'dayKind',rd.day_kind,'patternCode',rd.pattern_code,
      'requiredSeconds',rd.required_seconds,'rosterSeconds',rd.roster_seconds,'specialPeriod',rd.special_period) ORDER BY rd.date),'[]'::json)
      FROM roster_days rd WHERE rd.alias=sc.alias AND rd.date BETWEEN DATE '2026-05-25' AND DATE '2026-05-30')) ORDER BY sc.alias),'[]'::json)
    FROM selected_contracts sc WHERE sc.alias IN ('D01','D05','D04','D11')),
  'holidayCalendar',(SELECT json_build_object('calendarCount',(SELECT count(*) FROM holiday_calendar hc WHERE hc.legal_entity_id=sc.legal_entity_id AND hc.year=2026),
    'calendars',(SELECT coalesce(json_agg(json_build_object('id',hc.id,'legalEntityId',hc.legal_entity_id,'year',hc.year,'createdBy',hc.created_by,
      'mayDates',(SELECT coalesce(json_agg(json_build_object('date',h.date::text,'nameAr',h.name_ar,'blockId',h.block_id,'lengthDays',h.length_days,
        'dayIndex',h.day_index,'confirmedAt',h.confirmed_at::text,'confirmedBy',h.confirmed_by) ORDER BY h.date),'[]'::json)
        FROM holiday h WHERE h.calendar_id=hc.id AND h.archived_at IS NULL AND h.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31')) ORDER BY hc.id),'[]'::json)
      FROM holiday_calendar hc WHERE hc.legal_entity_id=sc.legal_entity_id AND hc.year=2026),
    'clientHolidayRecognitionCount',(SELECT count(*) FROM client_holiday_recognition chr JOIN holiday h ON h.id=chr.holiday_id
      JOIN holiday_calendar hc ON hc.id=h.calendar_id WHERE hc.legal_entity_id=sc.legal_entity_id AND hc.year=2026)) FROM scope sc),
  'siteProfile',(SELECT json_build_object('id',sp.id,'nameAr',sp.name_ar,'description',sp.description,'ruleSetId',sp.rule_set_id,
      'clonedFromId',sp.cloned_from_id) FROM site_profile sp JOIN scope sc ON sc.profile_id=sp.id),
  'activeRuleSet',(SELECT json_build_object('id',rs.id,'name',rs.name,'kind',rs.kind,'status',rs.status,'version',rs.version,
    'effectiveFrom',rs.effective_from::text,'effectiveTo',rs.effective_to::text,'createdBy',rs.created_by,'activatedBy',rs.activated_by,'activatedAt',rs.activated_at::text,
    'rules',(SELECT coalesce(json_agg(json_build_object('id',r.id,'kind',r.kind,'template',rt.code,'templateVersion',rt.template_version,
      'priority',r.priority,'scopeLevel',r.scope_level,'targeting',r.targeting,'parameters',r.parameters,'notes',r.notes) ORDER BY r.kind,r.priority,r.id),'[]'::json)
      FROM rule r JOIN rule_template rt ON rt.id=r.template_id WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL
        AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',(SELECT site_id FROM scope))))))
    FROM rule_set rs JOIN scope sc ON sc.legal_entity_id=rs.legal_entity_id
    WHERE rs.kind='system' AND rs.status='active' AND rs.effective_from<=DATE '2026-05-01' AND (rs.effective_to IS NULL OR rs.effective_to>DATE '2026-05-01')
      AND EXISTS (SELECT 1 FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL
        AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',sc.site_id))))
    ORDER BY rs.effective_from DESC,rs.version DESC,rs.created_at DESC LIMIT 1),
  'baselineSystemRuleSets',(SELECT coalesce(json_agg(json_build_object('id',rs.id,'name',rs.name,'status',rs.status,'version',rs.version,
    'effectiveFrom',rs.effective_from::text,'ruleCount',(SELECT count(*) FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL))
    ORDER BY rs.effective_from,rs.created_at),'[]'::json) FROM rule_set rs JOIN scope sc ON sc.legal_entity_id=rs.legal_entity_id WHERE rs.kind='system'),
  'leaveTypes',(SELECT coalesce(json_agg(json_build_object('id',lt.id,'nameAr',lt.name_ar,'kind',lt.kind,
    'annualEntitlementDays',lt.annual_entitlement_days::text,'accrualRule',lt.accrual_rule,'carriesOver',lt.carries_over,
    'expiresWithContractYear',lt.expires_with_contract_year,'requiresDocument',lt.requires_document,'directGrant',lt.direct_grant,
    'countsTowardRest',lt.counts_toward_rest_week,'windowKind',law.window_kind,
    'tiers',(SELECT coalesce(json_agg(json_build_object('sequence',t.sequence,'fromDay',t.from_day,'toDay',t.to_day,
      'percentage',t.pay_percentage::text,'condition',t.condition_kind,'evidenceRequired',t.condition_evidence_required) ORDER BY t.sequence),'[]'::json)
      FROM leave_tier t WHERE t.leave_type_id=lt.id AND t.archived_at IS NULL)) ORDER BY lt.name_ar),'[]'::json)
    FROM leave_type lt JOIN scope sc ON sc.legal_entity_id=lt.legal_entity_id LEFT JOIN leave_accrual_window law ON law.leave_type_id=lt.id
    WHERE lt.name_ar IN ('إجازة سنوية','إجازة مرضية') AND lt.archived_at IS NULL),
  'leaveBalances',(SELECT coalesce(json_agg(json_build_object('alias',sp.alias,'jobNumber',sp.job_number,'leaveType',lt.name_ar,'leaveTypeId',lb.leave_type_id,
    'asOf',lb.as_of::text,'openingDays',lb.opening_days::text,'accruedDays',lb.accrued::text,'takenDays',lb.taken::text,
    'adjustedDays',lb.adjusted::text,'availableDays',lb.available::text,'anchor',lb.contract_year_anchor::text,'source',lb.source,'createdAt',lb.created_at::text)
    ORDER BY sp.alias,lt.name_ar,lb.as_of,lb.created_at),'[]'::json)
    FROM leave_balance lb JOIN selected_people sp ON sp.person_id=lb.person_id JOIN leave_type lt ON lt.id=lb.leave_type_id
    JOIN scope sc ON sc.legal_entity_id=lb.legal_entity_id WHERE lt.name_ar IN ('إجازة سنوية','إجازة مرضية')),
  'leaveRequests',(SELECT coalesce(json_agg(json_build_object('id',lr.id,'alias',sp.alias,'jobNumber',sp.job_number,'leaveType',lt.name_ar,
    'from',lr.from_date::text,'to',lr.to_date::text,'days',lr.days::text,'status',lr.status,'countsTowardRest',lr.counts_toward_rest_week,
    'tierApplied',lr.tier_applied,'approvedBy',ua.login,'requestedAt',lr.requested_at::text,'decidedAt',lr.decided_at::text)
    ORDER BY sp.alias,lr.from_date,lt.name_ar),'[]'::json)
    FROM leave_request lr JOIN selected_people sp ON sp.person_id=lr.person_id JOIN leave_type lt ON lt.id=lr.leave_type_id
    LEFT JOIN user_account ua ON ua.id=lr.approved_by JOIN scope sc ON sc.legal_entity_id=lr.legal_entity_id
    WHERE lr.from_date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31'),
  'leaveOpeningBatch',(SELECT json_build_object('id',b.id,'label',b.label_ar,'status',b.status,'asOf',b.as_of_date::text,'source',b.control_source,
    'openedBy',(SELECT login FROM user_account WHERE id=b.opened_by),'closedBy',(SELECT login FROM user_account WHERE id=b.closed_by),
    'plans',(SELECT coalesce(json_agg(json_build_object('alias',sp.alias,'jobNumber',sp.job_number,'kind',p.kind,'status',p.status,'days',p.days::text,
      'leaveType',lt.name_ar,'anchor',p.contract_year_anchor::text,'sourceRef',p.source_ref,'enteredBy',(SELECT login FROM user_account WHERE id=p.entered_by),
      'verifiedBy',(SELECT login FROM user_account WHERE id=p.verified_by),'postedAt',p.posted_at::text) ORDER BY sp.alias,lt.name_ar),'[]'::json)
      FROM opening_balance_plan p JOIN selected_people sp ON sp.person_id=p.person_id JOIN leave_type lt ON lt.id=p.leave_type_id
      WHERE p.batch_id=b.id AND p.kind='leave_balance'),
    'hireDatePlans',(SELECT coalesce(json_agg(json_build_object('alias',substring(p.source_ref from 'GOLD05-HIRE-(.*)'),
      'jobNumber',sp.job_number,'status',p.status,'hireDate',p.hire_date::text,'sourceRef',p.source_ref,
      'enteredBy',(SELECT login FROM user_account WHERE id=p.entered_by),'verifiedBy',(SELECT login FROM user_account WHERE id=p.verified_by),
      'postedAt',p.posted_at::text) ORDER BY p.source_ref),'[]'::json)
      FROM opening_balance_plan p JOIN selected_people sp ON sp.person_id=p.person_id WHERE p.batch_id=b.id AND p.kind='hire_date'))
    FROM opening_balance_batch b JOIN scope sc ON sc.legal_entity_id=b.legal_entity_id WHERE b.label_ar='GOLD05-MAY26-LEAVE-BALANCES'),
  'ssWageBounds',(SELECT coalesce(json_agg(json_build_object('id',sb.id,'validFrom',sb.valid_from::text,'validTo',sb.valid_to::text,
    'floor',sb.floor::text,'ceiling',sb.ceiling::text,'employeeRate',sb.employee_rate::text,'employerRate',sb.employer_rate::text,'source',sb.source,'confirmed',sb.confirmed)
    ORDER BY sb.valid_from,sb.id),'[]'::json) FROM ss_wage_bound sb JOIN scope sc ON sc.legal_entity_id=sb.legal_entity_id
    WHERE sb.valid_from<=DATE '2026-05-31' AND (sb.valid_to IS NULL OR sb.valid_to>DATE '2026-05-01')),
  'incomeTax',(SELECT json_build_object('brackets',(SELECT coalesce(json_agg(json_build_object('id',tb.id,'validFrom',tb.valid_from::text,'validTo',tb.valid_to::text,
    'sequence',tb.sequence,'lower',tb.lower::text,'upper',tb.upper::text,'rate',tb.rate::text,'annualExemption',tb.annual_exemption::text,'source',tb.source,'confirmed',tb.confirmed)
    ORDER BY tb.sequence),'[]'::json) FROM income_tax_bracket tb WHERE tb.legal_entity_id=sc.legal_entity_id AND tb.valid_from<=DATE '2026-05-31' AND (tb.valid_to IS NULL OR tb.valid_to>DATE '2026-05-01')),
    'taxableBaseDefinitions',(SELECT coalesce(json_agg(json_build_object('id',tbd.id,'validFrom',tbd.valid_from::text,'validTo',tbd.valid_to::text,'lineTypesIncluded',tbd.line_types_included)
      ORDER BY tbd.valid_from),'[]'::json) FROM taxable_base_definition tbd WHERE tbd.legal_entity_id=sc.legal_entity_id AND tbd.valid_from<=DATE '2026-05-31'
      AND (tbd.valid_to IS NULL OR tbd.valid_to>DATE '2026-05-01'))) FROM scope sc),
  'approvalChain',(SELECT json_build_object('id',ac.id,'name',ac.name_ar,'scopeKind',ac.scope_kind,'scopeRef',ac.scope_ref,'validFrom',ac.valid_from::text,
    'validTo',ac.valid_to::text,'createdBy',(SELECT login FROM user_account WHERE id=ac.created_by),
    'dailySheetsAtReadback',(SELECT count(*) FROM daily_sheet ds WHERE ds.site_id=sc.site_id),
    'stations',(SELECT coalesce(json_agg(json_build_object('id',ast.id,'sequence',ast.sequence,'roleId',r.id,'roleCode',r.code,'roleName',r.name_ar,
      'stationKind',ast.station_kind,'required',ast.required,'isExternal',ast.is_external,'holdsSubject',ast.holds_subject,'gates',ast.gates,
      'turnaroundSlaHours',ast.turnaround_sla_hours) ORDER BY ast.sequence),'[]'::json) FROM approval_station ast JOIN role r ON r.id=ast.role_id WHERE ast.chain_id=ac.id))
    FROM approval_chain ac JOIN scope sc ON ac.scope_ref=sc.client_id AND ac.legal_entity_id=sc.legal_entity_id
    WHERE ac.scope_kind='client' AND ac.valid_from=DATE '2026-05-01' AND ac.archived_at IS NULL ORDER BY ac.created_at DESC LIMIT 1),
  'scopedAccounts',(SELECT coalesce(json_agg(json_build_object('login',u.login,'status',u.status,'realm',u.realm,'legalEntityId',u.legal_entity_id,'clientId',u.client_id,
    'roles',(SELECT coalesce(json_agg(r.code ORDER BY r.code),'[]'::json) FROM user_role ur JOIN role r ON r.id=ur.role_id WHERE ur.user_account_id=u.id
      AND ur.valid_from<=DATE '2026-05-01' AND (ur.valid_to IS NULL OR ur.valid_to>DATE '2026-05-01') AND ur.withdrawn_at IS NULL),
    'scopes',(SELECT coalesce(json_agg(json_build_object('kind',ds.scope_kind,'ref',ds.scope_ref,'validFrom',ds.valid_from::text,'validTo',ds.valid_to::text)
      ORDER BY ds.scope_kind,ds.scope_ref),'[]'::json) FROM data_scope ds WHERE ds.user_account_id=u.id
        AND ds.valid_from<=DATE '2026-05-01' AND (ds.valid_to IS NULL OR ds.valid_to>DATE '2026-05-01') AND ds.withdrawn_at IS NULL),
    'externalLink',(SELECT json_build_object('clientId',eul.client_id,'verifiedAt',eul.verified_at::text) FROM external_user_link eul WHERE eul.user_account_id=u.id))
    ORDER BY u.login),'[]'::json)
    FROM user_account u WHERE u.login IN ('QA-GOLD05-HR','QA-GOLD05-PAYROLL','QA-GOLD05-SUPERVISOR','QA-GOLD05-CLIENT','QA-GOLD05-DEPARTMENT-HEAD','U-140','U-152')),
  'device',(SELECT json_build_object('id',dv.id,'serial',dv.serial,'name',dv.name,'model',dv.model,'siteId',dv.site_id,'location',dv.location,
    'badgeSource',dv.badge_source,'connection',dv.connection,'hasCredentials',dv.has_credentials,'retired',dv.retired_at IS NOT NULL,
    'createdBy',(SELECT login FROM user_account WHERE id=dv.created_by),'eventCount',(SELECT count(*) FROM punch_event pe WHERE pe.device_serial=dv.serial))
    FROM device dv JOIN scope sc ON sc.site_id=dv.site_id AND sc.legal_entity_id=dv.legal_entity_id WHERE dv.retired_at IS NULL ORDER BY dv.created_at DESC LIMIT 1),
  'badgeIdentifiers',(SELECT coalesce(json_agg(json_build_object('alias',bi.alias,'jobNumber',sp.job_number,'personId',pi.person_id,'kind',pi.kind,'value',pi.value,
    'scopeDeviceSerial',pi.scope_device_serial,'scopeSiteId',pi.scope_site_id,'validFrom',pi.valid_from::text,'validTo',pi.valid_to::text,'source',pi.source)
    ORDER BY bi.alias),'[]'::json)
    FROM badge_inputs bi JOIN selected_people sp ON sp.alias=bi.alias JOIN person_identifier pi ON pi.person_id=sp.person_id AND pi.value=bi.badge
    JOIN scope sc ON sc.site_id=pi.scope_site_id WHERE pi.kind='client_badge' AND (pi.valid_to IS NULL OR pi.valid_to>DATE '2026-05-01')),
  'preImportState',(SELECT json_build_object('dailySheetCount',(SELECT count(*) FROM daily_sheet ds WHERE ds.site_id=sc.site_id),
    'importBatchCount',(SELECT count(*) FROM import_batch ib WHERE ib.site_id=sc.site_id),
    'devicePunchEventCount',(SELECT count(*) FROM punch_event pe JOIN device dv ON dv.serial=pe.device_serial WHERE dv.site_id=sc.site_id),
    'manualDifferenceCount',0,'importPerformed',false) FROM scope sc)
)::text
`
const sqlReadback = readonlyQuery(sql, { name: 'gold05-stage1-world-snapshot-readback', config })
const state = JSON.parse(sqlReadback.result.trim()) as Row
if (state.database !== snapshotDb || !state.scope || !state.activeRuleSet) throw new Error(`GOLD05 world snapshot is incomplete: ${JSON.stringify({ database: state.database, scope: !!state.scope, rules: !!state.activeRuleSet })}`)

const inputByAlias = new Map((setupMap.people as Row[]).map((person) => [String(person.alias), person]))
const people = state.people as Row[]
const contracts = state.contracts as Row[]
if (people.length !== 14 || contracts.length !== 14 || new Set(people.map((row) => row.alias)).size !== 14
  || new Set(contracts.map((row) => row.alias)).size !== 14) throw new Error(`GOLD05 must have 14 people and one contract each: ${JSON.stringify({ people: people.length, contracts: contracts.length })}`)
if (state.scope.legalEntity.isDefault !== true || state.scope.legalEntity.status !== 'active'
  || state.scope.legalEntity.code !== 'TAJWAL' || state.scope.legalEntity.nameAr !== 'تجوال' || state.scope.client.nameAr !== 'شركة المثلث الذهبي'
  || state.scope.site.nameAr !== 'موقع المثلث الذهبي — غير مسمى' || state.scope.department.nameAr !== 'عام'
  || Number(state.scope.billing.workPackages) !== 0 || Number(state.scope.billing.commercialContracts) !== 0
  || Number(state.scope.billing.workPackageContracts) !== 0 || Number(state.scope.billing.billedContracts) !== 0) {
  throw new Error(`GOLD05 entity/client/site/dept/payroll-only scope differs: ${JSON.stringify(state.scope)}.`)
}
const expectedContract = (person: Row) => ({ attendanceType: person.attendanceType, pattern: person.patternCode, rate: Number(person.payRate), rateKind: person.payRateKind })
for (const person of people) {
  const input = inputByAlias.get(String(person.alias))
  const contract = contracts.find((row) => row.alias === person.alias)
  if (!input || !contract) throw new Error(`GOLD05 input or contract is missing for ${person.alias}.`)
  const wanted = expectedContract(input)
  const expectedHire = ['D01','D02','D03','D04','D05','D06','D07','D08','D09','D10','D11','D12'].includes(String(person.alias)) ? '2026-01-01' : '2026-05-01'
  if (person.nameAr !== input.personName || person.hireDate !== expectedHire || contract.jobTitle !== input.jobTitle || contract.attendanceType !== wanted.attendanceType
    || Number(contract.payRate) !== wanted.rate || contract.payRateKind !== wanted.rateKind || contract.effectiveFrom !== '2026-05-01'
    || contract.effectiveTo !== null || contract.isPrimary !== true || contract.status !== 'active' || contract.workPackageId !== null
    || contract.billingRate !== null || (contract.allowances as Row[]).length !== 0 || (contract.patternAssignments as Row[]).length !== 1
    || (contract.patternAssignments as Row[])[0]?.validFrom !== '2026-05-01' || (contract.patternAssignments as Row[])[0]?.validTo !== null) {
    throw new Error(`GOLD05 contract/person/pay inputs differ for ${person.alias}: ${JSON.stringify({ person, contract, input })}.`)
  }
}
const patternSpecs = {
  M: { alias: 'D01', code: 'GOLD05-M-6ON1OFF-MAY2026', requiredHours: 168, rosterHours: 208,
    classes: ['public_holiday','public_holiday','public_holiday','public_holiday','rest','public_holiday'] },
  S1: { alias: 'D05', code: 'GOLD05-S1-7ON7OFF-MAY2026', requiredHours: 160, rosterHours: 256,
    classes: Array(6).fill('public_holiday') },
  S2: { alias: 'D04', code: 'GOLD05-S2-7ON7OFF-MAY2026', requiredHours: 240, rosterHours: 240,
    classes: Array(6).fill('rest') },
  K: { alias: 'D11', code: 'GOLD05-K-STATIC31-MAY2026', requiredHours: 276, rosterHours: 324,
    classes: ['public_holiday','public_holiday','rest','public_holiday','rest','public_holiday'] },
} as const
const patternReadback = state.patternReadback as Row[]
const patternReadbackByGroup = new Map(Object.entries(patternSpecs).map(([key, spec]) => [key, patternReadback.find((row) => row.alias === spec.alias)]))
const dayClassReadbackByPattern = Object.entries(patternSpecs).map(([key, spec]) => {
  const sample = patternReadbackByGroup.get(key)
  const dayRows = sample?.may25To30 as Row[] | undefined
  const summary = sample?.monthSummary as Row | undefined
  const inputPattern = (setupMap.patterns as Row)[key]
  const actualScheduleDates = ((state.patterns as Row[]).find((row) => row.code === spec.code)?.mayDays as Row[] | undefined)
    ?.filter((day) => Number(day.seconds) > 0).map((day) => String(day.date)) ?? []
  const expectedScheduleDates = (inputPattern.workDates as number[]).map((day) => `2026-05-${String(day).padStart(2,'0')}`)
  if (!sample || sample.patternCode !== spec.code || !summary || Number(summary.requiredHours) !== spec.requiredHours
    || Number(summary.rosterHours) !== spec.rosterHours || !dayRows || dayRows.length !== 6
    || JSON.stringify(dayRows.map((row) => row.dayKind)) !== JSON.stringify(spec.classes)
    || JSON.stringify(actualScheduleDates) !== JSON.stringify(expectedScheduleDates)) {
    throw new Error(`GOLD05 ${key} pattern/date-class/required-hour readback differs: ${JSON.stringify({ sample, summary, expected: spec, actualScheduleDates, expectedScheduleDates })}.`)
  }
  return { pattern: key, sampleAlias: spec.alias, patternCode: spec.code, expectedRequiredHours: spec.requiredHours,
    actualRequiredHours: Number(summary.requiredHours), rosterHours: Number(summary.rosterHours),
    requiredHoursBeforeHolidayOverlay: key === 'K' ? 324 : spec.requiredHours + (key === 'M' ? 40 : key === 'S1' ? 96 : 0),
    expectedWorkDatesFromRuling: expectedScheduleDates, actualPatternWorkDates: actualScheduleDates,
    matchesRuling: true, dayClassCounts: summary.dayClassCounts,
    may25To30: dayRows.map((row) => ({ date: row.date, dayKind: row.dayKind, requiredSeconds: row.requiredSeconds,
      rosterSeconds: row.rosterSeconds, specialPeriod: row.specialPeriod })) }
})
if ((state.patterns as Row[]).length !== 4 || (state.patternReadback as Row[]).length !== 4
  || (state.cycles as Row[]).length !== 4) throw new Error(`GOLD05 needs four assigned patterns/cycles: ${JSON.stringify({ patterns: (state.patterns as Row[]).length, cycles: (state.cycles as Row[]).length })}`)

const holidays = (state.holidayCalendar.calendars?.[0]?.mayDates ?? []) as Row[]
const expectedHolidayDates = ['2026-05-25','2026-05-26','2026-05-27','2026-05-28','2026-05-29','2026-05-30']
if (Number(state.holidayCalendar.calendarCount) !== 1 || JSON.stringify(holidays.map((row) => row.date)) !== JSON.stringify(expectedHolidayDates)
  || holidays.some((row) => !row.confirmedAt) || Number(state.holidayCalendar.clientHolidayRecognitionCount) !== 0) {
  throw new Error(`GOLD05 A-8 calendar must be legal-entity-only with May 25–30 confirmed and May 1 ordinary: ${JSON.stringify(state.holidayCalendar)}.`)
}

const ruleSet = state.activeRuleSet as Row
const ruleRows = ruleSet.rules as Row[]
const conditions = (rule: Row) => (rule.targeting?.all ?? []) as Row[]
const resolveRule = (kind: string, attendance: string | null) => {
  const candidates = ruleRows.filter((rule) => rule.kind === kind && conditions(rule).some((c) => c.attr === 'site' && c.op === 'eq' && c.value === state.scope.site.id)
    && (attendance ? conditions(rule).some((c) => c.attr === 'attendance_type' && c.op === 'eq' && c.value === attendance)
      : !conditions(rule).some((c) => c.attr === 'attendance_type')))
    .sort((a, b) => Number(b.scopeLevel) - Number(a.scopeLevel) || Number(b.priority) - Number(a.priority) || String(a.id).localeCompare(String(b.id)))
  const first = candidates[0]
  const second = candidates[1]
  if (!first || (second && first.scopeLevel === second.scopeLevel && first.priority === second.priority)) {
    throw new Error(`GOLD05 no unique active rule for ${kind}/${attendance ?? 'shared'}: ${JSON.stringify(candidates)}.`)
  }
  return first
}
const resolvedFor = (attendance: string) => Object.fromEntries(['pay_model','ot_rule','rest_day_multiplier','rest_proration','ph_multiplier','holiday_allowance','allowance_proration']
  .map((kind) => [kind,resolveRule(kind,attendance)])) as Row
const resolvedRules = { M: resolvedFor('شهري'), S1: resolvedFor('شفتات'), S2: resolvedFor('شفتات'), K: resolvedFor('يوميات'),
  shared: { ss_policy: resolveRule('ss_policy',null), ss_allocation: resolveRule('ss_allocation',null), leave_policy: resolveRule('leave_policy',null), qualifying_day: resolveRule('qualifying_day',null) } }
const params = (group: keyof typeof patternSpecs | 'shared', kind: string) => (resolvedRules[group] as Row)[kind]?.parameters as Row
if (ruleSet.status !== 'active' || ruleSet.effectiveFrom !== '2026-05-01'
  || resolvedRules.M.pay_model.template !== 'monthly' || Number(params('M','pay_model').denominator_hours_per_day) !== 8
  || params('M','ot_rule').multiplier !== '1.2500' || params('M','ot_rule').base_override !== null
  || params('M','rest_day_multiplier').multiplier !== '1.5000' || params('M','rest_proration').weighting !== 'monthly'
  || Number(params('M','rest_proration').nominal_day_hours) !== 8 || params('M','ph_multiplier').enabled !== true
  || params('M','ph_multiplier').multiplier !== '1.5000' || params('M','holiday_allowance').enabled !== true
  || params('M','holiday_allowance').source !== 'roster_hours_of_day' || Number(params('M','holiday_allowance').denial_cutoff) !== 0
  || params('M','holiday_allowance').requires_continuity !== true
  || resolvedRules.S1.pay_model.template !== 'shifts' || params('S1','pay_model').premium_denominator_source !== 'basic'
  || params('S1','ot_rule').multiplier !== '1.2500' || params('S2','ot_rule').multiplier !== '1.2500'
  || params('S1','rest_day_multiplier').multiplier !== '1.2500' || params('S2','rest_day_multiplier').multiplier !== '1.2500'
  || params('S1','rest_proration').enabled !== false || params('S1','rest_proration').weighting !== 'none'
  || params('S2','rest_proration').enabled !== false || params('S2','rest_proration').weighting !== 'none'
  || params('S1','ph_multiplier').enabled !== true || params('S2','ph_multiplier').enabled !== true
  || params('S1','ph_multiplier').multiplier !== '1.5000' || params('S2','ph_multiplier').multiplier !== '1.5000'
  || params('S1','holiday_allowance').enabled !== false || params('S2','holiday_allowance').enabled !== false
  || resolvedRules.K.pay_model.template !== 'daily_wage' || params('K','pay_model').rate_source !== 'salary_div_days'
  || Number(params('K','pay_model').day_divisor) !== 12 || Number(params('K','pay_model').days_param) !== 27
  || params('K','ot_rule').multiplier !== '1.2500' || params('K','ot_rule').base_override !== '290.0000'
  || params('K','rest_day_multiplier').multiplier !== '1.0000' || params('K','rest_proration').enabled !== false
  || params('K','rest_proration').weighting !== 'none' || params('K','rest_proration').nominal_day_hours !== 12
  || params('K','ph_multiplier').enabled !== false || params('K','holiday_allowance').enabled !== false) {
  throw new Error(`GOLD05 effective M/S1/S2/K rules differ from the user ruling: ${JSON.stringify(resolvedRules)}.`)
}
if (params('shared','leave_policy').sick_carries_over !== false) throw new Error(`GOLD05 A-10 leave policy sick_carries_over must remain the p0 false policy: ${JSON.stringify(resolvedRules.shared.leave_policy)}.`)

const resolvedContractReadback = Object.entries(patternSpecs).map(([pattern, spec]) => {
  const contract = contracts.find((row) => row.alias === spec.alias)
  const patternRow = patternReadback.find((row) => row.alias === spec.alias)
  if (!contract || !patternRow || patternRow.patternCode !== spec.code) throw new Error(`GOLD05 no resolved-rule contract readback for ${pattern}/${spec.alias}.`)
  const rate = Number(contract.payRate)
  const basicFormula = pattern === 'M' ? { expression: 'C ÷ (8 × 31)', hours: 248, hourlyJod: (rate / 248).toFixed(8) }
    : pattern === 'K' ? { expression: 'worked hours ÷ 12 × C ÷ 27', dayHours: 12, daysParam: 27, hourlyJod: (rate / 12 / 27).toFixed(8) }
      : { expression: 'hours × C ÷ assigned pattern required hours', requiredHours: spec.requiredHours, hourlyJod: (rate / spec.requiredHours).toFixed(8) }
  const contractRules = resolvedRules[pattern as keyof typeof patternSpecs] as Row
  return { pattern, alias: spec.alias, contractId: contract.id, attendanceType: contract.attendanceType, payRate: contract.payRate,
    payRateKind: contract.payRateKind, patternCode: patternRow.patternCode, requiredHours: spec.requiredHours, basicFormula,
    resolvedRules: contractRules }
})

const ssReadback = people.map((person) => ({ alias: person.alias, enrolled: person.ssEnrolled, registeredWageJod: person.ssRegisteredWage,
  enrolledFrom: person.ssEnrolledFrom, sourceThresholdDays: inputByAlias.get(String(person.alias))?.ss?.thresholdDays ?? null,
  personLevelThresholdOffered: false }))
if (ssReadback.filter((row) => row.enrolled).length !== 10 || ssReadback.some((row) => row.enrolled !== ['D01','D02','D03','D04','D05','D06','D07','D08','D09','D10'].includes(String(row.alias))
  || (row.enrolled && Number(row.registeredWageJod) !== Number(inputByAlias.get(String(row.alias))?.payRate))
  || row.enrolledFrom !== (row.enrolled ? '2026-05-01' : null))) throw new Error(`GOLD05 SS enrolment cohort differs: ${JSON.stringify(ssReadback)}.`)
const bounds = (state.ssWageBounds as Row[]).find((row) => row.validFrom === '2026-01-01')
if (!bounds || Number(bounds.ceiling) !== 3733 || bounds.floor !== null || Number(bounds.employeeRate) !== 0.075
  || Number(bounds.employerRate) !== 0.1425 || bounds.confirmed !== false || bounds.validTo !== null) throw new Error(`GOLD05 P-8 SS wage bounds differ: ${JSON.stringify(state.ssWageBounds)}.`)

const leaveTypes = state.leaveTypes as Row[]
const annual = leaveTypes.find((row) => row.nameAr === 'إجازة سنوية')
const sick = leaveTypes.find((row) => row.nameAr === 'إجازة مرضية')
if (leaveTypes.length !== 2 || !annual || !sick || Number(annual.annualEntitlementDays) !== 14 || Number(sick.annualEntitlementDays) !== 14
  || annual.countsTowardRest !== true || sick.countsTowardRest !== true || annual.accrualRule !== 'monthly_pro_rata'
  || sick.accrualRule !== 'annual_grant' || (sick.tiers as Row[]).length !== 3) {
  throw new Error(`GOLD05 A-7 Annual/Sick types and statutory sick tiers differ: ${JSON.stringify(leaveTypes)}.`)
}
const annualTiers = annual.tiers as Row[]
const sickTiers = sick.tiers as Row[]
const tierKey = (tier: Row) => [tier.sequence,tier.fromDay,tier.toDay,tier.percentage,tier.condition,tier.evidenceRequired]
const expectedAnnualTiers = [[1,1,null,'100.00','none',false]]
const expectedSickTiers = [[1,1,14,'100.00','none',false],[2,15,28,'100.00','hospitalised',true],[3,15,28,'50.00','medical_committee',true]]
if (JSON.stringify(annualTiers.map(tierKey)) !== JSON.stringify(expectedAnnualTiers)
  || JSON.stringify(sickTiers.map(tierKey)) !== JSON.stringify(expectedSickTiers)
  || annual.carriesOver !== true || sick.carriesOver !== true || annual.expiresWithContractYear !== false
  || sick.expiresWithContractYear !== true || annual.requiresDocument !== false || sick.requiresDocument !== false) {
  throw new Error(`GOLD05 Annual/Sick A-7 tiers, carry and document flags differ: ${JSON.stringify(leaveTypes)}.`)
}
const expectedRequests = (setupMap.leaveRequests as Row[]).map((request) => `${request.alias}|${request.type}|${request.from}|${request.to}`).sort()
const actualRequests = (state.leaveRequests as Row[]).map((request) => `${request.alias}|${request.leaveType === 'إجازة سنوية' ? 'annual' : 'sick'}|${request.from}|${request.to}`).sort()
if (actualRequests.length !== 12 || JSON.stringify(actualRequests) !== JSON.stringify(expectedRequests)
  || (state.leaveRequests as Row[]).some((request) => request.status !== 'approved' || request.countsTowardRest !== true)) {
  throw new Error(`GOLD05 P-5 dated Annual/Sick requests differ: ${JSON.stringify(state.leaveRequests)}.`)
}
const leaveBatch = state.leaveOpeningBatch as Row
const hireDatePlans = (leaveBatch?.hireDatePlans ?? []) as Row[]
if (!leaveBatch || leaveBatch.status !== 'posted' || leaveBatch.asOf !== '2026-05-01'
  || (leaveBatch.plans as Row[]).length !== 20 || hireDatePlans.length !== 12
  || hireDatePlans.some((plan) => plan.status !== 'posted' || plan.hireDate !== '2026-01-01' || !String(plan.alias).match(/^D(?:0[1-9]|1[0-2])$/))) {
  throw new Error(`GOLD05 E-9 batch needs 20 posted leave balances and 12 posted E-2 hire-date prerequisites: ${JSON.stringify(leaveBatch)}.`)
}

const tax = state.incomeTax as Row
if ((tax.brackets as Row[]).length !== 6 || (tax.taxableBaseDefinitions as Row[]).length !== 1
  || (tax.brackets as Row[]).some((row) => row.confirmed !== false)) throw new Error(`GOLD05 G-28 Jordan-2026 WORKAROUND tax data is incomplete: ${JSON.stringify(tax)}.`)
const chain = state.approvalChain as Row
const expectedStationNames = ['مشرف الموقع','رئيس القسم','الموارد البشرية','ممثل العميل']
if (!chain || chain.scopeKind !== 'client' || (chain.stations as Row[]).length !== 4
  || (chain.stations as Row[]).some((station, index) => station.roleName !== expectedStationNames[index] || station.required !== true)
  || Number(chain.dailySheetsAtReadback) !== 0) throw new Error(`GOLD05 A-14 chain must have four required stations and pre-date all sheets: ${JSON.stringify(chain)}.`)
const accounts = state.scopedAccounts as Row[]
const expectedLogins = ['QA-GOLD05-HR','QA-GOLD05-PAYROLL','QA-GOLD05-SUPERVISOR','QA-GOLD05-CLIENT','QA-GOLD05-DEPARTMENT-HEAD','U-140','U-152']
if (accounts.length !== expectedLogins.length || expectedLogins.some((login) => !accounts.some((row) => row.login === login && row.status === 'active'))) throw new Error(`GOLD05 G-29/U-140 accounts are incomplete: ${JSON.stringify(accounts)}.`)
const expectedQaAccountSetup: Record<string, { role: string; scopes: string[]; realm: string }> = {
  'QA-GOLD05-HR': { role: 'hr', realm: 'staff', scopes: [`legal_entity|${state.scope.legalEntity.id}`] },
  'QA-GOLD05-PAYROLL': { role: 'payroll_accountant', realm: 'staff', scopes: [`legal_entity|${state.scope.legalEntity.id}`] },
  'QA-GOLD05-SUPERVISOR': { role: 'site_supervisor', realm: 'staff', scopes: [`legal_entity|${state.scope.legalEntity.id}`, `department|${state.scope.department.id}`] },
  'QA-GOLD05-CLIENT': { role: 'external_client_rep', realm: 'external', scopes: [`client|${state.scope.client.id}`] },
  'QA-GOLD05-DEPARTMENT-HEAD': { role: 'department_head', realm: 'staff', scopes: [`department|${state.scope.department.id}`] },
}
for (const [login, expected] of Object.entries(expectedQaAccountSetup)) {
  const account = accounts.find((row) => row.login === login)!
  const scopes = (account.scopes as Row[]).map((scope) => `${scope.kind}|${scope.ref}`).sort()
  const expectedScopes = [...expected.scopes].sort()
  if (account.realm !== expected.realm || JSON.stringify(account.roles) !== JSON.stringify([expected.role])
    || JSON.stringify(scopes) !== JSON.stringify(expectedScopes)
    || (login === 'QA-GOLD05-CLIENT' && (account.clientId !== state.scope.client.id
      || account.externalLink?.clientId !== state.scope.client.id || !account.externalLink?.verifiedAt))) {
    throw new Error(`GOLD05 G-29 account role/scope/external link differs for ${login}: ${JSON.stringify(account)}.`)
  }
}
const projectManager = accounts.find((row) => row.login === 'U-140')
const managerScopes = new Set((projectManager?.scopes as Row[] ?? []).map((row) => `${row.kind}|${row.ref}`))
if (!managerScopes.has(`legal_entity|${state.scope.legalEntity.id}`) || !managerScopes.has(`site|${state.scope.site.id}`)
  || !managerScopes.has(`department|${state.scope.department.id}`)) throw new Error(`GOLD05 U-140 lacks the entity/site/department scope needed for G-75: ${JSON.stringify(projectManager)}.`)
if (!(projectManager?.roles as string[]).includes('project_manager')) throw new Error(`GOLD05 U-140 is missing the project_manager role: ${JSON.stringify(projectManager)}.`)

const device = state.device as Row
const badges = state.badgeIdentifiers as Row[]
if (!device || device.siteId !== state.scope.site.id || device.retired !== false || Number(device.eventCount) !== 0
  || badges.length !== 14 || badges.some((badge) => badge.kind !== 'client_badge' || badge.scopeSiteId !== state.scope.site.id)
  || new Set(badges.map((badge) => badge.alias)).size !== 14) throw new Error(`GOLD05 A-15/E-4 device or badge mapping differs: ${JSON.stringify({ device, badges: badges.length })}.`)
const preImport = state.preImportState as Row
if (Number(preImport.dailySheetCount) !== 0 || Number(preImport.importBatchCount) !== 0 || Number(preImport.devicePunchEventCount) !== 0) {
  throw new Error(`GOLD05 stop point must remain before import: ${JSON.stringify(preImport)}.`)
}

const moneyInputsByContract = contracts.map((contract) => ({ alias: contract.alias, contractKey: `${contract.alias}-P`, attendanceType: contract.attendanceType,
  pattern: (contract.patternAssignments as Row[])[0]?.patternCode, start: contract.effectiveFrom, end: contract.effectiveTo,
  payRate: contract.payRate, payRateKind: contract.payRateKind, sourceMoneyInputs: { C: contract.payRate, D: null, BB: null },
  allowances: contract.allowances, advances: 0, personalAllowance: null, manualDifferences: 0, manualDeduction: 0, manualGrossOverride: 0 }))
const output = {
  database: snapshotDb, stage, migrationHead: state.migrationHead, capturedAtUtc: new Date().toISOString(),
  readback: { queryCount: 1, sqlArtifact: path.relative(config.runDir, sqlReadback.path), mode: 'single read-only SQL statement against immutable _snap_world' },
  scope: { ...state.scope, rawDepartmentFromSetup: setupMap.departmentRaw, siteConvention: 'CONVENTION SITE-INPUT', departmentConvention: 'CONVENTION DEPT-INPUT',
    payrollOnly: true, workPackages: 0, A4PriceLists: 0, B1BillingEvidence: 0 },
  actors: { organizationAndJobTitles: 'U-152 / p0 super_admin via A-1/A-2/A-5 under the default TAJWAL employing entity',
    people: 'QA-GOLD05-SUPERVISOR via E-7; QA-GOLD05-HR via E-7 approval; QA-GOLD05-HR via E-3',
    leaveTypesAndRequests: 'QA-GOLD05-HR via A-7/P-5; QA-GOLD05-PAYROLL verifies, reconciles and posts E-9 balances',
    rules: ruleEvidence.actors, approvalChain: 'U-140 / project manager via A-14 before any daily sheet',
    tax: 'Run-scoped explicit-entity copy of repository Jordan-2026 seed constants (G-28 WORKAROUND)',
    device: 'A-15 site device; E-4 client badge per manifest' },
  persons: people, contracts, moneyInputsByContract,
  payrollSetup: { shifts: state.shiftTypes, cycles: state.cycles, patterns: state.patterns, assignments: contracts.map((contract) => ({ alias: contract.alias, assignments: contract.patternAssignments })), dayClassReadbackByPattern },
  publicHolidays: { scope: 'legal_entity only (A-8; G-64)', may1Ordinary: true, dates: holidays, calendarReadback: state.holidayCalendar,
    dayClassReadbackPerPattern: dayClassReadbackByPattern },
  payrollRules: { siteProfile: state.siteProfile, activeRuleSet: ruleSet, resolvedByContract: resolvedContractReadback,
    completenessDryRunPreviewActivation: ruleEvidence.completenessDryRunPreviewActivation,
    allowanceProrationFinding: ruleEvidence.allowanceProrationFinding, dailyOtReferenceReadback: ruleEvidence.dailyOtReferenceReadback },
  leave: { types: leaveTypes, policy: resolvedRules.shared.leave_policy, openingBalanceBatch: state.leaveOpeningBatch,
    balances: state.leaveBalances, requests: state.leaveRequests, balanceRounding: leaveEvidence.openingBalanceInputSummary,
    A7SickTypeCarriesOverWorkaround: 'A-7 sick type carries_over=true because E-9 requires opening balance for a carrying type; A-10 leave policy sick_carries_over remains false.' },
  socialSecurity: { people: ssReadback, wageBounds: state.ssWageBounds, personLevelThresholdScreenOffered: false,
    thresholdNote: 'E-2 had no person-level day-threshold field; source thresholds are recorded per person and all ten enrolees are above their threshold.' },
  incomeTax: { label: 'G-28 WORKAROUND — Jordan-2026 brackets from repository constants, unconfirmed customer data', ...tax },
  approvalChain: { ...chain, configuredBeforeDailySheets: true }, scopedAccounts: accounts, projectManagerForNextStage: projectManager,
  deviceAndBadges: { device, badges },
  unexpressedOrClosestRules: [ruleEvidence.allowanceProrationFinding,
    { id: 'G-54 / PD-438', rule: 'A-10 rest_day_multiplier offers a multiplier, not a flat hourly rate; ×1.0 applies K rest work at the personal C/324 rate. The workbook flat 1 JOD/hour cannot be represented; the current K roster has no rest dates.' },
    { id: 'G-64', rule: 'A-8 is legal-entity-only, so K receives PH classes on its working dates 25,26,28,30; the K PH premium remains disabled.' }],
  preImportState: { ...preImport, importPerformed: false },
  rulings: ['CONVENTION SITE-INPUT','CONVENTION DEPT-INPUT','CONVENTION EMPLOYMENT-DATES','CONVENTION JOB-TITLE D14','CONVENTION HIRE-PLACEHOLDER',
    'CONVENTION SS-BK','CONVENTION LEAVE-BALANCE-UNIT','Jordan-2026 income tax is a labelled G-28 WORKAROUND.'],
}
const outputPath = path.join(config.runDir, 'system/world.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS GOLD05 world snapshot readback ${JSON.stringify({ database: snapshotDb, people: people.length, contracts: contracts.length,
  patterns: dayClassReadbackByPattern.map((row) => row.pattern), requests: (state.leaveRequests as Row[]).length, badges: badges.length,
  output: 'system/world.json' })}\n`)
