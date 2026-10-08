import { readFile } from 'node:fs/promises'
import { parseBioTimeWorkbook } from '../../../../api/src/operations/attendance/ingestion/biotime-export-xlsx.reader.js'

const path = new URL('../files/wadi-nour-september-2026-biotime.xlsx', import.meta.url)
const parsed = parseBioTimeWorkbook(await readFile(path))
const rows = parsed.result.rows
console.log(JSON.stringify({
  physical_rows: parsed.physical_rows,
  batch_error: parsed.batch_error,
  row_count: rows.length,
  check_in_count: rows.filter((row) => row.punch_state === 'check_in').length,
  check_out_count: rows.filter((row) => row.punch_state === 'check_out').length,
  serials: [...new Set(rows.map((row) => row.device_serial))],
  badges: [...new Set(rows.map((row) => row.raw_badge))],
  first: rows[0] && { at: rows[0].punched_at_local, state: rows[0].punch_state },
  last: rows.at(-1) && { at: rows.at(-1)!.punched_at_local, state: rows.at(-1)!.punch_state },
  warning_codes: parsed.result.warnings.map((warning) => warning.code),
}, null, 2))
