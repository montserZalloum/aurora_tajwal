-- The shared lookup-reference registry counts usage through these two foreign keys.
CREATE INDEX payslip_line_settlement_category_id_idx
  ON payslip_line (settlement_category_id)
  WHERE settlement_category_id IS NOT NULL;

CREATE INDEX non_labor_item_kind_id_idx
  ON non_labor_item (kind_id)
  WHERE kind_id IS NOT NULL;
