-- 0110 · withdrawing a role grant or a data scope takes effect NOW, not tomorrow
--
-- `user_role` and `data_scope` are dated grants with a DATE range and a CHECK that
-- forbids a zero-length one (`valid_from < valid_to`, 0005). A-13's «set the complete
-- list» endpoints withdraw a grant the new list no longer names by CLOSING it, because
-- there is no DELETE grant (INV-10) and an erased grant is a period of access nobody can
-- account for afterwards. That is right. What it could not express is a grant withdrawn
-- on the day it starts — or before it starts at all: the closing date had to be
-- `valid_from + 1 day`, so the withdrawn grant stayed live for that whole day, and a
-- future-dated one came into force on its start date exactly as if nobody had withdrawn
-- it. An admin who granted `super_admin` by mistake and corrected it thirty seconds later
-- was told the correction had been saved while the account kept the role until midnight.
--
-- A date cannot say «this stopped at 14:07». A timestamp can, so the withdrawal is its
-- own column rather than a smaller `valid_to`: the row stays, its dates keep saying what
-- was granted and from when, and `withdrawn_at` says when somebody took it back. Every
-- reader of a live grant filters on it.

ALTER TABLE user_role  ADD COLUMN withdrawn_at TIMESTAMPTZ;
ALTER TABLE data_scope ADD COLUMN withdrawn_at TIMESTAMPTZ;

COMMENT ON COLUMN user_role.withdrawn_at IS
  'When this grant was taken back, if it was. A withdrawn grant is never deleted '
  '(INV-10) and its valid_from/valid_to keep saying what was granted; every read of a '
  'LIVE grant adds `withdrawn_at IS NULL`. Set instead of shortening valid_to so that a '
  'grant withdrawn on the day it starts stops immediately rather than at midnight.';

COMMENT ON COLUMN data_scope.withdrawn_at IS
  'When this scope was taken back, if it was. See user_role.withdrawn_at.';

-- The no-overlap exclusions in 0005 still cover withdrawn rows, which is correct: a
-- withdrawn grant and a fresh one for the same role over the same period would be two
-- statements about one fact, and the second is an amendment of the first, not a sibling.
