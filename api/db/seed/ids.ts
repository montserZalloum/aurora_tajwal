import { createHash } from 'node:crypto'

/**
 * Deterministic ids for every row the seed creates.
 *
 * Idempotent means IDENTICAL, not merely non-duplicating (P0-T14 brief): running
 * `pnpm db:seed` twice must leave the same row counts AND the same ids, because a
 * completeness report's `fix_link` carries a rule id and a developer's bookmark has
 * to survive a re-seed. `ulid()` is random per call and is exactly what would break
 * that — so nothing in this seed calls it. Every id here is instead derived from a
 * stable, human-read namespace and key: the SAME `(namespace, key)` always hashes to
 * the SAME id, on this machine, on the CI runner, next month.
 *
 * `rule_template.id`, `rule_set.id`, `rule.id`, `role.id`, `permission.id`, … are all
 * bare `TEXT PRIMARY KEY` columns with no format constraint (unlike
 * `resolution_trace.id`, which must decode as a ULID for partition pruning — that
 * table is never touched directly by this seed; the dry-run report writes its own
 * trace rows through the landed trace store). A 26-character lowercase hex digest is
 * plenty of collision resistance for a seed whose whole universe is a few hundred
 * rows, and it sorts and reads like the ULIDs everywhere else in the schema without
 * pretending to carry a timestamp it does not have.
 */
export function seedId(namespace: string, key: string): string {
  return createHash('sha256').update(`tajwal-seed:${namespace}:${key}`).digest('hex').slice(0, 26)
}
