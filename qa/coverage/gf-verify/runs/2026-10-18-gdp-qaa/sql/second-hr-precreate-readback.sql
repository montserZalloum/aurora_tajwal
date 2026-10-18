BEGIN READ ONLY;
SELECT count(*) AS existing_hr2_alias
FROM user_account WHERE login='QA-GOLD05-HR2';
SELECT count(DISTINCT u.id) AS active_hr_accounts_before_hr2_setup
FROM user_account u JOIN user_role ur ON ur.user_account_id=u.id JOIN role r ON r.id=ur.role_id
WHERE u.status='active' AND r.code='hr' AND ur.withdrawn_at IS NULL
  AND ur.valid_from <= DATE '2026-05-31' AND (ur.valid_to IS NULL OR ur.valid_to >= DATE '2026-05-01');
ROLLBACK;
