-- PD-673 WS-C4a · `punch_pair.version` — the optimistic-concurrency counter the T-6
-- replace-pair act needs (study §14 rev 5, `POST /punches/pairs/{id}/replace`).
--
-- WHY A MIGRATION, and why it is a COLUMN rather than a timestamp comparison.
--
-- `attendance_record` has carried `version` since phase 1, and `adjustRecordSchema`
-- requires `expected_version` of every adjustment write («an adjustment that carries no
-- version gives the server nothing to compare against, so it applies — last-writer-wins on
-- money-bearing data», §2.15). `POST /punches/pairs/{id}/replace` is the same class of
-- write — a supervisor correcting a pair two people can see at once — and §14 names
-- `expected_version` in its body. Without a counter on the pair there is nothing to compare
-- against, and the alternatives are worse than a column:
--
--   · comparing `created_at` is not the same check: two writes in the same millisecond
--     compare equal, and a clock that moves backwards compares greater;
--   · comparing `superseded_by_pair_id IS NULL` is a liveness check, not a version — it
--     cannot tell «nobody has touched this pair» from «somebody replaced it and the
--     replacement is itself a pair», and the second case is a collision §2.15 refuses.
--
-- THE COLUMN IS ADDITIVE AND DORMANT, the same shape as WS-B's `origin`: `1` on every
-- existing row means «as it stands, untouched since the model started counting», and a
-- `manualPair` response carries `1` for the pair it just created. Existing T-6 clients are
-- unaffected — the read is additive, and the compare is the service's, exactly as
-- `manual-entry.service.ts:706` compares `before.version !== input.expected_version` for
-- `PUT /attendance/{id}` rather than asking the database to do it.
--
-- NO TRIGGER, DELIBERATELY. A trigger firing on every UPDATE would also fire on the
-- supersede link being set — the one write every other path performs — and the replace act
-- BUMPING the pair it supersedes is the point of the column. A trigger would double-count
-- the very update that sets the link.

ALTER TABLE punch_pair
  ADD COLUMN version INTEGER NOT NULL DEFAULT 1;

-- NOTE THE SINGLE-LITERAL COMMENT, and why it is not wrapped the way the other migrations
-- wrap theirs: `COMMENT ON … IS` takes a string CONSTANT on this server, so `'a' || 'b'` is
-- a syntax error. Verified against tajwal's own 1151, which uses one literal for the same
-- reason. The prose lives in the header above, which is where a reader looks first anyway.
COMMENT ON COLUMN punch_pair.version IS
  '§2.15 optimistic-concurrency counter for the segment WRITES: POST /punches/pairs/{id}/replace and the edited conflict resolution. Defaults to 1, so every pre-existing row reads as untouched since PD-673 started counting. Bumped by the writing act itself, on the pair it supersedes and on the replacement it inserts. The compare is the service, exactly as attendance_record.version is on PUT /attendance/{id}.';
