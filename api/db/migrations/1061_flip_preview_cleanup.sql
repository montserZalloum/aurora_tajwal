-- BD-A05: expired, unconsumed flip previews are pruned by owner-role scheduled
-- maintenance. INV-10 forbids both app-role DELETE and SECURITY DEFINER functions.
-- No schema or grant change is needed: migration 0202 already records expiry and
-- consumption, and the maintenance worker observes both before deleting.
COMMENT ON TABLE flip_preview IS
  'Expired unconsumed previews are pruned after a one-day grace by owner-role maintenance; consumed previews remain flip evidence.';
