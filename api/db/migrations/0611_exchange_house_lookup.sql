-- 0611 · شركات الصرافة becomes a reference list, and the profile points at one
--
-- Requirements §7-7 made the BANK a lookup for a concrete reason: «البنك الأهلي الأردني»
-- typed twice, two different ways, is a payment file that bounces on a spelling. The
-- exchange house was left as free text in 0104 and it carries the SAME risk against a
-- larger number — case I6 is 141,220 JOD paid through العلاونة with no coordinates at
-- all, and I1 is 346 of 456 shutdown rows on that one channel. A house named in prose
-- cannot be archived, cannot be counted, and cannot be corrected in one place.
--
-- So `exchange_house` joins the A-6 family as a seventh table with the same shape as the
-- other six (code · name_ar · name_en · archived_at), and the profile gets
-- `exchange_house_id` beside `bank_id`.
--
-- THE TEXT COLUMN STAYS, and it is not a duplicate concept. `person_disbursement_profile`
-- .exchange_house is now what `.swift` already is for a bank transfer: the value the
-- SERVICE derives from the chosen reference row at write time and stores beside the id,
-- because phase 5 copies the profile's coordinates into `payment_instruction.channel_data`
-- at creation and never re-reads them (PD-375). A house renamed in the catalogue in June
-- must not rewrite May's payment file, so the instruction needs a name that was true on
-- the day it was filed — and that name comes off the profile row. The ID is what the
-- operator chooses and what archiving, counting and correcting work through; the TEXT is
-- the snapshot the payment file carries.
--
-- Nothing is backfilled here. A pre-existing row's free text is the only record of which
-- house it named, and the mapping from those strings onto catalogue rows is knowledge the
-- SEED has (`api/db/seed/p1/lookups.ts` names the three houses the client uses) and a
-- migration does not; `linkSeededExchangeHouses()` links them there, by exact name, where
-- the mapping is written down. An unmatched historical row keeps its text, keeps
-- resolving, and is repaired the next time somebody saves that man's channel.

CREATE TABLE exchange_house (
  id            TEXT PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  name_ar       TEXT NOT NULL,
  name_en       TEXT,
  archived_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE exchange_house IS
  'A-6 «شركات الصرافة» — the seventh lookup. Requirements §7-7''s argument about banks, '
  'applied to the channel case I1 puts 346 of 456 shutdown rows on: the house a man is '
  'paid through is a reference row with an editor, never a name typed into a form. '
  'Archived and never deleted (INV-10), so every settled payment still resolves the house '
  'it named.';

ALTER TABLE person_disbursement_profile
  ADD COLUMN exchange_house_id TEXT REFERENCES exchange_house(id);

COMMENT ON COLUMN person_disbursement_profile.exchange_house_id IS
  'The chosen house, from the lookup. What the operator picks and what archiving and the '
  'usage count work through — the same relationship bank_id has to bank.';

COMMENT ON COLUMN person_disbursement_profile.exchange_house IS
  'The house''s name AS OF THIS ROW''S WRITE, derived by the service from exchange_house_id '
  'and stored beside it — never typed. Phase 5 copies it into payment_instruction.'
  'channel_data at creation and never re-reads it (PD-375), so a house renamed in the '
  'catalogue must not rewrite a filed payment file. Historical rows written before 0611 '
  'carry the text with no id, and they keep resolving.';

COMMENT ON COLUMN person_disbursement_profile.swift IS
  'The beneficiary BIC, derived by the service from bank.swift at write time — the '
  'operator is never asked to type it. A bank whose lookup row has no BIC (several local '
  'banks are paid by IBAN alone) leaves this NULL, which phase 5''s bankChannelDataSchema '
  'already allows: swift is nullish there, iban and account_name are not.';
