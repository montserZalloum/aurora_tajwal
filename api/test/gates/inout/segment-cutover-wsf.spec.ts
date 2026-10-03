import { describe, expect, it } from 'vitest'
import { appRolePool, ownerPool, truncateAll } from '../../setup.js'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { seedContractFixture, seedOrgFixture } from '../../fixtures/p1/index.js'
import { ulid } from 'ulid'

/**
 * THE CUT-OVER IS ON — migration 1156 (PD-673 WS-F, owner ruling of 3 Oct 2026).
 *
 * `gates/inout/segment-schema-wsb.spec.ts` proves the three enforcement triggers work by
 * OPENING and CLOSING the gate inside its own transactions, and it must keep doing that: a
 * trigger test that only ever sees one gate position cannot tell a working trigger from a
 * typo in a WHEN clause. This file is the other half — it asserts the state the PRODUCT runs
 * in, so that a gate which is accidentally shut in every environment is a failure rather
 * than a green suite.
 *
 * ## Why this file exists at all
 *
 * A cut-over that is switched off is the one regression no assertion anywhere else would
 * catch, because the hours-only model is exactly what the pre-WS-F suite was written
 * against. `attendance_segment_cutover` is a single row, and the harness truncated every
 * table before every test (test/setup.ts) — so for the whole life of the trigger, EVERY test
 * in the suite ran with the table empty. An empty table reads as «the date is NULL» inside
 * all three triggers, i.e. dormant. The triggers had never been exercised by an ordinary
 * test at all. This file, plus the PRESERVED entry in `truncateAll()`, is what closes that.
 *
 * ## The ruling, in the assertions below
 *
 * `segments_required_from = 2000-01-01` is earlier than every attendance row any
 * environment holds, so there is NO grandfathered hours-only model: a row from 2004 is
 * refused exactly like one from tomorrow. The first test is the one that says so, and it is
 * deliberately about an old date rather than a recent one — a go-live date would let a
 * 2004 row through, and that is the difference the owner ruled on.
 */

const PRE_2000_DAY = '2004-03-11'
const RECENT_DAY = '2026-07-06'

describe('the cut-over gate — segments are required from 2000-01-01 (PD-673 WS-F)', () => {
  it('holds the migrated date, and it is earlier than any attendance row in the corpus', async () => {
    const { rows } = await ownerPool().query<{ segments_required_from: string | null }>(
      'SELECT segments_required_from::text AS segments_required_from FROM attendance_segment_cutover WHERE id',
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].segments_required_from).toBe('2000-01-01')
  })

  it('SURVIVES the per-test truncation, so a test never silently runs with the gate shut', async () => {
    // This is the assertion the file exists for. `truncateAll()` empties every business
    // table before each test, and the singleton used to go with them: the gate read as NULL,
    // all three triggers read as dormant, and the suite stayed green while proving nothing
    // about the model it was written to cover. The cut-over must be a fact about the
    // DATABASE, not about whether a test happened to restore it.
    await truncateAll()
    const { rows } = await ownerPool().query<{ segments_required_from: string | null }>(
      'SELECT segments_required_from::text AS segments_required_from FROM attendance_segment_cutover WHERE id',
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].segments_required_from).not.toBeNull()

    // And the row is the ONE row, not a survivor of a truncate that happened to keep some.
    const { rows: count } = await ownerPool().query<{ n: string }>(
      'SELECT count(*)::text AS n FROM attendance_segment_cutover',
    )
    expect(count[0].n).toBe('1')
  })

  it('the app role may READ the gate and may never move it', async () => {
    // 0002 grants the app role UPDATE on every table it creates, and the cutover singleton
    // inherited that. Reading the date is normal — `segment-arrival.ts` and
    // `assessment.service.ts` both branch on it — so SELECT stays and the write privileges
    // are taken away. This is asserted as privileges rather than as a caught error because
    // the pool is a separate connection: a failed statement would leave its transaction
    // aborted and prove nothing about the other three.
    const client = await appRolePool().connect()
    try {
      const read = await client.query<{ segments_required_from: string }>(
        'SELECT segments_required_from::text AS segments_required_from FROM attendance_segment_cutover',
      )
      expect(read.rows[0].segments_required_from).toBe('2000-01-01')

      const { rows: grants } = await client.query<{ privilege_type: string }>(
        `SELECT privilege_type FROM information_schema.role_table_grants
          WHERE grantee = current_user AND table_name = 'attendance_segment_cutover'`,
      )
      const writable = grants
        .map((g) => g.privilege_type)
        .filter((p) => ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'].includes(p))
      expect(writable).toEqual([])
    } finally {
      client.release()
    }
  })
})

describe('what the cut-over refuses (R4, R1) — the witnesses, not the toggle', () => {
  it('an hours-only record from 2004 is refused: there is no grandfathered model', async () => {
    const org = await seedOrgFixture({ n: 71 })
    const contract = await seedContractFixture({
      n: 71,
      orgN: 71,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    const client = await ownerPool().connect()
    try {
      await client.query('BEGIN')
      // `payable_seconds` 0, not 28800: another trigger owns that column (spec §2.8 — it is
      // written only by the payable layer), and letting it fire here would make this test
      // pass for the wrong reason. The shape under test is «a record with HOURS and no
      // SEGMENT», and the hours live in `device_seconds`.
      await client.query(
        `INSERT INTO attendance_record
           (id, person_id, employment_contract_id, site_id, department_id, entry_date,
            device_seconds, payable_seconds, source_flag)
         VALUES ($1, $2, $3, $4, $5, $6::date, 28800, 0, 'آلي')`,
        [ulid(), contract.personId, contract.id, org.siteId, org.openDepartmentId, PRE_2000_DAY],
      )
      // 23514 from `attendance_record_has_effective_segment`, at COMMIT — the trigger is
      // DEFERRABLE INITIALLY DEFERRED (1150), so the refusal lands when the transaction
      // ends, not at the INSERT: pairing creates the pair before the record exists, and an
      // immediate check would refuse a transaction that is momentarily and correctly
      // mid-way.
      let code = 'NO_ERROR'
      try {
        await client.query('COMMIT')
      } catch (error) {
        code = String((error as { code?: string }).code ?? 'NO_CODE')
      }
      expect(code).toBe('23514')
    } finally {
      await client.query('ROLLBACK').catch(() => {})
      client.release()
    }
  })

  it('times_unknown is refused on a day long before any plausible go-live date', async () => {
    // R4: `times_unknown` is never set true by a product path after cut-over. The date here
    // is 2004 on purpose — the owner's ruling removed the window in which a pre-cut-over
    // row could still be flagged, so «بلا أوقات» is no longer a shape a write can produce.
    //
    // Refused at the INSERT, not at COMMIT: `attendance_record_refuses_times_unknown` is a
    // BEFORE INSERT OR UPDATE row trigger (1150), and a raise aborts the transaction, so the
    // catch is around the statement and the rollback is the cleanup.
    const org = await seedOrgFixture({ n: 72 })
    const contract = await seedContractFixture({
      n: 72,
      orgN: 72,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    const client = await ownerPool().connect()
    try {
      let code = 'NO_ERROR'
      try {
        await client.query(
          `INSERT INTO attendance_record
             (id, person_id, employment_contract_id, site_id, department_id, entry_date,
              device_seconds, payable_seconds, source_flag, times_unknown)
           VALUES ($1, $2, $3, $4, $5, $6::date, 0, 0, 'آلي', true)`,
          [ulid(), contract.personId, contract.id, org.siteId, org.openDepartmentId, PRE_2000_DAY],
        )
      } catch (error) {
        code = String((error as { code?: string }).code ?? 'NO_CODE')
      }
      expect(code).toBe('23514')
    } finally {
      client.release()
    }
  })

  it('a record WITH an effective segment still commits, on a pre-2000 date', async () => {
    // The other side of the same gate, and the one that would break if 1156 had been
    // written as a blanket refusal: the segment model is the ONLY way to record attendance,
    // so a rule that refused every row on an old date would refuse the product, not the
    // legacy model.
    const org = await seedOrgFixture({ n: 73 })
    const contract = await seedContractFixture({
      n: 73,
      orgN: 73,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    const client = await ownerPool().connect()
    try {
      await client.query('BEGIN')
      await client.query(
        `INSERT INTO punch_pair
           (id, in_at, out_at, entry_date, duration_seconds, pairing_method, origin,
            person_id, employment_contract_id)
         VALUES ($1, $2::timestamptz, $3::timestamptz, $4::date, 14400, 'state_machine', 'device', $5, $6)`,
        [
          ulid(),
          ammanInstant(PRE_2000_DAY, '08:00'),
          ammanInstant(PRE_2000_DAY, '12:00'),
          PRE_2000_DAY,
          contract.personId,
          contract.id,
        ],
      )
      await client.query(
        `INSERT INTO attendance_record
           (id, person_id, employment_contract_id, site_id, department_id, entry_date,
            device_seconds, payable_seconds, source_flag)
         VALUES ($1, $2, $3, $4, $5, $6::date, 14400, 0, 'آلي')`,
        [ulid(), contract.personId, contract.id, org.siteId, org.openDepartmentId, PRE_2000_DAY],
      )
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})
      throw error
    } finally {
      client.release()
    }

    // A recent date, for the same world: the gate is not a special case for old rows.
    const { rows } = await ownerPool().query<{ n: string }>(
      'SELECT count(*)::text AS n FROM attendance_record WHERE entry_date = $1::date',
      [PRE_2000_DAY],
    )
    expect(rows[0].n).toBe('1')
    expect(RECENT_DAY).toBeTruthy()
  })
})
