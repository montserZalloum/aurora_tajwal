import { beforeAll, describe, expect, it } from 'vitest'
import { appRolePool, ownerPool } from '../setup.js'

/**
 * INV-10 — a partition is a table, and the append-only rule has to be enforced on it.
 *
 * ## What was wrong, and why nothing saw it for three phases
 *
 * `audit_event`, `resolution_trace` and `punch_event` are the three append-only tables
 * (0002's own header names them), and all three are partitioned monthly. Each migration
 * revokes UPDATE and DELETE on the PARENT. Postgres checks privileges on the table a
 * statement NAMES, and a partition is a table with its own ACL — so:
 *
 *     SET ROLE tajwal_app;
 *     UPDATE audit_event         SET action = 'x';   -- refused
 *     UPDATE audit_event_2026_07 SET action = 'x';   -- ALLOWED
 *
 * The partition's ACL comes from 0002's `ALTER DEFAULT PRIVILEGES … GRANT … UPDATE …`,
 * which is right for an ordinary table and is what `create_month_partition` makes.
 *
 * `inv-10.spec.ts` could not see it: it asserts over `businessTables()`, whose query says
 * `AND c.relispartition = false` — deliberately, so the suite talks about tables rather than
 * about storage. The one place that exclusion is wrong is the one place the privilege lives.
 * The test was not weak; it was reading the wrong list, and both halves had to be true.
 *
 * ## Why this file is separate rather than a case added to `inv-10.spec.ts`
 *
 * The same reason `inv-02-absence-reduction-scope.spec.ts` is separate from `inv-02`: the
 * mechanism is different, and it needs its own name in `gate.md` so that «INV-10 is green»
 * cannot again mean «INV-10 is green over the list that excludes the failing rows».
 *
 * Migration `0306` fixes it by REPLAYING the parent's own ACL onto each partition — table
 * grants and column grants alike — so `punch_event`'s six-column UPDATE (PD-107) reaches its
 * partitions as six columns and `audit_event`'s nothing reaches them as nothing. The last
 * case below is the one that proves the replay is a replay and not a blanket revoke.
 */

/** The three tables 0002 names as append-only, all three of them partitioned. */
const APPEND_ONLY = ['audit_event', 'resolution_trace', 'punch_event'] as const

type PartitionRow = { partition_name: string; parent_name: string }

let partitions: PartitionRow[] = []

async function attempt(sql: string): Promise<'allowed' | 'refused' | string> {
  const pool = appRolePool()
  try {
    await pool.query(sql)
    return 'allowed'
  } catch (error) {
    const code = (error as { code?: string }).code
    if (code === '42501') return 'refused'
    // Any other error means the statement got PAST the privilege check — a missing column,
    // a constraint, a type. For this file that is 'allowed': the ACL let it through.
    return 'allowed'
  } finally {
    await pool.end()
  }
}

describe('INV-10 · the append-only rule reaches every partition', () => {
  beforeAll(async () => {
    const { rows } = await ownerPool().query<PartitionRow>(
      `SELECT child.relname AS partition_name, parent.relname AS parent_name
         FROM pg_inherits i
         JOIN pg_class child  ON child.oid  = i.inhrelid
         JOIN pg_class parent ON parent.oid = i.inhparent
         JOIN pg_namespace n  ON n.oid = parent.relnamespace
        WHERE n.nspname = 'public' AND child.relkind IN ('r', 'p')
        ORDER BY parent.relname, child.relname`,
    )
    partitions = rows
  })

  it('the three append-only tables are all partitioned, and each has partitions to check', () => {
    // Without this the rest of the file is vacuously green on a database whose partitions
    // were never created — which is exactly the shape of «green over the wrong list» that
    // let the defect survive.
    for (const parent of APPEND_ONLY) {
      const own = partitions.filter((row) => row.parent_name === parent)
      expect(own.length, `${parent} has no partitions — is it still partitioned?`).toBeGreaterThan(
        1,
      )
    }
  })

  it('no partition of an append-only table grants the app role table-level UPDATE or DELETE', async () => {
    const { rows } = await ownerPool().query<{ partition_name: string; privilege_type: string }>(
      `SELECT child.relname AS partition_name, a.privilege_type
         FROM pg_inherits i
         JOIN pg_class child  ON child.oid  = i.inhrelid
         JOIN pg_class parent ON parent.oid = i.inhparent
         CROSS JOIN LATERAL aclexplode(child.relacl) AS a
        WHERE parent.relname = ANY ($1)
          AND child.relkind IN ('r', 'p')
          AND pg_get_userbyid(a.grantee) <> pg_get_userbyid(parent.relowner)
          AND a.privilege_type IN ('UPDATE', 'DELETE', 'TRUNCATE')`,
      [[...APPEND_ONLY]],
    )
    expect(
      rows,
      'a partition granting UPDATE is INV-10 bypassed — the parent refuses and the child does not',
    ).toEqual([])
  })

  it('the refusal is ATTEMPTABLE on a partition, not merely absent from a catalogue', async () => {
    // A privilege that «stays false» in `pg_class.relacl` proves nothing about what the
    // database does. This issues the UPDATE as the application role and watches it raise —
    // the same standard 0201's projection guard is held to.
    expect(await attempt(`UPDATE audit_event_2026_07 SET action = 'x'`)).toBe('refused')
    expect(await attempt(`DELETE FROM audit_event_2026_07`)).toBe('refused')
  })

  it('a DEFAULT partition is a table too, and is covered', async () => {
    // The tripwire partitions (0007) were granted exactly like the monthly ones, and a row
    // that lands in one is a row the maintenance job failed to make room for — the last
    // place anything should be quietly editable.
    expect(await attempt(`UPDATE resolution_trace_default SET computed_at = now()`)).toBe('refused')
    expect(await attempt(`UPDATE audit_event_default SET action = 'x'`)).toBe('refused')
  })

  it("punch_event's SIX-column UPDATE grant reaches its partitions, and no further", async () => {
    // THE CASE THAT PROVES 0306 IS A REPLAY AND NOT A BLANKET REVOKE. PD-107 gives the app
    // role UPDATE on six columns of punch_event — resolution and cleaning necessarily run
    // after the insert — and a fix that simply revoked UPDATE on every partition would make
    // the resolver unable to write, which fails loudly. The reverse (replaying the table ACL
    // and forgetting the column ACL) fails silently, so both halves are asserted.
    expect(
      await attempt(`UPDATE punch_event_2026_07 SET cleaning_state = 'kept'`),
      'the resolver cannot write cleaning_state on a partition — 0306 over-revoked',
    ).toBe('allowed')
    expect(
      await attempt(`UPDATE punch_event_2026_07 SET punched_at = now()`),
      'a raw punch instant is editable on the partition — the column ACL was not replayed',
    ).toBe('refused')
    expect(await attempt(`UPDATE punch_event_2026_07 SET raw_badge = 'x'`)).toBe('refused')
  })

  it('INSERT still works on a partitioned append-only table, through the parent', async () => {
    // The other direction of the same worry: an append-only table that cannot be appended to
    // is not more correct, it is broken. Asserted through the PARENT, which is how every
    // service writes.
    const result = await attempt(
      `INSERT INTO punch_event (id, import_batch_id, device_serial, raw_badge, punched_at, punch_state)
       VALUES ('x', 'nope', 'nope', 'nope', now(), 'check_in')`,
    )
    expect(result, 'INSERT was refused for want of privilege, not for want of a batch').toBe(
      'allowed',
    )
  })

  it('a partition created from now on inherits the parent’s answer, not 0002’s default', async () => {
    // `create_month_partition` is what the maintenance job calls every month, and a fix that
    // only repaired today's partitions would go stale on the first of next month.
    const probe = '2031-03-01'
    await ownerPool().query(`SELECT create_month_partition('punch_event', $1::date)`, [probe])
    const { rows } = await ownerPool().query<{ privilege_type: string }>(
      `SELECT a.privilege_type
         FROM pg_class c
         CROSS JOIN LATERAL aclexplode(c.relacl) AS a
        WHERE c.relname = 'punch_event_2031_03'
          AND pg_get_userbyid(a.grantee) <> pg_get_userbyid(c.relowner)
        ORDER BY 1`,
    )
    const granted = rows.map((row) => row.privilege_type)
    expect(granted).toContain('INSERT')
    expect(granted).toContain('SELECT')
    expect(granted, 'a brand-new partition is writable — the job re-opens the hole monthly').not.toContain(
      'UPDATE',
    )
  })
})
