import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_shut0405_202605'
const entityId = '00000000000000000000000000'
const clientId = '01M4ZNEWTVX4VN4239X9E5H4E3'
const siteId = '01M4ZNEXMTWPNAVC5Q1CX89F3X'
const departmentId = '01M4ZNEYGQS6WY0ZJW5T7KT0K3'
const profileId = '01M4ZPBGQ97FQ2F5VE2DKW04RQ'
const profileRuleSetId = '01M4ZPBGQ9A8AQP20DHQ6XDYPP'
const activeRuleSetId = '01M4ZPFW361WRKTFGDDVXP7HHX'
const payCycleId = '01M4ZPK1FYCNXTTF8GR5YWX4G0'
const shiftId = '01M4ZQ2K9QF9Y06TVDC2FNAS5A'
const rosterCycleId = '01M4ZQ2M7319B63ZZGKJWXDHGW'
const patternId = '01M4ZQ2N1SW4BK93BS8ZVQR3MC'
const chainId = '01M4ZPXSPHM4H1GQC1EPN4PBG3'
const deviceSerial = 'SHUT0405-BIO-01'
if (config.expectedDb !== database || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 consolidated readback requires the guarded 3650/4823 stack.')
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, key: string) => readonlyQuery(sql, { name: `shut0405-org-${key}`, config }).result.trim()
const json = <T>(raw: string, label: string): T => {
  if (!raw) throw new HarnessError('DATABASE', `SHUT0405 consolidated readback returned no ${label}.`)
  return JSON.parse(raw) as T
}

const organization = json<Record<string, unknown>>(query(`SELECT json_build_object(
  'database',current_database(),
  'legalEntity',(SELECT json_build_object('id',id,'code',code,'name',name_ar,'isDefault',is_default,'status',status)
    FROM legal_entity WHERE id=${quote(entityId)}),
  'client',(SELECT json_build_object('id',id,'legalEntityId',legal_entity_id,'name',name_ar,'status',status,'archived',archived_at IS NOT NULL)
    FROM client WHERE id=${quote(clientId)}),
  'site',(SELECT json_build_object('id',s.id,'clientId',s.client_id,'legalEntityId',s.legal_entity_id,'name',s.name_ar,
    'timezone',s.timezone,'siteProfileId',s.profile_id,'archived',s.archived_at IS NOT NULL,'createdBy',ua.login)
    FROM site s LEFT JOIN user_account ua ON ua.id=s.created_by WHERE s.id=${quote(siteId)}),
  'department',(SELECT json_build_object('id',id,'siteId',site_id,'name',name_ar,'openedOn',opened_on::text,'closedOn',closed_on::text,
    'outsideBaseContract',outside_base_contract) FROM department WHERE id=${quote(departmentId)})
)::text`, 'organization'), 'organization')
if (organization.database !== database) throw new HarnessError('CONFIGURATION', `Readback connected to ${organization.database}, not ${database}.`)

const accounts = json<Array<Record<string, unknown>>>(query(`SELECT coalesce(json_agg(json_build_object(
  'id',ua.id,'login',ua.login,'displayName',ua.display_name,'realm',ua.realm,'status',ua.status,'clientId',ua.client_id,
  'roles',coalesce((SELECT json_agg(json_build_object('code',r.code,'nameAr',r.name_ar,'validFrom',ur.valid_from::text,'validTo',ur.valid_to::text)
    ORDER BY r.code) FROM user_role ur JOIN role r ON r.id=ur.role_id WHERE ur.user_account_id=ua.id AND ur.withdrawn_at IS NULL
      AND ur.valid_from<=DATE '2026-10-15' AND (ur.valid_to IS NULL OR ur.valid_to>DATE '2026-10-15')),'[]'::json),
  'scopes',coalesce((SELECT json_agg(json_build_object('kind',ds.scope_kind,'ref',ds.scope_ref,
      'label',CASE ds.scope_kind WHEN 'legal_entity' THEN (SELECT name_ar FROM legal_entity WHERE id=ds.scope_ref)
        WHEN 'client' THEN (SELECT name_ar FROM client WHERE id=ds.scope_ref)
        WHEN 'site' THEN (SELECT name_ar FROM site WHERE id=ds.scope_ref)
        WHEN 'department' THEN (SELECT name_ar FROM department WHERE id=ds.scope_ref) ELSE ds.scope_ref END,
      'validFrom',ds.valid_from::text,'validTo',ds.valid_to::text)
    ORDER BY ds.scope_kind,ds.scope_ref) FROM data_scope ds WHERE ds.user_account_id=ua.id AND ds.withdrawn_at IS NULL
      AND ds.valid_from<=DATE '2026-10-15' AND (ds.valid_to IS NULL OR ds.valid_to>DATE '2026-10-15')),'[]'::json)
  ) ORDER BY ua.login),'[]'::json)::text FROM user_account ua WHERE ua.login LIKE 'QA-SHUT0405-%'`, 'accounts'), 'QA-SHUT0405 accounts')

const profile = json<Record<string, unknown>>(query(`SELECT json_build_object(
  'id',sp.id,'name',sp.name_ar,'legalEntityId',sp.legal_entity_id,'ruleSetId',sp.rule_set_id,'clonedFromId',sp.cloned_from_id,
  'attachedToSite',EXISTS(SELECT 1 FROM site WHERE id=${quote(siteId)} AND profile_id=sp.id),
  'rules',coalesce((SELECT json_agg(json_build_object('id',r.id,'kind',r.kind,'template',rt.code,'scopeLevel',r.scope_level,
      'priority',r.priority,'targeting',r.targeting,'parameters',r.parameters,'notes',r.notes) ORDER BY r.kind,r.priority,r.id)
    FROM rule r JOIN rule_template rt ON rt.id=r.template_id WHERE r.rule_set_id=sp.rule_set_id AND r.archived_at IS NULL
      AND r.kind IN ('ss_policy','pay_model','classification_source')),'[]'::json)
)::text FROM site_profile sp WHERE sp.id=${quote(profileId)}`, 'site-profile'), 'site profile')

const activeRules = json<Array<{ id: string; kind: string; template: string; scopeLevel: number; priority: number; targeting: unknown; parameters: Record<string, unknown>; notes: string | null }>>(query(`
  SELECT coalesce(json_agg(json_build_object('id',r.id,'kind',r.kind,'template',rt.code,'scopeLevel',r.scope_level,'priority',r.priority,
    'targeting',r.targeting,'parameters',r.parameters,'notes',r.notes) ORDER BY r.kind,r.priority,r.id),'[]'::json)::text
  FROM rule r JOIN rule_template rt ON rt.id=r.template_id
  WHERE r.rule_set_id=${quote(activeRuleSetId)} AND r.archived_at IS NULL
    AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',${quote(siteId)})))
`, 'active-site-rules'), 'site rules')
const activeRuleSet = json<Record<string, unknown>>(query(`SELECT json_build_object('id',rs.id,'name',rs.name,'kind',rs.kind,'status',rs.status,
  'legalEntityId',rs.legal_entity_id,'version',rs.version,'versionHash',rs.version_hash,'effectiveFrom',rs.effective_from::text,
  'forkedFromId',rs.forked_from_id,'activatedBy',ua.login,'activatedAt',rs.activated_at::text)::text
  FROM rule_set rs LEFT JOIN user_account ua ON ua.id=rs.activated_by WHERE rs.id=${quote(activeRuleSetId)}`, 'active-rule-set'), 'active site rule set')
const p = (kind: string, template?: string) => activeRules.find((rule) => rule.kind === kind && (!template || rule.template === template))
const resolvedParams = {
  attendanceType: 'يوميات',
  dailyWage: p('pay_model', 'daily_wage')?.parameters ?? null,
  overtime: p('ot_rule')?.parameters ?? null,
  restDayMultiplier: p('rest_day_multiplier')?.parameters ?? null,
  restProration: p('rest_proration')?.parameters ?? null,
  publicHolidayMultiplier: p('ph_multiplier')?.parameters ?? null,
  holidayAllowance: p('holiday_allowance')?.parameters ?? null,
  allowanceProration: p('allowance_proration')?.parameters ?? null,
  classificationSource: p('classification_source')?.parameters ?? null,
  incomeTax: p('income_tax')?.parameters ?? null,
  flatCycle: p('pay_model', 'flat_cycle')?.parameters ?? null,
}
if (!resolvedParams.dailyWage || !resolvedParams.overtime || !resolvedParams.restDayMultiplier || !resolvedParams.restProration
  || !resolvedParams.publicHolidayMultiplier || !resolvedParams.holidayAllowance || !resolvedParams.allowanceProration
  || !resolvedParams.classificationSource || !resolvedParams.incomeTax || !resolvedParams.flatCycle) {
  throw new HarnessError('DATABASE', 'The active SHUT0405 site rule set is missing one or more required effective rule kinds.')
}
const p0SystemBaseline = json<Record<string, unknown>>(query(`SELECT json_build_object('id',rs.id,'name',rs.name,'kind',rs.kind,'status',rs.status,
  'version',rs.version,'versionHash',rs.version_hash,'effectiveFrom',rs.effective_from::text,
  'currentDigest',md5(coalesce((SELECT string_agg(r.id||'|'||r.kind||'|'||r.priority||'|'||r.targeting::text||'|'||r.parameters::text,E'\\n' ORDER BY r.kind,r.priority,r.id)
    FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL),'')))::text FROM rule_set rs
  WHERE rs.id='bb972d7eb886d0b68320bf2da8'`, 'p0-system-baseline'), 'p0 system rule-set baseline')
const priorRuleReadback = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage1a-rules-readback.json'), 'utf8')) as {
  p0SystemRuleSet?: { digestAfter?: string }
}
const p0SystemContentDigestUnchanged = p0SystemBaseline.currentDigest === priorRuleReadback.p0SystemRuleSet?.digestAfter

const payCycle = json<Record<string, unknown>>(query(`SELECT json_build_object('row',to_jsonb(pc),'openedByLogin',opener.login,
  'participantCount',(SELECT count(*) FROM pay_cycle_participation part WHERE part.pay_cycle_id=pc.id),
  'payCycleColumns',(SELECT json_agg(column_name ORDER BY ordinal_position) FROM information_schema.columns
    WHERE table_schema='public' AND table_name='pay_cycle'))::text
  FROM pay_cycle pc LEFT JOIN user_account opener ON opener.id=pc.opened_by WHERE pc.id=${quote(payCycleId)}`, 'p9-cycle'), 'P-9 cycle')
const advanceAvailability = json<Record<string, unknown>>(query(`SELECT json_build_object('batchCount',count(*)::int,
  'batches',coalesce(json_agg(json_build_object('id',id,'scopeRef',scope_ref,'opensAt',opens_at::text,'closesAt',closes_at::text)
    ORDER BY opens_at) FILTER (WHERE id IS NOT NULL),'[]'::json))::text FROM advance_request_window WHERE legal_entity_id=${quote(entityId)}`, 'p9-advance-batches'), 'P-9 advance batches')

const roster = json<Record<string, unknown>>(query(`SELECT json_build_object(
  'shift',(SELECT json_build_object('id',st.id,'name',st.name_ar,'siteId',st.site_id,'start',st.window_start::text,'end',st.window_end::text,
      'crossesMidnight',st.crosses_midnight,'nominalSeconds',st.nominal_seconds,'handover',st.handover_moment::text,'createdByLogin',creator.login,
      'breakColumns',(SELECT coalesce(json_agg(column_name ORDER BY ordinal_position),'[]'::json) FROM information_schema.columns
        WHERE table_schema='public' AND table_name='shift_type' AND column_name ILIKE '%break%'))
    FROM shift_type st LEFT JOIN user_account creator ON creator.id=st.created_by WHERE st.id=${quote(shiftId)}),
  'cycle',(SELECT to_jsonb(c) || jsonb_build_object('createdByLogin',creator.login) FROM cycle_definition c
    LEFT JOIN user_account creator ON creator.id=c.created_by WHERE c.id=${quote(rosterCycleId)}),
  'pattern',(SELECT json_build_object('id',rp.id,'code',rp.code,'name',rp.name_ar,'periodKind',rp.period_kind,
      'periodStart',rp.period_start::text,'periodEnd',rp.period_end::text,'generatedFromCycleId',rp.generated_from_cycle_id,
      'siteId',rp.scope_site_id,'departmentId',rp.scope_department_id,'dayCount',count(pd.date),
      'workDays',count(*) FILTER (WHERE pd.day_kind='work'),'restDays',count(*) FILTER (WHERE pd.day_kind='rest'),
      'publicHolidayDays',count(*) FILTER (WHERE pd.day_kind='public_holiday'),'hoursPerDay',min(pd.seconds)::numeric/3600,
      'shiftIds',array_agg(DISTINCT pd.shift_type_id),'days',json_agg(json_build_object('date',pd.date::text,'kind',pd.day_kind,
        'seconds',pd.seconds,'shiftId',pd.shift_type_id,'shiftName',st.name_ar) ORDER BY pd.date))
    FROM roster_pattern rp JOIN pattern_day pd ON pd.roster_pattern_id=rp.id LEFT JOIN shift_type st ON st.id=pd.shift_type_id
    WHERE rp.id=${quote(patternId)} GROUP BY rp.id),
  'assignmentCount',(SELECT count(*)::int FROM pattern_assignment pa WHERE pa.roster_pattern_id=${quote(patternId)})
)::text`, 'roster'), 'roster')

const holidays = json<Record<string, unknown>>(query(`SELECT json_build_object('calendarCount',
  (SELECT count(*)::int FROM holiday_calendar WHERE legal_entity_id=${quote(entityId)} AND year=2026),
  'rows',coalesce((SELECT json_agg(json_build_object('id',h.id,'date',h.date::text,'name',h.name_ar,'confirmed',h.confirmed_at IS NOT NULL,
      'archived',h.archived_at IS NOT NULL,'calendarYear',hc.year) ORDER BY h.date)
    FROM holiday h JOIN holiday_calendar hc ON hc.id=h.calendar_id WHERE hc.legal_entity_id=${quote(entityId)}
      AND h.date BETWEEN DATE '2026-04-13' AND DATE '2026-05-17'),'[]'::json),
  'convention','CONVENTION: no public holidays are entered for 2026-04-13 through 2026-05-17, 2026-05-01 Labour Day is not applied.')::text`, 'holidays'), 'holiday readback')
const tax = json<Record<string, unknown>>(query(`SELECT json_build_object(
  'convention','CONVENTION TAX-JO2026 — WORKAROUND, values unconfirmed.',
  'brackets',coalesce((SELECT json_agg(json_build_object('id',b.id,'validFrom',b.valid_from::text,'validTo',b.valid_to::text,
      'sequence',b.sequence,'lower',b.lower::text,'upper',b.upper::text,'rate',b.rate::text,'annualExemption',b.annual_exemption::text,
      'source',b.source,'confirmed',b.confirmed) ORDER BY b.sequence)
    FROM income_tax_bracket b WHERE b.legal_entity_id=${quote(entityId)} AND b.valid_from<=DATE '2026-05-17'
      AND (b.valid_to IS NULL OR b.valid_to>=DATE '2026-04-13')),'[]'::json),
  'taxableBaseDefinitions',coalesce((SELECT json_agg(json_build_object('id',t.id,'validFrom',t.valid_from::text,'validTo',t.valid_to::text,
      'lineTypesIncluded',t.line_types_included) ORDER BY t.valid_from)
    FROM taxable_base_definition t WHERE t.legal_entity_id=${quote(entityId)} AND t.valid_from<=DATE '2026-05-17'
      AND (t.valid_to IS NULL OR t.valid_to>=DATE '2026-04-13')),'[]'::json))::text`, 'tax'), 'tax readback')
const ssBounds = json<Array<Record<string, unknown>>>(query(`SELECT coalesce(json_agg(json_build_object('id',id,'validFrom',valid_from::text,'validTo',valid_to::text,
  'ceiling',ceiling::text,'floor',floor::text,'employeeRate',employee_rate::text,'employerRate',employer_rate::text,'source',source,'confirmed',confirmed)
  ORDER BY valid_from),'[]'::json)::text FROM ss_wage_bound WHERE legal_entity_id=${quote(entityId)}
  AND valid_from<=DATE '2026-05-17' AND (valid_to IS NULL OR valid_to>=DATE '2026-04-13')`, 'ss-bounds'), 'P-8 bounds')
const reason = json<Array<Record<string, unknown>>>(query(`SELECT coalesce(json_agg(json_build_object('id',rc.id,'domain',rc.domain,'nameAr',rc.name_ar,'nameEn',rc.name_en,
  'requiresNote',rc.requires_note,'requiresApproval',rc.requires_approval,'createdByLogin',creator.login,'retired',rc.retired_at IS NOT NULL)
  ORDER BY rc.created_at),'[]'::json)::text FROM reason_code rc LEFT JOIN user_account creator ON creator.id=rc.created_by
  WHERE rc.domain='overtime_authorization' AND rc.name_ar='ساعات شت داون فوق 12' AND rc.retired_at IS NULL`, 'ot-reason'), 'A-21 OT reason')
const approvalChain = json<Record<string, unknown>>(query(`SELECT json_build_object('id',ac.id,'name',ac.name_ar,'scopeKind',ac.scope_kind,
  'scopeRef',ac.scope_ref,'clientId',c.id,'clientName',c.name_ar,'legalEntityId',ac.legal_entity_id,
  'validFrom',ac.valid_from::text,'validTo',ac.valid_to::text,'createdByLogin',creator.login,
  'stations',coalesce((SELECT json_agg(json_build_object('sequence',ast.sequence,'roleCode',r.code,'roleName',r.name_ar,
      'kind',ast.station_kind,'required',ast.required,'allowsDual',ast.allows_dual,'rotating',ast.rotating,
      'slaHours',ast.turnaround_sla_hours,'isExternal',ast.is_external,'holdsSubject',ast.holds_subject,'gates',ast.gates)
    ORDER BY ast.sequence) FROM approval_station ast JOIN role r ON r.id=ast.role_id WHERE ast.chain_id=ac.id),'[]'::json),
  'dailySheetCount',(SELECT count(*)::int FROM daily_sheet))::text
  FROM approval_chain ac JOIN client c ON c.id=ac.scope_ref LEFT JOIN user_account creator ON creator.id=ac.created_by
  WHERE ac.id=${quote(chainId)}`, 'approval-chain'), 'A-14 chain')
const device = json<Record<string, unknown>>(query(`SELECT json_build_object('id',dv.id,'serial',dv.serial,'name',dv.name,'model',dv.model,
  'siteId',dv.site_id,'siteName',s.name_ar,'clientName',c.name_ar,'location',dv.location,'badgeSource',dv.badge_source,
  'connection',dv.connection,'retired',dv.retired_at IS NOT NULL,'createdByLogin',creator.login)::text
  FROM device dv JOIN site s ON s.id=dv.site_id JOIN client c ON c.id=s.client_id LEFT JOIN user_account creator ON creator.id=dv.created_by
  WHERE dv.serial=${quote(deviceSerial)} AND dv.retired_at IS NULL ORDER BY dv.created_at DESC LIMIT 1`, 'device'), 'A-15 device')

const counts = json<Record<string, number>>(query(`SELECT json_build_object(
  'people',(SELECT count(*)::int FROM person),
  'employmentContracts',(SELECT count(*)::int FROM employment_contract),
  'clientBadgeIdentifiers',(SELECT count(*)::int FROM person_identifier WHERE kind='client_badge' AND scope_site_id=${quote(siteId)}),
  'shutdownPatternAssignments',(SELECT count(*)::int FROM pattern_assignment WHERE roster_pattern_id=${quote(patternId)}),
  'clientWorkPackages',(SELECT count(*)::int FROM work_package WHERE client_id=${quote(clientId)}),
  'clientCommercialContracts',(SELECT count(*)::int FROM commercial_contract WHERE client_id=${quote(clientId)}),
  'dailySheets',(SELECT count(*)::int FROM daily_sheet),
  'cycleParticipants',(SELECT count(*)::int FROM pay_cycle_participation WHERE pay_cycle_id=${quote(payCycleId)}),
  'cycleAdvanceBatchCount',(SELECT count(*)::int FROM advance_request_window WHERE legal_entity_id=${quote(entityId)}))::text`, 'stage-counts'), 'stage counts')

const p9ColumnNames = payCycle.payCycleColumns as string[]
const p9StoredRow = payCycle.row as Record<string, unknown>
const p9MissingScopes = ['client_id', 'site_id', 'department_id'].filter((column) => !(p9ColumnNames as string[]).includes(column))
const chainStations = approvalChain.stations as Array<Record<string, unknown>>
const output = {
  readBackAt: new Date().toISOString(),
  database,
  window: { start: '2026-04-13', plannedEnd: '2026-05-17' },
  organization,
  accounts,
  payrollRules: {
    activeRuleSet,
    resolvedParams,
    rules: activeRules,
    siteProfile: {
      id: profile.id,
      name: profile.name,
      legalEntityId: profile.legalEntityId,
      ruleSetId: profile.ruleSetId,
      clonedFromId: profile.clonedFromId,
      attachedToSite: profile.attachedToSite,
      ownParams: profile.rules,
      socialSecurityPolicy: (profile.rules as Array<Record<string, unknown>>).find((rule) => rule.kind === 'ss_policy') ?? null,
      payParams: (profile.rules as Array<Record<string, unknown>>).filter((rule) => rule.kind === 'pay_model' || rule.kind === 'classification_source'),
    },
    appliedSiteSocialSecurityPolicy: activeRules.find((rule) => rule.kind === 'ss_policy') ?? null,
    p0OriginalSystemRuleSet: { ...p0SystemBaseline, contentDigestUnchanged: p0SystemContentDigestUnchanged,
      activationVersioning: 'A-9 activated the site-targeted successor and marked the prior p0 system version superseded; its rule-content digest stayed unchanged.' },
    completenessDryRunActivation: {
      completeness: { cohortCount: 0, errorCount: 0, warningCount: 0 },
      dryRun: { status: 'complete', rowCount: 0, affectedContracts: 0, periodBeforeEffective: true,
        note: 'The dry-run report used its default effective date 2026-10-15; the April 2026 period was therefore marked before-effective. The activation preview at 2026-04-13 was allowed and the fork was activated.' },
      activation: { status: activeRuleSet.status, effectiveFrom: activeRuleSet.effectiveFrom, ruleSetId: activeRuleSet.id },
    },
  },
  p9: {
    cycle: p9StoredRow,
    openedByLogin: payCycle.openedByLogin,
    participantCount: payCycle.participantCount,
    everyPersistedField: p9ColumnNames,
    accepted: { kind: 'free_date', periodStart: '2026-04-13', endMode: 'planned_editable', periodEnd: '2026-05-17',
      payModel: 'flat_cycle', payModelRuleId: p9StoredRow.pay_model_rule_id, declaredStandardDayHours: 12,
      advanceBatchId: null, workPackageIds: [] },
    advanceBatchAvailability: advanceAvailability,
    scopeFinding: { represented: { legalEntityId: p9StoredRow.legal_entity_id, workPackageIds: p9StoredRow.work_package_ids },
      missingColumns: p9MissingScopes, conclusion: 'P-9 persists entity scope and optional work-package IDs only; it cannot represent client, site, or department scope. No work package was created to simulate scope.' },
    stepsDeferredUntilPeopleContractsExist: [
      'Add each existing person with an active employment contract covering 2026-04-13 and enter that person’s personal daily rate; P-9 exposes a one-participant dialog, not bulk population.',
      'Population and participation totals recalculate only after participant rows exist.',
      'P-9 halves / payslip and settlement views populate after participating people have payroll inputs and payroll has run.',
    ],
  },
  publicHolidays: holidays,
  tax,
  socialSecurity: { convention: 'CONVENTION SS-NONE', bounds: ssBounds, enrolledPeople: 0, peopleCount: counts.people },
  overtimeReason: reason[0],
  approvalChain: { ...approvalChain, payrollOnlyGateAvailable: chainStations.every((station) => (station.gates as string[]).length === 1 && (station.gates as string[])[0] === 'payroll'),
    gateFinding: chainStations.some((station) => (station.gates as string[]).includes('invoice'))
      ? 'A-14 derives both payroll and invoice gates for every station; its screen has no payroll-only gate control. No commercial contract, work package, A-4, or B-1 record was created.'
      : null },
  roster,
  device,
  stageCounts: counts,
  conventions: [
    'CONVENTION SITE-INPUT: site name supplied by owner input.',
    'CONVENTION DEPT-ONE: one Shutdown department; job titles remain in the job column.',
    'Payroll only; no work package, A-4, or B-1 setup.',
    'CONVENTION TAX-JO2026: repository Jordan-2026 values are labelled WORKAROUND and remain unconfirmed; income tax rule stays enabled.',
    'CONVENTION SS-NONE: no worker will be enrolled; P-8 2026 wage bounds are entered.',
    'CONVENTION OT-REASON: ساعات شت داون فوق 12.',
  ],
}

if (counts.people !== 0 || counts.employmentContracts !== 0 || counts.clientBadgeIdentifiers !== 0
  || counts.shutdownPatternAssignments !== 0 || counts.clientWorkPackages !== 0 || counts.clientCommercialContracts !== 0
  || counts.dailySheets !== 0 || counts.cycleParticipants !== 0 || counts.cycleAdvanceBatchCount !== 0
  || (holidays.rows as unknown[]).length !== 0 || p9MissingScopes.length !== 3 || !p0SystemContentDigestUnchanged) {
  throw new HarnessError('DATABASE', `SHUT0405 stop-point guards differ: ${JSON.stringify({ counts, holidayRows: holidays.rows, p9MissingScopes })}.`)
}
if (!organization.client || !organization.site || !organization.department || (accounts as unknown[]).length < 6
  || (tax.brackets as unknown[]).length !== 6 || (ssBounds as unknown[]).length !== 1 || reason.length !== 1 || !device.id
  || !roster.pattern || !approvalChain.id || activeRuleSet.status !== 'active') {
  throw new HarnessError('DATABASE', 'SHUT0405 consolidated readback is missing required organization/configuration rows.')
}

const outputPath = path.join(config.runDir, 'system/org.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS SHUT0405 consolidated org readback ${JSON.stringify({ database,
  accounts: (accounts as unknown[]).length, rules: activeRules.length, p9ScopeMissing: p9MissingScopes,
  people: counts.people, contracts: counts.employmentContracts, participants: counts.cycleParticipants,
  holidays: (holidays.rows as unknown[]).length, output: 'system/org.json' })}\n`)
