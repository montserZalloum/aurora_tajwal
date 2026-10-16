import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gfvb_rules') throw new Error('T-2 readback requires the isolated rules clone.')
const sheetId = '01M51RVJPS6MCM6MCNBCR6S2HJ'
const raw = readonlyQuery(`SELECT json_build_object(
  'database', current_database(),
  'sheet', (SELECT json_build_object('id', ds.id, 'date', ds.sheet_date::text, 'legacyStatus', ds.status,
    'instanceState', ai.state, 'completedAt', ai.completed_at::text,
    'actions', (SELECT coalesce(json_agg(json_build_object('actor', ua.login, 'decision', aa.decision,
      'station', ast.station_kind, 'groupId', aa.group_id, 'carried', aa.carried, 'at', aa.at::text)
      ORDER BY aa.at), '[]'::json)
      FROM approval_action aa JOIN user_account ua ON ua.id = aa.actor_id
      LEFT JOIN approval_station ast ON ast.id = aa.station_id WHERE aa.instance_id = ai.id),
    'steps', (SELECT coalesce(json_agg(json_build_object('ordinal', ais.ordinal, 'station', ast.station_kind,
      'enteredBy', entered.login, 'popped', ais.popped_at IS NOT NULL, 'poppedBy', popped.login)
      ORDER BY ais.ordinal), '[]'::json)
      FROM approval_instance_step ais JOIN approval_station ast ON ast.id = ais.station_id
      LEFT JOIN approval_action entered_action ON entered_action.id = ais.entered_by_action_id
      LEFT JOIN user_account entered ON entered.id = entered_action.actor_id
      LEFT JOIN approval_action popped_action ON popped_action.id = ais.popped_by_action_id
      LEFT JOIN user_account popped ON popped.id = popped_action.actor_id
      WHERE ais.instance_id = ai.id))
    FROM daily_sheet ds JOIN approval_instance ai ON ai.daily_sheet_id = ds.id
    WHERE ds.id = '${sheetId}' ORDER BY ai.cycle DESC LIMIT 1),
  'attendance', (SELECT coalesce(json_agg(json_build_object('jobAlias', p.master_job_number,
    'recordId', ar.id, 'contractId', ar.employment_contract_id, 'departmentId', ar.department_id,
    'payableSeconds', ar.payable_seconds, 'voided', ar.voided_by_reattribution,
    'workflow', ada.structural_reason, 'instanceState', ada.instance_state,
    'dayClassification', (SELECT json_build_object('source', dc.classification_source,
      'actualSeconds', dc.actual_seconds, 'basicSeconds', dc.basic_seconds, 'holidaySeconds', dc.holiday_seconds)
      FROM day_classification dc WHERE dc.attendance_record_id = ar.id),
    'billingClassification', (SELECT json_build_object('source', bc.source_code,
      'actualSeconds', bc.actual_seconds, 'regularSeconds', bc.regular_seconds, 'holidaySeconds', bc.overtime_holiday_seconds)
      FROM billing_classification bc WHERE bc.attendance_record_id = ar.id AND bc.superseded_at IS NULL))
    ORDER BY p.master_job_number), '[]'::json)
    FROM attendance_record ar JOIN person p ON p.id = ar.person_id
    LEFT JOIN attendance_day_approval ada ON ada.attendance_record_id = ar.id
    WHERE ar.department_id = (SELECT department_id FROM daily_sheet WHERE id = '${sheetId}')
      AND ar.entry_date = DATE '2026-05-08' AND NOT ar.voided_by_reattribution)
)::text`, { name: 'g40-t2-final-verified-readback', config }).result.trim()
const value = JSON.parse(raw || 'null') as Record<string, unknown>
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/g40-t2-may08-approval-chain-verified.json'), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`T-2 final readback ${JSON.stringify({ database: config.expectedDb, sheet: value.sheet, attendance: value.attendance })}\n`)
