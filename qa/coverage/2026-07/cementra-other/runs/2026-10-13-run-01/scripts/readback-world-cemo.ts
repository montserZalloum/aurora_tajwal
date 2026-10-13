import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig, assertGuardedDatabase } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type JsonRecord = Record<string, any>

const config = loadConfig()
assertGuardedDatabase(config)
const stage = process.argv[2]
const snapshotDb = 'tajwal_qa_cemo_202607_snap_world'
if (stage !== 'world' || config.expectedDb !== snapshotDb) {
  throw new Error(`CEMO world readback requires stage=world and database=${snapshotDb}; got stage=${stage ?? ''} database=${config.expectedDb}.`)
}

const readJson = <T>(relativePath: string): T => JSON.parse(readFileSync(path.join(config.runDir, relativePath), 'utf8')) as T
const registered = readJson<Array<{ alias: string; jobNumber: string; personId: string }>>('data/registered-people.json')
const payroll = readJson<JsonRecord>('data/stage1-payroll-setup-readback.json')
const siteRules = readJson<JsonRecord>('data/stage1-site-rules.json')
const allowanceReadback = readJson<JsonRecord>('data/stage1-cemo-allowances-readback.json')
const advances = readJson<JsonRecord>('data/stage1-e9-cemo-advances.json')
const ssBoundsInput = readJson<JsonRecord>('data/stage1-p8-ss-wage-bound.json')
const taxInput = readJson<JsonRecord>('data/workaround-tax-brackets.json')
const deviceInput = readJson<JsonRecord>('data/stage1-cemo-device-readback.json')
const manifest = JSON.parse(readFileSync(path.join(config.worktree, 'qa/coverage/2026-07/cementra-other/punches/manifest.json'), 'utf8')) as {
  source_employee_count: number
  alias_to_synthetic_badge: Record<string, string>
}

if (registered.length !== 14 || payroll.contractResults?.length !== 19 || allowanceReadback.contractMoneyInputs?.length !== 19) {
  throw new Error('CEMO world readback inputs do not describe 14 people and 19 accepted contracts.')
}
if (payroll.database !== 'tajwal_qa_cemo_202607' || siteRules.database !== 'tajwal_qa_cemo_202607'
  || allowanceReadback.database !== 'tajwal_qa_cemo_202607' || advances.database !== 'tajwal_qa_cemo_202607') {
  throw new Error('A CEMO source readback points to a database other than the guarded stage-0 working DB.')
}

const sqlText = (value: string) => `'${value.replaceAll("'", "''")}'`
const sqlArray = (values: string[]) => `ARRAY[${values.map(sqlText).join(',')}]::text[]`
const personIds = registered.map((person) => person.personId)
const contractIds = payroll.contractResults.map((contract: JsonRecord) => contract.contractId as string)
const sourceByContract = new Map((payroll.contractResults as JsonRecord[]).map((row) => [row.contractId as string, row]))
const moneyByContract = new Map((allowanceReadback.contractMoneyInputs as JsonRecord[]).map((row) => [row.contractId as string, row]))
const advanceBatchId = String(advances.batch?.id ?? '')
const deviceSerial = String(deviceInput.device?.serial ?? '')
const baselineSystemRuleSetId = String(siteRules.p0SystemRuleSetId ?? '')
const activeSiteRuleSetId = String(siteRules.activeRuleSet?.id ?? '')
const profileRuleSetId = String(siteRules.siteProfile?.ruleSetId ?? '')
const profileId = String(siteRules.siteProfile?.id ?? '')
if (!advanceBatchId || !deviceSerial || !baselineSystemRuleSetId || !activeSiteRuleSetId || !profileRuleSetId || !profileId) {
  throw new Error('CEMO world readback is missing the expected advance batch, device, or active profile identifiers.')
}

const sql = `
WITH cemo_scope AS (
  SELECT c.id AS client_id, c.name_ar AS client_name, c.created_by AS client_created_by,
         s.id AS site_id, s.name_ar AS site_name, s.created_by AS site_created_by,
         d.id AS department_id, d.name_ar AS department_name, d.created_by AS department_created_by,
         s.profile_id
  FROM client c
  JOIN site s ON s.client_id = c.id
  JOIN department d ON d.site_id = s.id
  WHERE c.name_ar = 'شركة سمنترا (Cementra)'
    AND s.name_ar = 'سمنترا — الأقسام الأخرى'
    AND d.name_ar = 'الراجحي-اقسام'
),
selected_people AS (SELECT unnest(${sqlArray(personIds)}) AS person_id),
selected_contracts AS (SELECT unnest(${sqlArray(contractIds)}) AS contract_id)
SELECT json_build_object(
  'database', current_database(),
  'migrationHead', (SELECT max(version)::text FROM schema_migration),
  'scope', (
    SELECT json_build_object(
      'client', json_build_object('id', cs.client_id, 'name', cs.client_name, 'createdBy', cs.client_created_by),
      'site', json_build_object('id', cs.site_id, 'name', cs.site_name, 'profileId', cs.profile_id, 'createdBy', cs.site_created_by),
      'department', json_build_object('id', cs.department_id, 'name', cs.department_name, 'createdBy', cs.department_created_by),
      'billing', json_build_object(
        'payrollOnly', true,
        'workPackageContracts', (SELECT count(*) FROM employment_contract ec WHERE ec.id IN (SELECT contract_id FROM selected_contracts) AND ec.work_package_id IS NOT NULL),
        'billedContracts', (SELECT count(*) FROM employment_contract ec WHERE ec.id IN (SELECT contract_id FROM selected_contracts) AND ec.billing_rate IS NOT NULL)
      )
    )
    FROM cemo_scope cs
  ),
  'people', (
    SELECT coalesce(json_agg(json_build_object(
      'id', p.id, 'jobNumber', p.master_job_number, 'name', p.name_ar, 'hireDate', p.hire_date::text,
      'status', p.status, 'primaryContractId', p.primary_contract_id,
      'ssEnrolled', p.ss_enrolled, 'ssRegisteredWage', p.ss_registered_wage::text, 'ssEnrolledFrom', p.ss_enrolled_from::text,
      'createdBy', p.created_by
    ) ORDER BY p.master_job_number), '[]'::json)
    FROM person p WHERE p.id IN (SELECT person_id FROM selected_people) AND p.archived_at IS NULL
  ),
  'contracts', (
    SELECT coalesce(json_agg(json_build_object(
      'id', ec.id, 'personId', ec.person_id, 'jobNumber', p.master_job_number, 'siteId', ec.site_id, 'departmentId', ec.department_id,
      'jobTitleId', ec.job_title_id, 'jobTitle', jt.name_ar, 'attendanceType', ec.attendance_type,
      'effectiveFrom', ec.effective_from::text, 'effectiveTo', ec.effective_to::text, 'payRateKind', ec.pay_rate_kind,
      'payRate', ec.pay_rate::text, 'isPrimary', ec.is_primary, 'status', ec.status, 'workPackageId', ec.work_package_id,
      'billingRate', ec.billing_rate::text, 'overtimeEligible', ec.overtime_eligible, 'createdBy', ec.created_by,
      'allowances', (
        SELECT coalesce(json_agg(json_build_object(
          'id', ca.id, 'scope', ca.scope, 'amount', ca.amount::text, 'validFrom', ca.valid_from::text,
          'validTo', ca.valid_to::text, 'allowanceType', at.name_ar, 'note', ca.note, 'createdBy', ca.created_by
        ) ORDER BY ca.valid_from, ca.id), '[]'::json)
        FROM contract_allowance ca LEFT JOIN allowance_type at ON at.id = ca.allowance_type_id
        WHERE ca.employment_contract_id = ec.id
      ),
      'patternAssignments', (
        SELECT coalesce(json_agg(json_build_object(
          'assignmentId', pa.id, 'validFrom', pa.valid_from::text, 'validTo', pa.valid_to::text,
          'reason', pa.reason, 'patternId', rp.id, 'patternCode', rp.code, 'patternName', rp.name_ar,
          'patternKind', rp.period_kind, 'patternStart', rp.period_start::text, 'patternEnd', rp.period_end::text,
          'cycleId', rp.generated_from_cycle_id,
          'julyDays', (
            SELECT coalesce(json_agg(json_build_object(
              'date', pd.date::text, 'kind', pd.day_kind, 'seconds', pd.seconds,
              'shiftId', pd.shift_type_id, 'shiftName', st.name_ar
            ) ORDER BY pd.date), '[]'::json)
            FROM pattern_day pd LEFT JOIN shift_type st ON st.id = pd.shift_type_id
            WHERE pd.roster_pattern_id = rp.id AND pd.date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31'
          )
        ) ORDER BY pa.valid_from, pa.id), '[]'::json)
        FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id = pa.roster_pattern_id
        WHERE pa.employment_contract_id = ec.id
      )
    ) ORDER BY p.master_job_number, ec.is_primary DESC, ec.created_at, ec.id), '[]'::json)
    FROM employment_contract ec
    JOIN person p ON p.id = ec.person_id
    JOIN job_title jt ON jt.id = ec.job_title_id
    WHERE ec.id IN (SELECT contract_id FROM selected_contracts)
  ),
  'shifts', (
    SELECT coalesce(json_agg(json_build_object(
      'id', st.id, 'name', st.name_ar, 'start', st.window_start::text, 'end', st.window_end::text,
      'crossesMidnight', st.crosses_midnight, 'nominalSeconds', st.nominal_seconds,
      'handover', st.handover_moment::text, 'siteId', st.site_id, 'retired', st.retired_at IS NOT NULL
    ) ORDER BY st.name_ar), '[]'::json)
    FROM shift_type st JOIN cemo_scope cs ON cs.site_id = st.site_id
    WHERE st.name_ar IN ('kk-day-8h', 'kk-eve-8h')
  ),
  'cycles', (
    SELECT coalesce(json_agg(json_build_object(
      'id', cd.id, 'code', cd.code, 'name', cd.name_ar, 'lengthDays', cd.cycle_length_days,
      'anchorDate', cd.anchor_date::text, 'sequence', cd.shift_sequence,
      'siteId', cd.scope_site_id, 'departmentId', cd.scope_department_id, 'retired', cd.retired_at IS NOT NULL
    ) ORDER BY cd.code), '[]'::json)
    FROM cycle_definition cd JOIN cemo_scope cs ON cs.site_id = cd.scope_site_id AND cs.department_id = cd.scope_department_id
    WHERE cd.code IN ('CEMO-KK-DAY-2026-07', 'CEMO-KK-EVE-2026-07')
  ),
  'patterns', (
    SELECT coalesce(json_agg(json_build_object(
      'id', rp.id, 'code', rp.code, 'name', rp.name_ar, 'periodKind', rp.period_kind,
      'periodStart', rp.period_start::text, 'periodEnd', rp.period_end::text,
      'cycleId', rp.generated_from_cycle_id, 'siteId', rp.scope_site_id, 'departmentId', rp.scope_department_id,
      'julyDayCount', (SELECT count(*) FROM pattern_day pd WHERE pd.roster_pattern_id = rp.id AND pd.date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31'),
      'julyWorkDays', (SELECT count(*) FROM pattern_day pd WHERE pd.roster_pattern_id = rp.id AND pd.date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31' AND pd.day_kind = 'work'),
      'julyRestDays', (SELECT count(*) FROM pattern_day pd WHERE pd.roster_pattern_id = rp.id AND pd.date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31' AND pd.day_kind = 'rest'),
      'julyWorkSeconds', (SELECT coalesce(sum(pd.seconds), 0) FROM pattern_day pd WHERE pd.roster_pattern_id = rp.id AND pd.date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31' AND pd.day_kind = 'work')
    ) ORDER BY rp.period_kind, rp.code, rp.id), '[]'::json)
    FROM roster_pattern rp JOIN cemo_scope cs ON cs.site_id = rp.scope_site_id AND cs.department_id = rp.scope_department_id
    WHERE rp.code IN ('CEMO-KK-DAY-2026-07', 'CEMO-KK-EVE-2026-07') AND rp.retired_at IS NULL
  ),
  'profileAndRules', (
    SELECT json_build_object(
      'profile', json_build_object('id', sp.id, 'name', sp.name_ar, 'description', sp.description, 'ruleSetId', rs.id, 'clonedFromId', sp.cloned_from_id),
      'ruleSet', json_build_object('id', rs.id, 'name', rs.name, 'kind', rs.kind, 'status', rs.status,
        'version', rs.version, 'effectiveFrom', rs.effective_from::text, 'effectiveTo', rs.effective_to::text,
        'createdBy', rs.created_by, 'activatedBy', rs.activated_by, 'activatedAt', rs.activated_at::text),
      'rules', (
        SELECT coalesce(json_agg(json_build_object(
          'id', r.id, 'kind', r.kind, 'templateCode', rt.code, 'templateName', rt.name_ar,
          'templateVersion', rt.template_version, 'targeting', r.targeting, 'priority', r.priority,
          'scopeLevel', r.scope_level, 'parameters', r.parameters, 'notes', r.notes
        ) ORDER BY r.kind, r.priority, r.id), '[]'::json)
        FROM rule r LEFT JOIN rule_template rt ON rt.id = r.template_id
        WHERE r.rule_set_id = rs.id AND r.archived_at IS NULL
      )
    )
    FROM site_profile sp JOIN rule_set rs ON rs.id = sp.rule_set_id JOIN cemo_scope cs ON cs.profile_id = sp.id
  ),
  'activeSiteRuleSet', (
    SELECT json_build_object(
      'id', rs.id, 'name', rs.name, 'kind', rs.kind, 'status', rs.status,
      'version', rs.version, 'effectiveFrom', rs.effective_from::text, 'effectiveTo', rs.effective_to::text,
      'createdBy', rs.created_by, 'activatedBy', rs.activated_by, 'activatedAt', rs.activated_at::text,
      'rules', (
        SELECT coalesce(json_agg(json_build_object(
          'id', r.id, 'kind', r.kind, 'priority', r.priority, 'scopeLevel', r.scope_level,
          'targeting', r.targeting, 'parameters', r.parameters, 'notes', r.notes
        ) ORDER BY r.kind, r.priority, r.id), '[]'::json)
        FROM rule r WHERE r.rule_set_id = rs.id AND r.archived_at IS NULL
      )
    )
    FROM rule_set rs WHERE rs.id = ${sqlText(activeSiteRuleSetId)}
  ),
  'baselineSystemRuleSet', (
    SELECT json_build_object(
      'id', rs.id, 'name', rs.name, 'status', rs.status, 'version', rs.version,
      'effectiveFrom', rs.effective_from::text, 'ruleCount', (SELECT count(*) FROM rule r WHERE r.rule_set_id = rs.id AND r.archived_at IS NULL),
      'digest', md5(coalesce((SELECT string_agg(r.id || '|' || r.kind || '|' || r.priority || '|' || r.targeting::text || '|' || r.parameters::text, chr(10) ORDER BY r.kind, r.priority, r.id) FROM rule r WHERE r.rule_set_id = rs.id AND r.archived_at IS NULL), ''))
    )
    FROM rule_set rs WHERE rs.id = ${sqlText(baselineSystemRuleSetId)}
  ),
  'ssWageBounds', (
    SELECT coalesce(json_agg(json_build_object(
      'id', sb.id, 'validFrom', sb.valid_from::text, 'validTo', sb.valid_to::text,
      'floor', sb.floor::text, 'ceiling', sb.ceiling::text,
      'employeeRate', sb.employee_rate::text, 'employerRate', sb.employer_rate::text,
      'source', sb.source, 'confirmed', sb.confirmed
    ) ORDER BY sb.valid_from, sb.id), '[]'::json)
    FROM ss_wage_bound sb WHERE sb.valid_from = DATE '2026-01-01' AND sb.valid_to IS NULL
  ),
  'advanceBatch', (
    SELECT json_build_object(
      'id', obb.id, 'label', obb.label_ar, 'asOfDate', obb.as_of_date::text,
      'status', obb.status, 'controlSource', obb.control_source, 'openedBy', obb.opened_by,
      'plans', (
        SELECT coalesce(json_agg(json_build_object(
          'id', obp.id, 'personId', obp.person_id, 'contractId', obp.employment_contract_id,
          'kind', obp.kind, 'status', obp.status, 'amount', obp.amount::text,
          'hireDate', obp.hire_date::text, 'sourceRef', obp.source_ref, 'voucherNo', obp.voucher_no,
          'enteredBy', obp.entered_by, 'verifiedBy', obp.verified_by, 'postedAt', obp.posted_at::text,
          'advances', (
            SELECT coalesce(json_agg(json_build_object(
              'id', a.id, 'requestedAmount', a.requested_amount::text, 'approvedAmount', a.approved_amount::text,
              'voucherNo', a.voucher_no, 'channel', a.channel, 'status', a.status, 'recoveryStatus', a.recovery_status,
              'issueDate', a.issue_date::text, 'firstDuePeriod', btrim(a.first_due_period::text),
              'instalmentMode', a.instalment_mode, 'instalmentCount', a.instalment_count,
              'instalmentAmount', a.instalment_amount::text,
              'installments', (
                SELECT coalesce(json_agg(json_build_object(
                  'sequence', ai.sequence, 'duePeriod', btrim(ai.due_period::text), 'amount', ai.amount::text,
                  'cancelled', ai.cancelled_at IS NOT NULL, 'migrationPosted', ai.migration_posted
                ) ORDER BY ai.sequence), '[]'::json)
                FROM advance_installment ai WHERE ai.advance_id = a.id
              )
            ) ORDER BY a.created_at, a.id), '[]'::json)
            FROM advance a WHERE a.opening_balance_plan_id = obp.id
          )
        ) ORDER BY obp.entered_at, obp.id), '[]'::json)
        FROM opening_balance_plan obp WHERE obp.batch_id = obb.id
      )
    )
    FROM opening_balance_batch obb WHERE obb.id = ${sqlText(advanceBatchId)}
  ),
  'incomeTax', json_build_object(
    'brackets', (
      SELECT coalesce(json_agg(json_build_object(
        'id', tb.id, 'validFrom', tb.valid_from::text, 'validTo', tb.valid_to::text,
        'sequence', tb.sequence, 'lower', tb.lower::text, 'upper', tb.upper::text,
        'rate', tb.rate::text, 'annualExemption', tb.annual_exemption::text,
        'source', tb.source, 'confirmed', tb.confirmed
      ) ORDER BY tb.sequence), '[]'::json)
      FROM income_tax_bracket tb WHERE tb.valid_from = DATE '2026-01-01' AND tb.valid_to IS NULL
    ),
    'taxableBaseDefinition', (
      SELECT json_build_object('id', tbd.id, 'validFrom', tbd.valid_from::text, 'validTo', tbd.valid_to::text, 'lineTypesIncluded', tbd.line_types_included)
      FROM taxable_base_definition tbd WHERE tbd.valid_from = DATE '2026-01-01' AND tbd.valid_to IS NULL
      ORDER BY tbd.id LIMIT 1
    )
  ),
  'approvalChain', (
    SELECT json_build_object(
      'id', ac.id, 'name', ac.name_ar, 'scopeKind', ac.scope_kind, 'scopeRef', ac.scope_ref,
      'validFrom', ac.valid_from::text, 'validTo', ac.valid_to::text, 'createdBy', ac.created_by,
      'dailySheetsAtWorldReadback', (SELECT count(*) FROM daily_sheet ds WHERE ds.site_id = (SELECT site_id FROM cemo_scope)),
      'stations', (
        SELECT coalesce(json_agg(json_build_object(
          'id', ast.id, 'sequence', ast.sequence, 'roleId', ro.id, 'roleCode', ro.code, 'roleName', ro.name_ar,
          'stationKind', ast.station_kind, 'required', ast.required, 'isExternal', ast.is_external,
          'holdsSubject', ast.holds_subject, 'gates', ast.gates, 'turnaroundSlaHours', ast.turnaround_sla_hours
        ) ORDER BY ast.sequence), '[]'::json)
        FROM approval_station ast JOIN role ro ON ro.id = ast.role_id WHERE ast.chain_id = ac.id
      )
    )
    FROM approval_chain ac WHERE ac.scope_kind = 'client'
      AND ac.scope_ref = (SELECT client_id FROM cemo_scope) AND ac.valid_from = DATE '2026-07-01'
      AND ac.archived_at IS NULL ORDER BY ac.created_at DESC LIMIT 1
  ),
  'device', (
    SELECT json_build_object(
      'id', dv.id, 'serial', dv.serial, 'name', dv.name, 'model', dv.model,
      'siteId', dv.site_id, 'location', dv.location, 'badgeSource', dv.badge_source,
      'connection', dv.connection, 'retired', dv.retired_at IS NOT NULL, 'createdBy', dv.created_by,
      'eventCount', (SELECT count(*) FROM punch_event pe WHERE pe.device_serial = dv.serial)
    )
    FROM device dv WHERE dv.serial = ${sqlText(deviceSerial)} AND dv.retired_at IS NULL ORDER BY dv.created_at DESC LIMIT 1
  ),
  'badgeIdentifiers', (
    SELECT coalesce(json_agg(json_build_object(
      'id', pi.id, 'personId', pi.person_id, 'jobNumber', p.master_job_number,
      'kind', pi.kind, 'value', pi.value, 'scopeDeviceSerial', pi.scope_device_serial,
      'scopeSiteId', pi.scope_site_id, 'validFrom', pi.valid_from::text, 'validTo', pi.valid_to::text,
      'source', pi.source
    ) ORDER BY p.master_job_number), '[]'::json)
    FROM person_identifier pi JOIN person p ON p.id = pi.person_id
    WHERE pi.kind = 'client_badge' AND pi.scope_site_id = (SELECT site_id FROM cemo_scope)
      AND pi.scope_device_serial IS NULL AND pi.value LIKE 'CEMO-OTHER-C%'
  ),
  'preImportState', json_build_object(
    'dailySheetCount', (SELECT count(*) FROM daily_sheet ds WHERE ds.site_id = (SELECT site_id FROM cemo_scope)),
    'devicePunchEventCount', (SELECT count(*) FROM punch_event pe WHERE pe.device_serial = ${sqlText(deviceSerial)})
  )
)::text
`

const queryResult = readonlyQuery(sql, { name: 'cemo-stage1-world-single-readback', config })
const state = JSON.parse(queryResult.result.trim()) as JsonRecord
if (queryResult.database !== snapshotDb || state.database !== snapshotDb || Number(state.migrationHead) !== 1280) {
  throw new Error(`CEMO world snapshot database/migration guard failed: ${JSON.stringify({ connected: queryResult.database, stateDb: state.database, migrationHead: state.migrationHead })}`)
}
if (!state.scope || state.scope.client?.name !== 'شركة سمنترا (Cementra)' || state.scope.site?.name !== 'سمنترا — الأقسام الأخرى'
  || state.scope.department?.name !== 'الراجحي-اقسام' || state.scope.billing?.workPackageContracts !== 0 || state.scope.billing?.billedContracts !== 0) {
  throw new Error(`CEMO world scope or payroll-only billing readback differs: ${JSON.stringify(state.scope)}`)
}

const personById = new Map(registered.map((row) => [row.personId, row]))
state.people = (state.people as JsonRecord[]).map((person) => ({ ...person, alias: personById.get(person.id)?.alias ?? null }))
const actualPeople = new Set((state.people as JsonRecord[]).map((person) => person.id))
if (state.people.length !== 14 || registered.some((person) => !actualPeople.has(person.personId))) {
  throw new Error(`CEMO world readback expected all 14 approved people, received ${state.people.length}.`)
}

const aliasByBadge = new Map(Object.entries(manifest.alias_to_synthetic_badge).map(([alias, badge]) => [badge, alias]))
const badgeIdentifiers = (state.badgeIdentifiers as JsonRecord[]).map((badge) => ({
  ...badge,
  alias: aliasByBadge.get(String(badge.value)) ?? null,
}))
const badgesByAlias = new Map(badgeIdentifiers.map((badge) => [badge.alias, badge]))
if (manifest.source_employee_count !== 14 || aliasByBadge.size !== 14 || badgeIdentifiers.length !== 14 || badgesByAlias.size !== 14) {
  throw new Error(`CEMO E-4 badge readback expected 14 unique manifest mappings; received ${badgeIdentifiers.length}.`)
}
for (const [alias, value] of Object.entries(manifest.alias_to_synthetic_badge)) {
  const person = registered.find((candidate) => candidate.alias === alias)
  const badge = badgesByAlias.get(alias) as JsonRecord | undefined
  if (!person || !badge || badge.value !== value || badge.personId !== person.personId || badge.jobNumber !== person.jobNumber
    || badge.kind !== 'client_badge' || badge.scopeDeviceSerial !== null || badge.scopeSiteId !== state.scope.site.id
    || badge.validFrom !== '2026-07-01' || badge.validTo !== null || badge.source !== 'e4_manual_mapping') {
    throw new Error(`CEMO E-4 badge mapping for ${alias} differs from punches/manifest.json or the pre-import site-scope ruling: ${JSON.stringify(badge)}`)
  }
}
state.badgeIdentifiers = badgeIdentifiers

state.contracts = (state.contracts as JsonRecord[]).map((contract) => {
  const source = sourceByContract.get(contract.id)
  const money = moneyByContract.get(contract.id)
  if (!source || !money) throw new Error(`CEMO world readback found no input money row for contract ${contract.id}.`)
  const pattern = contract.patternAssignments?.[0]?.patternCode
  const expectedPattern = source.role === 'primary' ? 'CEMO-KK-DAY-2026-07' : 'CEMO-KK-EVE-2026-07'
  const savedAllowance = (contract.allowances as JsonRecord[]).filter((row) => row.scope === 'general')
  if (contract.attendanceType !== 'يوميات' || contract.effectiveFrom !== '2026-07-01' || contract.status !== 'active'
    || Number(contract.payRate) !== Number(money.payRateJodPerHour) || contract.payRateKind !== 'daily'
    || contract.isPrimary !== (source.role === 'primary') || pattern !== expectedPattern
    || savedAllowance.length !== (money.savedGeneralAllowanceJod === null ? 0 : 1)
    || (savedAllowance.length === 1 && Number(savedAllowance[0]?.amount) !== Number(money.savedGeneralAllowanceJod))) {
    throw new Error(`CEMO contract/profile/allowance readback differs for ${source.contractKey}: ${JSON.stringify({ contract, money, expectedPattern })}`)
  }
  return {
    ...contract,
    alias: source.alias,
    contractKey: source.contractKey,
    salaryRow: source.salaryRow,
    contractRole: source.role,
    inputRateSourceCell: money.salaryRateCell,
    payrollRateInterpretation: 'stored pay_rate_kind=daily for يوميات; CEMO site profile resolves SALARY C as JOD/hour via daily_wage.rate_source=personal_hourly',
    moneyInputs: {
      salaryRateJodPerHour: money.payRateJodPerHour,
      generalAllowanceInputD: money.allowanceInputD,
      savedGeneralAllowanceJod: money.savedGeneralAllowanceJod,
      personalAllowanceBB: money.personalAllowanceBB,
      bonusAllowanceBC: money.bonusAllowanceBC,
      sourceSalaryRow: money.salaryRow,
    },
  }
})
if (state.contracts.length !== 19) throw new Error(`CEMO world readback expected 19 accepted contracts, received ${state.contracts.length}.`)

const expectedSs = new Set(['C01', 'C04', 'C06', 'C07', 'C11'])
for (const person of state.people as JsonRecord[]) {
  const enrolled = expectedSs.has(person.alias)
  if (person.ssEnrolled !== enrolled || Number(person.ssRegisteredWage) !== (enrolled ? 290 : 0)
    || person.ssEnrolledFrom !== '2026-07-01') {
    throw new Error(`CEMO SS readback differs for ${person.alias}: ${JSON.stringify(person)}`)
  }
}
if (state.contracts.some((contract: JsonRecord) => contract.patternAssignments?.length !== 1
  || contract.patternAssignments[0]?.validFrom !== '2026-07-01'
  || contract.patternAssignments[0]?.julyDays?.length !== 31)) {
  throw new Error('Every CEMO contract must have one 2026-07-01 KK assignment with all 31 July days read back.')
}
const shiftsByName = new Map((state.shifts as JsonRecord[]).map((shift) => [shift.name, shift]))
const dayShift = shiftsByName.get('kk-day-8h')
const eveningShift = shiftsByName.get('kk-eve-8h')
if (dayShift?.start !== '08:00:00' || dayShift?.end !== '16:00:00' || dayShift?.crossesMidnight !== false
  || dayShift?.nominalSeconds !== 28_800 || dayShift?.handover !== null
  || eveningShift?.start !== '16:00:00' || eveningShift?.end !== '00:00:00' || eveningShift?.crossesMidnight !== true
  || eveningShift?.nominalSeconds !== 28_800 || eveningShift?.handover !== null) {
  throw new Error(`CEMO R-1 shift readback differs from the two no-break 8h shifts: ${JSON.stringify(state.shifts)}`)
}
for (const contract of state.contracts as JsonRecord[]) {
  const assignment = contract.patternAssignments[0]
  const days = assignment.julyDays as JsonRecord[]
  const expectedShift = contract.contractRole === 'primary' ? 'kk-day-8h' : 'kk-eve-8h'
  const workDays = days.filter((day) => day.kind === 'work')
  const restDays = days.filter((day) => day.kind === 'rest')
  if (workDays.length !== 26 || restDays.length !== 5
    || workDays.some((day) => day.shiftName !== expectedShift || Number(day.seconds) !== 28_800)
    || restDays.some((day) => day.shiftId !== null || new Date(`${day.date}T00:00:00Z`).getUTCDay() !== 5)) {
    throw new Error(`CEMO KK day/Friday-rest assignment differs for ${contract.contractKey}: ${JSON.stringify(assignment)}`)
  }
}
if (state.shifts.length !== 2 || state.cycles.length !== 2 || state.patterns.length !== 4
  || state.preImportState.dailySheetCount !== 0 || state.preImportState.devicePunchEventCount !== 0) {
  throw new Error(`CEMO shifts, cycle patterns, or pre-import state differs: ${JSON.stringify({ shifts: state.shifts.length, cycles: state.cycles.length, patterns: state.patterns.length, preImportState: state.preImportState })}`)
}

const profileRules = state.activeSiteRuleSet?.rules as JsonRecord[] | undefined
const resolvedSamples = siteRules.sampleContractsResolved as JsonRecord[]
if (state.profileAndRules?.profile?.id !== profileId || state.profileAndRules?.profile?.ruleSetId !== profileRuleSetId
  || state.profileAndRules?.ruleSet?.kind !== 'site_profile' || state.profileAndRules?.ruleSet?.status !== 'draft'
  || state.activeSiteRuleSet?.id !== activeSiteRuleSetId || state.activeSiteRuleSet?.kind !== 'system'
  || state.activeSiteRuleSet?.status !== 'active' || state.activeSiteRuleSet?.effectiveFrom !== '2026-07-01'
  || siteRules.activeRuleSet?.status !== 'active' || siteRules.activeRuleSet?.effective_from !== '2026-07-01'
  || siteRules.activation?.completeness?.ruleSetId !== activeSiteRuleSetId
  || siteRules.activation?.activationPreview?.ruleSet !== activeSiteRuleSetId
  || siteRules.activation?.activation?.json?.id !== activeSiteRuleSetId
  || !profileRules || profileRules.length === 0 || resolvedSamples.length !== 3 || state.baselineSystemRuleSet?.id !== baselineSystemRuleSetId
  || state.baselineSystemRuleSet?.digest !== siteRules.p0SystemRuleDigestAfter
  || siteRules.p0SystemRuleDigestBefore !== siteRules.p0SystemRuleDigestAfter
  || Number(siteRules.activation.completeness.cohortCount) !== 19
  || Number(siteRules.activation.completeness.errorCount) !== 0
  || Number(siteRules.activation.completeness.warningCount) !== 0
  || siteRules.activation.dryRun.status !== 'complete'
  || siteRules.activation.activationPreview.allowed !== true
  || Number(siteRules.activation.activation.status) < 200 || Number(siteRules.activation.activation.status) >= 300) {
  throw new Error('CEMO profile activation, three resolved sample contracts, or unchanged p0 system rule digest could not be verified.')
}
const canonical = (value: unknown): string => Array.isArray(value)
  ? `[${value.map(canonical).join(',')}]`
  : value && typeof value === 'object'
    ? `{${Object.entries(value as JsonRecord).sort(([left], [right]) => left.localeCompare(right)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`
    : JSON.stringify(value)
const liveRuleMatches = (kind: string, resolved: JsonRecord) => profileRules!.some((rule) => rule.id === resolved.id
  && rule.kind === kind && canonical(rule.parameters) === canonical(resolved.parameters))
for (const sample of resolvedSamples) {
  if (!contractIds.includes(sample.contractId)) throw new Error(`Resolved rule sample references a contract outside the CEMO cohort: ${sample.contractId}.`)
  for (const [kind, resolved] of Object.entries(sample.resolvedRules as JsonRecord)) {
    const ruleKind = kind === 'ss_allocation' ? 'ss_allocation' : kind
    if (!liveRuleMatches(ruleKind, resolved as JsonRecord)) throw new Error(`Resolved ${kind} rule for ${sample.alias} does not match its exact active site rule ID and parameters.`)
  }
}

const expectedTax = taxInput.seed_source.brackets as JsonRecord[]
if (state.incomeTax.brackets.length !== 6 || expectedTax.length !== 6
  || state.incomeTax.brackets.some((row: JsonRecord, index: number) => Number(row.sequence) !== Number(expectedTax[index]?.sequence)
    || Number(row.lower) !== Number(expectedTax[index]?.lower) || (row.upper === null) !== (expectedTax[index]?.upper === null)
    || (row.upper !== null && Number(row.upper) !== Number(expectedTax[index]?.upper))
    || Number(row.rate) !== Number(expectedTax[index]?.rate) || Number(row.annualExemption) !== Number(taxInput.seed_source.annual_exemption))) {
  throw new Error('CEMO Jordan-2026 WORKAROUND tax bracket readback does not match the labelled seed input.')
}
if (!state.incomeTax.taxableBaseDefinition
  || state.incomeTax.taxableBaseDefinition.validFrom !== '2026-01-01'
  || canonical(state.incomeTax.taxableBaseDefinition.lineTypesIncluded) !== canonical(taxInput.taxable_base_line_types_from_seed)) {
  throw new Error('CEMO WORKAROUND taxable-base definition is missing or differs from the labelled seed values.')
}
const bounds = state.ssWageBounds.find((row: JsonRecord) => row.validFrom === ssBoundsInput.readback.valid_from)
if (!bounds || Number(bounds.ceiling) !== Number(ssBoundsInput.readback.ceiling)
  || Number(bounds.employeeRate) !== Number(ssBoundsInput.readback.employee_rate)
  || Number(bounds.employerRate) !== Number(ssBoundsInput.readback.employer_rate)
  || bounds.floor !== null || bounds.confirmed !== false) {
  throw new Error('CEMO P-8 SS bound readback differs from the recorded 2026 input.')
}

const expectedStations = ['مشرف الموقع', 'رئيس القسم', 'الموارد البشرية', 'ممثل العميل']
const actualStations = (state.approvalChain?.stations ?? []) as JsonRecord[]
if (!state.approvalChain || actualStations.length !== 4
  || actualStations.some((station, index) => station.roleName !== expectedStations[index] || station.required !== true)
  || Number(state.approvalChain.dailySheetsAtWorldReadback) !== 0) {
  throw new Error(`CEMO client daily-sheet approval chain differs: ${JSON.stringify(state.approvalChain)}`)
}
const planRows = state.advanceBatch?.plans as JsonRecord[] | undefined
const advanceRecords = (planRows ?? []).flatMap((plan) => plan.advances as JsonRecord[])
if (state.advanceBatch?.id !== advanceBatchId || state.advanceBatch?.status !== 'posted'
  || planRows?.length !== 8 || advanceRecords.length !== 5
  || advanceRecords.reduce((total, row) => total + Number(row.approvedAmount), 0) !== 900
  || advanceRecords.reduce((total, row) => total + (row.installments as JsonRecord[]).length, 0) !== 9) {
  throw new Error(`CEMO E-9 batch/schedule readback differs: ${JSON.stringify({ batch: state.advanceBatch?.status, plans: planRows?.length, advances: advanceRecords.length })}`)
}
if (state.device?.id !== deviceInput.device.id || state.device?.serial !== deviceSerial
  || state.device?.siteId !== state.scope.site.id || state.device?.eventCount !== 0) {
  throw new Error(`CEMO A-15 device or no-import readback differs: ${JSON.stringify(state.device)}`)
}

const output = {
  database: snapshotDb,
  stage,
  migrationHead: Number(state.migrationHead),
  capturedAtUtc: new Date().toISOString(),
  readback: { queryCount: 1, sqlArtifact: path.relative(config.runDir, queryResult.path), mode: 'single SELECT in a read-only transaction from the immutable _snap_world clone' },
  scope: state.scope,
  persons: state.people,
  contracts: state.contracts,
  shifts: state.shifts,
  cycles: state.cycles,
  patterns: state.patterns,
  activeSiteRuleSet: state.activeSiteRuleSet,
  profileAndRules: {
    ...state.profileAndRules,
    scopeImplementation: 'A-11 attaches the site profile and activates its site-targeted rules as a copied active rule set; the seeded p0 baseline system rule-set digest is unchanged.',
    systemRuleSetUnchanged: {
      id: state.baselineSystemRuleSet.id,
      digestBefore: siteRules.p0SystemRuleDigestBefore,
      digestAfter: state.baselineSystemRuleSet.digest,
      ruleCount: state.baselineSystemRuleSet.ruleCount,
    },
    activationSequence: {
      completeness: {
        cohortCount: siteRules.activation.completeness.cohortCount,
        errorCount: siteRules.activation.completeness.errorCount,
        warningCount: siteRules.activation.completeness.warningCount,
        rows: siteRules.activation.completeness.rows,
      },
      dryRun: {
        status: siteRules.activation.dryRun.status,
        reportId: siteRules.activation.dryRun.report_id,
        rowCount: siteRules.activation.dryRun.row_count,
        skippedKinds: siteRules.activation.dryRun.summary.skipped_kinds,
        effectiveFrom: siteRules.activation.dryRun.summary.effective_from,
        reason: 'No CEMO attendance rows existed before punch import; pre-import dry run has no payroll rows.',
      },
      activationPreview: siteRules.activation.activationPreview,
      activation: { status: siteRules.activation.activation.status, response: siteRules.activation.activation.json },
    },
    resolvedSamples,
    resolvedSampleCoverage: { twoContracts: 'C01 primary and second', oneContract: 'C02 primary', samples: resolvedSamples.length },
    ruleInputSummary: siteRules.rules,
    fallback: payroll.fallback,
    twoContractProbe: payroll.twoContractProbe,
    samePostC12Probe: payroll.samePostC12Probe,
  },
  ssWageBounds: state.ssWageBounds,
  advanceBatch: state.advanceBatch,
  incomeTax: {
    label: taxInput.label,
    source: taxInput.seed_source.source,
    confirmed: false,
    annualExemption: taxInput.seed_source.annual_exemption,
    brackets: state.incomeTax.brackets,
    taxableBaseDefinition: state.incomeTax.taxableBaseDefinition,
  },
  approvalChain: {
    ...state.approvalChain,
    createdBeforeAnySheet: true,
    stationOwnerRoles: actualStations.map((station) => station.roleName),
    superAdminIsStationOwner: actualStations.some((station) => station.roleCode === 'super_admin'),
  },
  deviceAndBadges: {
    device: state.device,
    manifestBadgeCount: manifest.source_employee_count,
    manifestBadgesByAlias: manifest.alias_to_synthetic_badge,
    badgeMappingStatus: '14 site-scoped client_badge identifiers created through E-4 before import',
    badgeIdentifiers: state.badgeIdentifiers,
  },
  preImportState: {
    ...state.preImportState,
    imported: false,
    stopPoint: 'world snapshot; before CEMO punches import',
  },
  moneyInputsPerContract: state.contracts.map((contract: JsonRecord) => ({
    alias: contract.alias, contractKey: contract.contractKey, contractId: contract.id, role: contract.contractRole,
    salaryRow: contract.salaryRow, rateJodPerHour: contract.moneyInputs.salaryRateJodPerHour,
    generalAllowanceInputD: contract.moneyInputs.generalAllowanceInputD,
    savedGeneralAllowanceJod: contract.moneyInputs.savedGeneralAllowanceJod,
    personalAllowanceBB: contract.moneyInputs.personalAllowanceBB,
    bonusAllowanceBC: contract.moneyInputs.bonusAllowanceBC,
    contractStart: contract.effectiveFrom,
  })),
  allowanceNotApplied: allowanceReadback.notApplied,
  actors: {
    worldSetup: 'U-152 / super-admin; created CEMO client because p0 had zero clients; site, department, job titles, representative, scopes and chain set up here',
    onboardingDrafts: 'U-121 / field supervisor',
    onboardingApprovals: 'U-133 / HR',
    contractsSsHireDatesAllowances: 'U-133 / HR owning role',
    rosterAndDevice: 'U-140 / project manager roster owner',
    profileEditAndApply: 'U-104 / payroll accountant',
    completenessDryRunPreviewActivation: 'U-140 / project manager',
    ssBoundsAndTaxWorkaround: 'U-152 / super-admin',
    advancePlans: advances.actorFlow.createPlans,
    advanceVerifyReconcilePost: advances.actorFlow.verifyAndReconcileAndPost,
  },
  evidence: {
    contractAndSsReadback: 'data/stage1-payroll-setup-readback.json',
    ruleProfileAndActivation: 'data/stage1-site-rules.json',
    allowanceMoneyInputs: 'data/stage1-cemo-allowances-readback.json',
    advancesAndSchedules: 'data/stage1-e9-cemo-advances.json',
    ssWageBound: 'data/stage1-p8-ss-wage-bound.json',
    taxWorkaround: 'data/workaround-tax-brackets.json',
    deviceAndManifestBadges: 'data/stage1-cemo-device-readback.json',
    badgeMappings: 'data/stage1-cemo-badge-mappings.json',
  },
}

const outputPath = path.join(config.runDir, 'system', 'world.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`CEMO WORLD SNAPSHOT READBACK PASS ${JSON.stringify({
  database: snapshotDb, migrationHead: output.migrationHead, people: output.persons.length,
  contracts: output.contracts.length, assignments: output.contracts.length,
  rules: state.profileAndRules.rules.length, taxBrackets: output.incomeTax.brackets.length,
  advancePlans: planRows?.length, advances: advanceRecords.length, approvalStations: actualStations.length,
  badgeIdentifiers: badgeIdentifiers.length, deviceEvents: state.device.eventCount, dailySheets: state.preImportState.dailySheetCount, output: path.relative(config.runDir, outputPath),
})}\n`)
