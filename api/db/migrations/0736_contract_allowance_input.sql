-- 0736 · E-3 can WRITE a contract's recurring allowances (E2E-R02-003)
--
-- `contract_allowance` (0513, PD-371) carries the AMOUNT a contract's allowance pays:
-- one effective-dated row per (contract, type), `scope` selecting the §2.8 formula
-- (general / personal / purpose / bonus). The table and T09's calculator landed, but
-- nothing could WRITE a row except a fixture: E-3's add/amend dialogs had no allowance
-- control and no route existed, so the customer's recurring allowance (Run 02: a general
-- allowance 50/50/50/0 and a personal allowance 50) could not be captured through the
-- product. This migration is the schema half of the missing input path.
--
-- Two model changes make the E-3 control's vocabulary — `scope`, the §2.8 formula —
-- the thing the operator actually chooses:
--
--   1. `allowance_type_id` becomes NULLABLE. `allowance_type` is the A-6 CATALOGUE
--      (transport, housing, …); an E-3 recurring allowance is defined by its §2.8 scope
--      and amount, and the catalogue link is optional metadata. 0513 priced the row by
--      `scope` alone (the allowance calculator reads no `allowance_type_id`), so a row
--      with no catalogue type prices identically.
--
--   2. A same-SCOPE window may not overlap on one contract, exactly as a same-TYPE
--      window may not (0513's `contract_allowance_no_overlap`). With `scope` the
--      operator's chosen type, «no two general allowances over the same days» is
--      enforced at the database, not only in the service. The two constraints are
--      complementary: the old one keys on a non-null `allowance_type_id`, this one on
--      `scope`, and the calculator's own read uses `scope`.
--
-- `note` is the free text E-3 captures and shows on the row/detail. The write's required
-- reason is the audit event's and is kept separately (BR-16).
--
-- Grants: inherited from 0513 — SELECT, INSERT, UPDATE, never DELETE (INV-10).

ALTER TABLE contract_allowance
  ALTER COLUMN allowance_type_id DROP NOT NULL,
  ADD COLUMN note TEXT;

ALTER TABLE contract_allowance
  ADD CONSTRAINT contract_allowance_scope_no_overlap EXCLUDE USING gist (
    employment_contract_id WITH =,
    scope WITH =,
    daterange(valid_from, valid_to, '[)') WITH &&
  );

COMMENT ON COLUMN contract_allowance.allowance_type_id IS
  'Optional A-6 catalogue link (0513, PD-371). NULL for an E-3 recurring allowance, whose '
  'identity is its §2.8 `scope` + `amount` (E2E-R02-003); the allowance calculator reads '
  'neither column.';
COMMENT ON COLUMN contract_allowance.note IS
  'E-3''s free-text note, shown on the contract''s allowance row/detail (0736). The '
  'write''s required reason is the audit event''s, kept separately (BR-16).';
COMMENT ON CONSTRAINT contract_allowance_scope_no_overlap ON contract_allowance IS
  'One window per (contract, scope): an operator-chosen general/personal/purpose '
  'allowance may not overlap itself (E2E-R02-003, 0736). Complements 0513''s '
  'contract_allowance_no_overlap, which keys on allowance_type_id.';
