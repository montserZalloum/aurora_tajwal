import { a8 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1int/tools/e2e/actions/index.ts'
import { actor, config, read, save } from './lib.ts'

const fixture = read('RT2-a1-fixture', `SELECT json_build_object(
  'holiday', (SELECT json_build_object('date', h.date, 'confirmed', h.confirmed_at IS NOT NULL, 'active', h.archived_at IS NULL) FROM holiday h WHERE h.date=DATE '2026-06-17' AND h.archived_at IS NULL LIMIT 1),
  'client', (SELECT json_build_object('code',c.code,'name',c.name_ar,'recognised',chr.recognised,'billing_treatment',chr.billing_treatment) FROM holiday h JOIN client_holiday_recognition chr ON chr.holiday_id=h.id JOIN commercial_contract cc ON cc.id=chr.commercial_contract_id JOIN client c ON c.id=cc.client_id WHERE h.date=DATE '2026-06-17' AND c.code='CL-02' ORDER BY cc.valid_from DESC LIMIT 1)
)`)
if (!fixture.holiday?.confirmed || !fixture.client?.recognised) throw new Error('A1 requires a confirmed, CL-02-recognised 17 June holiday')
const s = await actor('U-152')
const out: Record<string,unknown> = {fixture, action:'A-8 unrecognise then re-recognise 17 June 2026 for CL-02 via UI'}
try {
  const listed = await a8.listHolidays(s.page, {year:2026}, {config})
  out.list = {year:listed.year,holiday:listed.rows.find((row:any)=>row.date==='17/06/2026')?.name}
  save('A1-trigger-progress',out)
  out.off = await a8.setClientRecognition(s.page, {holiday:'17/06/2026',client:fixture.client.name,recognised:false}, {config,evidence:'shot',evidenceKey:'A1-A8-unrecognised'})
  out.offState = read('RT2-a1-unrecognised', `SELECT json_build_object(
    'recognised',(SELECT chr.recognised FROM holiday h JOIN client_holiday_recognition chr ON chr.holiday_id=h.id JOIN commercial_contract cc ON cc.id=chr.commercial_contract_id JOIN client c ON c.id=cc.client_id WHERE h.date=DATE '2026-06-17' AND c.code='CL-02' ORDER BY cc.valid_from DESC LIMIT 1),
    'day',(SELECT row_to_json(x) FROM (SELECT c.rest_day_seconds,c.holiday_seconds,c.midnight_split_applied FROM day_classification c JOIN person p ON p.id=c.person_id WHERE p.name_ar LIKE '%QP1-E01%' AND c.entry_date=DATE '2026-06-17') x)
  )`)
  save('A1-trigger-progress',out)
  out.on = await a8.setClientRecognition(s.page, {holiday:'17/06/2026',client:fixture.client.name,recognised:true}, {config,evidence:'shot',evidenceKey:'A1-A8-recognised'})
  out.after = read('RT2-a1-reclassified', `SELECT json_build_object(
    'recognised',(SELECT chr.recognised FROM holiday h JOIN client_holiday_recognition chr ON chr.holiday_id=h.id JOIN commercial_contract cc ON cc.id=chr.commercial_contract_id JOIN client c ON c.id=cc.client_id WHERE h.date=DATE '2026-06-17' AND c.code='CL-02' ORDER BY cc.valid_from DESC LIMIT 1),
    'day',(SELECT row_to_json(x) FROM (SELECT c.entry_date,c.actual_seconds,c.basic_seconds,c.overtime_seconds,c.rest_day_seconds,c.holiday_seconds,c.midnight_split_applied,c.midnight_split_source FROM day_classification c JOIN person p ON p.id=c.person_id WHERE p.name_ar LIKE '%QP1-E01%' AND c.entry_date=DATE '2026-06-17') x),
    'items',(SELECT COALESCE(json_agg(row_to_json(x)),'[]'::json) FROM (SELECT q.id,q.kind,q.status,q.evidence FROM review_queue_item q JOIN person p ON p.id=q.person_id WHERE p.name_ar LIKE '%QP1-E01%' AND q.kind='midnight_ph_choice' AND q.subject_ref->>'attendance_record_id'=(SELECT ar.id FROM attendance_record ar JOIN person p ON p.id=ar.person_id WHERE p.name_ar LIKE '%QP1-E01%' AND ar.entry_date=DATE '2026-06-17')) x)
  )`)
  save('A1-trigger',out)
  console.log(JSON.stringify({offState:out.offState,after:out.after}))
} catch (error) {
  out.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  save('A1-trigger-progress',out)
  throw error
} finally { await s.close() }
