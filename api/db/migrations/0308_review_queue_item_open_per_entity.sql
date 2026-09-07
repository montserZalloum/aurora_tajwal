-- 0308 · one open item per subject was never one open item per ENTITY
--
-- P3-FIX-08 (PD-251; tasks.md row P3-FIX-08). `0302:130-135` declared
-- `review_queue_item_one_open_per_subject` as a partial UNIQUE on `(kind, subject_key) WHERE
-- status <> 'resolved'` — no entity column — and `subject_key` is `md5(subject_ref::text)`
-- (`0302:60`), with `SUBJECT_REF_KEYS` carrying no entity for any of the twenty kinds. Two
-- legal entities can raise the identical subject (the same `punch_event_id`, the same
-- `{person_id, entry_date}`), and the second entity's INSERT was suppressed by the first
-- entity's still-open row: `ON CONFLICT (kind, subject_key) WHERE status <> 'resolved' DO
-- NOTHING` counts as a hit across entities, and a caller that re-reads by subject gets a
-- FOREIGN row's id back.
--
-- THE FIX IS THE INDEX, NOT THE SUBJECT. Putting the entity into `subject_ref` would mean
-- editing `SubjectRefByQueueKind` and `SUBJECT_REF_KEYS` for all twenty kinds (satisfies-
-- checked against each other, `queue.ts:176-182`), would change the md5 a human reads in an
-- error message (`0302:57-58`), would invalidate every existing row's `subject_key`, and
-- would touch every detector across phases 3-5. Widening the UNIQUE index by one column does
-- none of that: the same digest still means the same subject, and «the same subject» is now
-- scoped by entity, matching every other row in this schema (CONVENTIONS §3 — every scoped
-- table carries `legal_entity_id`).
--
-- `review-queue-writer.ts`'s `ON CONFLICT` target moves to `(legal_entity_id, kind,
-- subject_key)` in the SAME commit as this migration: `ON CONFLICT (col-list)` is index
-- inference, and either half alone answers every queue INSERT with a 42P10 undefined-index
-- error, not a graceful fallback.

DROP INDEX review_queue_item_one_open_per_subject;

CREATE UNIQUE INDEX review_queue_item_one_open_per_subject
  ON review_queue_item (legal_entity_id, kind, subject_key)
  WHERE status <> 'resolved';
