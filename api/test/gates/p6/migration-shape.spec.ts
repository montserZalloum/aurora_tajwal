import { describe, expect, it } from 'vitest'
import { fixtureId, seedUser } from '../../fixtures/p0/index.js'
import { defaultLegalEntityId, seedContractFixture } from '../../fixtures/p1/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/attendance-records.js'
import { appRolePool, ownerPool } from '../../setup.js'

/**
 * P6-T01a — phase-6 migration SHAPE gate. Proves the schema 0601–0607 land, on their
 * own, with nothing in api/src reading or writing them yet (no service, no route).
 *
 * Every scenario below is schema-only: a table/column/view exists, a CHECK or EXCLUDE
 * refuses what it says it refuses, a grant is exactly as wide as the migration comment
 * claims. Nothing here asserts application behaviour — that is P6-T0[6-9]'s gate, once
 * the services this migration's tables are FOR actually exist.
 *
 * CONVENTIONS §2: the database is truncated before every `it`, so every scenario below
 * builds the rows it needs from scratch rather than relying on a shared `beforeEach`.
 *
 * Sources: docs/phases/phase-6-workflow-portals/spec.md §1.1–§1.4, §2.4–§2.5;
 * docs/phases/DECISIONS.md PD-450…PD-457.
 */

const INSUFFICIENT_PRIVILEGE = '42501'
const CHECK_VIOLATION = '23514'

/** `information_schema.columns` for one table, as a plain Set for `.has()` assertions. */
async function columnsOf(table: string): Promise<Set<string>> {
  const { rows } = await ownerPool().query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1`,
    [table],
  )
  return new Set(rows.map((r) => r.column_name))
}

/** Every table/view 0601–0607 create, and the columns each must carry. */
const EXPECTED_COLUMNS: Record<string, readonly string[]> = {
  approval_chain: [
    'id', 'legal_entity_id', 'scope_kind', 'scope_ref', 'name_ar',
    'client_approval_enabled', 'valid_from', 'valid_to', 'created_by', 'created_at',
  ],
  approval_station: [
    'id', 'legal_entity_id', 'chain_id', 'sequence', 'role_id', 'is_external',
    'allows_dual', 'rotating', 'turnaround_sla_hours', 'escalates_to_role_id',
    'station_kind', 'holds_subject', 'gates',
  ],
  approval_action: [
    'id', 'legal_entity_id', 'subject_kind', 'subject_ref', 'station_id', 'actor_id',
    'acting_for_user_id', 'delegation_id', 'decision', 'reason_code_id', 'note', 'at',
    'batch_id', 'from_station_id', 'to_station_id', 'subject_hours_snapshot',
  ],
  approval_batch: [
    'id', 'legal_entity_id', 'station_id', 'actor_id', 'acting_for_user_id', 'at',
    'scope_ref', 'subject_count', 'excluded_flagged_count', 'filter', 'reason',
    'view_receipt_id', 'duration_ms',
  ],
  station_view_receipt: [
    'id', 'legal_entity_id', 'station_id', 'actor_id', 'scope_ref', 'viewed_at',
    'subject_count', 'flagged_count',
  ],
  client_approval: [
    'id', 'legal_entity_id', 'attendance_record_id', 'station_id', 'commercial_contract_id',
    'state', 'required_approvals', 'opened_at', 'first_action_at', 'completed_at',
    'reopened_count', 'last_reason_code_id', 'escalated_at',
  ],
  workflow_setting: ['legal_entity_id', 'batch_view_threshold', 'view_receipt_ttl_minutes'],
  close_policy: [
    'id', 'legal_entity_id', 'department_id', 'proposer_role_id', 'approver_role_id',
    'target_day_of_month', 'alert_days_before', 'working_hours_only', 'valid_from', 'valid_to',
  ],
  notification: [
    'id', 'legal_entity_id', 'recipient_user_id', 'kind', 'severity', 'title_ar', 'body_ar',
    'entity_type', 'entity_id', 'link', 'created_at', 'read_at', 'dedupe_key', 'source_ref',
  ],
  notification_dedupe: ['dedupe_key', 'notification_id', 'created_at'],
  approval_subject_flag: [
    'attendance_record_id', 'legal_entity_id', 'person_id', 'department_id', 'entry_date',
    'flag', 'reason_ar',
  ],
}

/** A minimal role row, for FKs that need one (approval_station.role_id, close_policy's two). */
async function seedRole(id: string, code: string, realm: 'staff' | 'external' = 'staff'): Promise<string> {
  await ownerPool().query(
    `INSERT INTO role (id, code, name_ar, realm, is_system) VALUES ($1, $2, $2, $3, true)
     ON CONFLICT (code) DO NOTHING`,
    [id, code, realm],
  )
  return id
}

/** One legal_entity-scope chain with one holding station, for tests that need a real
 *  approval_station id (attendance_record.current_station_id, delegation.station_id). */
async function seedChainAndStation(): Promise<{ chainId: string; stationId: string }> {
  const roleId = await seedRole(fixtureId('ROLEWF', 1), 'p6t01a_wf_supervisor')
  const chainId = fixtureId('CHAINWF', 1)
  const stationId = fixtureId('STATIONWF', 1)
  await ownerPool().query(
    `INSERT INTO approval_chain (id, scope_kind, scope_ref, name_ar, client_approval_enabled, valid_from, created_by)
     VALUES ($1, 'legal_entity', $2, 'سلسلة الاختبار', false, '2026-01-01', 'gate-spec')`,
    [chainId, await defaultLegalEntityId()],
  )
  await ownerPool().query(
    `INSERT INTO approval_station (id, chain_id, sequence, role_id, station_kind, holds_subject, gates)
     VALUES ($1, $2, 1, $3, 'supervisor', true, '{payroll}')`,
    [stationId, chainId, roleId],
  )
  return { chainId, stationId }
}

describe('phase-6 gate · migration shape (P6-T01a)', () => {
  describe('every new table and view exists with its columns', () => {
    it.each(Object.entries(EXPECTED_COLUMNS))('%s carries its declared columns', async (table, expected) => {
      const actual = await columnsOf(table)
      const missing = expected.filter((c) => !actual.has(c))
      expect(missing, `${table} is missing column(s)`).toEqual([])
    })
  })

  describe('approval_action and approval_batch are append-only (AD-3)', () => {
    // A column that actually exists on each table, so the UPDATE fails on the
    // PRIVILEGE (42501) rather than on an undefined column (42703) — a table-wide
    // `SET id = id` would work too, but naming a real business column keeps the
    // probe honest about which write is being refused.
    const UPDATABLE_COLUMN: Record<string, string> = { approval_action: 'note', approval_batch: 'reason' }

    it.each(['approval_action', 'approval_batch'])('%s refuses UPDATE and DELETE as the app role', async (table) => {
      const pool = appRolePool()
      try {
        const { rows } = await pool.query<{ upd: boolean; ins: boolean; sel: boolean; del: boolean }>(
          `SELECT has_table_privilege(current_user, $1, 'UPDATE') AS upd,
                  has_table_privilege(current_user, $1, 'INSERT') AS ins,
                  has_table_privilege(current_user, $1, 'SELECT') AS sel,
                  has_table_privilege(current_user, $1, 'DELETE') AS del`,
          [table],
        )
        expect(rows[0]?.upd, `${table} must not be UPDATE-able`).toBe(false)
        expect(rows[0]?.del, `${table} must not be DELETE-able`).toBe(false)
        expect(rows[0]?.ins, `${table} must accept inserts`).toBe(true)
        expect(rows[0]?.sel, `${table} must be readable`).toBe(true)

        await expect(
          pool.query(`UPDATE ${table} SET ${UPDATABLE_COLUMN[table]} = 'x' WHERE id = 'does-not-exist'`),
        ).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE })
        await expect(
          pool.query(`DELETE FROM ${table} WHERE id = 'does-not-exist'`),
        ).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE })
      } finally {
        await pool.end()
      }
    })
  })

  describe('notification: read_at is the only column the app role may UPDATE (PD-456)', () => {
    it('read_at is updatable, title_ar is not, and DELETE is refused', async () => {
      const pool = appRolePool()
      try {
        const { rows } = await pool.query<{
          read_at: boolean
          title_ar: boolean
          tbl_update: boolean
          del: boolean
        }>(
          `SELECT has_column_privilege(current_user, 'notification', 'read_at', 'UPDATE') AS read_at,
                  has_column_privilege(current_user, 'notification', 'title_ar', 'UPDATE') AS title_ar,
                  has_table_privilege(current_user, 'notification', 'UPDATE') AS tbl_update,
                  has_table_privilege(current_user, 'notification', 'DELETE') AS del`,
        )
        expect(rows[0]?.read_at, 'read_at must be updatable').toBe(true)
        expect(rows[0]?.title_ar, 'title_ar must not be updatable').toBe(false)
        expect(rows[0]?.tbl_update, 'no blanket table-level UPDATE').toBe(false)
        expect(rows[0]?.del, 'no DELETE ever (INV-10)').toBe(false)
      } finally {
        await pool.end()
      }
    })

    it("ensure_month_partitions('notification', …) has created this month's partition", async () => {
      const { rows: monthRows } = await ownerPool().query<{ month: string }>(
        "SELECT to_char(date_trunc('month', now()), 'YYYY_MM') AS month",
      )
      const month = monthRows[0]?.month
      const { rows } = await ownerPool().query<{ name: string }>(
        `SELECT c.relname AS name
           FROM pg_inherits i
           JOIN pg_class c ON c.oid = i.inhrelid
           JOIN pg_class p ON p.oid = i.inhparent
          WHERE p.relname = 'notification'
          ORDER BY 1`,
      )
      expect(rows.map((r) => r.name)).toContain(`notification_${month}`)
      expect(rows.map((r) => r.name)).toContain('notification_default')
    })
  })

  describe('attendance_record.payroll_eligible never references client_approval (spec §2.4)', () => {
    it('the generated expression is derived from status alone', async () => {
      const { rows } = await ownerPool().query<{ expr: string }>(
        `SELECT pg_get_expr(adbin, adrelid) AS expr
           FROM pg_attrdef
          WHERE adrelid = 'attendance_record'::regclass
            AND adnum = (
              SELECT attnum FROM pg_attribute
               WHERE attrelid = 'attendance_record'::regclass AND attname = 'payroll_eligible'
            )`,
      )
      const expr = rows[0]?.expr ?? ''
      expect(expr, 'payroll_eligible must not reference client_approval').not.toContain('client_approval')
      expect(expr).toBe("(status = 'approved'::text)")
    })
  })

  describe('attendance_record.status takes the four PD-452 values', () => {
    it('accepts in_chain (with a station) and refuses supervisor_signed', async () => {
      const contract = await seedContractFixture({ n: 601 })
      const record = await seedAttendanceRecordFixture({
        employmentContractId: contract.id,
        departmentId: contract.departmentId as string,
        entryDate: '2026-05-01',
      })
      const { stationId } = await seedChainAndStation()

      // supervisor_signed is one of 0301's six retired values — refused by the new CHECK.
      await expect(
        ownerPool().query("UPDATE attendance_record SET status = 'supervisor_signed' WHERE id = $1", [
          record.id,
        ]),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION })

      // in_chain requires a station in the SAME statement (attendance_record_station_matches_status).
      await expect(
        ownerPool().query("UPDATE attendance_record SET status = 'in_chain' WHERE id = $1", [record.id]),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION })

      await ownerPool().query(
        "UPDATE attendance_record SET status = 'in_chain', current_station_id = $2 WHERE id = $1",
        [record.id, stationId],
      )
      const { rows } = await ownerPool().query<{ status: string; current_station_id: string }>(
        'SELECT status, current_station_id FROM attendance_record WHERE id = $1',
        [record.id],
      )
      expect(rows[0]?.status).toBe('in_chain')
      expect(rows[0]?.current_station_id).toBe(stationId)
    })
  })

  describe('delegation behaviour (spec §1.2, §2.8)', () => {
    it('refuses an overlapping live delegation for the same delegator and station, accepts one after revocation', async () => {
      const { id: fromUser } = await seedUser({ id: fixtureId('USERFROM', 1), realm: 'staff' })
      const { id: toUser } = await seedUser({ id: fixtureId('USERTO', 1), realm: 'staff' })
      const { stationId } = await seedChainAndStation()
      const firstId = fixtureId('DELEG', 1)

      await ownerPool().query(
        `INSERT INTO delegation (id, from_user_id, to_user_id, scope_ref, station_id, from_date, to_date, reason, created_by)
         VALUES ($1, $2, $3, 'dept-x', $4, '2026-01-01', '2026-01-31', 'cover', 'gate-spec')`,
        [firstId, fromUser, toUser, stationId],
      )

      await expect(
        ownerPool().query(
          `INSERT INTO delegation (id, from_user_id, to_user_id, scope_ref, station_id, from_date, to_date, reason, created_by)
           VALUES ($1, $2, $3, 'dept-y', $4, '2026-01-15', '2026-02-15', 'cover2', 'gate-spec')`,
          [fixtureId('DELEG', 2), fromUser, toUser, stationId],
        ),
      ).rejects.toMatchObject({ constraint: 'delegation_no_overlap' })

      await ownerPool().query(
        "UPDATE delegation SET revoked_at = now(), revoked_reason = 'done' WHERE id = $1",
        [firstId],
      )

      await expect(
        ownerPool().query(
          `INSERT INTO delegation (id, from_user_id, to_user_id, scope_ref, station_id, from_date, to_date, reason, created_by)
           VALUES ($1, $2, $3, 'dept-x2', $4, '2026-01-01', '2026-01-31', 'cover-again', 'gate-spec')`,
          [fixtureId('DELEG', 3), fromUser, toUser, stationId],
        ),
      ).resolves.toMatchObject({ rowCount: 1 })
    })

    it('refuses a staff → external delegation ("delegation crosses realms")', async () => {
      const { id: staffUser } = await seedUser({ id: fixtureId('USERSTAFF', 1), realm: 'staff' })
      const { id: externalUser } = await seedUser({ id: fixtureId('USEREXT', 1), realm: 'external' })

      await expect(
        ownerPool().query(
          `INSERT INTO delegation (id, from_user_id, to_user_id, scope_ref, from_date, to_date, reason, created_by)
           VALUES ($1, $2, $3, 'dept-z', '2026-03-01', '2026-03-31', 'cover3', 'gate-spec')`,
          [fixtureId('DELEGX', 1), staffUser, externalUser],
        ),
      ).rejects.toMatchObject({ message: expect.stringContaining('delegation crosses realms') })
    })
  })

  describe('approval_subject_flag (spec §2.5, PD-457)', () => {
    it('is selectable by the app role and empty on a clean database', async () => {
      const pool = appRolePool()
      try {
        const { rows } = await pool.query('SELECT * FROM approval_subject_flag')
        expect(rows).toEqual([])
      } finally {
        await pool.end()
      }
    })
  })

  describe('external_user_link_offboarding_has_side (0608, PD-450 T07 — carried forward from 0604/T01a)', () => {
    it('refuses an offboarding with no side, accepts one that names it', async () => {
      const clientId = fixtureId('CLIOSIDE', 1)
      await ownerPool().query(
        `INSERT INTO client (id, code, name_ar) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [clientId, 'CLI-P6-T01A-0608', 'عميل فحص 0608'],
      )
      const { id: userAccountId } = await seedUser({
        id: fixtureId('USREXTSD', 1),
        realm: 'external',
      })
      await ownerPool().query(
        `INSERT INTO external_user_link (user_account_id, client_id, contact_email, invited_by)
         VALUES ($1, $2, 'rep@client.example', 'gate-spec')`,
        [userAccountId, clientId],
      )

      // NOT VALID skips the one-time scan of rows already on disk — it does not relax
      // enforcement on a write from this point on (the migration's own header note).
      await expect(
        ownerPool().query(
          `UPDATE external_user_link
              SET offboarded_at = now(), offboarded_reason = 'x'
            WHERE user_account_id = $1`,
          [userAccountId],
        ),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION })

      await ownerPool().query(
        `UPDATE external_user_link
            SET offboarded_at = now(), offboarded_reason = 'x', offboarded_side = 'tajwal'
          WHERE user_account_id = $1`,
        [userAccountId],
      )
      const { rows } = await ownerPool().query<{ offboarded_side: string | null }>(
        'SELECT offboarded_side FROM external_user_link WHERE user_account_id = $1',
        [userAccountId],
      )
      expect(rows[0]?.offboarded_side).toBe('tajwal')
    })
  })
})
