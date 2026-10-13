import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2b') throw new Error('Invoice readback requires guarded r2b.')
const issue = JSON.parse(await (await import('node:fs/promises')).readFile(path.join(config.runDir, 'data/invoice-issue-r2b.json'), 'utf8')) as { response?: { invoice?: { id?: string } } }
const invoiceId = String(issue.response?.invoice?.id ?? '')
if (!invoiceId) throw new Error('B-2 issue response did not contain an invoice id.')
const record = JSON.parse(readonlyQuery(`
  SELECT json_build_object(
    'invoice', json_build_object(
      'id', i.id, 'number', i.number, 'status', i.status, 'period', trim(i.period::text),
      'issued_at', i.issued_at, 'issued_by', i.issued_by, 'client_id', i.client_id,
      'commercial_contract_id', i.commercial_contract_id, 'work_package_id', i.work_package_id,
      'subtotal_labor', i.subtotal_labor::text, 'tax_rate', i.tax_rate::text,
      'tax', i.tax::text, 'currency', i.currency, 'grand_total', i.grand_total::text,
      'line_row_count', i.line_row_count
    ),
    'class_totals', COALESCE((
      SELECT json_agg(json_build_object(
        'hour_class', grouped.hour_class,
        'quantity_seconds', grouped.quantity_seconds,
        'quantity_hours', (grouped.quantity_seconds / 3600.0)::numeric(18,4)::text,
        'source_line_count', grouped.source_line_count,
        'invoice_line_count', grouped.invoice_line_count,
        'line_ids', grouped.line_ids
      ) ORDER BY grouped.hour_class)
        FROM (
          SELECT il.hour_class, sum(il.quantity_seconds)::bigint AS quantity_seconds,
                 sum(il.source_line_count)::integer AS source_line_count,
                 count(*)::integer AS invoice_line_count,
                 json_agg(il.id ORDER BY il.sort_order) AS line_ids
            FROM invoice_line il WHERE il.invoice_id=i.id AND il.voided_at IS NULL
           GROUP BY il.hour_class
        ) grouped
    ), '[]'::json),
    'invoice_line_count', (SELECT count(*)::integer FROM invoice_line il WHERE il.invoice_id=i.id AND il.voided_at IS NULL)
  )::text
    FROM invoice i WHERE i.id='${invoiceId}'
`, { name: 'amco-r2b-issued-invoice-readback', config }).result.trim()) as Record<string, any>
if (record.invoice?.status !== 'issued') throw new Error(`Readback did not confirm issued invoice: ${JSON.stringify(record.invoice)}`)
const output = {
  database: config.expectedDb,
  period: '2026-07',
  source: 'B-2 invoice issue response corroborated by read-only SQL from invoice and invoice_line',
  ...record,
}
const target = path.join(config.runDir, 'system', 'invoice.json')
mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 })
writeFileSync(target, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
