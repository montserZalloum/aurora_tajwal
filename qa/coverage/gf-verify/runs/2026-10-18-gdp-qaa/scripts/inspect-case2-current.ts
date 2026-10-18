import { config, personFor, readSql, saveData, scopeFor } from './gdpa-helpers.js'

const alias = 'D13'
const person = personFor(alias)
const scope = scopeFor(alias)
const query = readSql('case2-current-state', `
  SELECT json_build_object('alias','${alias}',
    'requests',COALESCE((SELECT json_agg(json_build_object('from',lr.from_date::text,'to',lr.to_date::text,'status',lr.status,'leaveType',lt.name_ar))
      FROM leave_request lr JOIN leave_type lt ON lt.id=lr.leave_type_id
      WHERE lr.person_id=p.id AND lr.from_date<=DATE '2026-05-07' AND lr.to_date>=DATE '2026-05-03'),'[]'::json),
    'attendance',COALESCE((SELECT json_agg(json_build_object('date',ar.entry_date::text,'hours',ar.payable_seconds/3600.0,'source',ar.source_flag,'voided',ar.voided_by_reattribution))
      FROM attendance_record ar WHERE ar.person_id=p.id AND ar.employment_contract_id='${scope.contractId}'
        AND ar.entry_date BETWEEN DATE '2026-05-03' AND DATE '2026-05-04' AND NOT ar.voided_by_reattribution),'[]'::json),
    'conflicts',COALESCE((SELECT json_agg(json_build_object('date',qi.subject_ref->>'entry_date','status',qi.status,'resolved',qi.resolved_at IS NOT NULL))
      FROM review_queue_item qi WHERE qi.kind='sick_leave_attendance_conflict' AND qi.person_id=p.id
        AND qi.subject_ref->>'entry_date' IN ('2026-05-03','2026-05-04')),'[]'::json))::text
  FROM person p WHERE p.id='${person.personId}'`)
const state = JSON.parse(query.result.trim())
saveData('case2-current-state', { ...state, sqlEvidence: query.path })
process.stdout.write(`${JSON.stringify(state)}\n`)
