import { appendJourney, privateReadonly, writeData } from './AR-lib.mjs'
const rows = privateReadonly(`SELECT column_name||'|'||data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='leave_request' ORDER BY ordinal_position`).trim()
writeData('AR176-leave-request-columns.txt', rows + (rows ? '\n' : ''))
appendJourney('AR176','read-only SQL','QA read-only','tajwal_qa_amend_rt01','Inspect the leave-request columns needed for a read-only post-boundary check.','Read only; no leave requests created or changed.','Column list captured for the clone.','data/AR176-leave-request-columns.txt','PASS')
console.log(rows)
