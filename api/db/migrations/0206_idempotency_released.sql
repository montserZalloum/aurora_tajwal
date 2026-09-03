-- 0206 · the state an idempotency claim needed and did not have
--
-- `IdempotencyInterceptor.release()` — the branch that runs when the winning handler THROWS
-- — issued `DELETE FROM idempotency_key`. The application role has no DELETE grant on any
-- table (migration 0002, INV-10, deliberately blanket), so that DELETE raised
-- `permission denied`, and because the rejection replaced the original error the caller
-- received `500 InternalServerError` in place of the 4xx the handler had actually raised.
--
-- Every mutating endpoint in the system is behind this interceptor and CONVENTIONS §4 has
-- them all accept `Idempotency-Key`, so this stood between a caller and the reason for
-- every domain refusal they would ever hit while sending one.
--
-- It had never run in a test. Phase 0's `gates/p0/idempotency.spec.ts` covers the success
-- path and the key conflict, and a key conflict is raised BEFORE the handler runs — so the
-- `catchError` branch was unreachable from the suite that owns it. Found in phase 2 by
-- P2-T10's lane, which could not edit the platform and worked around it in its own
-- controller; that workaround is removed with this migration.
--
-- The repair is the one CONVENTIONS §3 prescribes wherever a delete is wanted: a state,
-- not a DELETE. `released` says exactly what happened — a claim was taken, the work failed,
-- and the key is free for a genuine retry — and it says it in the row rather than in the
-- absence of one, which is also the difference between a retry that proceeds and a retry
-- that waits on `waitForComplete` until it times out.

ALTER TABLE idempotency_key DROP CONSTRAINT idempotency_key_state_check;

ALTER TABLE idempotency_key
  ADD CONSTRAINT idempotency_key_state_check
  CHECK (state IN ('in_flight', 'complete', 'released'));

COMMENT ON COLUMN idempotency_key.state IS
  'in_flight = claimed, running. complete = the response is stored and replays serve it. '
  'released = the handler threw and the key is free to be claimed again (P2-FIX-01). '
  'A state rather than a DELETE: the app role has no DELETE grant anywhere (INV-10).';
