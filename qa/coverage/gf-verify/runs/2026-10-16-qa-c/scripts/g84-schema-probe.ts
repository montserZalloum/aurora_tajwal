import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const result = readonlyQuery(`
  SELECT table_name, column_name
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name IN ('payroll_run','payslip','payslip_line','leave_request','leave_balance')
  ORDER BY table_name, ordinal_position
`, { name: 'g84-payroll-schema-probe', config })
process.stdout.write(`${result.result}\n`)
