-- Mark the reserved job actor explicitly so human-account reads share one predicate.
ALTER TABLE user_account
  ADD COLUMN is_system BOOLEAN NOT NULL DEFAULT false;

UPDATE user_account
   SET is_system = true,
       display_name = 'النظام'
 WHERE id = 'system';

COMMENT ON COLUMN user_account.is_system IS
  'Reserved non-human actor. Exclude from human account lists, eligibility, and authentication.';
