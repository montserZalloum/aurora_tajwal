-- migration-float: an amount stored as a float.
CREATE TABLE payslip_line_bad (
  id     TEXT PRIMARY KEY,
  amount double precision NOT NULL,
  hours  real NOT NULL
);
