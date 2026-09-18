-- 0603 · delegation behaviour: overlap and realm (spec §1.2, §2.8)
--
-- 0105 created `delegation` as CRUD-only and left the two behavioural rules to this
-- phase: overlaps for the same delegator/station are rejected, and a delegation never
-- crosses realms (spec §1.2 PLAN, §2.8).
--
-- PD-39's half-open [from, to) is the convention everywhere else; delegation is the
-- ONE inclusive exception (0105's own decision: `delegation_range CHECK (from_date <=
-- to_date)`, `to_date NOT NULL`), so the EXCLUDE below uses daterange(..., '[]') to
-- match the column CHECK it sits beside rather than silently narrowing it.
--
-- Checked for overlapping live delegations before writing this: no INSERT into
-- `delegation` exists in api/db/seed or api/test/fixtures anywhere in this repository
-- — the table is populated only at runtime, through delegation.service.ts, and every
-- spec that exercises it builds its own rows through the service inside its own test.
-- Nothing in the fixture estate can violate the EXCLUDE below, so it is added directly.

ALTER TABLE delegation ADD CONSTRAINT delegation_no_overlap
  EXCLUDE USING gist (
    from_user_id WITH =,
    coalesce(station_id, '') WITH =,
    daterange(from_date, to_date, '[]') WITH &&
  ) WHERE (revoked_at IS NULL);

COMMENT ON CONSTRAINT delegation_no_overlap ON delegation IS
  'Spec §2.8: "Overlaps for the same delegator and station are rejected." Inclusive '
  '[from, to] to match delegation_range (0105) — the one table in this schema where '
  'PD-39''s half-open convention does not apply, by 0105''s own decision. Scoped to '
  'revoked_at IS NULL: an ended delegation does not block a new one over the same dates.';

-- Spec §1.2 PLAN: "both users must be in the SAME realm … a delegation never crosses
-- realms." `delegation_not_to_self` (0105) already refuses from_user_id = to_user_id
-- as a CHECK and is left as-is; a cross-table comparison (user_account.realm) cannot
-- be a CHECK and needs a trigger.
CREATE FUNCTION delegation_check_same_realm() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  from_realm TEXT;
  to_realm   TEXT;
BEGIN
  SELECT realm INTO from_realm FROM user_account WHERE id = NEW.from_user_id;
  SELECT realm INTO to_realm   FROM user_account WHERE id = NEW.to_user_id;
  IF from_realm IS DISTINCT FROM to_realm THEN
    RAISE EXCEPTION 'delegation crosses realms' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER delegation_same_realm
  BEFORE INSERT OR UPDATE ON delegation
  FOR EACH ROW EXECUTE FUNCTION delegation_check_same_realm();

COMMENT ON FUNCTION delegation_check_same_realm() IS
  'Spec §1.2 PLAN: a delegation never crosses realms — cover for a holiday must not '
  'let a staff account delegate into (or receive from) an external client-rep account. '
  'A trigger, not a CHECK, because it compares two OTHER rows'' realm column.';
