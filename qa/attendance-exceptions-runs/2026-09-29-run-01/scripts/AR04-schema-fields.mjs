import { publishReadonly } from './AR-lib.mjs'

const query = `SELECT table_name, string_agg(column_name, ', ' ORDER BY ordinal_position) cols
FROM information_schema.columns
WHERE table_schema='public'
  AND table_name IN ('employment_contract','attendance_record','day_classification','pattern_assignment','pattern','pattern_day','contract_allowance','payslip','payslip_line','settlement','payment_instruction','payment_file','payroll_run','accounting_period')
GROUP BY table_name ORDER BY table_name`
const result = publishReadonly('AR04-schema-fields', query)
console.log(result.result)
