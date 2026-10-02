import { writeFileSync } from 'node:fs'
import { executePsql } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/db.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('P-12 readback refuses a non-R03 database.')
const sql = `BEGIN READ ONLY;
SELECT COALESCE(json_agg(json_build_object(
  'alias', CASE WHEN p.name_ar LIKE '%QA-E01%' THEN 'QA-E01' ELSE 'other' END,
  'period', st.period_ref,
  'settlementStatus', st.status,
  'gross', st.gross::text,
  'deductions', st.deductions::text,
  'net', st.net::text,
  'netPayable', st.net_payable::text,
  'channel', pi.channel,
  'instructionStatus', pi.status,
  'instructionAmount', pi.amount::text,
  'syntheticCashCoordinates', (pi.channel_data->>'voucher_no') LIKE 'SYNTHETIC-%' AND (pi.channel_data->>'signature_key') LIKE 'SYNTHETIC-%',
  'held', pi.held_at IS NOT NULL,
  'released', pi.released_at IS NOT NULL,
  'fileLinkedAfterVoid', pi.payment_file_id IS NOT NULL
) ORDER BY st.settled_at), '[]'::json)::text
FROM settlement st
JOIN person p ON p.id=st.person_id
JOIN payment_instruction pi ON pi.settlement_id=st.id
WHERE st.period_ref='2026-07' AND p.name_ar LIKE '%QA-E01%';
COMMIT;`
const rows = JSON.parse(executePsql(config, sql, { applicationName: 'run03-p12-readback' })) as Array<Record<string, unknown>>
const result = { database: config.expectedDb, readOnlySql: true, period: '2026-07', settlements: rows }
writeFileSync(`${runDir}/data/c-p12-settlement.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
