-- 1159 · PD-677: an A-4 cell may price every grade of its billing title.
--
-- A null grade is the one «كل الدرجات» cell for a (list, billing title, hour class,
-- person) key. Exact-grade cells still take precedence in the resolver. There is no
-- data backfill: existing cells keep their grade.

ALTER TABLE price_list_item
  ALTER COLUMN grade_id DROP NOT NULL;

COMMENT ON COLUMN price_list_item.grade_id IS
  'NULL is A-4 «كل الدرجات»: one all-grades cell for a billing title and hour class. '
  'The billing resolver uses it only when the contract has no grade or no exact-grade '
  'cell exists; an exact-grade cell always wins.';

DROP INDEX price_list_item_live;

CREATE UNIQUE INDEX price_list_item_live
  ON price_list_item (price_list_id, billing_title_id, grade_id, hour_class, person_id)
  NULLS NOT DISTINCT
  WHERE archived_at IS NULL;

COMMENT ON INDEX price_list_item_live IS
  'PD-677: one live A-4 cell per list, billing title, grade (NULL = all grades), hour '
  'class and person. NULLS NOT DISTINCT keeps exactly one all-grades cell per key; '
  'archived rows sit outside the index.';
