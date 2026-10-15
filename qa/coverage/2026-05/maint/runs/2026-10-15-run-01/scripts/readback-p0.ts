import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const expected = 'tajwal_qa_maint05_202605'
if (config.expectedDb !== expected || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new Error('MAINT05 p0 readback requires the guarded working database and ports 3640/4813.')
}

const result = readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'migrationHead', (SELECT max(version)::integer FROM schema_migration),
    'defaultLegalEntity', (SELECT to_jsonb(e) FROM legal_entity e WHERE e.is_default),
    'maintSourceScopeMatches', json_build_object(
      'clients', COALESCE((SELECT json_agg(to_jsonb(c) ORDER BY c.id) FROM client c
        WHERE to_jsonb(c)::text ILIKE '%OMCO%'
           OR to_jsonb(c)::text ILIKE '%MHD%'
           OR to_jsonb(c)::text ILIKE '%صيانة%'
           OR to_jsonb(c)::text ILIKE '%Attarat%'), '[]'::json),
      'sites', COALESCE((SELECT json_agg(to_jsonb(s) ORDER BY s.id) FROM site s
        WHERE to_jsonb(s)::text ILIKE '%OMCO%'
           OR to_jsonb(s)::text ILIKE '%MHD%'
           OR to_jsonb(s)::text ILIKE '%صيانة%'
           OR to_jsonb(s)::text ILIKE '%Attarat%'), '[]'::json)
    ),
    'attendanceTypesAndPayModels', COALESCE((
      SELECT json_agg(json_build_object(
        'attendanceType', requested.attendance_type,
        'payModels', COALESCE((
          SELECT json_agg(json_build_object(
            'templateCode', t.code,
            'templateName', t.name_ar,
            'parameters', r.parameters,
            'targeting', r.targeting,
            'ruleSetKind', rs.kind,
            'ruleSetStatus', rs.status,
            'matchBasis', CASE WHEN EXISTS (
              SELECT 1
              FROM jsonb_array_elements(COALESCE(r.targeting->'all', '[]'::jsonb)) typed_condition
              WHERE typed_condition->>'attr' = 'attendance_type'
            ) THEN 'attendance_type selector' ELSE 'generic pay-model rule' END
          ) ORDER BY t.code, rs.kind, rs.status)
          FROM rule r
          JOIN rule_template t ON t.id = r.template_id
          JOIN rule_set rs ON rs.id = r.rule_set_id
          WHERE r.archived_at IS NULL
            AND r.kind = 'pay_model'
            AND (
              EXISTS (
                SELECT 1
                FROM jsonb_array_elements(COALESCE(r.targeting->'all', '[]'::jsonb)) target_condition
                WHERE target_condition->>'attr' = 'attendance_type'
                  AND target_condition->>'value' = requested.attendance_type
              )
              OR (requested.attendance_type = 'شهري' AND t.code = 'monthly')
            )
        ), '[]'::json)
      ) ORDER BY requested.attendance_type)
      FROM (VALUES ('شهري'), ('شفتات'), ('يوميات')) AS requested(attendance_type)
    ), '[]'::json),
    'monthlyActiveRules', COALESCE((
      SELECT json_agg(json_build_object(
        'templateCode', t.code,
        'templateName', t.name_ar,
        'kind', r.kind,
        'parameters', r.parameters,
        'targeting', r.targeting,
        'ruleSetKind', rs.kind,
        'ruleSetStatus', rs.status
      ) ORDER BY rs.kind, r.kind, t.code)
      FROM rule r
      JOIN rule_template t ON t.id = r.template_id
      JOIN rule_set rs ON rs.id = r.rule_set_id
      WHERE r.archived_at IS NULL
        AND rs.status = 'active'
        AND (
          NOT EXISTS (
            SELECT 1
            FROM jsonb_array_elements(COALESCE(r.targeting->'all', '[]'::jsonb)) typed_condition
            WHERE typed_condition->>'attr' = 'attendance_type'
          )
          OR EXISTS (
            SELECT 1
            FROM jsonb_array_elements(COALESCE(r.targeting->'all', '[]'::jsonb)) typed_condition
            WHERE typed_condition->>'attr' = 'attendance_type'
              AND typed_condition->>'value' = 'شهري'
          )
        )
    ), '[]'::json),
    'may2026NationalPublicHolidays', COALESCE((
      SELECT json_agg(json_build_object('calendar', to_jsonb(hc), 'holiday', to_jsonb(h)) ORDER BY h.date, h.id)
      FROM holiday_calendar hc
      JOIN holiday h ON h.calendar_id = hc.id
      WHERE hc.year = 2026
        AND h.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31'
        AND h.archived_at IS NULL
    ), '[]'::json),
    'may2026TaxBrackets', COALESCE((
      SELECT json_agg(to_jsonb(b) ORDER BY b.legal_entity_id, b.sequence)
      FROM income_tax_bracket b
      WHERE b.valid_from <= DATE '2026-05-31'
        AND (b.valid_to IS NULL OR b.valid_to > DATE '2026-05-01')
    ), '[]'::json),
    'may2026SsWageBounds', COALESCE((
      SELECT json_agg(to_jsonb(b) ORDER BY b.legal_entity_id, b.valid_from)
      FROM ss_wage_bound b
      WHERE b.valid_from <= DATE '2026-05-31'
        AND (b.valid_to IS NULL OR b.valid_to > DATE '2026-05-01')
    ), '[]'::json),
    'activeOvertimeAuthorizationReasons', COALESCE((
      SELECT json_agg(to_jsonb(rc) ORDER BY rc.name_ar, rc.id)
      FROM reason_code rc
      WHERE rc.legal_entity_id = (SELECT id FROM legal_entity WHERE is_default)
        AND rc.domain = 'overtime_authorization'
        AND rc.retired_at IS NULL
    ), '[]'::json),
    'leaveTypes', COALESCE((
      SELECT json_agg(json_build_object(
        'leaveType', to_jsonb(lt),
        'tiers', COALESCE((
          SELECT json_agg(to_jsonb(tier) ORDER BY tier.sequence)
          FROM leave_tier tier
          WHERE tier.leave_type_id = lt.id AND tier.archived_at IS NULL
        ), '[]'::json),
        'accrualWindow', (
          SELECT to_jsonb(accrual)
          FROM leave_accrual_window accrual
          WHERE accrual.leave_type_id = lt.id
        )
      ) ORDER BY lt.kind, lt.name_ar)
      FROM leave_type lt
      WHERE lt.archived_at IS NULL
    ), '[]'::json),
    'leaveEntryConfiguration', json_build_object(
      'leavePolicyRules', COALESCE((
        SELECT json_agg(json_build_object(
          'templateCode', t.code,
          'templateName', t.name_ar,
          'parameters', r.parameters,
          'targeting', r.targeting,
          'ruleSetKind', rs.kind,
          'ruleSetStatus', rs.status
        ) ORDER BY t.code, rs.kind, rs.status)
        FROM rule r
        JOIN rule_template t ON t.id = r.template_id
        JOIN rule_set rs ON rs.id = r.rule_set_id
        WHERE r.archived_at IS NULL AND r.kind = 'leave_policy'
      ), '[]'::json),
      'leaveRequestCount', (SELECT count(*) FROM leave_request),
      'leaveBalanceCount', (SELECT count(*) FROM leave_balance)
    ),
    'advanceConfiguration', json_build_object(
      'payrollSettings', COALESCE((
        SELECT json_agg(to_jsonb(ps) ORDER BY ps.legal_entity_id)
        FROM payroll_setting ps
        WHERE ps.legal_entity_id = (SELECT id FROM legal_entity WHERE is_default)
      ), '[]'::json),
      'advanceReasons', COALESCE((
        SELECT json_agg(to_jsonb(rc) ORDER BY rc.name_ar, rc.id)
        FROM reason_code rc
        WHERE rc.legal_entity_id = (SELECT id FROM legal_entity WHERE is_default)
          AND rc.domain = 'advance'
          AND rc.retired_at IS NULL
      ), '[]'::json),
      'requestWindows', COALESCE((
        SELECT json_agg(to_jsonb(w) ORDER BY w.opens_at, w.id)
        FROM advance_request_window w
        WHERE w.legal_entity_id = (SELECT id FROM legal_entity WHERE is_default)
      ), '[]'::json),
      'recordCounts', json_build_object(
        'advances', (SELECT count(*) FROM advance WHERE legal_entity_id = (SELECT id FROM legal_entity WHERE is_default)),
        'installments', (SELECT count(*) FROM advance_installment WHERE legal_entity_id = (SELECT id FROM legal_entity WHERE is_default)),
        'recoveries', (SELECT count(*) FROM advance_recovery WHERE legal_entity_id = (SELECT id FROM legal_entity WHERE is_default))
      )
    ),
    'rowCounts', json_build_object(
      'legalEntity', (SELECT count(*) FROM legal_entity),
      'client', (SELECT count(*) FROM client),
      'site', (SELECT count(*) FROM site),
      'holidayCalendar2026', (SELECT count(*) FROM holiday_calendar WHERE year = 2026),
      'taxBrackets', (SELECT count(*) FROM income_tax_bracket),
      'ssWageBounds', (SELECT count(*) FROM ss_wage_bound),
      'leaveTypes', (SELECT count(*) FROM leave_type WHERE archived_at IS NULL),
      'leaveTiers', (SELECT count(*) FROM leave_tier WHERE archived_at IS NULL),
      'leaveAccrualWindows', (SELECT count(*) FROM leave_accrual_window),
      'payModelRules', (SELECT count(*) FROM rule WHERE kind = 'pay_model' AND archived_at IS NULL),
      'leavePolicyRules', (SELECT count(*) FROM rule WHERE kind = 'leave_policy' AND archived_at IS NULL),
      'overtimeAuthorizationReasons', (SELECT count(*) FROM reason_code WHERE domain = 'overtime_authorization' AND retired_at IS NULL),
      'advanceRequestWindows', (SELECT count(*) FROM advance_request_window),
      'advances', (SELECT count(*) FROM advance),
      'advanceInstallments', (SELECT count(*) FROM advance_installment)
    )
  )::text
`, { name: 'maint05-p0-readback', config })

const readback = JSON.parse(result.result.trim()) as {
  database: string
  migrationHead: number
  defaultLegalEntity: { id: string; is_default: boolean } | null
}
if (result.database !== expected || readback.database !== expected || readback.migrationHead <= 0 || !readback.defaultLegalEntity?.id) {
  throw new Error(`MAINT05 p0 readback identity failed: ${JSON.stringify({ connected: result.database, readback })}`)
}

const output = path.join(config.runDir, 'system/p0-readback.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(readback, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`MAINT05 P0 READBACK PASS database=${readback.database} migration=${readback.migrationHead}\n`)
