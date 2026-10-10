-- 1193 · the application role may remove an unused attendance chain (PD-720 §3)
--
-- `ChainService.remove` deletes a site or department chain and its stations, and only while
-- no approval names them. 0601 granted the app role no DELETE on either table, because a
-- chain was never removed before; the grant is the only change this needs.

DO $$
DECLARE app TEXT := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('GRANT DELETE ON approval_station, approval_chain TO %I', app);
END
$$;
