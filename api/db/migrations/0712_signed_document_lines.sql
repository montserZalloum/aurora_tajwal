-- 0712 — credit-note and invoice lines carry SIGNED quantities (phase 7, R-23 amended, PD-498)
--
-- 0704 declared `credit_note_line` and `invoice_line` as mirrors of billing_line's money columns (E7),
-- but kept `quantity_seconds >= 0` on both, while billing_line lets an `adjustment` line be signed
-- (0703: «Signed quantities/amounts on adjustment lines only»). A credit note's lines ARE negative
-- adjustments (spec §2.7's Δ; the correction gate pins `overtime_holiday:-36000`), and an invoice that
-- aggregates a next-period adjustment carries a negative row. With the CHECK every supersede and every
-- correction credit note is refused (the R-23 review, 23 Sep 2026). The sign lives on the row; the
-- CHECK goes. Nothing existing changes: no row can be negative yet.
--
-- 0711's header says `billing_run` moves to 0712; it moves to 0713 (0711 is checksummed once applied
-- and is not edited).

ALTER TABLE credit_note_line DROP CONSTRAINT credit_note_line_quantity_seconds_check;
ALTER TABLE invoice_line     DROP CONSTRAINT invoice_line_quantity_seconds_check;

COMMENT ON COLUMN credit_note_line.quantity_seconds IS
  'SIGNED (0712): a credit note line mirrors its adjusting billing_line, which is negative for a '
  'credit (spec §2.7 Δ, R-23). NULL for month/unit uom (the quantity_shape CHECK).';
COMMENT ON COLUMN invoice_line.quantity_seconds IS
  'SIGNED (0712): an invoice row that aggregates adjustment lines (a next-period correction, §2.7) '
  'may be negative. NULL for month/unit uom (the quantity_shape CHECK).';
