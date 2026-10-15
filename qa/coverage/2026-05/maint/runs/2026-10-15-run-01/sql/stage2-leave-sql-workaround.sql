\set ON_ERROR_STOP on
\pset pager off
BEGIN;

-- Approved WORKAROUND LEAVE-SQL. Refuse before mutation unless this exact QA DB is selected.
DO $$
BEGIN
  IF current_database() <> 'tajwal_qa_maint05_202605' THEN
    RAISE EXCEPTION 'WORKAROUND LEAVE-SQL refused: current_database() is %', current_database();
  END IF;
END $$;

SELECT current_database() AS guarded_database;

DO $$
DECLARE
  n integer;
BEGIN
  SELECT count(*) INTO n FROM legal_entity WHERE code = 'TAJWAL' AND is_default IS TRUE AND status = 'active';
  IF n <> 1 THEN RAISE EXCEPTION 'WORKAROUND LEAVE-SQL expected exactly one active default TAJWAL legal entity, got %', n; END IF;

  SELECT count(*) INTO n FROM leave_type lt
    JOIN legal_entity e ON e.id = lt.legal_entity_id
   WHERE e.code = 'TAJWAL' AND e.is_default IS TRUE AND e.status = 'active'
     AND lt.name_ar = 'إجازة مرضية' AND lt.kind = 'sick' AND lt.archived_at IS NULL;
  IF n <> 1 THEN RAISE EXCEPTION 'WORKAROUND LEAVE-SQL expected exactly one active sick type, got %', n; END IF;

  SELECT count(*) INTO n FROM person
   WHERE id IN (
     '01M4Z3EV5ZYABF8VCGCCBAN6DT', -- N01
     '01M4Z3FPVP657JJTF977KG25H7', -- N07
     '01M4Z3H07JE7FDHCSGDTZ3TB9M', -- N16
     '01M4Z3J01ZWFNNCHKANA528H99'  -- N23
   );
  IF n <> 4 THEN RAISE EXCEPTION 'WORKAROUND LEAVE-SQL expected all four target persons, got %', n; END IF;

  SELECT count(*) INTO n FROM leave_balance lb
    JOIN leave_type lt ON lt.id = lb.leave_type_id
    JOIN legal_entity e ON e.id = lb.legal_entity_id
   WHERE e.code = 'TAJWAL' AND e.is_default IS TRUE AND lt.name_ar = 'إجازة مرضية'
     AND lb.person_id IN (
       '01M4Z3EV5ZYABF8VCGCCBAN6DT',
       '01M4Z3FPVP657JJTF977KG25H7',
       '01M4Z3H07JE7FDHCSGDTZ3TB9M',
       '01M4Z3J01ZWFNNCHKANA528H99'
     ) AND lb.source = 'opening';
  IF n <> 0 THEN RAISE EXCEPTION 'WORKAROUND LEAVE-SQL found % existing sick opening rows for target persons; inspect before proceeding', n; END IF;

  SELECT count(*) INTO n FROM leave_request lr
   WHERE lr.leave_type_id = (
       SELECT lt.id FROM leave_type lt JOIN legal_entity e ON e.id = lt.legal_entity_id
        WHERE e.code = 'TAJWAL' AND e.is_default IS TRUE AND lt.name_ar = 'إجازة مرضية' AND lt.kind = 'sick' AND lt.archived_at IS NULL
     )
     AND lr.person_id IN (
       '01M4Z3EV5ZYABF8VCGCCBAN6DT',
       '01M4Z3FPVP657JJTF977KG25H7',
       '01M4Z3H07JE7FDHCSGDTZ3TB9M',
       '01M4Z3J01ZWFNNCHKANA528H99'
     ) AND lr.status = 'requested';
  IF n <> 14 THEN RAISE EXCEPTION 'WORKAROUND LEAVE-SQL expected 14 pending sick requests, got %', n; END IF;

  SELECT count(*) INTO n FROM leave_request lr
   WHERE lr.leave_type_id = (
       SELECT lt.id FROM leave_type lt JOIN legal_entity e ON e.id = lt.legal_entity_id
        WHERE e.code = 'TAJWAL' AND e.is_default IS TRUE AND lt.name_ar = 'إجازة مرضية' AND lt.kind = 'sick' AND lt.archived_at IS NULL
     )
     AND lr.person_id IN (
       '01M4Z3EV5ZYABF8VCGCCBAN6DT',
       '01M4Z3FPVP657JJTF977KG25H7',
       '01M4Z3H07JE7FDHCSGDTZ3TB9M',
       '01M4Z3J01ZWFNNCHKANA528H99'
     ) AND lr.status = 'approved';
  IF n <> 4 THEN RAISE EXCEPTION 'WORKAROUND LEAVE-SQL expected four previously approved sick requests, got %', n; END IF;
END $$;

\echo 'BEFORE: all sick-balance ledger rows for N01, N07, N16, N23'
WITH target(alias, person_id) AS (VALUES
  ('N01', '01M4Z3EV5ZYABF8VCGCCBAN6DT'),
  ('N07', '01M4Z3FPVP657JJTF977KG25H7'),
  ('N16', '01M4Z3H07JE7FDHCSGDTZ3TB9M'),
  ('N23', '01M4Z3J01ZWFNNCHKANA528H99')
)
SELECT t.alias, lb.id, lb.as_of::text AS as_of, lb.opening_days::text AS opening_days,
       lb.accrued::text AS accrued, lb.taken::text AS taken, lb.adjusted::text AS adjusted,
       lb.available::text AS available, lb.contract_year_anchor::text AS contract_year_anchor,
       lb.source, lb.reason_code_id
  FROM target t
  LEFT JOIN leave_balance lb ON lb.person_id = t.person_id
  JOIN leave_type lt ON lt.id = lb.leave_type_id AND lt.name_ar = 'إجازة مرضية' AND lt.kind = 'sick'
  JOIN legal_entity e ON e.id = lb.legal_entity_id AND e.is_default IS TRUE
 ORDER BY t.alias, lb.as_of, lb.id;

WITH target(alias, person_id) AS (VALUES
  ('N01', '01M4Z3EV5ZYABF8VCGCCBAN6DT'),
  ('N07', '01M4Z3FPVP657JJTF977KG25H7'),
  ('N16', '01M4Z3H07JE7FDHCSGDTZ3TB9M'),
  ('N23', '01M4Z3J01ZWFNNCHKANA528H99')
), inserted AS (
  INSERT INTO leave_balance
    (id, legal_entity_id, person_id, leave_type_id, as_of, opening_days, accrued, taken,
     adjusted, available, contract_year_anchor, source, reason_code_id)
  SELECT gen_random_uuid()::text, e.id, t.person_id, lt.id,
         DATE '2026-01-01', 14.00, 0, 0, 0, 14.00, DATE '2026-01-01', 'opening', NULL
    FROM target t
    JOIN legal_entity e ON e.code = 'TAJWAL' AND e.is_default IS TRUE AND e.status = 'active'
    JOIN leave_type lt ON lt.legal_entity_id = e.id AND lt.name_ar = 'إجازة مرضية' AND lt.kind = 'sick' AND lt.archived_at IS NULL
  RETURNING id, legal_entity_id, person_id, leave_type_id, as_of, opening_days, accrued, taken,
            adjusted, available, contract_year_anchor, source, reason_code_id
)
SELECT t.alias, i.id, i.legal_entity_id, i.person_id, i.leave_type_id, i.as_of::text AS as_of,
       i.opening_days::text AS opening_days, i.accrued::text AS accrued, i.taken::text AS taken,
       i.adjusted::text AS adjusted, i.available::text AS available,
       i.contract_year_anchor::text AS contract_year_anchor, i.source, i.reason_code_id
  FROM inserted i JOIN target t ON t.person_id = i.person_id
 ORDER BY t.alias;

\echo 'AFTER: sick-balance ledger rows for N01, N07, N16, N23'
WITH target(alias, person_id) AS (VALUES
  ('N01', '01M4Z3EV5ZYABF8VCGCCBAN6DT'),
  ('N07', '01M4Z3FPVP657JJTF977KG25H7'),
  ('N16', '01M4Z3H07JE7FDHCSGDTZ3TB9M'),
  ('N23', '01M4Z3J01ZWFNNCHKANA528H99')
)
SELECT t.alias, lb.id, lb.as_of::text AS as_of, lb.opening_days::text AS opening_days,
       lb.accrued::text AS accrued, lb.taken::text AS taken, lb.adjusted::text AS adjusted,
       lb.available::text AS available, lb.contract_year_anchor::text AS contract_year_anchor,
       lb.source, lb.reason_code_id
  FROM target t
  JOIN leave_balance lb ON lb.person_id = t.person_id
  JOIN leave_type lt ON lt.id = lb.leave_type_id AND lt.name_ar = 'إجازة مرضية' AND lt.kind = 'sick'
  JOIN legal_entity e ON e.id = lb.legal_entity_id AND e.is_default IS TRUE
 ORDER BY t.alias, lb.as_of, lb.id;

COMMIT;
