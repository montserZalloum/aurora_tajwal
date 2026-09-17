-- 0510 · settlement, payment_instruction, payment_file, suspense_balance
--
-- Phase-5 spec §1.7, FR-PAY-16 / BR-13 / INV-6 / INV-13 / INV-14 / INV-17. The entity
-- v1.0 could not represent: a free-date cycle closes as per-month halves (two payslips)
-- while payment must be ONE instruction, and TRUNC(net, 2) must apply ONCE. `settlement`
-- aggregates across contracts AND halves, so the multi-contract person gets one
-- instruction and INV-12's «summed net across sibling slips» has something to sum on.
--
-- TWO GUARDS, EACH THE SECOND SITE OF AN INVARIANT:
--
--   PD-356 / R4 (spec §1.7 PLAN). `net_payable` is written ONLY by `settle()` through
--   truncate(net, 2) — INV-6's second and last truncation. A BEFORE INSERT OR UPDATE
--   trigger raises P5002 for any other writer unless the transaction set
--   `tajwal.settle_write = 'on'` with set_config(..., true) (the 0009/0301 pattern).
--   The trigger guards WHO writes; the plain CHECK
--   `settlement_net_payable_is_truncated_net` guards WHAT is written:
--   net_payable = trunc(net, 2).
--
--   The amount trigger. A payment instruction's amount IS the settlement's net_payable.
--   A BEFORE INSERT OR UPDATE trigger raises P5003 if `NEW.amount` differs from
--   `settlement.net_payable`, or if the settlement is not settled at all (net_payable
--   NULL) — an unsettled settlement cannot be instructed.
--
-- INV-13 half: `CHECK (payment_file_id IS NULL OR status = 'normal')` — a held
-- instruction cannot sit in a file, by construction, and a test proves inserting one is
-- impossible (the file query also reads status = 'normal' only). INV-14:
-- held_by ≠ released_by is a CHECK (§7.3). INV-17's channel_data shape is validated by
-- Zod in packages/contracts/src/payroll/channels.ts, not here.
--
-- PD-357 / R5: `payment_instruction.status` gains 'incomplete' (spec §2.16 — an
-- instruction whose channel_data fails its schema is LISTED as incomplete, not silently
-- paid) and channel codes are ASCII ('bank', 'cash', 'exchange_house', 'wallet'); the
-- Arabic statuses stay Arabic because the corpus and the screens use them verbatim.
--
-- FK ORDERING. `payment_instruction.suspense_balance_id` and `.payment_file_id` name
-- tables created later in THIS file; the columns are nullable and the two FKs are added
-- at the foot, after both tables exist (0400/0402 pattern).
--
-- Grants: inherited from 0002 — SELECT, INSERT, UPDATE, never DELETE (INV-10).
-- settlement and instructions move state in place, so UPDATE stays.

CREATE TABLE settlement (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  -- NULL for a cycle-less monthly settlement; the pair is what UNIQUE below scopes.
  pay_cycle_id       TEXT REFERENCES pay_cycle(id),
  person_id          TEXT NOT NULL REFERENCES person(id),
  period_ref         CHAR(7) NOT NULL
                       CHECK (period_ref ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  -- ALL of this person's slips paid together: the halves of a free-date cycle AND the
  -- sibling slips of concurrent contracts (spec §1.7).
  payslip_ids        TEXT[] NOT NULL CHECK (cardinality(payslip_ids) >= 1),
  gross              NUMERIC(18, 4) NOT NULL,
  deductions         NUMERIC(18, 4) NOT NULL,
  net                NUMERIC(18, 4) NOT NULL,
  -- TRUNC applied ONCE, here and nowhere else (BR-13, INV-6).
  net_payable        NUMERIC(18, 2),
  settled_at         TIMESTAMPTZ,
  settled_by         TEXT REFERENCES user_account(id),
  work_package_ids   TEXT[] NOT NULL DEFAULT '{}',
  status             TEXT NOT NULL DEFAULT 'assembled'
                       CHECK (status IN ('assembled', 'settled', 'superseded')),
  superseded_by_settlement_id TEXT REFERENCES settlement(id),

  -- NULLS NOT DISTINCT: a settlement with a NULL cycle is still one per (NULL, person,
  -- period) — two monthly settlements for the same person-month must collide.
  CONSTRAINT settlement_cycle_person_period UNIQUE NULLS NOT DISTINCT
    (pay_cycle_id, person_id, period_ref),
  -- A `settled` settlement names its net_payable, its time and its actor, together.
  CONSTRAINT settlement_settled_is_complete CHECK (
    status <> 'settled'
    OR (net_payable IS NOT NULL AND settled_at IS NOT NULL AND settled_by IS NOT NULL)),
  -- An `assembled` settlement carries no net_payable yet. A `superseded` one KEEPS
  -- its net_payable (it was settled once), which is why this is not the biconditional.
  CONSTRAINT settlement_assembled_has_no_payable CHECK (
    status <> 'assembled' OR net_payable IS NULL),
  -- INV-6's SECOND truncation site, as a schema fact. The trigger below decides WHO
  -- may write net_payable; this decides WHAT may be written.
  CONSTRAINT settlement_net_payable_is_truncated_net CHECK (
    net_payable = trunc(net, 2))
);

COMMENT ON TABLE settlement IS
  'Spec §1.7, v1.1, FR-PAY-16/BR-13/INV-6. Aggregates a person''s slips across '
  'contracts and across a free-date cycle''s monthly halves into ONE payment entity, so '
  'the multi-contract person receives one instruction and TRUNC(net, 2) is applied once. '
  'net_payable is written only by settle() through a transaction-local GUC guard '
  '(PD-356); the CHECK net_payable = trunc(net, 2) states INV-6''s second site.';
COMMENT ON CONSTRAINT settlement_net_payable_is_truncated_net ON settlement IS
  'INV-6, second and last truncation site. The trigger guards WHO writes net_payable; '
  'this guards WHAT is written — the value must be net truncated toward zero at 2 dp '
  '(BR-13). superseded rows keep their payable, so the CHECK is not a biconditional.';

-- PD-356 / R4. «net_payable is written ONLY by settle()» (spec §1.7 PLAN). settle()
-- sets `tajwal.settle_write = 'on'` transaction-locally; anything else raises P5002.
CREATE FUNCTION settlement_net_payable_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF COALESCE(current_setting('tajwal.settle_write', true), 'off') = 'on' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.net_payable IS NOT NULL THEN
      RAISE EXCEPTION 'net_payable is written only by settle()' USING ERRCODE = 'P5002';
    END IF;
  ELSIF NEW.net_payable IS DISTINCT FROM OLD.net_payable THEN
    RAISE EXCEPTION 'net_payable is written only by settle()' USING ERRCODE = 'P5002';
  END IF;
  RETURN NEW;
END
$$;

COMMENT ON FUNCTION settlement_net_payable_guard() IS
  'PD-356 / R4, spec §1.7. Refuses any write to net_payable outside the settle() path, '
  'which sets tajwal.settle_write = ''on'' with set_config(..., true) so the flag is '
  'transaction-local (0009/0301 pattern). SQLSTATE P5002 is the assertable contract.';

CREATE TRIGGER settlement_net_payable_guard
  BEFORE INSERT OR UPDATE ON settlement
  FOR EACH ROW EXECUTE FUNCTION settlement_net_payable_guard();

CREATE TABLE payment_instruction (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  settlement_id      TEXT NOT NULL REFERENCES settlement(id),
  person_id          TEXT NOT NULL REFERENCES person(id),
  -- PD-357 / R5: ASCII codes; the Arabic labels live in the contracts and the screens.
  channel            TEXT NOT NULL
                       CHECK (channel IN ('bank', 'cash', 'exchange_house', 'wallet')),
  status             TEXT NOT NULL DEFAULT 'normal'
                       CHECK (status IN ('incomplete', 'normal', 'موقف', 'موقف_للمخالصة',
                                         'تمت_المخالصة', 'transferred_على_راتبه')),
  -- INV-12: money that leaves is non-negative, even though a slip's net may not be.
  amount             NUMERIC(18, 2) NOT NULL CHECK (amount >= 0),
  -- Per-channel shape validated by Zod (packages/contracts/src/payroll/channels.ts),
  -- not by a table constraint: the required fields differ by channel.
  channel_data       JSONB NOT NULL DEFAULT '{}'::jsonb,
  held_by            TEXT REFERENCES user_account(id),
  held_at            TIMESTAMPTZ,
  held_reason_code_id TEXT REFERENCES reason_code(id),
  released_by        TEXT REFERENCES user_account(id),
  released_at        TIMESTAMPTZ,
  suspense_balance_id TEXT,
  payment_file_id    TEXT,

  CONSTRAINT payment_instruction_settlement_unique UNIQUE (settlement_id),
  -- INV-14 / §7.3: the holder is never the releaser.
  CONSTRAINT payment_instruction_hold_release_segregated CHECK (
    held_by IS NULL OR released_by IS NULL OR held_by <> released_by),
  -- A «موقف» instruction names who held it, when and why.
  CONSTRAINT payment_instruction_held_is_complete CHECK (
    status <> 'موقف'
    OR (held_by IS NOT NULL AND held_at IS NOT NULL AND held_reason_code_id IS NOT NULL)),
  -- INV-13, first half: a held instruction cannot sit in a payment file.
  CONSTRAINT payment_instruction_filed_is_normal CHECK (
    payment_file_id IS NULL OR status = 'normal')
);

COMMENT ON TABLE payment_instruction IS
  'Spec §1.7, FR-PAY-17. Keyed on the SETTLEMENT (v1.1), not the payslip: one payment '
  'per person per period. channel and status are separate columns (I5). The amount is '
  'the settlement''s net_payable and is enforced by a trigger (P5003), so an unsettled '
  'settlement cannot be instructed and an amount cannot be typed at the payment layer. '
  'A «موقف» is excluded from every file by the file''s own query and by the CHECK.';
COMMENT ON COLUMN payment_instruction.status IS
  'normal | incomplete | موقف | موقف_للمخالصة | تمت_المخالصة | transferred_على_راتبه. '
  'PD-357: ''incomplete'' is added (spec §2.16) — an instruction whose channel_data '
  'fails its schema is LISTED as incomplete, not silently paid. The Arabic statuses '
  'stay Arabic; the corpus and the screens use them verbatim.';
COMMENT ON COLUMN payment_instruction.channel IS
  'PD-357: ASCII codes bank | cash | exchange_house | wallet. The Arabic labels are a '
  'presentation concern in packages/contracts, never a stored value. channel_data''s '
  'per-channel required fields are validated by the contracts'' Zod schemas.';

-- Second write-path guard. The instruction amount IS the settlement net_payable; a
-- mismatch, or a settlement not yet settled, is refused with P5003.
CREATE FUNCTION payment_instruction_amount_is_net_payable() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  expected NUMERIC(18, 2);
BEGIN
  SELECT s.net_payable INTO expected FROM settlement s WHERE s.id = NEW.settlement_id;
  IF expected IS NULL THEN
    RAISE EXCEPTION
      'payment_instruction.amount must equal settlement.net_payable, but settlement % is not settled',
      NEW.settlement_id
      USING ERRCODE = 'P5003';
  END IF;
  IF NEW.amount IS DISTINCT FROM expected THEN
    RAISE EXCEPTION
      'payment_instruction.amount (%) must equal settlement.net_payable (%)',
      NEW.amount, expected
      USING ERRCODE = 'P5003';
  END IF;
  RETURN NEW;
END
$$;

COMMENT ON FUNCTION payment_instruction_amount_is_net_payable() IS
  'Spec §1.7 PLAN. An instruction''s amount is the settlement''s net_payable, never a '
  'typed figure: the trigger reads settlement.net_payable and raises P5003 on a '
  'mismatch or on an unsettled settlement. SQLSTATE P5003 is the assertable contract.';

CREATE TRIGGER payment_instruction_amount_is_net_payable
  BEFORE INSERT OR UPDATE ON payment_instruction
  FOR EACH ROW EXECUTE FUNCTION payment_instruction_amount_is_net_payable();

CREATE TABLE payment_file (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  channel            TEXT NOT NULL
                       CHECK (channel IN ('bank', 'cash', 'exchange_house', 'wallet')),
  scope_ref          TEXT NOT NULL,
  generated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  generated_by       TEXT NOT NULL REFERENCES user_account(id),
  storage_key        TEXT NOT NULL,
  instruction_count  INTEGER NOT NULL CHECK (instruction_count >= 0),
  total              NUMERIC(18, 2) NOT NULL,
  status             TEXT NOT NULL DEFAULT 'generated'
                       CHECK (status IN ('generated', 'transmitted', 'recalled')),
  recalled_at        TIMESTAMPTZ,
  recalled_by        TEXT REFERENCES user_account(id),
  recall_reason_code_id TEXT REFERENCES reason_code(id),
  transmitted_at     TIMESTAMPTZ,
  -- §7 security: the file's hash is recorded and the file is never regenerated in place.
  sha256             TEXT NOT NULL,

  CONSTRAINT payment_file_recalled_is_complete CHECK (
    status <> 'recalled'
    OR (recalled_at IS NOT NULL AND recalled_by IS NOT NULL
        AND recall_reason_code_id IS NOT NULL))
);

COMMENT ON TABLE payment_file IS
  'Spec §1.7 PLAN, INV-13, runbook 4. The file query reads payment_instruction WHERE '
  'status = ''normal'' ONLY — a held instruction cannot be in a file by construction. '
  '`sha256` records what was transmitted and the file is never regenerated in place '
  '(§7 security). Recall after transmission marks the file, moves the affected '
  'instructions to موقف with suspense rows, and the money resurfaces as فروقات.';
COMMENT ON COLUMN payment_file.sha256 IS
  '§7 security: the digest of the written file, recorded at generation. A file whose '
  'contents can change while its digest stays is not evidence of what a bank received.';

CREATE TABLE suspense_balance (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  person_id          TEXT NOT NULL REFERENCES person(id),
  amount             NUMERIC(18, 2) NOT NULL CHECK (amount > 0),
  opened_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  reason             TEXT NOT NULL,
  source             TEXT NOT NULL
                       CHECK (source IN ('hold', 'recall', 'opening_withheld_unvouchered',
                                         'opening_held')),
  source_ref         TEXT,
  cleared_at         TIMESTAMPTZ,
  -- FK so «who cleared it» is checkable rather than typed (0303's phrasing).
  cleared_by         TEXT REFERENCES user_account(id),
  cleared_to_ref     TEXT,

  -- Clearing is one act: the time and the actor move together.
  CONSTRAINT suspense_balance_cleared_pair CHECK (
    (cleared_at IS NULL) = (cleared_by IS NULL))
);

COMMENT ON TABLE suspense_balance IS
  'Spec §1.7 PLAN. A «موقف» net is parked here and stays visible (P-10). `source` '
  'distinguishes the phase-8 opening rows — «سلم لم توزع» (6,470) and «موقف» (568.33) — '
  'from a hold or a recall this phase creates, so an opening balance is never mistaken '
  'for a fresh event.';
COMMENT ON COLUMN suspense_balance.cleared_by IS
  'The actor who cleared the balance. The FK is what makes «who» checkable rather than '
  'typed (0303''s phrasing); it moves together with cleared_at '
  '(suspense_balance_cleared_pair).';

-- ------------------------------------- the deferred foreign keys (see the header)
ALTER TABLE payment_instruction
  ADD CONSTRAINT payment_instruction_suspense_balance_fk
    FOREIGN KEY (suspense_balance_id) REFERENCES suspense_balance(id),
  ADD CONSTRAINT payment_instruction_payment_file_fk
    FOREIGN KEY (payment_file_id) REFERENCES payment_file(id);
