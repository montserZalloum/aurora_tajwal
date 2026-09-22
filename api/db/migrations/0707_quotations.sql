-- 0707 · quotations and a person-specific price — `price_list_item.person_id`
--
-- Spec §1.3, §2.11, third meeting §4.4 and R-9 (orchestrator rulings v2, 22 Sep 2026).
--
-- THE CHAIN THE THIRD MEETING ASKED FOR: quotation → commercial contract → a billing rate
-- on a title / grade / PERSON at a specific client. Acceptance (§2.11) writes
-- `price_list_item` rows (title/grade lines) and PERSON-specific `price_list_item` rows
-- (person lines) for the contract's price list, after a PREVIEW that lists every row it
-- will create. Nothing is silent (spec §1.3 PLAN).
--
-- R-9: `price_list_item.person_id` widens the LIVE index. 0108's
-- `price_list_item_live` was UNIQUE on (price_list_id, billing_title_id, grade_id,
-- hour_class) WHERE archived_at IS NULL; it is dropped and recreated with `person_id`
-- and NULLS NOT DISTINCT, so:
--   · a title row (person_id NULL) and a person row coexist and do not collide;
--   · two TITLE rows with the same key still collide (NULLS NOT DISTINCT — the whole
--     reason the option is here, not Postgres's default where two NULLs are distinct);
--   · the archive-then-restore lifecycle of 0108 is preserved unchanged.
-- «In force on d» is `price_list.valid_from`/`valid_to`: items carry no dates (R-9).
--
-- A-4 learns to ignore person rows: `price-list.service.ts`'s every read/apply predicate
-- and its clone carry the fix, so a person row is neither shown as a duplicate cell nor
-- rewritten/archived by an A-4 apply, and a clone copies it without a primary-key
-- collision (the md5 id includes `person_id`).

-- ------------------------------------------------ price_list_item.person_id (R-9)
ALTER TABLE price_list_item
  ADD COLUMN person_id TEXT REFERENCES person(id);

COMMENT ON COLUMN price_list_item.person_id IS
  'Spec §1.3 / §2.11, R-9: a person-specific quoted rate («قدّمت ماهر كفنيّ بقيمة دينارية»). '
  'It outranks the title×grade item in §2.2 precedence step 1. NULL = a title/grade cell. '
  'Items carry no dates: «in force on d» is price_list.valid_from/valid_to (R-9).';

-- R-9: drop and recreate the live index with `person_id`. NULLS NOT DISTINCT is what keeps
-- two title rows colliding while a title row and a person row (or two different persons) do
-- not. The partial predicate is 0108's, unchanged.
DROP INDEX price_list_item_live;

CREATE UNIQUE INDEX price_list_item_live
  ON price_list_item (price_list_id, billing_title_id, grade_id, hour_class, person_id)
  NULLS NOT DISTINCT
  WHERE archived_at IS NULL;

COMMENT ON INDEX price_list_item_live IS
  'R-9: the live A-4 cell, per person (NULL = title/grade). NULLS NOT DISTINCT so two title '
  'rows collide (Postgres''s default would let them through) while a person row beside its '
  'title row does not. Archived rows sit outside the index (0108).';

-- ------------------------------------------------------------------- quotation
CREATE TABLE quotation (
  id                        TEXT PRIMARY KEY,
  legal_entity_id           TEXT NOT NULL DEFAULT default_legal_entity_id()
                              REFERENCES legal_entity(id),
  client_id                 TEXT NOT NULL REFERENCES client(id),
  number                    TEXT,
  status                    TEXT NOT NULL DEFAULT 'draft'
                              CHECK (status IN ('draft', 'sent', 'accepted', 'rejected',
                                                'expired', 'superseded')),
  title_ar                  TEXT NOT NULL,
  valid_from                DATE NOT NULL,
  valid_to                  DATE,
  currency                  TEXT NOT NULL DEFAULT 'JOD',
  tax_rate                  NUMERIC(6,4) NOT NULL DEFAULT 0.1600,
  prepared_by               TEXT NOT NULL REFERENCES user_account(id),
  prepared_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_by               TEXT REFERENCES user_account(id),
  sent_at                   TIMESTAMPTZ,
  accepted_at               TIMESTAMPTZ,
  -- The USER who recorded the acceptance.
  accepted_by               TEXT REFERENCES user_account(id),
  -- §4's `accepted_by_contact`: the CLIENT's signatory, distinct from the user who recorded
  -- it (E13).
  accepted_by_contact       TEXT,
  -- §2.11: acceptance requires EVIDENCE (the signed offer).
  accepted_evidence_key     TEXT,
  -- §2.11: set on acceptance — a new contract or an amendment.
  commercial_contract_id    TEXT REFERENCES commercial_contract(id),
  supersedes_quotation_id   TEXT REFERENCES quotation(id),
  superseded_by_quotation_id TEXT REFERENCES quotation(id),
  notes                     TEXT,
  CONSTRAINT quotation_valid_range CHECK (valid_to IS NULL OR valid_from < valid_to),
  -- §2.11 / E13: an ACCEPTED quotation carries its evidence, actor and time — but the
  -- reverse is not claimed, so an accepted quotation can later be SUPERSEDED (which is a
  -- status move, not an un-acceptance).
  CONSTRAINT quotation_acceptance_complete CHECK (
    status <> 'accepted'
    OR (accepted_at IS NOT NULL AND accepted_by IS NOT NULL
        AND accepted_evidence_key IS NOT NULL))
);

CREATE UNIQUE INDEX quotation_number_unique
  ON quotation (legal_entity_id, number) WHERE number IS NOT NULL;
CREATE INDEX quotation_client_status ON quotation (client_id, status);

COMMENT ON TABLE quotation IS
  'Spec §1.3, §2.11, third meeting §4.4. draft → sent → accepted | rejected | expired; '
  'superseded when a later quotation replaces it. Only drafts are editable. Acceptance '
  'requires evidence (`accepted_evidence_key`) and runs as preview → confirm → write, all '
  'audited and sensitive: it writes price_list_item rows (title/grade and person lines) and '
  'never touches `employment_contract.billing_rate` silently.';
COMMENT ON COLUMN quotation.accepted_evidence_key IS
  '§2.11: the signed offer. An acceptance without evidence is not representable (the CHECK).';

-- -------------------------------------------------------------- quotation_line
CREATE TABLE quotation_line (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  quotation_id       TEXT NOT NULL REFERENCES quotation(id),
  sort_order         INTEGER NOT NULL,
  kind               TEXT NOT NULL CHECK (kind IN ('labor', 'non_labor', 'lump_sum')),
  billing_title_id   TEXT REFERENCES job_title(id),
  grade_id           TEXT REFERENCES grade(id),
  -- §1.3 PLAN: «قدّمت ماهر كفنيّ بقيمة دينارية» — the person-specific line that becomes a
  -- price_list_item.person_id row on acceptance.
  person_id          TEXT REFERENCES person(id),
  hour_class         TEXT CHECK (hour_class IS NULL OR hour_class IN
                       ('regular', 'overtime', 'overtime_holiday',
                        'rest_pay', 'holiday_unworked', 'non_labor')),
  uom                TEXT NOT NULL,
  unit_rate          NUMERIC(18,4) NOT NULL,
  non_labor_item_ref JSONB,
  valid_range        DATERANGE,
  note               TEXT,
  -- E11: a draft quotation drops a line by voiding it (DELETE is revoked, 0002).
  voided_at          TIMESTAMPTZ
);

-- E11: the order is unique among LIVE rows only, so a draft can void a line and add another
-- at the same sort_order.
CREATE UNIQUE INDEX quotation_line_order
  ON quotation_line (quotation_id, sort_order) WHERE voided_at IS NULL;

COMMENT ON TABLE quotation_line IS
  'Spec §1.3, §2.11. A quoted line by kind (labor | non_labor | lump_sum). A `labor` line '
  'naming a `person_id` is a PERSON line: acceptance writes it as a '
  'price_list_item.person_id row, which outranks the title×grade rate in §2.2. `voided_at` '
  '(E11) lets a draft drop a line without DELETE (INV-10).';

-- ------------------------------------------------- append-only, by privilege
-- R-13: SELECT / INSERT / UPDATE and NO DELETE (INV-10). A quotation moves through its
-- lifecycle by status; a rejected or superseded one stays as evidence.
REVOKE DELETE, TRUNCATE ON quotation, quotation_line FROM PUBLIC;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE DELETE, TRUNCATE ON quotation FROM %I', app);
  EXECUTE format('REVOKE DELETE, TRUNCATE ON quotation_line FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON quotation TO %I', app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON quotation_line TO %I', app);
END
$$;
