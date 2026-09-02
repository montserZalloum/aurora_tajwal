-- 0108 · price_list_item: a removed cell is ARCHIVED, not deleted
--
-- `price_list_item` (0102) was created with the business key AS the primary key, which
-- left the A-4 matrix editor with no way to remove a cell that did not require an actual
-- DELETE — and 0002 revokes DELETE from the app role on every business table (INV-10).
-- `gates/p1/price-list-preview-diff.spec.ts` names the tension and the two shapes it
-- accepts: "a superseding column added by a later 01xx migration, a versioned item row".
-- This is the first.
--
-- P1-T04 first proposed the other way out: a SECURITY DEFINER function that performs the
-- DELETE with the owner's privileges, leaving `has_table_privilege(app_role, …, 'DELETE')`
-- false so `inv-10.spec.ts` keeps passing. The reasoning was careful and the conclusion
-- was wrong, for a reason worth writing down where the next person will find it: it would
-- have routed around INV-10 through the gap between what the invariant MEANS — business
-- rows are not destroyed — and what its test happens to MEASURE, a table privilege. The
-- invariant would have stayed green while precisely the thing it forbids went on
-- happening. This codebase has been bitten three times by that exact shape already: a
-- rule-set guard present, green and dead; auth endpoints that did not exist behind 826
-- passing tests; and `can()`, matrix-tested 1,196 ways and called by no controller
-- (P1-FIX-01). A fourth was not worth a convenience.
--
-- So: the surrogate key and the archival column, with a PARTIAL unique index carrying the
-- business key for live rows only. That is the same "live row" idiom `person_national_id_live`
-- uses in 0103, and it makes `apply` three ordinary app-role statements — insert the added,
-- update the changed, stamp `archived_at` on the removed — with no DELETE anywhere. A cell
-- the operator removes and later restores inserts cleanly, because the archived row sits
-- outside the index.

ALTER TABLE price_list_item
  ADD COLUMN id           TEXT,
  ADD COLUMN archived_at  TIMESTAMPTZ,
  ADD COLUMN created_at   TIMESTAMPTZ NOT NULL DEFAULT now();

-- The table is empty at this point in every environment (phase 1's seed has not run and
-- no endpoint could write it), so the backfill is a formality — written anyway, because a
-- migration that is correct only on an empty table is one that fails the first time
-- somebody replays it against a restored backup.
UPDATE price_list_item
   SET id = md5(price_list_id || ':' || billing_title_id || ':' || grade_id || ':' || hour_class)
 WHERE id IS NULL;

ALTER TABLE price_list_item ALTER COLUMN id SET NOT NULL;

ALTER TABLE price_list_item DROP CONSTRAINT price_list_item_pkey;
ALTER TABLE price_list_item ADD CONSTRAINT price_list_item_pkey PRIMARY KEY (id);

-- One LIVE cell per (list, billing title, grade, hour class). Archived rows fall out of
-- the index, so the matrix can drop a cell and get it back later without colliding.
CREATE UNIQUE INDEX price_list_item_live
  ON price_list_item (price_list_id, billing_title_id, grade_id, hour_class)
  WHERE archived_at IS NULL;

CREATE INDEX price_list_item_list ON price_list_item (price_list_id) WHERE archived_at IS NULL;

COMMENT ON COLUMN price_list_item.archived_at IS
  'A cell the operator removed from the A-4 matrix. Every read path filters '
  '`archived_at IS NULL`, so the live matrix is exactly what was last applied; the row '
  'stays because phase 7 prices billed hours off these rates and an invoice raised last '
  'month must still be explicable by the cell that priced it.';
