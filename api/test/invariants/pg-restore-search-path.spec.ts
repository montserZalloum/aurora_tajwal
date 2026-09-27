import { describe, expect, it } from 'vitest'
import { ownerPool } from '../setup.js'

/**
 * RE-014 (PD-567) — a `pg_dump | pg_restore` round trip must not need manual repair.
 *
 * `pg_restore` loads data with `search_path = ''` (the CVE-2018-1058 hardening), and
 * `COPY FROM` — what a data-only restore issues — invokes every CHECK constraint and every
 * row-level trigger on the destination table, exactly as an INSERT does. A function attached
 * to one of those (or to a functional index or a `GENERATED ... STORED` column, evaluated the
 * same way at restore) runs under that empty path. If its body names another function, table
 * or type WITHOUT a schema prefix, name resolution fails and the restore aborts — this is
 * exactly how `cycle_boundaries_aligned` (0200:79) broke `COPY cycle_definition` by calling
 * `cycle_sequence_days(sequence)` unqualified.
 *
 * This spec does not try to parse function bodies for "is there an unqualified reference" —
 * that is a losing arms race against every way SQL can name something. Instead it takes the
 * side that is cheap to keep correct: every function the catalog itself attaches to one of
 * these restore-evaluated positions must carry a PINNED `search_path` (a `SET search_path` in
 * `pg_proc.proconfig`). A function that never reaches outside its own body (built-ins live in
 * `pg_catalog`, always searched regardless of `search_path`) is safe with or without the pin,
 * so requiring the pin unconditionally costs nothing on the safe functions and closes the hole
 * on every future one that stops being safe — which is the actual regression this guards
 * against: nobody edits `cycle_boundaries_aligned` intending to reintroduce RE-014; someone
 * edits it to add a second helper call and reintroduces it as a side effect.
 *
 * Each query below is exactly what found the fix set (0726, 0727): `pg_depend` records a
 * dependency from a CHECK constraint / functional index / `GENERATED` column's `pg_attrdef` on
 * every function its expression calls, and `pg_trigger.tgfoid` names a trigger's function
 * directly. Built-in/pinned catalog functions never appear here — Postgres does not record
 * `pg_depend` rows pointing at objects it will never let you drop — so every row this spec sees
 * is a function this schema's own migrations created.
 */

interface FunctionUse {
  position: string
  usedBy: string
  onTable: string
  function: string
}

async function functionsUsedByCheckConstraints(pool: import('pg').Pool): Promise<FunctionUse[]> {
  const { rows } = await pool.query<{ conname: string; relname: string; proname: string }>(
    `SELECT c.conname, t.relname, p.proname
       FROM pg_depend d
       JOIN pg_constraint c ON c.oid = d.objid AND d.classid = 'pg_constraint'::regclass
       JOIN pg_proc p ON p.oid = d.refobjid AND d.refclassid = 'pg_proc'::regclass
       JOIN pg_class t ON t.oid = c.conrelid
      WHERE c.contype = 'c'`,
  )
  return rows.map((r) => ({
    position: 'CHECK constraint',
    usedBy: r.conname,
    onTable: r.relname,
    function: r.proname,
  }))
}

async function functionsUsedByIndexExpressions(pool: import('pg').Pool): Promise<FunctionUse[]> {
  const { rows } = await pool.query<{ relname: string; proname: string; parent: string }>(
    `SELECT i.relname, p.proname, idx.indrelid::regclass::text AS parent
       FROM pg_depend d
       JOIN pg_class i ON i.oid = d.objid AND d.classid = 'pg_class'::regclass AND i.relkind = 'i'
       JOIN pg_index idx ON idx.indexrelid = i.oid
       JOIN pg_proc p ON p.oid = d.refobjid AND d.refclassid = 'pg_proc'::regclass`,
  )
  return rows.map((r) => ({
    position: 'index expression',
    usedBy: r.relname,
    onTable: r.parent,
    function: r.proname,
  }))
}

async function functionsUsedByDefaultsAndGeneratedColumns(
  pool: import('pg').Pool,
): Promise<FunctionUse[]> {
  const { rows } = await pool.query<{ table: string; attnum: number; proname: string }>(
    `SELECT ad.adrelid::regclass::text AS table, ad.adnum AS attnum, p.proname
       FROM pg_depend d
       JOIN pg_attrdef ad ON ad.oid = d.objid AND d.classid = 'pg_attrdef'::regclass
       JOIN pg_proc p ON p.oid = d.refobjid AND d.refclassid = 'pg_proc'::regclass`,
  )
  return rows.map((r) => ({
    position: 'default / generated column',
    usedBy: `column #${r.attnum}`,
    onTable: r.table,
    function: r.proname,
  }))
}

async function functionsUsedByTriggers(pool: import('pg').Pool): Promise<FunctionUse[]> {
  const { rows } = await pool.query<{ tgname: string; relname: string; proname: string }>(
    `SELECT DISTINCT t.tgname, t.tgrelid::regclass::text AS relname, p.proname
       FROM pg_trigger t
       JOIN pg_proc p ON p.oid = t.tgfoid
      WHERE NOT t.tgisinternal`,
  )
  return rows.map((r) => ({
    position: 'trigger',
    usedBy: r.tgname,
    onTable: r.relname,
    function: r.proname,
  }))
}

/** True when `proconfig` pins `search_path` to something (not merely present-but-empty). */
async function hasPinnedSearchPath(pool: import('pg').Pool, proname: string): Promise<boolean> {
  const { rows } = await pool.query<{ pinned: boolean }>(
    `SELECT EXISTS (
        SELECT 1
          FROM pg_proc p, unnest(p.proconfig) AS cfg
         WHERE p.proname = $1
           AND cfg LIKE 'search_path=%'
           AND cfg <> 'search_path='
       ) AS pinned`,
    [proname],
  )
  return rows[0]?.pinned ?? false
}

describe('RE-014 · every restore-evaluated function has a pinned search_path', () => {
  it('CHECK-constraint functions are pinned', async () => {
    const pool = ownerPool()
    const uses = await functionsUsedByCheckConstraints(pool)
    expect(uses.length, 'expected at least the rostering cycle_definition CHECKs').toBeGreaterThan(0)
    const unpinned: string[] = []
    for (const use of uses) {
      if (!(await hasPinnedSearchPath(pool, use.function))) {
        unpinned.push(`${use.function}() — ${use.position} ${use.usedBy} on ${use.onTable}`)
      }
    }
    expect(
      unpinned,
      'a function reachable from a CHECK constraint must pin search_path, or a pg_restore ' +
        '(search_path=\'\') can fail exactly as RE-014 did',
    ).toEqual([])
  })

  it('functional-index functions are pinned', async () => {
    const pool = ownerPool()
    const uses = await functionsUsedByIndexExpressions(pool)
    const unpinned: string[] = []
    for (const use of uses) {
      if (!(await hasPinnedSearchPath(pool, use.function))) {
        unpinned.push(`${use.function}() — ${use.position} ${use.usedBy} on ${use.onTable}`)
      }
    }
    expect(unpinned).toEqual([])
  })

  it('DEFAULT and GENERATED-column functions are pinned', async () => {
    const pool = ownerPool()
    const uses = await functionsUsedByDefaultsAndGeneratedColumns(pool)
    expect(uses.length, 'expected default_legal_entity_id on every legal_entity_id column').toBeGreaterThan(
      0,
    )
    const unpinned: string[] = []
    for (const use of uses) {
      if (!(await hasPinnedSearchPath(pool, use.function))) {
        unpinned.push(`${use.function}() — ${use.position} on ${use.onTable}`)
      }
    }
    // One entry per (function, table) is enough to report; de-duplicate the ~190-table fan-out.
    expect(Array.from(new Set(unpinned))).toEqual([])
  })

  it('trigger functions are pinned', async () => {
    const pool = ownerPool()
    const uses = await functionsUsedByTriggers(pool)
    expect(uses.length, 'expected the rostering/billing/payroll trigger set').toBeGreaterThan(0)
    // Every non-internal trigger function is required to pin search_path, not only the ones
    // that reference something unqualified today (0727's header explains why: the regression
    // this guards against is a future edit adding an unqualified call, and a hand-maintained
    // "these are currently safe" exception list would have to be re-audited on every such edit
    // to stay true — which is precisely the audit this spec exists to make automatic).
    const unpinned: string[] = []
    for (const use of uses) {
      if (!(await hasPinnedSearchPath(pool, use.function))) {
        unpinned.push(`${use.function}() — ${use.position} ${use.usedBy} on ${use.onTable}`)
      }
    }
    expect(
      Array.from(new Set(unpinned)),
      'a trigger function is invoked by COPY (pg_restore data load) exactly as by INSERT; ' +
        'an unqualified reference inside it fails under search_path=\'\' the same way RE-014 did',
    ).toEqual([])
  })
})
