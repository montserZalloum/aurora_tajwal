-- 0710 — price_list_item.unconfirmed (phase 7, R-19)
--
-- gate.md K5: «the SV rate is tagged `unconfirmed` (س61)». AMCO's supervisor-substitution rate is a
-- number the customer has not given us yet; it is seeded so the K5 days can be priced, and it must say
-- so wherever it is read. No column carried that fact: `price_list_item` (0102, 0108, 0707) has none.
--
-- The house idiom is a plain boolean on the row that holds the unconfirmed value
-- (`special_period_adjustment.unconfirmed`, 0200:540), not a side table: the flag travels with the rate
-- it qualifies, a read of the rate cannot miss it, and clearing it is an ordinary audited update.
-- DEFAULT false: every existing cell is a value the customer's price list states.

ALTER TABLE price_list_item
  ADD COLUMN unconfirmed BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN price_list_item.unconfirmed IS
  'R-19, gate K5 / س61: TRUE for a rate seeded or entered before the customer confirmed it (AMCO''s '
  'SV substitution rate). Billing prices with it and the invoice preview and B-1 say so; it never '
  'blocks pricing. The same idiom as special_period_adjustment.unconfirmed (0200).';
