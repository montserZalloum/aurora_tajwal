import type { NotificationRow, NotificationsQuery, NotificationsResponse } from '@tajwal/contracts'
import type { NotificationService } from '../index.js'
import { appPool } from '../../../platform/db/pool.js'

/**
 * P6-T08 — N-1's read/mark-read surface (spec §4, §2.11).
 *
 * `list`'s TWO SUMMARY NUMBERS read differently on purpose, and M10 case 4 pins the
 * difference: after every one of U's rows has been marked read, `GET /notifications
 * ?unread=true` still reports `total_row_count >= 2` while `unread_count` is `0`.
 *
 *   `unread_count` — "over the WHOLE set, never the page" (`notificationsResponseSchema`'s
 *                    own doc comment, INV-9): the recipient's unread count, full stop —
 *                    ignoring BOTH `kind` and `unread` query filters. It is the status
 *                    bar's bell number and must answer the same question whatever the
 *                    caller is currently filtering the LIST by.
 *   `total_row_count` — the recipient's row count under the `kind` filter (when given),
 *                    but — like `unread_count` — NEVER narrowed by the `unread` toggle.
 *                    `unread`/`read` is a VIEW of an unchanged list, not a smaller list:
 *                    narrowing the total by it would make the badge disagree with itself
 *                    the instant a session reads everything and re-opens the "unread
 *                    only" tab. `rows` alone applies `unread`, because that is the actual
 *                    page being rendered.
 */

type NotificationDbRow = {
  id: string
  legal_entity_id: string
  recipient_user_id: string
  kind: NotificationRow['kind']
  severity: NotificationRow['severity']
  title_ar: string
  body_ar: string
  entity_type: string | null
  entity_id: string | null
  link: string | null
  created_at: Date
  read_at: Date | null
  dedupe_key: string
  source_ref: Record<string, unknown> | null
}

function toRow(row: NotificationDbRow): NotificationRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    recipient_user_id: row.recipient_user_id,
    kind: row.kind,
    severity: row.severity,
    title_ar: row.title_ar,
    body_ar: row.body_ar,
    entity_type: row.entity_type,
    entity_id: row.entity_id,
    link: row.link,
    created_at: row.created_at.toISOString(),
    read_at: row.read_at ? row.read_at.toISOString() : null,
    dedupe_key: row.dedupe_key,
    source_ref: row.source_ref,
  }
}

export class PgNotificationService implements NotificationService {
  async list(query: NotificationsQuery, recipientUserId: string): Promise<NotificationsResponse> {
    const pool = appPool()
    {
      const baseConditions = ['recipient_user_id = $1']
      const baseParams: unknown[] = [recipientUserId]
      if (query.kind !== undefined) {
        baseParams.push(query.kind)
        baseConditions.push('kind = $' + baseParams.length)
      }
      const baseWhere = baseConditions.join(' AND ')
      const filteredWhere = query.unread === undefined
        ? ''
        : query.unread
          ? 'WHERE read_at IS NULL'
          : 'WHERE read_at IS NOT NULL'
      const limitParam = baseParams.length + 1
      const offsetParam = baseParams.length + 2
      const sql = [
        'WITH base AS MATERIALIZED (',
        '  SELECT id, legal_entity_id, recipient_user_id, kind, severity, title_ar, body_ar,',
        '         entity_type, entity_id, link, created_at, read_at, dedupe_key, source_ref',
        '    FROM notification',
        '   WHERE ' + baseWhere,
        '),',
        'filtered AS MATERIALIZED (',
        '  SELECT * FROM base',
        '  ' + filteredWhere,
        '),',
        'aggregate AS (',
        '  SELECT (SELECT count(*)::int FROM base) AS total_row_count,',
        '         (SELECT count(*)::int FROM notification WHERE recipient_user_id = $1 AND read_at IS NULL) AS unread_count',
        '),',
        'page AS (',
        '  SELECT filtered.*, TRUE AS __paged_list_row_present',
        '    FROM filtered',
        '   ORDER BY created_at DESC, id DESC',
        '   LIMIT $' + limitParam + ' OFFSET $' + offsetParam,
        ')',
        'SELECT page.*, aggregate.total_row_count, aggregate.unread_count',
        '  FROM aggregate',
        '  LEFT JOIN page ON true',
        ' ORDER BY page.created_at DESC, page.id DESC',
      ].join('\n')
      const { rows } = await pool.query<Record<string, unknown>>(
        sql,
        [...baseParams, query.limit, (query.page - 1) * query.limit],
      )
      const aggregate = rows[0] ?? {}
      return {
        rows: rows
          .filter((row) => row.__paged_list_row_present === true)
          .map((row) => toRow(row as unknown as NotificationDbRow)),
        total_row_count: Number(aggregate.total_row_count ?? 0),
        totals: { unread_count: Number(aggregate.unread_count ?? 0) },
      }
    }





 }

 async markRead(id: string, recipientUserId: string): Promise<void> {
    // `read_at` is the only column the app role may UPDATE (PD-456, 0606's column-level
    // GRANT). No `read_at IS NULL` guard: re-marking an already-read notification is
    // idempotent, never a 404 — the recipient predicate below is the ONLY thing that 404s.
    const { rowCount } = await appPool().query(
      `UPDATE notification SET read_at = now() WHERE id = $1 AND recipient_user_id = $2`,
      [id, recipientUserId],
    )
    if (rowCount === 0) {
      throw new Error(`notification ${id} does not exist for this recipient`)
    }
  }

  async markAllRead(recipientUserId: string): Promise<void> {
    await appPool().query(
      `UPDATE notification SET read_at = now() WHERE recipient_user_id = $1 AND read_at IS NULL`,
      [recipientUserId],
    )
  }
}
