-- 0604 · external-user lifecycle: offboarding side and sponsor (PD-451)
--
-- PD-451: names follow the landed schema where the phase-6 spec renamed it. No
-- invitation_token table (invitations stay on user_account per 0107's 72-hour TTL);
-- commercial_contract.external_reverify_days (0105) is spec §1.2's reverification_days
-- and is NOT renamed. The only genuinely missing pieces are the two columns spec §1.2
-- lists that 0105 never carried: offboarded_side and sponsor_user_id — checked against
-- 0105_iam_completion.sql (external_user_link: user_account_id, client_id,
-- contact_email, sponsor_contact, verified_at, reverify_due_at, reverify_interval_days,
-- invited_by, invited_at, offboarded_at, offboarded_reason, offboarded_by) — neither
-- exists there.

ALTER TABLE external_user_link
  ADD COLUMN offboarded_side TEXT CHECK (offboarded_side IN ('tajwal', 'client')),
  ADD COLUMN sponsor_user_id TEXT REFERENCES user_account(id);

COMMENT ON COLUMN external_user_link.offboarded_side IS
  'Spec §1.2 PLAN, §2.9. Which side offboarded the rep — Tajwal or the client''s own '
  'delegated admin. NULL until offboarded.';
COMMENT ON COLUMN external_user_link.sponsor_user_id IS
  'Spec §1.2 PLAN. The staff sponsor (commercial owner) who vouches for this external '
  'account, distinct from sponsor_contact (0105, a free-text contact at the client). '
  'NULL is legal: 0105''s seeded U-171 predates this column.';

-- DEVIATION, reported under PD-190 rather than implemented: the brief for this
-- migration also specifies
--   CHECK (offboarded_at IS NULL OR offboarded_side IS NOT NULL) NOT VALID
-- and NOT VALID does not mean what that instruction needed it to mean. NOT VALID skips
-- the initial scan of EXISTING rows; it does not relax enforcement on rows written
-- AFTER the constraint lands. api/src/kernel/iam/external.service.ts:544-570
-- (`PgExternalUserService.offboard`, untouched by this task — T01a may not edit
-- api/src except partition-maintenance.ts) sets offboarded_at/offboarded_reason/
-- offboarded_by and NEVER offboarded_side (`OffboardUserInput` carries no `side`
-- field at all, contracts/src/... — also out of this task's file set). PD-450 records
-- that phase 1 shipped this offboard path in full, and it is exercised, green, by
-- api/test/gates/p1/external-lifecycle.spec.ts's "A-18 · the client offboards its own
-- person > offboards, deactivates and records who and why" — which a NOT VALID CHECK
-- added here immediately turns red, because the very next `offboard()` call after this
-- migration violates it. Confirmed by running the migration and that spec: the CHECK
-- as specified raises `external_user_link_offboarded_side_present` on that test.
--
-- Threading `side` through `OffboardUserInput`/the service/the matrix's `portals.*`
-- codes is exactly PD-450's T07 ("the notifications the phase-3 job never wrote,
-- offboarded_side, ending delegations…") — a service-and-contract change, not a
-- migration-shape task. So: the two columns above land (additive, nothing reads or
-- writes offboarded_side yet, nothing breaks); the CHECK does not, until T07 updates
-- the service to set it. Orchestrator decision wanted: reinstate this CHECK (NOT
-- VALID or otherwise) in the same commit that teaches offboard() to write the column.
