-- PD-673 WS-C · effective segments of one person may not overlap (study §10, §15, R7/R1).
--
-- This is the constraint the WS-B migration DELIBERATELY left out and the appendix
-- «WS-B ordering decision» point 2 moved here: «The exclusion constraint moves to WS-C's
-- migration, landing in the same commit as the held-or-effective decision in
-- `upsertAttributedRecord`». It could not land in WS-B because it makes a device import fail
-- with 23P01 on exactly the double-count case, and until the held path exists there is
-- nowhere for that evidence to go — R2 («no path deletes a `punch_event`, a `punch_pair` or
-- a raw import row») means a writer may not catch 23P01 and drop the row. It lands here
-- because `segments/segment-arrival.ts` now decides held-or-effective BEFORE the contract is
-- set, so by the time any pair is attributed it either overlaps nothing or already carries
-- `held_by_item_id`.
--
-- `btree_gist` is already installed by `0001_extensions.sql`, which is what makes
-- `person_id WITH =` (text equality) usable beside a range operator in one EXCLUDE element.

-- ------------------------------------------------------------------ the violation scan
--
-- The study required the count BEFORE the constraint, not after (§21 WS-B: «Exclusion-
-- constraint violation scan on dev and test data (expect 0)»). Additive `DO` block, and it
-- REFUSES to create the constraint over data that violates it rather than reporting and
-- carrying on: a constraint that silently skipped existing rows would leave the guarantee
-- false for exactly the rows nobody looked at, and the refusal names the count so the fix is
-- a data decision a human makes.
DO $$
DECLARE overlapping INTEGER;
BEGIN
  SELECT count(*) INTO overlapping
    FROM (
      SELECT person_id
        FROM punch_pair
       WHERE employment_contract_id IS NOT NULL
         AND superseded_by_pair_id IS NULL
         AND held_by_item_id IS NULL
         AND out_at IS NOT NULL
       GROUP BY person_id, tstzrange(in_at, out_at, '[)')
      HAVING count(*) > 1
    ) collisions;
  IF overlapping > 0 THEN
    RAISE EXCEPTION
      'punch_pair: % person-day range group(s) hold more than one effective segment (PD-673 R7). '
      'These are the R3 double counts the arrival matrix now prevents; resolve them before '
      'the exclusion constraint can be created.', overlapping;
  END IF;
END $$;

-- ------------------------------------------------------------------ the constraint
--
-- PREDICATE = THE ONE EFFECTIVE-SEGMENT PREDICATE, IN THE CONSTRAINT'S OWN WORDS. The same
-- three clauses as `api/src/operations/attendance/segments/effective-segments.ts`:
-- attributed, not superseded, not held — plus R1's completeness clause, which is now always
-- true (`out_at NOT NULL`, WS-B) and is written anyway so the constraint keeps meaning
-- «complete segments» if that is ever relaxed.
--
-- WHY `employment_contract_id IS NOT NULL`: 627 pairs in the dev corpus are UNATTRIBUTED
-- evidence (pairing has not chosen a contract for them, `queue.service.ts:585` reads exactly
-- these rows). They are evidence, not attendance, they belong to no grid cell, and
-- constraining them would make the importer refuse rows it is explicitly required to keep.
-- The same predicate is what exempts closed-month leftovers, badge reprocesses
-- (`import.service.ts:2695`, `:2837`) and identity merge (`movers.ts:333`).
--
-- WHY `person_id` AND NOT THE CONTRACT: R1 — «Effective segments of one **person** never
-- overlap, across all their contracts». A person working two contracts on one day would
-- otherwise pass, and §15.6 records that this subsumes the write-time cross-contract overlap
-- check. PD-661's live money gate stays for legacy rows and as defence in depth.
--
-- `tstzrange(in_at, out_at, '[)')` IS HALF-OPEN, which is what lets a split shift's segments
-- TOUCH (14:00 out, 14:00 in) without colliding — §16's back-to-back segments are legal and
-- a closed range would refuse every one of them.
--
-- DEFERRABLE INITIALLY DEFERRED, and the deferral is not politeness: the from-to correction
-- inserts the replacement pair and only THEN points the earlier ones at it
-- (`offline-capture.ts:629-658`), because the supersede link references the new row. An
-- immediate check would refuse a transaction that is momentarily and correctly mid-way.
-- Putting the question at COMMIT is also what makes it a statement about the settled day
-- rather than about the order two statements happened to be written in.
ALTER TABLE punch_pair
  ADD CONSTRAINT punch_pair_effective_segments_do_not_overlap
  EXCLUDE USING gist (
    person_id WITH =,
    tstzrange(in_at, out_at, '[)') WITH &&
  )
  WHERE (employment_contract_id IS NOT NULL
         AND superseded_by_pair_id IS NULL
         AND held_by_item_id IS NULL)
  DEFERRABLE INITIALLY DEFERRED;

COMMENT ON CONSTRAINT punch_pair_effective_segments_do_not_overlap ON punch_pair IS
  'PD-673 R1/R7 — EFFECTIVE segments of one person never overlap, across all their contracts. '
  'The predicate is the ONE effective-segment definition in '
  'api/src/operations/attendance/segments/effective-segments.ts (attributed, not superseded, '
  'not held, complete), so the database and every reader agree about which segments count; a '
  'held segment is structurally exempt because it must be STORED (R2) without being counted '
  '(R3). DEFERRABLE INITIALLY DEFERRED so the insert-then-supersede order of a from-to '
  'correction commits (offline-capture.ts:629-658) and so the question is asked of the settled '
  'day, not of statement order. Unattributed pairs are exempt: they are evidence with no '
  'contract, not attendance. Writers must decide held-or-effective BEFORE setting the contract '
  '(upsertAttributedRecord, under a per-person advisory lock) — an import may not rely on '
  'catching 23P01, because R2 forbids dropping the row it would have to drop.';
