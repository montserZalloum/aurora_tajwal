import { ulid } from 'ulid'

/**
 * Where a rostering write path gets the id of a row it is about to insert (PD-100).
 *
 * Production mints ULIDs and always will: an id carrying its own creation instant is what
 * makes `flip_event` sort by when the decision was made, and a flip is a decision.
 *
 * `pnpm db:seed` cannot use one. **Idempotent means IDENTICAL, not merely non-duplicating**
 * (`api/db/seed/ids.ts`'s header, and `gates/p2/seed-idempotent.spec.ts`'s third scenario,
 * which empties the database and re-seeds it from scratch precisely to prove it):
 * `pattern_assignment.roster_pattern_id`, `transition_day_override.flip_event_id`, R-4's
 * deep link into a yearly plan, R-11's flip reference and every `inputs_hash` a projection
 * was computed under all quote a rostering id — and a developer's bookmark, a screenshot in
 * a bug report and a CI branch all have to survive `pnpm db:reset`.
 *
 * The phase-1 seed solved this by writing SQL directly and deriving every id with
 * `seedId(namespace, key)`. Phase 2 cannot: spec §6 requires the eight yearly plans to come
 * from **the generator** and the second assignment segments to be created **through the flip
 * service**. A seed that hand-wrote 3,224 `pattern_day` cells would prove nothing about the
 * generator that `seed-phosphate-plan-matches-fixture.spec.ts` exists to check, and a
 * hand-written `transition_day_override` cannot even be inserted — migration 0200's trigger
 * admits that table only from inside a flip confirm. So the seed has to run the real code,
 * and the real code has to be able to take its ids from somewhere else.
 *
 * That is the whole of this seam. It is deliberately NOT an "id strategy" with behaviour:
 * one method, a `kind` naming the table and a `key` that is the row's own business
 * identity, so a derived id is reproducible and a COLLIDING one raises a primary-key
 * violation the moment it is written rather than silently reusing somebody else's row.
 *
 * It lives in its own file rather than in `index.ts` because the write paths that consume
 * it (`generator/yearly-plan.ts`, `generator/slices.ts`, `flip/confirm.ts`) are imported BY
 * `index.ts`; a seam declared there and imported back would be a module cycle whose value
 * happens to resolve because every read is inside a function body. `index.ts` re-exports
 * both names, so the module's public surface is unchanged (CONVENTIONS §1).
 */
export interface RowIdSource {
  readonly name: string
  newId(kind: string, key: string): string
}

/** The production source: a ULID per row, ignoring the key entirely. */
export const UlidRowIds: RowIdSource = {
  name: 'UlidRowIds',
  newId(): string {
    return ulid()
  },
}
