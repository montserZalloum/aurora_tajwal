import { readFile } from 'node:fs/promises'
import { ulid } from 'ulid'
import { describe, expect, it } from 'vitest'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedImportBatchFixture, seedPunchEventsFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'

const DAY = '2026-09-23'

describe('0750 manual attendance source migration', () => {
  it('rewrites a historical one-event manual_pair before the new pairing checks and installs the source/actor constraints', async () => {
    const migration = await readFile(new URL('../../../db/migrations/0750_manual_attendance_sources.sql', import.meta.url), 'utf8')
    const rewriteAt = migration.indexOf("UPDATE punch_pair\n   SET pairing_method = 'manual_completion'")
    const checkAt = migration.indexOf('ADD CONSTRAINT punch_pair_manual_pair_has_both_events')
    expect(rewriteAt, '0750 must contain the one-sided historical row rewrite').toBeGreaterThanOrEqual(0)
    expect(checkAt, '0750 must add the stricter method check').toBeGreaterThan(rewriteAt)

    const org = await seedOrgFixture({ n: 9725 })
    const person = await seedPersonFixture({ n: 9725, nameAr: 'ترحيل اقتران قديم' })
    const batch = await seedImportBatchFixture({ siteId: org.siteId })
    const { events } = await seedPunchEventsFixture(batch.id, [{
      deviceSerial: 'T6-MIGRATION-LEGACY', rawBadge: 'T6-MIGRATION-LEGACY',
      punchedAt: ammanInstant(DAY, '07:00'), punchState: 'check_in', entryDateProvisional: DAY,
      cleaningState: 'kept', personId: person.id, resolutionStatus: 'resolved',
      resolutionReason: 'matched_identifier',
    }], { deviceSiteId: org.siteId })
    const inPunch = events[0]
    if (!inPunch) throw new Error('migration fixture did not produce an IN punch')

    const client = await ownerPool().connect()
    const pairId = ulid()
    try {
      await client.query('BEGIN')
      // Represent the pre-0750 legal row shape within a rollback-only transaction.
      await client.query('ALTER TABLE punch_pair DROP CONSTRAINT punch_pair_manual_pair_has_both_events')
      await client.query(
        // `origin` (PD-673 R1, WS-B) is NOT NULL, and a `manual_pair` is a REPAIR — one real
        // punch the state machine could not pair, with a human completing the other side — so
        // the column is `device_repaired`, not `supervisor_typed`. The row below is a
        // deliberately ILLEGAL shape (one event on a `manual_pair`), built by dropping the very
        // constraint that forbids it, and the origin travels with it so the 0750 rewrite this
        // test exercises is the only thing being asserted.
        `INSERT INTO punch_pair
           (id, in_event_id, in_event_punched_at, in_at, out_at, entry_date, duration_seconds,
            pairing_method, origin, confidence, person_id, import_batch_id)
         VALUES ($1, $2, $3::timestamptz, $3::timestamptz, $4::timestamptz, $5::date,
                 EXTRACT(EPOCH FROM ($4::timestamptz - $3::timestamptz))::int,
                 'manual_pair', 'device_repaired', 'manual', $6, $7)`,
        [pairId, inPunch.id, inPunch.punchedAt, ammanInstant(DAY, '15:00'), DAY, person.id, batch.id],
      )

      await client.query(
        `UPDATE punch_pair SET pairing_method = 'manual_completion'
          WHERE pairing_method = 'manual_pair' AND out_event_id IS NULL AND id = $1`,
        [pairId],
      )
      const { rows } = await client.query<{ pairing_method: string; in_event_id: string | null; out_event_id: string | null }>(
        'SELECT pairing_method, in_event_id, out_event_id FROM punch_pair WHERE id = $1', [pairId],
      )
      expect(rows[0]).toEqual({ pairing_method: 'manual_completion', in_event_id: inPunch.id, out_event_id: null })
      await client.query('ROLLBACK')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})
      throw error
    } finally {
      client.release()
    }

    const { rows: constraints } = await ownerPool().query<{ conname: string; definition: string }>(
      `SELECT conname, pg_get_constraintdef(oid) AS definition
         FROM pg_constraint
        WHERE conname = ANY($1::text[])`,
      [[
        'attendance_record_source_flag_check', 'punch_pair_pairing_method_check',
        'punch_pair_manual_pair_has_both_events', 'punch_pair_manual_completion_has_one_event',
        'cleaning_action_rule_check',
      ]],
    )
    const byName = Object.fromEntries(constraints.map((row) => [row.conname, row.definition]))
    expect(byName.attendance_record_source_flag_check).toContain('مصلح')
    expect(byName.punch_pair_pairing_method_check).toContain('manual_completion')
    expect(byName.punch_pair_manual_pair_has_both_events).toContain('out_event_id IS NOT NULL')
    expect(byName.punch_pair_manual_completion_has_one_event).toContain('in_event_id IS NULL')
    expect(byName.cleaning_action_rule_check).toContain('manual_completion')

    const { rows: actorColumn } = await ownerPool().query<{ is_nullable: string }>(
      `SELECT is_nullable FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'cleaning_action' AND column_name = 'actor_id'`,
    )
    expect(actorColumn[0]?.is_nullable).toBe('YES')
    const { rows: actorForeignKey } = await ownerPool().query<{ referenced_table: string }>(
      `SELECT ccu.table_name AS referenced_table
         FROM information_schema.constraint_column_usage ccu
         JOIN information_schema.key_column_usage kcu
           ON kcu.constraint_name = ccu.constraint_name AND kcu.constraint_schema = ccu.constraint_schema
        WHERE kcu.table_schema = 'public' AND kcu.table_name = 'cleaning_action'
          AND kcu.column_name = 'actor_id'`,
    )
    expect(actorForeignKey[0]?.referenced_table).toBe('user_account')
  })
})
