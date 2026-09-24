import pg from 'pg'
import { ulid } from 'ulid'

/**
 * PD-CLASSCOV rollout backfill. Finds unclassified attendance records in periods that
 * are not closed (or have no matching accounting period), then plans one request per
 * attendance-record department/contract × month. It is dry-run by default; pass `--apply`
 * to write. The connection is intentionally explicit so a casual invocation cannot fall
 * through to the shared developer database.
 *
 * Run from the worktree root with `DATABASE_URL=<lane database> pnpm -C api exec tsx
 * db/scripts/enqueue-classification-gaps.ts [--apply]`.
 */

type GapGroup = {
  legal_entity_id: string
  scope_kind: 'department' | 'contract'
  scope_ref: string
  period: string
  missing_records: number
}

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) throw new Error('enqueue-classification-gaps requires an explicit DATABASE_URL')

const apply = process.argv.includes('--apply')
const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 })

try {
  const { rows } = await pool.query<GapGroup>(
    `SELECT ar.legal_entity_id,
            CASE WHEN ar.department_id IS NULL THEN 'contract' ELSE 'department' END AS scope_kind,
            COALESCE(ar.department_id, ar.employment_contract_id) AS scope_ref,
            to_char(ar.entry_date, 'YYYY-MM') AS period,
            count(*)::int AS missing_records
       FROM attendance_record ar
       JOIN employment_contract ec
         ON ec.id = ar.employment_contract_id AND ec.legal_entity_id = ar.legal_entity_id
       LEFT JOIN day_classification dc
         ON dc.attendance_record_id = ar.id AND dc.legal_entity_id = ar.legal_entity_id
      WHERE dc.id IS NULL
        AND NOT EXISTS (
          SELECT 1
            FROM accounting_period ap
           WHERE ap.legal_entity_id = ar.legal_entity_id
             AND ap.department_id = COALESCE(ar.department_id, ec.department_id)
             AND ap.year_month = to_char(ar.entry_date, 'YYYY-MM')
             AND ap.status = 'closed'
        )
      GROUP BY ar.legal_entity_id,
               CASE WHEN ar.department_id IS NULL THEN 'contract' ELSE 'department' END,
               COALESCE(ar.department_id, ar.employment_contract_id),
               to_char(ar.entry_date, 'YYYY-MM')
      ORDER BY ar.legal_entity_id, period, scope_kind, scope_ref`,
  )

  console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', request_count: rows.length, requests: rows }, null, 2))
  if (!apply) process.exitCode = 0
  else {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      for (const row of rows) {
        const lockKey = JSON.stringify([row.legal_entity_id, row.scope_kind, row.scope_ref, row.period])
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [lockKey])
        await client.query(
          `INSERT INTO classification_request
             (id, legal_entity_id, scope_kind, scope_ref, period, source_kind, source_refs)
           VALUES ($1, $2, $3, $4, $5, 'backfill', '{}')
           ON CONFLICT (legal_entity_id, scope_kind, scope_ref, period)
             WHERE status = 'pending'
           DO NOTHING`,
          [ulid(), row.legal_entity_id, row.scope_kind, row.scope_ref, row.period],
        )
      }
      await client.query('COMMIT')
      console.log(`enqueued ${rows.length} classification scope/month request(s)`)
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  }
} finally {
  await pool.end()
}
