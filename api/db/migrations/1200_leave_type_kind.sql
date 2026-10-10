-- Leave behaviour belongs to an explicit type classification, not a mutable/display code.
DO $$
BEGIN
  IF EXISTS (
    SELECT legal_entity_id, lower(code)
      FROM leave_type
     WHERE lower(code) IN ('annual', 'sick', 'bereavement', 'unpaid')
     GROUP BY legal_entity_id, lower(code)
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'cannot backfill leave_type.kind: duplicate case-folded legal kinds exist within a legal entity';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM migration_control_total t
      JOIN opening_balance_batch b ON b.id = t.batch_id
     WHERE t.key LIKE 'leave_liability_days:%'
       AND NOT EXISTS (
         SELECT 1 FROM leave_type lt
          WHERE lt.legal_entity_id = b.legal_entity_id
            AND t.key = 'leave_liability_days:' || lt.code
       )
  ) THEN
    RAISE EXCEPTION 'cannot migrate leave control totals: a leave_liability_days code does not match a leave type in its batch legal entity';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM migration_control_total legacy
      JOIN opening_balance_batch b ON b.id = legacy.batch_id
      JOIN leave_type lt ON lt.legal_entity_id = b.legal_entity_id
                        AND legacy.key = 'leave_liability_days:' || lt.code
      JOIN migration_control_total already_migrated
        ON already_migrated.batch_id = legacy.batch_id
       AND already_migrated.key = 'leave_liability_days:' || lt.id
     WHERE legacy.key <> already_migrated.key
  ) THEN
    RAISE EXCEPTION 'cannot migrate leave control totals: a batch already contains both a leave code key and its leave type id key';
  END IF;
END
$$;

ALTER TABLE leave_type
  ADD COLUMN kind TEXT NOT NULL DEFAULT 'other'
  CHECK (kind IN ('annual', 'sick', 'bereavement', 'unpaid', 'other'));

UPDATE leave_type
   SET kind = lower(code)
 WHERE lower(code) IN ('annual', 'sick', 'bereavement', 'unpaid');

CREATE UNIQUE INDEX leave_type_entity_kind
  ON leave_type (legal_entity_id, kind)
  WHERE kind <> 'other' AND archived_at IS NULL;

UPDATE migration_control_total t
   SET key = 'leave_liability_days:' || lt.id
  FROM opening_balance_batch b, leave_type lt
 WHERE b.id = t.batch_id
   AND lt.legal_entity_id = b.legal_entity_id
   AND t.key = 'leave_liability_days:' || lt.code;
