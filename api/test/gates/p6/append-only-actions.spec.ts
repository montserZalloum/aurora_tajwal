import { describe, expect, it } from 'vitest'
import { seedUser } from '../../fixtures/p0/index.js'
import { seedChainFixture, seedApprovalActionFixture } from '../../fixtures/p6/index.js'
import { seedNotificationFixture } from '../../fixtures/p6/notifications.js'
import { appRolePool, ownerPool } from '../../setup.js'

/**
 * `append-only-actions.spec.ts` — gate.md §2 "Platform checks", `api/test/gates/p6/`:
 *
 *   > `UPDATE`/`DELETE` on `approval_action` and `approval_batch` as the application
 *   > role raise; `notification.read_at` is the only updatable column
 *
 * Sources: migration `0601_approval_chains.sql` (AD-3, "an action is evidence, never
 * updated" — the `REVOKE UPDATE, DELETE, TRUNCATE … GRANT SELECT, INSERT` block for
 * `approval_action`/`approval_batch`) and `0606_notifications.sql` (PD-456's
 * column-level `GRANT UPDATE (read_at)`, no table-wide UPDATE, no DELETE ever —
 * INV-10). CONVENTIONS §5: "invariant tests attempt the violation and assert it is
 * impossible" — every case below issues the write as the APPLICATION role
 * (`appRolePool()`, `api/test/setup.ts`) against a REAL row (never `id =
 * 'does-not-exist'`), the same pattern `invariants/inv-10.spec.ts` uses.
 *
 * `api/test/gates/p6/migration-shape.spec.ts` (P6-T01a) already asserts the grant
 * SHAPE (`has_table_privilege`/`has_column_privilege`) for these same three tables —
 * cited, not duplicated: this file is the gate-named row gate.md §34 asks for, and it
 * goes one step further than the privilege check by attempting a REAL write against a
 * REAL row and reading the row back unchanged. It does NOT duplicate
 * `migration-shape.spec.ts`'s delegation/realm or `attendance_record.status` cases —
 * those belong to that file.
 *
 * **This case is expected GREEN today** (say so, per the brief's own instruction):
 * the append-only grants are 0601's/0606's migration-time DDL, landed at `a1d4345`,
 * with no service or route standing between the app role and the table.
 */

const INSUFFICIENT_PRIVILEGE = '42501'

describe('gates/p6 · append-only-actions (AD-3, PD-456) — expected GREEN, the migration already enforces it', () => {
  it('approval_action: UPDATE and DELETE raise insufficient_privilege as the app role; the row survives unchanged', async () => {
    const actor = await seedUser({ realm: 'staff' })
    const action = await seedApprovalActionFixture({
      subjectKind: 'accounting_period',
      subjectRef: 'P6T02C-APPEND-ONLY-PERIOD',
      stationId: null,
      actorId: actor.id,
      decision: 'propose',
    })

    const pool = appRolePool()
    try {
      await expect(
        pool.query(`UPDATE approval_action SET note = 'tampered' WHERE id = $1`, [action.id]),
      ).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE })
      await expect(pool.query('DELETE FROM approval_action WHERE id = $1', [action.id])).rejects.toMatchObject({
        code: INSUFFICIENT_PRIVILEGE,
      })
    } finally {
      await pool.end()
    }

    const { rows } = await ownerPool().query<{ note: string | null; decision: string }>(
      'SELECT note, decision FROM approval_action WHERE id = $1',
      [action.id],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]?.note).toBeNull()
    expect(rows[0]?.decision).toBe('propose')
  })

  it('approval_batch: UPDATE and DELETE raise insufficient_privilege as the app role; the row survives unchanged', async () => {
    const actor = await seedUser({ realm: 'staff' })
    const chain = await seedChainFixture({ n: 8001, scopeRef: 'DEPT-P6T02C-AOA', clientApprovalEnabled: false })
    const station = chain.stations[0]!
    const batchId = 'P6T02C-APPEND-ONLY-BATCH-1'
    await ownerPool().query(
      `INSERT INTO approval_batch
         (id, station_id, actor_id, scope_ref, subject_count, excluded_flagged_count, filter, reason)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7::jsonb, $8)`,
      [batchId, station.id, actor.id, JSON.stringify({ department_id: 'DEPT-P6T02C-AOA' }), 3, 0, JSON.stringify({ exclude_flagged: true }), 'اعتماد جماعي — اختبار'],
    )

    const pool = appRolePool()
    try {
      await expect(
        pool.query(`UPDATE approval_batch SET reason = 'tampered' WHERE id = $1`, [batchId]),
      ).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE })
      await expect(pool.query('DELETE FROM approval_batch WHERE id = $1', [batchId])).rejects.toMatchObject({
        code: INSUFFICIENT_PRIVILEGE,
      })
    } finally {
      await pool.end()
    }

    const { rows } = await ownerPool().query<{ reason: string; subject_count: number }>(
      'SELECT reason, subject_count FROM approval_batch WHERE id = $1',
      [batchId],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]?.reason).toBe('اعتماد جماعي — اختبار')
    expect(Number(rows[0]?.subject_count)).toBe(3)
  })

  it('notification: read_at is the only column the app role may UPDATE; title_ar is refused; DELETE is refused', async () => {
    const recipient = await seedUser({ realm: 'staff' })
    const notification = await seedNotificationFixture({ recipientUserId: recipient.id, kind: 'batch_completed' })

    const pool = appRolePool()
    try {
      // The ALLOWED write: read_at.
      const readAt = await pool.query(
        `UPDATE notification SET read_at = now() WHERE id = $1 RETURNING read_at`,
        [notification.id],
      )
      expect(readAt.rowCount).toBe(1)
      expect(readAt.rows[0]?.read_at).not.toBeNull()

      // The REFUSED writes: any other column, and DELETE.
      await expect(
        pool.query(`UPDATE notification SET title_ar = 'مزوَّر' WHERE id = $1`, [notification.id]),
      ).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE })
      await expect(pool.query('DELETE FROM notification WHERE id = $1', [notification.id])).rejects.toMatchObject({
        code: INSUFFICIENT_PRIVILEGE,
      })
    } finally {
      await pool.end()
    }

    const { rows } = await ownerPool().query<{ title_ar: string; read_at: string | null }>(
      'SELECT title_ar, read_at FROM notification WHERE id = $1',
      [notification.id],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]?.title_ar).not.toBe('مزوَّر')
    expect(rows[0]?.read_at).not.toBeNull()
  })

  it('has no column-level UPDATE grant on notification.dedupe_key or .kind (the identity columns)', async () => {
    const pool = appRolePool()
    try {
      const { rows } = await pool.query<{ dedupe: boolean; kind: boolean; read_at: boolean }>(
        `SELECT has_column_privilege(current_user, 'notification', 'dedupe_key', 'UPDATE') AS dedupe,
                has_column_privilege(current_user, 'notification', 'kind', 'UPDATE') AS kind,
                has_column_privilege(current_user, 'notification', 'read_at', 'UPDATE') AS read_at`,
      )
      expect(rows[0]?.dedupe).toBe(false)
      expect(rows[0]?.kind).toBe(false)
      expect(rows[0]?.read_at).toBe(true)
    } finally {
      await pool.end()
    }
  })
})
