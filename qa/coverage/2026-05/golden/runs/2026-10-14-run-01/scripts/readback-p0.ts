import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const expected = 'tajwal_qa_gold05_202605'
if (config.expectedDb !== expected || config.apiPort !== 3630 || config.appPort !== 4803) {
  throw new Error('GOLD05 p0 readback requires the guarded working database and ports 3630/4803.')
}

const result = readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'migrationHead', (SELECT max(version) FROM schema_migration),
    'goldenTriangleMatches', json_build_object(
      'legalEntities', COALESCE((SELECT json_agg(to_jsonb(e)) FROM legal_entity e
        WHERE concat_ws(' ', to_jsonb(e)::text) ILIKE '%المثلث الذهبي%'
           OR concat_ws(' ', to_jsonb(e)::text) ILIKE '%golden triangle%'), '[]'::json),
      'clients', COALESCE((SELECT json_agg(to_jsonb(c)) FROM client c
        WHERE concat_ws(' ', to_jsonb(c)::text) ILIKE '%المثلث الذهبي%'
           OR concat_ws(' ', to_jsonb(c)::text) ILIKE '%golden triangle%'), '[]'::json),
      'sites', COALESCE((SELECT json_agg(to_jsonb(s)) FROM site s
        WHERE concat_ws(' ', to_jsonb(s)::text) ILIKE '%المثلث الذهبي%'
           OR concat_ws(' ', to_jsonb(s)::text) ILIKE '%golden triangle%'), '[]'::json)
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
      'leavePolicyRules', (SELECT count(*) FROM rule WHERE kind = 'leave_policy' AND archived_at IS NULL)
    )
  )::text
`, { name: 'gold05-p0-readback', config })

const readback = JSON.parse(result.result.trim()) as { database: string; migrationHead: number }
if (result.database !== expected || readback.database !== expected || readback.migrationHead <= 0) {
  throw new Error(`GOLD05 p0 readback identity failed: ${JSON.stringify({ connected: result.database, readback })}`)
}

const output = path.join(config.runDir, 'system/p0-readback.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(readback, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`GOLD05 P0 READBACK PASS database=${readback.database} migration=${readback.migrationHead}\n`)
