import { writeFileSync } from 'node:fs'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b2') throw new Error('Inventory refuses a non-b2 database.')

const sheets = readonlyQuery(`
  SELECT jsonb_pretty(jsonb_build_object(
    'client', 'CL-02',
    'byMonth', (SELECT coalesce(jsonb_agg(jsonb_build_object('month', month, 'status', status, 'count', count) ORDER BY month, status), '[]'::jsonb)
      FROM (SELECT to_char(ds.sheet_date, 'YYYY-MM') AS month, ds.status, count(*)::int AS count
        FROM daily_sheet ds JOIN department d ON d.id=ds.department_id JOIN site s ON s.id=d.site_id
        JOIN client c ON c.id=s.client_id WHERE c.name_ar='شركة مناجم الفوسفات الأردنية'
        GROUP BY 1,2) x),
    'instances', (SELECT coalesce(jsonb_agg(jsonb_build_object('month', month, 'state', state, 'lastStationKind', last_kind, 'count', count) ORDER BY month, state, last_kind), '[]'::jsonb)
      FROM (SELECT to_char(ds.sheet_date, 'YYYY-MM') AS month, ai.state,
          (SELECT ast.station_kind FROM approval_instance_step ais JOIN approval_station ast ON ast.id=ais.station_id
            WHERE ais.instance_id=ai.id AND ais.popped_at IS NULL ORDER BY ais.ordinal DESC LIMIT 1) AS last_kind,
          count(*)::int AS count
        FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id JOIN department d ON d.id=ds.department_id
        JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
        WHERE c.name_ar='شركة مناجم الفوسفات الأردنية'
        GROUP BY 1,2,ai.id) x),
    'attendanceDays', (SELECT jsonb_build_object('min', min(day), 'max', max(day), 'dayCount', count(*))
      FROM (SELECT DISTINCT ar.entry_date AS day FROM attendance_record ar JOIN department d ON d.id=ar.department_id
        JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
        WHERE c.name_ar='شركة مناجم الفوسفات الأردنية') x),
    'julyDepartments', (SELECT coalesce(jsonb_agg(jsonb_build_object('department', department, 'days', days, 'statuses', statuses) ORDER BY department), '[]'::jsonb)
      FROM (SELECT d.name_ar AS department, count(*)::int AS days,
          jsonb_object_agg(status, n) AS statuses
        FROM (SELECT d.name_ar, ds.status, count(*)::int AS n FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
          JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
          WHERE c.name_ar='شركة مناجم الفوسفات الأردنية' AND ds.sheet_date >= DATE '2026-07-01' AND ds.sheet_date < DATE '2026-08-01'
          GROUP BY d.name_ar, ds.status) q JOIN department d ON d.name_ar=q.name_ar
        GROUP BY d.name_ar) x)
  ))::text AS report
`, { name: 'gx-b2-sheet-inventory', config })

const chains = readonlyQuery(`
  SELECT jsonb_pretty(coalesce(jsonb_agg(jsonb_build_object(
    'validFrom', to_char(ac.valid_from, 'YYYY-MM-DD'), 'validTo', to_char(ac.valid_to, 'YYYY-MM-DD'),
    'status', CASE WHEN ac.valid_from <= CURRENT_DATE AND (ac.valid_to IS NULL OR ac.valid_to >= CURRENT_DATE) THEN 'current' ELSE 'dated' END,
    'stations', (SELECT jsonb_agg(jsonb_build_object('role', r.code, 'kind', ast.station_kind, 'required', ast.required, 'sequence', ast.sequence) ORDER BY ast.sequence)
      FROM approval_station ast JOIN role r ON r.id=ast.role_id WHERE ast.chain_id=ac.id)
  ) ORDER BY ac.valid_from, ac.id), '[]'::jsonb))::text AS report
  FROM approval_chain ac WHERE ac.scope_kind='client'
    AND ac.scope_ref=(SELECT id FROM client WHERE name_ar='شركة مناجم الفوسفات الأردنية')
`, { name: 'gx-b2-phosphate-chain-inventory', config })

const roleCandidates = readonlyQuery(`
  SELECT jsonb_pretty(coalesce(jsonb_agg(jsonb_build_object(
    'login', ua.login, 'role', r.code, 'permission', p.code,
    'grantActive', ur.withdrawn_at IS NULL
  ) ORDER BY ua.login, r.code), '[]'::jsonb))::text AS report
  FROM user_account ua JOIN user_role ur ON ur.user_account_id=ua.id
  JOIN role r ON r.id=ur.role_id JOIN role_permission rp ON rp.role_id=r.id
  JOIN permission p ON p.id=rp.permission_id
  WHERE ua.login IN ('U-104','U-112','U-121','U-133','U-140','U-152')
    AND ua.status='active' AND ur.valid_from <= CURRENT_DATE
    AND (ur.valid_to IS NULL OR ur.valid_to >= CURRENT_DATE)
    AND p.code IN ('org.department.create','workflow.approval_chain.update','attendance.attendance_record.manage')
`, { name: 'gx-b2-actor-permission-inventory', config })

const c01OpenDays = readonlyQuery(`
  SELECT coalesce(jsonb_agg(jsonb_build_object('date', date, 'rows', attendance_rows) ORDER BY date), '[]'::jsonb)::text AS report
  FROM (
    SELECT ds.sheet_date AS date,
      (SELECT count(*)::int FROM attendance_record ar WHERE ar.department_id=ds.department_id AND ar.entry_date=ds.sheet_date AND NOT ar.voided_by_reattribution) AS attendance_rows
    FROM daily_sheet ds JOIN department d ON d.id=ds.department_id JOIN site s ON s.id=d.site_id
    JOIN client c ON c.id=s.client_id
    WHERE c.name_ar='شركة مصانع الإسمنت — سمنترا' AND s.name_ar='سمنترا' AND d.name_ar='الصيانة الكهربائية'
      AND daterange(d.opened_on,d.closed_on,'[)') @> DATE '2026-08-06'
      AND ds.sheet_date >= DATE '2026-08-06' AND ds.sheet_date < DATE '2026-09-01'
      AND ds.status='open' AND ds.supervisor_signed_at IS NULL
    ORDER BY ds.sheet_date LIMIT 8
  ) x
`, { name: 'gx-b2-c01-open-days', config })

const output = {
  sheets: JSON.parse(sheets.result) as unknown,
  chains: JSON.parse(chains.result) as unknown,
  roleCandidates: JSON.parse(roleCandidates.result) as unknown,
  c01OpenDays: JSON.parse(c01OpenDays.result) as unknown,
}
writeFileSync(`${config.runDir}/data/gx-b2-inventory.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
