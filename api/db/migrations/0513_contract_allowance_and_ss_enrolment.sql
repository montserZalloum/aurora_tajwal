-- 0513 · contract_allowance — where a person's allowance AMOUNT lives — and the SS enrolment date
--
-- Two gaps the phase-5 red specs found (P5-T03, lane L3; PD-371 / PD-372) that spec §1 never
-- drew and that no landed table covers:
--
--   1. `allowance_proration` (spec §2.8, PRD §5.5.5) prices `amount × ratio`, and the corpus
--      carries the amount per ROW («150» beside a name; «4 × 50 JD Housekeeping at Cementra»
--      — PRD line 1747 calls them «owner-set»). `allowance_type` (0102) is the A-6 CATALOGUE
--      — code, kind, taxable, prorated — with no amount, because a catalogue row is one type
--      for everybody. The amount is a fact about a CONTRACT: this table is that fact, dated,
--      one row per (contract, type) window, so a rate change is a new row and never an edit
--      (AD-2). `scope` says which formula of §2.8 prices it — general (prorated by
--      worked/pattern days, DD-14), personal (never prorated), purpose (per definition),
--      bonus (per grant, reasoned) — and is a column rather than a property of the type
--      because the corpus shows the SAME type paid as general at one site and personal at
--      another.
--
--   2. `eos` (spec §2.11, DD-6) applies `enrolled_service_share` to service AFTER the SSC
--      enrolment date, and `person` carried `ss_enrolled BOOLEAN` and nothing dated. A boolean
--      cannot split a service span. `ss_enrolled_from` is the date; NULL with `ss_enrolled =
--      true` is «enrolled, date unknown» and the EOS service treats the whole span as enrolled
--      (the conservative reading — it accrues LESS, never more — and the trace says so).
--
-- Grants: inherited from 0002 — SELECT, INSERT, UPDATE, never DELETE (INV-10).

CREATE TABLE contract_allowance (
  id                     TEXT PRIMARY KEY,
  legal_entity_id        TEXT NOT NULL DEFAULT default_legal_entity_id()
                           REFERENCES legal_entity(id),
  employment_contract_id TEXT NOT NULL REFERENCES employment_contract(id),
  allowance_type_id      TEXT NOT NULL REFERENCES allowance_type(id),
  -- Which §2.8 formula prices this row (PD-371). A column, not a property of the type.
  scope                  TEXT NOT NULL
                           CHECK (scope IN ('general', 'personal', 'purpose', 'bonus')),
  amount                 NUMERIC(18, 4) NOT NULL CHECK (amount >= 0),
  valid_from             DATE NOT NULL,
  valid_to               DATE,
  -- A bonus is a reasoned grant (§2.8 «bonus = per grant (reasoned)»).
  reason_code_id         TEXT REFERENCES reason_code(id),
  created_by             TEXT REFERENCES user_account(id),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT contract_allowance_valid_range CHECK (valid_to IS NULL OR valid_to > valid_from),
  CONSTRAINT contract_allowance_bonus_is_reasoned CHECK (scope <> 'bonus' OR reason_code_id IS NOT NULL),
  -- One amount per (contract, type) on any date: two windows may not overlap. btree_gist
  -- is installed by 0001.
  CONSTRAINT contract_allowance_no_overlap EXCLUDE USING gist (
    employment_contract_id WITH =,
    allowance_type_id WITH =,
    daterange(valid_from, valid_to, '[)') WITH &&
  )
);

CREATE INDEX contract_allowance_contract ON contract_allowance (employment_contract_id, valid_from);

COMMENT ON TABLE contract_allowance IS
  'PD-371 (phase 5, P5-T03). The allowance AMOUNT a contract carries, per allowance_type, '
  'effective-dated. allowance_type (0102) is the catalogue and has no amount; this row is '
  'what allowance_proration (spec §2.8) multiplies. `scope` selects the §2.8 formula '
  '(general prorated per DD-14; personal never prorated; purpose per definition; bonus per '
  'reasoned grant). A rate change is a new window, never an edit (AD-2).';
COMMENT ON COLUMN contract_allowance.scope IS
  'general | personal | purpose | bonus — the §2.8 formula. A column because the corpus pays '
  'the same type as general at one site and personal at another.';

ALTER TABLE person ADD COLUMN ss_enrolled_from DATE;

COMMENT ON COLUMN person.ss_enrolled_from IS
  'PD-372 (phase 5). The SSC enrolment date the eos template splits service on (spec §2.11, '
  'DD-6: enrolled service accrues at enrolled_service_share). NULL with ss_enrolled = true '
  'is «enrolled, date unknown»: the whole span counts as enrolled — the reading that accrues '
  'less, never more — and the EOS trace says so.';
