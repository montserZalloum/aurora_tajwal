import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const expected = 'tajwal_qa_shut0405_202605'
if (config.expectedDb !== expected || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new Error('SHUT0405 p0 readback requires the guarded working database and ports 3650/4823.')
}

const result = readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'migrationHead', (SELECT max(version)::integer FROM schema_migration),
    'defaultLegalEntity', (SELECT to_jsonb(e) FROM legal_entity e WHERE e.is_default),
    'shutdownSourceScopeMatches', json_build_object(
      'clients', COALESCE((SELECT json_agg(to_jsonb(c) ORDER BY c.id) FROM client c
        WHERE to_jsonb(c)::text ILIKE '%OMCO%'
           OR to_jsonb(c)::text ILIKE '%العطارات%'
           OR to_jsonb(c)::text ILIKE '%shutdown%'
           OR to_jsonb(c)::text ILIKE '%تشفيت%'), '[]'::json),
      'sites', COALESCE((SELECT json_agg(to_jsonb(s) ORDER BY s.id) FROM site s
        WHERE to_jsonb(s)::text ILIKE '%OMCO%'
           OR to_jsonb(s)::text ILIKE '%العطارات%'
           OR to_jsonb(s)::text ILIKE '%shutdown%'
           OR to_jsonb(s)::text ILIKE '%تشفيت%'), '[]'::json)
    ),
    'dailyWageConfiguration', json_build_object(
      'requestedSourceLabel', 'يومي / K',
      'databaseAttendanceType', 'يوميات',
      'payRateKind', 'daily',
      'payModelRules', COALESCE((
        SELECT json_agg(json_build_object(
          'templateCode', t.code,
          'templateName', t.name_ar,
          'parameters', r.parameters,
          'targeting', r.targeting,
          'priority', r.priority,
          'ruleSetKind', rs.kind,
          'ruleSetStatus', rs.status,
          'matchBasis', CASE WHEN EXISTS (
            SELECT 1
            FROM jsonb_array_elements(COALESCE(r.targeting->'all', '[]'::jsonb)) condition
            WHERE condition->>'attr' = 'attendance_type'
              AND condition->>'value' = 'يوميات'
          ) THEN 'daily-wage attendance type' ELSE 'generic fallback' END
        ) ORDER BY rs.kind, r.priority, t.code)
        FROM rule r
        JOIN rule_template t ON t.id = r.template_id
        JOIN rule_set rs ON rs.id = r.rule_set_id
        WHERE r.archived_at IS NULL
          AND r.kind = 'pay_model'
          AND rs.status = 'active'
          AND (
            NOT EXISTS (
              SELECT 1
              FROM jsonb_array_elements(COALESCE(r.targeting->'all', '[]'::jsonb)) condition
              WHERE condition->>'attr' = 'attendance_type'
            )
            OR EXISTS (
              SELECT 1
              FROM jsonb_array_elements(COALESCE(r.targeting->'all', '[]'::jsonb)) condition
              WHERE condition->>'attr' = 'attendance_type'
                AND condition->>'value' = 'يوميات'
            )
          )
      ), '[]'::json),
      'activeRules', COALESCE((
        SELECT json_agg(json_build_object(
          'templateCode', t.code,
          'templateName', t.name_ar,
          'kind', r.kind,
          'parameters', r.parameters,
          'targeting', r.targeting,
          'priority', r.priority,
          'ruleSetKind', rs.kind,
          'ruleSetStatus', rs.status,
          'matchBasis', CASE WHEN EXISTS (
            SELECT 1
            FROM jsonb_array_elements(COALESCE(r.targeting->'all', '[]'::jsonb)) condition
            WHERE condition->>'attr' = 'attendance_type'
              AND condition->>'value' = 'يوميات'
          ) THEN 'daily-wage attendance type' ELSE 'generic inherited rule' END
        ) ORDER BY r.kind, rs.kind, r.priority, t.code)
        FROM rule r
        JOIN rule_template t ON t.id = r.template_id
        JOIN rule_set rs ON rs.id = r.rule_set_id
        WHERE r.archived_at IS NULL
          AND rs.status = 'active'
          AND (
            NOT EXISTS (
              SELECT 1
              FROM jsonb_array_elements(COALESCE(r.targeting->'all', '[]'::jsonb)) condition
              WHERE condition->>'attr' = 'attendance_type'
            )
            OR EXISTS (
              SELECT 1
              FROM jsonb_array_elements(COALESCE(r.targeting->'all', '[]'::jsonb)) condition
              WHERE condition->>'attr' = 'attendance_type'
                AND condition->>'value' = 'يوميات'
            )
          )
      ), '[]'::json),
      'shortTermDailySsRules', COALESCE((
        SELECT json_agg(json_build_object(
          'templateCode', t.code,
          'templateName', t.name_ar,
          'kind', r.kind,
          'parameters', r.parameters,
          'targeting', r.targeting,
          'ruleSetKind', rs.kind,
          'ruleSetStatus', rs.status
        ) ORDER BY r.kind, rs.kind, r.priority, t.code)
        FROM rule r
        JOIN rule_template t ON t.id = r.template_id
        JOIN rule_set rs ON rs.id = r.rule_set_id
        WHERE r.archived_at IS NULL
          AND rs.status = 'active'
          AND r.kind IN ('ss_policy', 'ss_allocation')
          AND (
            NOT EXISTS (
              SELECT 1
              FROM jsonb_array_elements(COALESCE(r.targeting->'all', '[]'::jsonb)) condition
              WHERE condition->>'attr' = 'attendance_type'
            )
            OR EXISTS (
              SELECT 1
              FROM jsonb_array_elements(COALESCE(r.targeting->'all', '[]'::jsonb)) condition
              WHERE condition->>'attr' = 'attendance_type'
                AND condition->>'value' = 'يوميات'
            )
          )
      ), '[]'::json)
    ),
    'aprMay2026NationalPublicHolidays', COALESCE((
      SELECT json_agg(json_build_object('calendar', to_jsonb(hc), 'holiday', to_jsonb(h)) ORDER BY h.date, h.id)
      FROM holiday_calendar hc
      JOIN holiday h ON h.calendar_id = hc.id
      WHERE hc.year = 2026
        AND hc.legal_entity_id = (SELECT id FROM legal_entity WHERE is_default)
        AND h.date BETWEEN DATE '2026-04-01' AND DATE '2026-05-31'
        AND h.archived_at IS NULL
    ), '[]'::json),
    'aprMay2026TaxBrackets', COALESCE((
      SELECT json_agg(to_jsonb(b) ORDER BY b.legal_entity_id, b.sequence)
      FROM income_tax_bracket b
      WHERE b.legal_entity_id = (SELECT id FROM legal_entity WHERE is_default)
        AND b.valid_from <= DATE '2026-05-31'
        AND (b.valid_to IS NULL OR b.valid_to > DATE '2026-04-01')
    ), '[]'::json),
    'aprMay2026SsWageBounds', COALESCE((
      SELECT json_agg(to_jsonb(b) ORDER BY b.legal_entity_id, b.valid_from)
      FROM ss_wage_bound b
      WHERE b.legal_entity_id = (SELECT id FROM legal_entity WHERE is_default)
        AND b.valid_from <= DATE '2026-05-31'
        AND (b.valid_to IS NULL OR b.valid_to > DATE '2026-04-01')
    ), '[]'::json),
    'activeOvertimeAuthorizationReasons', COALESCE((
      SELECT json_agg(to_jsonb(rc) ORDER BY rc.name_ar, rc.id)
      FROM reason_code rc
      WHERE rc.legal_entity_id = (SELECT id FROM legal_entity WHERE is_default)
        AND rc.domain = 'overtime_authorization'
        AND rc.retired_at IS NULL
    ), '[]'::json),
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
      'activeAdvanceRules', COALESCE((
        SELECT json_agg(json_build_object(
          'kind', r.kind, 'templateCode', t.code, 'parameters', r.parameters,
          'targeting', r.targeting, 'ruleSetKind', rs.kind
        ) ORDER BY r.kind, t.code)
        FROM rule r
        JOIN rule_template t ON t.id = r.template_id
        JOIN rule_set rs ON rs.id = r.rule_set_id
        WHERE r.archived_at IS NULL AND rs.status = 'active'
          AND (r.kind ILIKE '%advance%' OR t.code ILIKE '%advance%')
      ), '[]'::json),
      'recordCounts', json_build_object(
        'advances', (SELECT count(*) FROM advance WHERE legal_entity_id = (SELECT id FROM legal_entity WHERE is_default)),
        'installments', (SELECT count(*) FROM advance_installment WHERE legal_entity_id = (SELECT id FROM legal_entity WHERE is_default)),
        'recoveries', (SELECT count(*) FROM advance_recovery WHERE legal_entity_id = (SELECT id FROM legal_entity WHERE is_default))
      )
    ),
    'payrollPeriodConfiguration', json_build_object(
      'accountingPeriodGrain', 'calendar month per department',
      'accountingPeriods', COALESCE((
        SELECT json_agg(to_jsonb(ap) ORDER BY ap.year_month, ap.department_id)
        FROM accounting_period ap
        WHERE ap.legal_entity_id = (SELECT id FROM legal_entity WHERE is_default)
      ), '[]'::json),
      'payCycles', COALESCE((
        SELECT json_agg(to_jsonb(pc) ORDER BY pc.period_start, pc.id)
        FROM pay_cycle pc
        WHERE pc.legal_entity_id = (SELECT id FROM legal_entity WHERE is_default)
      ), '[]'::json),
      'cycleParticipationCount', (SELECT count(*) FROM pay_cycle_participation),
      'notes', 'accounting_period closes per calendar month, while pay_cycle supports monthly and free_date windows'
    ),
    'rowCounts', json_build_object(
      'legalEntity', (SELECT count(*) FROM legal_entity),
      'client', (SELECT count(*) FROM client),
      'site', (SELECT count(*) FROM site),
      'holidayCalendar2026', (SELECT count(*) FROM holiday_calendar WHERE year = 2026),
      'taxBrackets', (SELECT count(*) FROM income_tax_bracket),
      'ssWageBounds', (SELECT count(*) FROM ss_wage_bound),
      'activeDailyWageRules', (SELECT count(*) FROM rule r JOIN rule_set rs ON rs.id = r.rule_set_id WHERE r.archived_at IS NULL AND rs.status = 'active'),
      'overtimeAuthorizationReasons', (SELECT count(*) FROM reason_code WHERE domain = 'overtime_authorization' AND retired_at IS NULL),
      'advanceRequestWindows', (SELECT count(*) FROM advance_request_window),
      'advances', (SELECT count(*) FROM advance),
      'advanceInstallments', (SELECT count(*) FROM advance_installment),
      'accountingPeriods', (SELECT count(*) FROM accounting_period),
      'payCycles', (SELECT count(*) FROM pay_cycle),
      'payCycleParticipations', (SELECT count(*) FROM pay_cycle_participation)
    )
  )::text
`, { name: 'shut0405-p0-readback', config })

const readback = JSON.parse(result.result.trim()) as {
  database: string
  migrationHead: number
  defaultLegalEntity: { id: string; is_default: boolean } | null
}
if (result.database !== expected || readback.database !== expected || readback.migrationHead <= 0 || !readback.defaultLegalEntity?.id) {
  throw new Error(`SHUT0405 p0 readback identity failed: ${JSON.stringify({ connected: result.database, readback })}`)
}

const output = path.join(config.runDir, 'system/p0-readback.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(readback, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`SHUT0405 P0 READBACK PASS database=${readback.database} migration=${readback.migrationHead}\n`)
