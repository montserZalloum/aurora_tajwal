import { describe, expect, it } from 'vitest'
import { classificationRunRowSchema } from '@tajwal/contracts'
import { ownerPool } from '../../setup.js'

/**
 * Phase 4, P4-FIX-05 — `classification_run.locked_skipped` reached the database.
 *
 * spec §2.9 (Period lock) and §4 (the run summary) both require a completed run to report
 * the contract-days it skipped because `PeriodLock.isLocked(contract, entry_date)` held. 0402
 * created `classification_run` without the column and `packages/contracts` mirrored that, so
 * neither the DDL nor `classificationRunRowSchema` could carry the fact T09 will persist and
 * T10 will publish.
 *
 * 0402 is immutable after merge (the runner re-verifies applied checksums), so the correction
 * is the forward migration `0404`: `INTEGER NOT NULL DEFAULT 0` with the named CHECK
 * `classification_run_locked_skipped_nonnegative`. This file asserts the installed column's
 * shape, its default, the named CHECK, the write refusal, and that a real row reads back and
 * parses through the strict row contract — a migration nothing reads cannot be caught by
 * review, and a column nothing asserts can drift.
 *
 * Runner/controller/SSE behaviour is out of scope (T09/T10); nothing here drives the runner.
 */

async function seedRun(id: string, lockedSkipped?: number): Promise<void> {
  await ownerPool().query(
    `INSERT INTO rule_set (id, legal_entity_id, name, kind, status, version, created_by)
     VALUES ('RS-P4-FIX05', default_legal_entity_id(), 'p4 fix-05 world', 'system', 'draft', 1,
             'fixture')
     ON CONFLICT (id) DO NOTHING`,
  )
  const withCounter = lockedSkipped !== undefined
  await ownerPool().query(
    `INSERT INTO classification_run
       (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, status, rule_set_id
        ${withCounter ? ', locked_skipped' : ''})
     VALUES ($1, default_legal_entity_id(), 'department', 'DEP-P4-FIX05', '2026-05',
             'manual', 'running', 'RS-P4-FIX05'${withCounter ? ', $2' : ''})`,
    withCounter ? [id, lockedSkipped] : [id],
  )
}

describe('P4-FIX-05 · classification_run.locked_skipped column', () => {
  it('is applied as 0404, not merely committed', async () => {
    const { rows } = await ownerPool().query<{ version: string; name: string }>(
      `SELECT version, name FROM schema_migration WHERE version = '0404'`,
    )
    expect(rows, '0404 must be applied to the test database').toHaveLength(1)
    expect(rows[0]?.name).toBe('0404_classification_run_locked_skipped')
  })

  it('is INTEGER NOT NULL DEFAULT 0', async () => {
    const { rows } = await ownerPool().query<{
      data_type: string
      is_nullable: string
      column_default: string | null
    }>(
      `SELECT data_type, is_nullable, column_default
         FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'classification_run'
          AND column_name = 'locked_skipped'`,
    )
    expect(rows, 'the column exists on classification_run').toHaveLength(1)
    expect(rows[0]?.data_type).toBe('integer')
    expect(rows[0]?.is_nullable).toBe('NO')
    expect(rows[0]?.column_default).toBe('0')
  })

  it('carries the named non-negative CHECK', async () => {
    const { rows } = await ownerPool().query<{ contype: string; definition: string }>(
      `SELECT contype, pg_get_constraintdef(oid) AS definition
         FROM pg_constraint
        WHERE conrelid = 'classification_run'::regclass
          AND conname = 'classification_run_locked_skipped_nonnegative'`,
    )
    expect(rows, 'the named CHECK is installed').toHaveLength(1)
    expect(rows[0]?.contype).toBe('c')
    expect(rows[0]?.definition).toContain('locked_skipped >= 0')
  })

  it('defaults a run that does not state the counter to 0', async () => {
    await seedRun('CRUN-P4-FIX05-DEFAULT')
    const { rows } = await ownerPool().query<{ locked_skipped: number }>(
      `SELECT locked_skipped FROM classification_run WHERE id = 'CRUN-P4-FIX05-DEFAULT'`,
    )
    expect(rows[0]?.locked_skipped).toBe(0)
  })

  it('refuses an explicit NULL — NOT NULL is enforced, not merely declared', async () => {
    await ownerPool().query(
      `INSERT INTO rule_set (id, legal_entity_id, name, kind, status, version, created_by)
       VALUES ('RS-P4-FIX05', default_legal_entity_id(), 'p4 fix-05 world', 'system', 'draft', 1,
               'fixture')
       ON CONFLICT (id) DO NOTHING`,
    )
    await expect(
      ownerPool().query(
        `INSERT INTO classification_run
           (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, status, rule_set_id,
            locked_skipped)
         VALUES ('CRUN-P4-FIX05-NULL', default_legal_entity_id(), 'department', 'DEP-P4-FIX05',
                 '2026-05', 'manual', 'running', 'RS-P4-FIX05', NULL)`,
      ),
    ).rejects.toMatchObject({ code: '23502' })
  })

  it('refuses a negative write through the named CHECK', async () => {
    await seedRun('CRUN-P4-FIX05-OK')
    await expect(seedRun('CRUN-P4-FIX05-NEG', -1)).rejects.toMatchObject({
      code: '23514',
      constraint: 'classification_run_locked_skipped_nonnegative',
    })
  })

  it('reads and parses a real row through the strict row contract', async () => {
    await seedRun('CRUN-P4-FIX05-READ', 7)
    const { rows } = await ownerPool().query<{
      id: string
      legal_entity_id: string
      scope_kind: string
      scope_ref: string
      period: string
      trigger_kind: string
      triggered_by: string | null
      started_at: Date
      finished_at: Date | null
      status: string
      rule_set_id: string
      record_count: number
      changed_count: number
      unchanged_count: number
      halted_count: number
      halts: unknown[]
      queue_items_opened: number
      queue_items_closed: number
      locked_skipped: number
      client_final_skipped: number
    }>(
      `SELECT id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, triggered_by,
              started_at, finished_at, status, rule_set_id, record_count, changed_count,
              unchanged_count, halted_count, halts, queue_items_opened, queue_items_closed,
              locked_skipped, client_final_skipped
         FROM classification_run WHERE id = 'CRUN-P4-FIX05-READ'`,
    )
    const row = rows[0]!
    const parsed = classificationRunRowSchema.parse({
      id: row.id,
      classification_request_id: null,
      legal_entity_id: row.legal_entity_id,
      scope_kind: row.scope_kind,
      scope_ref: row.scope_ref,
      period: row.period,
      trigger_kind: row.trigger_kind,
      triggered_by: row.triggered_by,
      started_at: row.started_at.toISOString(),
      finished_at: row.finished_at ? row.finished_at.toISOString() : null,
      status: row.status,
      rule_set_id: row.rule_set_id,
      error: null,
      record_count: row.record_count,
      changed_count: row.changed_count,
      unchanged_count: row.unchanged_count,
      halted_count: row.halted_count,
      halts: row.halts,
      queue_items_opened: row.queue_items_opened,
      queue_items_closed: row.queue_items_closed,
      locked_skipped: row.locked_skipped,
      client_final_skipped: row.client_final_skipped,
    })
    expect(parsed.locked_skipped, 'the stored counter survives the read contract').toBe(7)
    expect(parsed.client_final_skipped).toBe(0)
  })
})
