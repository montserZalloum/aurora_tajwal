ALTER TABLE invoice_template DROP COLUMN code;
ALTER TABLE non_labor_item DROP COLUMN code;

COMMENT ON TABLE invoice_template IS
  'Dated invoice-template versions belong to a stable series. The series keeps legal-entity '
  'and contract ownership; invoices pin the version and issued_snapshot preserves its layout.';
COMMENT ON TABLE non_labor_item IS
  'Dated non-labor item versions belong to a stable series. Usage and invoice lines pin the '
  'price-bearing version row; usage entry resolves the series version in force on used_on.';
