-- 0307 · `physical_rows` becomes a column, because a fact nothing can query is not a fact
--
-- PD-130 gave `import_batch` a THIRD count and no column to hold it:
--
--     row_count      1,560   the rows the parser READ            (= CleaningSummary.parsed_rows)
--     inserted_count 1,557   the punch_events that LANDED        (1,560 − 3 natural-key twins)
--     physical_rows  1,708   the LINES IN THE FILE               ← this migration
--
-- The 148-line gap is 1 title + 1 window line + 37 section headers + 37 column-header rows
-- + 72 blanks. `gate.md:31` asks the operator for this number by name, and `l2` and `c1`
-- both assert it off the batch row.
--
-- WHY A COLUMN AND NOT A KEY IN `cleaning_report`. That JSONB is the «has cleaning run?»
-- signal: `punch.ts:257-263` makes its emptiness meaningful, which is INV-7's blank-versus-
-- zero distinction applied to a batch, and 0300 had already moved `inserted_count` OUT of it
-- «where nothing could query it» (`punch.ts:241-244`). A third count hidden in the same JSONB
-- would be the same mistake a third time, and it would put two writers — the importer at
-- ingest and the cleaning job at its summary — on one value with no merge rule.
--
-- WHY 0307 AND NOT 0308. `punch.ts:190-192` and `api/test/fixtures/p3/index.ts:534-535` both
-- already name `0307` as this migration's slot, in landed code. P3-T20's index tuning, which
-- also claimed 0307 after P3-FIX-01 took 0306, moves to `0308_attendance_indexes.sql`;
-- `tasks.md:105` is corrected in the same commit. T20 has not started, so it is the cheaper
-- of the two to move.
--
-- NOT NULL DEFAULT 0 rather than nullable: every batch has a physical size, and `0` on the
-- rows that predate this column is a number the console can render. No column-level GRANT is
-- needed — `import_batch` takes its SELECT/INSERT/UPDATE from 0002's table-level defaults;
-- 0300's column-level grant is on `punch_event` alone.

ALTER TABLE import_batch
  ADD COLUMN physical_rows INTEGER NOT NULL DEFAULT 0;

COMMENT ON COLUMN import_batch.physical_rows IS
  'PD-130: LINES IN THE FILE (1,708 on the July corpus), never the rows parsed (row_count, '
  '1,560) and never the punches landed (inserted_count, 1,557). NEVER CONFLATE THE GAP WITH '
  'THE UNPAIRED COUNT: 1,708 - 1,560 = 148, and 148 is also expected.unpaired_naive — two '
  'unrelated facts that share a number. Written once, by the importer, at ingest; the cleaning '
  'job READS it back into CleaningSummary.physical_rows and never recomputes it.';
